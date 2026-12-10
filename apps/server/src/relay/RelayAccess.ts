import {
  normalizeRelayServerUrl,
  relayAdvertisementFrom,
  RelayPreparationError,
  type PairingCodeStatus,
  type RelayConnectionInfo,
  type RelayHostStatus,
  type ServerSettings,
} from "@supaterm/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as IrohIngress from "../iroh/IrohIngress.ts";
import * as IrohNode from "../iroh/IrohNode.ts";
import { irohRelayOf } from "../iroh/IrohRelay.ts";
import * as ManagedLimits from "../policy/managedLimits.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import * as RelayIdentity from "./RelayIdentity.ts";
import { RelayIngress } from "./RelayIngress.ts";
import { type RelayHostState as TransportState, startRelayTransport } from "./transport.ts";

const isRelayPreparationError = Schema.is(RelayPreparationError);

export class RelayAccess extends Context.Service<
  RelayAccess,
  {
    readonly start: Effect.Effect<void, never, Scope.Scope>;
    readonly prepare: Effect.Effect<RelayConnectionInfo, RelayPreparationError>;
    readonly status: Stream.Stream<RelayHostStatus>;
    readonly advertisements: Stream.Stream<RelayConnectionInfo | null>;
    readonly advertisement: Effect.Effect<
      Pick<RelayHostStatus, "relayEndpoint" | "relayUrl" | "irohRelayUrl">
    >;
    /**
     * Puts a pairing link behind a one-time code for as long as the stream is read, so another
     * device can fetch the link by typing the code. The code is taken back while the relay is off.
     */
    readonly pairingCode: (link: string) => Stream.Stream<PairingCodeStatus>;
  }
>()("supaterm/relay/RelayAccess") {}

const make = Effect.gen(function* () {
  const identity = yield* RelayIdentity.RelayIdentity;
  const ingress = yield* RelayIngress;
  const iroh = yield* IrohNode.IrohNode;
  const irohIngress = yield* IrohIngress.IrohIngress;
  const settings = yield* ServerSettingsService.ServerSettingsService;
  const policy = yield* ManagedPolicy.ManagedPolicy;
  // The policy is fixed for the server's life; without the relay, publicRelayEnabled has no effect.
  const relayAllowed = ManagedLimits.allowsRelay(policy);
  const isEnabled = (value: ServerSettings) => relayAllowed && value.publicRelayEnabled;
  const status = yield* SubscriptionRef.make<RelayHostStatus>({ state: "off" });
  const lock = yield* Semaphore.make(1);
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  let running:
    | {
        readonly address: string;
        readonly relayUrl: string;
        readonly irohRelayUrl: string | undefined;
        readonly generation: object;
        readonly stop: () => void;
      }
    | undefined;
  let irohEndpoint: IrohIngress.IrohIngressEndpoint | undefined;
  let started = false;
  let disposed = false;

  const stop = () => {
    const previous = running;
    running = undefined;
    previous?.stop();
  };
  const advertised = (current: NonNullable<typeof running>) => ({
    relayEndpoint: current.address,
    relayUrl: current.relayUrl,
    ...(current.irohRelayUrl === undefined ? {} : { irohRelayUrl: current.irohRelayUrl }),
  });
  const report = (state: TransportState, generation: object) => {
    if (state === "stopped") return;
    runFork(
      Effect.gen(function* () {
        const current = running;
        if (current?.generation !== generation) return;
        if (state === "registered")
          yield* Effect.logInfo("Encrypted Relay registered", { relayUrl: current.relayUrl });
        if (state === "superseded")
          yield* Effect.logWarning(
            "Encrypted Relay identity is active on another host; reconnect is stopped.",
          );
        yield* SubscriptionRef.set(status, { state, ...advertised(current) });
      }).pipe(lock.withPermit),
    );
  };
  const quiet = (state: "off" | "invalid-url" | "idle") =>
    iroh.unserve.pipe(Effect.andThen(SubscriptionRef.set(status, { state })));
  const reconcile = Effect.fn("RelayAccess.reconcile")(
    function* (activate: boolean) {
      if (disposed) return yield* new RelayPreparationError({ reason: "unavailable" });
      const value = yield* settings.getSettings;
      const relayUrl = isEnabled(value) ? normalizeRelayServerUrl(value.publicRelayUrl) : null;
      // Without the ingress no iroh connection could reach this server, so it is not advertised.
      const irohRelayUrl =
        irohEndpoint === undefined
          ? undefined
          : Option.getOrUndefined(irohRelayOf(value, relayAllowed));
      if (running !== undefined && running.relayUrl === relayUrl) {
        if (running.irohRelayUrl === irohRelayUrl) return;
        const current = { ...running, irohRelayUrl };
        running = current;
        return yield* SubscriptionRef.update(status, ({ state }) => ({
          state,
          ...advertised(current),
        }));
      }
      stop();
      if (!isEnabled(value)) return yield* quiet("off");
      if (relayUrl === null) return yield* quiet("invalid-url");
      const existing = yield* identity.existing;
      if (!activate && Option.isNone(existing)) return yield* quiet("idle");
      const { secret, address } = Option.isSome(existing) ? existing.value : yield* identity.get;
      const generation = {};
      const current = {
        address,
        relayUrl,
        irohRelayUrl,
        generation,
        stop: startRelayTransport({
          secret,
          relayUrl,
          acceptStream: (stream) => ingress.accept(stream, { transport: "relay" }),
          onStatus: (state) => report(state, generation),
        }),
      };
      running = current;
      if (irohEndpoint !== undefined) {
        yield* iroh.serve({
          secret,
          ingressAddress: irohEndpoint.address,
          ingressSecret: irohEndpoint.secret,
        });
      }
      yield* SubscriptionRef.set(status, { state: "connecting", ...advertised(current) });
    },
    lock.withPermit,
    Effect.mapError((cause) =>
      isRelayPreparationError(cause)
        ? cause
        : new RelayPreparationError({ reason: "unavailable", cause }),
    ),
  );
  const prepare = Effect.gen(function* () {
    if (!relayAllowed) {
      return yield* new RelayPreparationError({
        reason: "managed-policy",
        detail: ManagedLimits.refuseRelay(
          policy,
          "so this server cannot create relay pairing links",
        ).message,
      });
    }
    yield* reconcile(true);
    return yield* SubscriptionRef.changes(status).pipe(
      Stream.filter((value) => value.state !== "connecting" && value.state !== "idle"),
      Stream.runHead,
      Effect.flatMap((result) => {
        if (Option.isNone(result))
          return Effect.fail(new RelayPreparationError({ reason: "unavailable" }));
        const value = result.value;
        if (
          value.state === "registered" &&
          value.relayEndpoint !== undefined &&
          value.relayUrl !== undefined
        )
          return Effect.succeed({ relayEndpoint: value.relayEndpoint, relayUrl: value.relayUrl });
        return Effect.fail(
          new RelayPreparationError({
            reason:
              value.state === "off" || value.state === "invalid-url" || value.state === "superseded"
                ? value.state
                : "unavailable",
          }),
        );
      }),
      Effect.timeoutOrElse({
        duration: "20 seconds",
        orElse: () => Effect.fail(new RelayPreparationError({ reason: "timeout" })),
      }),
    );
  });
  const start = Effect.gen(function* () {
    if (started) return;
    started = true;
    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        disposed = true;
        stop();
        yield* quiet("off");
      }).pipe(lock.withPermit),
    );
    if (iroh.available) {
      irohEndpoint = yield* irohIngress.open.pipe(
        Effect.tapError((error) => Effect.logWarning("The iroh ingress could not open", { error })),
        Effect.orElseSucceed(() => undefined),
      );
    }
    const changes = yield* settings.subscribeChanges;
    const recover = Effect.catch((error: RelayPreparationError) =>
      Effect.logWarning("Encrypted Relay could not start", { error }).pipe(
        Effect.andThen(SubscriptionRef.set(status, { state: "off" })),
      ),
    );
    const refresh = Effect.fnUntraced(function* (value: ServerSettings) {
      if (!isEnabled(value))
        yield* Effect.gen(function* () {
          stop();
          yield* quiet("off");
        }).pipe(lock.withPermit);
      yield* reconcile(false);
    }, recover);
    yield* reconcile(false).pipe(recover);
    yield* changes.pipe(Stream.runForEach(refresh), Effect.forkScoped);
  });

  const pairingCode = (link: string) =>
    SubscriptionRef.changes(status).pipe(
      Stream.map(({ state }) => state !== "off" && state !== "invalid-url"),
      Stream.changes,
      Stream.switchMap((enabled) =>
        enabled
          ? iroh.offer(link)
          : Stream.make<[PairingCodeStatus]>({ state: "ended", reason: "unavailable" }),
      ),
    );

  return RelayAccess.of({
    start,
    prepare,
    pairingCode,
    status: SubscriptionRef.changes(status),
    advertisements: SubscriptionRef.changes(status).pipe(
      Stream.map(relayAdvertisementFrom),
      Stream.changesWith<RelayConnectionInfo | null>(Equal.equals),
    ),
    advertisement: SubscriptionRef.get(status).pipe(
      Effect.map((value) => relayAdvertisementFrom(value) ?? {}),
    ),
  });
});

export const layer = Layer.effect(RelayAccess, make);
