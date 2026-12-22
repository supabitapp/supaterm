import {
  DEFAULT_IROH_LOOKUP_URL,
  effectiveIrohRelayUrls,
  GUEST_SHARE_SITE_URL,
  GUEST_SHARE_TTL_MS,
  type IrohRelayUrls,
  normalizeIrohRelayUrls,
  publishesIrohHomeRelay,
} from "@supaterm/contracts";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as IrohHelper from "../iroh/IrohHelper.ts";
import * as IrohIngress from "../iroh/IrohIngress.ts";
import * as ManagedLimits from "../policy/managedLimits.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSettings from "../serverSettings.ts";

// Guests get an endpoint apart from the one paired devices use. A link is meant to be passed
// around, so its endpoint has a key of its own, no IP transport, and an ingress that opens only
// the guest routes.
const SECRET_NAME = "guest-relay-identity";
const START_TIMEOUT = Duration.seconds(20);
const CHECK_INTERVAL = Duration.minutes(1);
// People open a link after it ended, and only the host can tell them that it did.
const LINGER_MS = GUEST_SHARE_TTL_MS;
const MAX_RESTART_DELAY_MS = 60_000;

/** The share page is HTTPS, so a browser on it reaches no plain `http:` relay. */
const browserRelays = (relayUrls: ReadonlyArray<string>) =>
  normalizeIrohRelayUrls(relayUrls.filter((url) => url.startsWith("https:")));

export class GuestRelayError extends Schema.TaggedError<GuestRelayError>()("GuestRelayError", {
  reason: Schema.Literals(["relay_off", "relay_unavailable"]),
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get message(): string {
    return this.reason === "relay_off"
      ? "The Encrypted Relay is off, so guests cannot come through it."
      : "The guest endpoint did not connect to a relay.";
  }
}

export interface GuestRelayReach {
  readonly endpointId: string;
  readonly relayUrls: IrohRelayUrls;
}

export class GuestRelay extends Context.Service<
  GuestRelay,
  {
    /** The site relay links open. */
    readonly siteUrl: URL;
    /** Whether this host may take guests through the relay. */
    readonly allowed: Effect.Effect<boolean>;
    /** Brings the endpoint up and waits until a relay holds it. */
    readonly open: Effect.Effect<GuestRelayReach, GuestRelayError>;
    /** Runs forever: the endpoint is up while `live` says a relay link works, and a day longer. */
    readonly maintain: (live: Effect.Effect<boolean>) => Effect.Effect<never>;
  }
>()("supaterm/guest/GuestRelay") {}

const make = Effect.gen(function* () {
  const helper = yield* IrohHelper.IrohHelper;
  const ingress = yield* IrohIngress.IrohIngress;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const settings = yield* ServerSettings.ServerSettingsService;
  const policy = yield* ManagedPolicy.ManagedPolicy;
  const environment = yield* HostProcess.Environment;
  const siteUrl = new URL(environment.SUPATERM_SHARE_SITE_URL || GUEST_SHARE_SITE_URL);
  const scope = yield* Effect.scope;
  const lock = yield* Semaphore.make(1);
  const reach = yield* SubscriptionRef.make(Option.none<GuestRelayReach>());
  let running:
    | { readonly relayUrls: IrohRelayUrls; readonly fiber: Fiber.Fiber<never> }
    | undefined;
  let keepUntil = 0;

  const relays = settings.getSettings.pipe(
    Effect.map((value) =>
      value.publicRelayEnabled && ManagedLimits.allowsRelay(policy)
        ? browserRelays(effectiveIrohRelayUrls(value) ?? [])
        : null,
    ),
    Effect.orElseSucceed(() => null),
  );

  const runOnce = Effect.fn("GuestRelay.runOnce")(function* (relayUrls: IrohRelayUrls) {
    const runFork = Effect.runForkWith(yield* Effect.context<never>());
    const client = yield* helper.client;
    const secret = yield* secrets.getOrCreateRandom(SECRET_NAME, 32);
    const guests = yield* ingress.openGuests;
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => client.stopShare()).pipe(
        Effect.andThen(SubscriptionRef.set(reach, Option.none())),
      ),
    );
    yield* Effect.tryPromise({
      try: (signal) =>
        client.startShare(
          {
            secretKey: Buffer.from(secret).toString("hex"),
            relayUrls,
            ingress: guests,
            ...(publishesIrohHomeRelay(relayUrls) ? { lookupUrl: DEFAULT_IROH_LOOKUP_URL } : {}),
          },
          (endpointId, state) => {
            if (signal.aborted) return;
            const next =
              state === "connected" ? Option.some({ endpointId, relayUrls }) : Option.none();
            runFork(SubscriptionRef.set(reach, next));
          },
        ),
      catch: (cause) => new IrohHelper.IrohUnavailableError({ reason: "helper-failed", cause }),
    }).pipe(Effect.timeout(START_TIMEOUT));
    yield* Effect.promise(() => client.exited);
  }, Effect.scoped);

  const stop = Effect.suspend(() => {
    const previous = running;
    running = undefined;
    return previous === undefined ? Effect.void : Fiber.interrupt(previous.fiber);
  });

  const run = Effect.fn("GuestRelay.run")(function* (relayUrls: IrohRelayUrls) {
    let attempt = 0;
    while (true) {
      yield* runOnce(relayUrls).pipe(
        Effect.catch((error) => Effect.logWarning("The guest endpoint could not run", { error })),
      );
      yield* Effect.sleep(Math.min(MAX_RESTART_DELAY_MS, 1_000 * 2 ** Math.min(attempt, 6)));
      attempt += 1;
    }
  });

  const start = Effect.fn("GuestRelay.start")(function* (relayUrls: IrohRelayUrls) {
    if (running?.relayUrls.join() === relayUrls.join()) return;
    yield* stop;
    running = { relayUrls, fiber: yield* Effect.forkIn(run(relayUrls), scope) };
  });

  const open = Effect.gen(function* () {
    const relayUrls = yield* relays;
    if (relayUrls === null) return yield* new GuestRelayError({ reason: "relay_off" });
    keepUntil = (yield* Clock.currentTimeMillis) + LINGER_MS;
    yield* start(relayUrls).pipe(lock.withPermit);
    const up = yield* SubscriptionRef.changes(reach).pipe(
      Stream.filter(Option.isSome),
      Stream.runHead,
      Effect.timeoutOption(START_TIMEOUT),
    );
    const address = Option.flatten(Option.flatten(up));
    if (Option.isNone(address)) return yield* new GuestRelayError({ reason: "relay_unavailable" });
    return address.value;
  }).pipe(Effect.withSpan("GuestRelay.open"));

  const reconcile = Effect.fn("GuestRelay.reconcile")(function* (live: Effect.Effect<boolean>) {
    const relayUrls = yield* relays;
    const now = yield* Clock.currentTimeMillis;
    if (yield* live) keepUntil = now + LINGER_MS;
    yield* relayUrls === null || now >= keepUntil ? stop : start(relayUrls);
  }, lock.withPermit);
  const maintain: GuestRelay["Service"]["maintain"] = Effect.fn("GuestRelay.maintain")(
    function* (live) {
      while (true) {
        yield* reconcile(live);
        yield* Effect.sleep(CHECK_INTERVAL);
      }
    },
  );

  return GuestRelay.of({
    siteUrl,
    allowed: Effect.map(relays, (value) => value !== null),
    open,
    maintain,
  });
});

export const layer = Layer.effect(GuestRelay, make);

/** A relay for tests: `reach` is where the host answers, or null while the relay is off. */
export const layerTest = (reach: Effect.Effect<GuestRelayReach | null>) =>
  Layer.succeed(
    GuestRelay,
    GuestRelay.of({
      siteUrl: new URL(GUEST_SHARE_SITE_URL),
      allowed: Effect.map(reach, (value) => value !== null),
      open: Effect.filterOrFail(
        reach,
        (value) => value !== null,
        () => new GuestRelayError({ reason: "relay_off" }),
      ),
      maintain: Effect.fn("GuestRelay.maintain")(function* () {
        return yield* Effect.never;
      }),
    }),
  );
