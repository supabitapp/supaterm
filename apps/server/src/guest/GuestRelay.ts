import { GUEST_SHARE_SITE_URL, GuestShareCreateError } from "@supaterm/contracts/guestShare";
import { managedCapabilityDenial } from "@supaterm/contracts/managedPolicy";
import {
  DEFAULT_IROH_LOOKUP_URL,
  effectiveIrohRelayUrls,
  normalizeIrohRelayUrls,
  publishesIrohHomeRelay,
  type IrohRelayUrls,
} from "@supaterm/contracts/relay";
import type { ServerSettings as Settings } from "@supaterm/contracts/settings";
import type { IrohHelperClient } from "@supaterm/shared/iroh/helperClient";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as IrohHelper from "../iroh/IrohHelper.ts";
import * as IrohIngress from "../iroh/IrohIngress.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";

// Guests get an endpoint apart from the one paired devices use. A link is meant to be passed
// around, so its endpoint has a key of its own, no IP transport, and an ingress that opens only
// the guest routes.
const SECRET_NAME = "guest-relay-identity";
const START_TIMEOUT = Duration.seconds(20);
const MAX_RESTART_DELAY_MS = 60_000;

/** The share page is HTTPS, so a browser on it reaches no plain `http:` relay. */
const browserRelays = (relayUrls: ReadonlyArray<string>) =>
  normalizeIrohRelayUrls(relayUrls.filter((url) => url.startsWith("https:")));

export interface GuestRelayReach {
  readonly endpointId: string;
  readonly relayUrls: IrohRelayUrls;
}

export class GuestRelay extends Context.Service<
  GuestRelay,
  {
    /** The site links open. */
    readonly siteUrl: URL;
    /** Whether settings and policy let guests in now. */
    readonly allowed: Effect.Effect<boolean>;
    /** Where guests reach this host, once a relay holds the endpoint. */
    readonly reach: Effect.Effect<GuestRelayReach, GuestShareCreateError>;
  }
>()("supaterm/guest/GuestRelay") {}

const make = Effect.gen(function* () {
  const helper = yield* IrohHelper.IrohHelper;
  const ingress = yield* IrohIngress.IrohIngress;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const settings = yield* ServerSettings.ServerSettingsService;
  const environment = yield* HostProcess.Environment;
  const siteUrl = new URL(environment.SUPATERM_SHARE_SITE_URL || GUEST_SHARE_SITE_URL);
  const reach = yield* SubscriptionRef.make(Option.none<GuestRelayReach>());

  /** The relays guests come through, or why none may. */
  const relaysOf = (
    value: Settings,
  ): Result.Result<IrohRelayUrls, "disabled" | "policy" | "relay_off"> => {
    if (!value.guestSharingEnabled) return Result.fail("disabled");
    if (
      managedCapabilityDenial(settings.managedPolicy, "remoteClients") !== undefined ||
      managedCapabilityDenial(settings.managedPolicy, "relay") !== undefined
    ) {
      return Result.fail("policy");
    }
    const relayUrls = value.publicRelayEnabled
      ? browserRelays(effectiveIrohRelayUrls(value) ?? [])
      : null;
    return relayUrls === null ? Result.fail("relay_off") : Result.succeed(relayUrls);
  };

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

  // Up whenever sharing is on, not only while a link works, so an ended link can say that it ended.
  const changes = yield* settings.subscribeChanges;
  yield* forkParked(
    Stream.fromEffect(settings.getSettings).pipe(
      Stream.catch((error) =>
        Stream.fromEffect(Effect.logWarning("Could not read the share settings", { error })).pipe(
          Stream.drain,
        ),
      ),
      Stream.concat(changes),
      Stream.map((value) => Result.getOrElse(relaysOf(value), () => null)),
      Stream.changesWith((previous, next) => previous?.join() === next?.join()),
      Stream.switchMap((relayUrls) =>
        relayUrls === null ? Stream.empty : Stream.fromEffect(run(relayUrls)),
      ),
      Stream.runDrain,
    ),
  );

  return GuestRelay.of({
    siteUrl,
    allowed: settings.getSettings.pipe(
      Effect.map((value) => Result.isSuccess(relaysOf(value))),
      Effect.orElseSucceed(() => false),
    ),
    reach: Effect.gen(function* () {
      const relays = relaysOf(
        yield* settings.getSettings.pipe(
          // oxlint-disable-next-line supaterm/require-error-cause -- RPC wire error that carries only a reason code clients match on
          Effect.mapError(() => new GuestShareCreateError({ reason: "read_failed" })),
        ),
      );
      if (Result.isFailure(relays)) {
        return yield* new GuestShareCreateError({ reason: relays.failure });
      }
      // Just after the relays change, the endpoint on the old ones can still be up.
      const wanted = relays.success.join();
      const up = yield* SubscriptionRef.changes(reach).pipe(
        Stream.filter(Option.exists(({ relayUrls }) => relayUrls.join() === wanted)),
        Stream.runHead,
        Effect.timeoutOption(START_TIMEOUT),
      );
      const found = Option.flatten(Option.flatten(up));
      return Option.isSome(found)
        ? found.value
        : yield* new GuestShareCreateError({ reason: "relay_unavailable" });
    }).pipe(Effect.withSpan("GuestRelay.reach")),
  });
});

export const layer = Layer.effect(GuestRelay, make);

export const TEST_ENDPOINT_ID = "ab".repeat(32);

/** The endpoint for tests: settings turn it on and off as usual, and a relay always holds it. */
export const layerTest = layer.pipe(
  Layer.provide(
    Layer.mock(IrohHelper.IrohHelper, {
      client: Effect.succeed({
        startShare: async (_config, onRelay) => {
          onRelay(TEST_ENDPOINT_ID, "connected");
          return TEST_ENDPOINT_ID;
        },
        stopShare: () => {},
        exited: new Promise<void>(() => {}),
      } satisfies Partial<IrohHelperClient> as IrohHelperClient),
    }),
  ),
  Layer.provide(
    Layer.mock(IrohIngress.IrohIngress, {
      openGuests: Effect.succeed({ address: "127.0.0.1:0", secret: "secret" }),
    }),
  ),
);
