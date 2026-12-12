import {
  effectiveIrohRelayUrls,
  normalizeRelayServerUrl,
  relayAdvertisementFrom,
  RelayPreparationError,
  type IrohRelayUrls,
  type RelayConnectionInfo,
  type RelayHostStatus,
  type ServerIrohEndpoints,
  type ServerSettings,
} from "@supaterm/contracts";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as IrohHost from "../iroh/IrohHost.ts";
import * as ManagedLimits from "../policy/managedLimits.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import * as RelayIdentity from "./RelayIdentity.ts";
import { RelayIngress } from "./RelayIngress.ts";
import { type RelayHostState as TransportState, startRelayTransport } from "./transport.ts";

const isRelayPreparationError = Schema.is(RelayPreparationError);

type IrohConnectionInfo = RelayConnectionInfo & { readonly irohRelayUrls: IrohRelayUrls };

interface IrohReach {
  readonly address: string;
  readonly relayUrls: IrohRelayUrls;
  readonly endpoints: ServerIrohEndpoints | null;
}

type IrohState =
  | { readonly _tag: "Off" }
  | ({ readonly _tag: "Starting" | "Up" } & IrohReach)
  /** Up, with the relay connection down since the event `since`: a host changing to another of its relays. */
  | ({ readonly _tag: "Moving"; readonly since: object } & IrohReach);

type IrohChange =
  | Exclude<IrohHost.IrohHostEvent, { readonly _tag: "Duplicate" }>
  | { readonly _tag: "Lost"; readonly since: object };

const MOVE_GRACE = Duration.seconds(10);

/** One host on two transports. Each writes its own half, and every reader derives from both. */
interface HostState {
  readonly legacy: Omit<RelayHostStatus, "irohRelayUrls">;
  readonly iroh: IrohState;
}

const OFF: HostState = { legacy: { state: "off" }, iroh: { _tag: "Off" } };

// The new transport is advertised only while a relay connection is up, so a client never
// prefers a transport the host cannot answer on. A host changing to another of its relays is
// unconnected for a moment and stays advertised: a client that saw the transport go would
// drop its route and reconnect on the legacy one.
const statusOf = ({ legacy, iroh }: HostState): RelayHostStatus => {
  if (iroh._tag === "Up") return { ...legacy, state: "registered", irohRelayUrls: iroh.relayUrls };
  if (iroh._tag === "Moving") return { ...legacy, irohRelayUrls: iroh.relayUrls };
  return legacy;
};

const irohEndpointsOf = ({ iroh }: HostState): ServerIrohEndpoints | null =>
  iroh._tag === "Off" ? null : iroh.endpoints;

const irohAfter = (
  iroh: IrohState,
  event: IrohChange,
  address: string,
  relayUrls: IrohRelayUrls,
): IrohState => {
  if (event._tag === "Stopped") return { _tag: "Off" };
  if (event._tag === "Lost")
    return iroh._tag === "Moving" && iroh.since === event.since
      ? { _tag: "Starting", address, relayUrls, endpoints: iroh.endpoints }
      : iroh;
  if (event._tag === "DirectAddrs") {
    const endpoints = {
      address,
      addrs: event.addrs,
      ...(event.tailscaleIps?.length ? { tailscaleIps: event.tailscaleIps } : {}),
    };
    return iroh._tag === "Off"
      ? { _tag: "Starting", address, relayUrls, endpoints }
      : { ...iroh, address, relayUrls, endpoints };
  }
  const reach = { address, relayUrls, endpoints: iroh._tag === "Off" ? null : iroh.endpoints };
  if (event.connected) return { _tag: "Up", ...reach };
  if (iroh._tag === "Moving") return iroh;
  return iroh._tag === "Up"
    ? { _tag: "Moving", since: event, ...reach }
    : { _tag: "Starting", ...reach };
};

export class RelayAccess extends Context.Service<
  RelayAccess,
  {
    readonly start: Effect.Effect<void, never, Scope.Scope>;
    readonly prepare: Effect.Effect<RelayConnectionInfo, RelayPreparationError>;
    readonly prepareIroh: Effect.Effect<void, RelayPreparationError>;
    readonly irohConnection: Effect.Effect<IrohConnectionInfo, RelayPreparationError>;
    readonly status: Stream.Stream<RelayHostStatus>;
    readonly advertisements: Stream.Stream<RelayConnectionInfo | null>;
    readonly advertisement: Effect.Effect<
      Pick<RelayHostStatus, "relayEndpoint" | "relayUrl" | "irohRelayUrls">
    >;
    /** Addresses a paired client may try directly, once the host answers on the new transport. */
    readonly irohEndpoints: Stream.Stream<ServerIrohEndpoints | null>;
    readonly irohEndpoint: Effect.Effect<ServerIrohEndpoints | null>;
  }
>()("supaterm/relay/RelayAccess") {}

const make = Effect.gen(function* () {
  const identity = yield* RelayIdentity.RelayIdentity;
  const ingress = yield* RelayIngress;
  const irohHost = yield* IrohHost.IrohHost;
  const settings = yield* ServerSettingsService.ServerSettingsService;
  const policy = yield* ManagedPolicy.ManagedPolicy;
  // The policy is fixed for the server's life; without the relay, publicRelayEnabled has no effect.
  const relayAllowed = ManagedLimits.allowsRelay(policy);
  const isEnabled = (value: ServerSettings) => relayAllowed && value.publicRelayEnabled;
  const state = yield* SubscriptionRef.make(OFF);
  const status = SubscriptionRef.changes(state).pipe(
    Stream.map(statusOf),
    Stream.changesWith<RelayHostStatus>(Equal.equals),
  );
  const lock = yield* Semaphore.make(1);
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  let running:
    | {
        readonly relayUrl: string;
        readonly irohRelayUrls: IrohRelayUrls | null;
        readonly generation: object;
        readonly stopLegacy: () => void;
        /** Ends the new transport's run and waits until it has let go of the helper's host. */
        readonly stopIroh: Effect.Effect<void>;
      }
    | undefined;
  let started = false;
  let disposed = false;

  const stop = Effect.suspend(() => {
    const previous = running;
    running = undefined;
    previous?.stopLegacy();
    return previous?.stopIroh ?? Effect.void;
  });
  // Another machine holds this identity, whichever transport noticed. Both stop,
  // and nothing the ended run reports afterwards counts.
  const supersede = Effect.fn("RelayAccess.supersede")(function* (
    ended: NonNullable<typeof running>,
    address: string,
    relayUrl: string,
  ) {
    ended.stopLegacy();
    yield* Effect.logWarning(
      "Encrypted Relay identity is active on another host; reconnect is stopped.",
    );
    yield* SubscriptionRef.set(state, {
      legacy: { state: "superseded", relayEndpoint: address, relayUrl },
      iroh: { _tag: "Off" },
    });
    // Last, and not awaited: the run it interrupts may be the one reporting this.
    const stopping = runFork(ended.stopIroh);
    running = {
      ...ended,
      generation: {},
      stopLegacy: () => {},
      stopIroh: Effect.asVoid(Fiber.await(stopping)),
    };
  });
  const report = (
    legacy: TransportState,
    address: string,
    relayUrl: string,
    generation: object,
  ) => {
    if (legacy === "stopped") return;
    runFork(
      Effect.gen(function* () {
        if (running?.generation !== generation) return;
        if (legacy === "superseded") return yield* supersede(running, address, relayUrl);
        if (legacy === "registered")
          yield* Effect.logInfo("Encrypted Relay registered", { relayUrl });
        yield* SubscriptionRef.update(state, ({ iroh }) => ({
          legacy: { state: legacy, relayEndpoint: address, relayUrl },
          iroh,
        }));
      }).pipe(lock.withPermit),
    );
  };
  const reportIroh: (
    event: IrohHost.IrohHostEvent | IrohChange,
    address: string,
    relayUrl: string,
    irohRelayUrls: IrohRelayUrls,
    generation: object,
  ) => Effect.Effect<void> = Effect.fn("RelayAccess.reportIroh")(function* (
    event,
    address,
    relayUrl,
    irohRelayUrls,
    generation,
  ) {
    if (running?.generation !== generation) return;
    if (event._tag === "Duplicate") return yield* supersede(running, address, relayUrl);
    const { iroh } = yield* SubscriptionRef.updateAndGet(state, ({ legacy, iroh }) => ({
      legacy,
      iroh: irohAfter(iroh, event, address, irohRelayUrls),
    }));
    if (iroh._tag === "Moving" && iroh.since === event)
      runFork(
        Effect.sleep(MOVE_GRACE).pipe(
          Effect.andThen(
            reportIroh(
              { _tag: "Lost", since: event },
              address,
              relayUrl,
              irohRelayUrls,
              generation,
            ),
          ),
        ),
      );
  }, lock.withPermit);
  const reconcile = Effect.fn("RelayAccess.reconcile")(
    function* (activate: boolean) {
      if (disposed) return yield* new RelayPreparationError({ reason: "unavailable" });
      const value = yield* settings.getSettings;
      const relayUrl = isEnabled(value) ? normalizeRelayServerUrl(value.publicRelayUrl) : null;
      const irohRelayUrls = isEnabled(value) ? effectiveIrohRelayUrls(value) : null;
      if (
        running !== undefined &&
        running.relayUrl === relayUrl &&
        Equal.equals(running.irohRelayUrls, irohRelayUrls)
      )
        return;
      // The old run lets go of the helper's host before the next one takes it.
      yield* stop;
      const idle = (legacy: RelayHostStatus["state"]) =>
        SubscriptionRef.set(state, { legacy: { state: legacy }, iroh: { _tag: "Off" } });
      if (!isEnabled(value)) return yield* idle("off");
      if (relayUrl === null) return yield* idle("invalid-url");
      const existing = yield* identity.existing;
      if (!activate && Option.isNone(existing)) return yield* idle("idle");
      const { secret, address } = Option.isSome(existing) ? existing.value : yield* identity.get;
      const generation = {};
      const stopLegacy = startRelayTransport({
        secret,
        relayUrl,
        acceptStream: (stream) => ingress.accept(stream, { transport: "relay" }),
        onStatus: (legacy) => report(legacy, address, relayUrl, generation),
      });
      const iroh =
        irohRelayUrls === null
          ? undefined
          : runFork(
              irohHost.run({
                secret,
                relayUrls: irohRelayUrls,
                report: (event) => reportIroh(event, address, relayUrl, irohRelayUrls, generation),
              }),
            );
      running = {
        relayUrl,
        irohRelayUrls,
        generation,
        stopLegacy,
        stopIroh: iroh === undefined ? Effect.void : Fiber.interrupt(iroh),
      };
      yield* SubscriptionRef.set(state, {
        legacy: { state: "connecting", relayEndpoint: address, relayUrl },
        iroh:
          irohRelayUrls === null
            ? { _tag: "Off" }
            : { _tag: "Starting", address, relayUrls: irohRelayUrls, endpoints: null },
      });
    },
    lock.withPermit,
    Effect.mapError((cause) =>
      isRelayPreparationError(cause)
        ? cause
        : new RelayPreparationError({ reason: "unavailable", cause }),
    ),
  );
  const prepare = Effect.fn("RelayAccess.prepare")(function* (kind: "link" | "words") {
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
    const settled = yield* SubscriptionRef.changes(state).pipe(
      Stream.filter((host) => {
        if (kind === "words") return host.iroh._tag === "Up" || host.iroh._tag === "Off";
        const registration = statusOf(host).state;
        return registration !== "connecting" && registration !== "idle";
      }),
      Stream.runHead,
      Effect.timeoutOrElse({
        duration: "20 seconds",
        orElse: () => Effect.fail(new RelayPreparationError({ reason: "timeout" })),
      }),
    );
    if (Option.isNone(settled)) return yield* new RelayPreparationError({ reason: "unavailable" });
    const value = statusOf(settled.value);
    if (value.state === "off" || value.state === "invalid-url" || value.state === "superseded")
      return yield* new RelayPreparationError({ reason: value.state });
    const prepared = value.state === "registered" ? relayAdvertisementFrom(value) : null;
    if (prepared === null || (kind === "words" && prepared.irohRelayUrls === undefined))
      return yield* new RelayPreparationError({ reason: "unavailable" });
    return prepared;
  });
  const irohConnection = Effect.gen(function* () {
    const { legacy, iroh } = yield* SubscriptionRef.get(state);
    if (iroh._tag !== "Up" || legacy.relayUrl === undefined)
      return yield* new RelayPreparationError({ reason: "unavailable" });
    return {
      relayEndpoint: iroh.address,
      relayUrl: legacy.relayUrl,
      irohRelayUrls: iroh.relayUrls,
    };
  });
  const start = Effect.gen(function* () {
    if (started) return;
    started = true;
    const turnOff = stop.pipe(Effect.andThen(SubscriptionRef.set(state, OFF)), lock.withPermit);
    yield* Effect.addFinalizer(() =>
      Effect.suspend(() => {
        disposed = true;
        return turnOff;
      }),
    );
    const changes = yield* settings.subscribeChanges;
    const recover = Effect.catch((error: RelayPreparationError) =>
      Effect.logWarning("Encrypted Relay could not start", { error }).pipe(
        Effect.andThen(SubscriptionRef.set(state, OFF)),
      ),
    );
    const refresh = Effect.fnUntraced(function* (value: ServerSettings) {
      if (!isEnabled(value)) yield* turnOff;
      yield* reconcile(false);
    }, recover);
    yield* reconcile(false).pipe(recover);
    yield* changes.pipe(Stream.runForEach(refresh), Effect.forkScoped);
  });

  return RelayAccess.of({
    start,
    prepare: prepare("link"),
    prepareIroh: Effect.asVoid(prepare("words")),
    irohConnection,
    status,
    advertisements: status.pipe(
      Stream.map(relayAdvertisementFrom),
      Stream.changesWith<RelayConnectionInfo | null>(Equal.equals),
    ),
    advertisement: SubscriptionRef.get(state).pipe(
      Effect.map((value) => relayAdvertisementFrom(statusOf(value)) ?? {}),
    ),
    irohEndpoints: SubscriptionRef.changes(state).pipe(
      Stream.map(irohEndpointsOf),
      Stream.changesWith<ServerIrohEndpoints | null>(Equal.equals),
    ),
    irohEndpoint: SubscriptionRef.get(state).pipe(Effect.map(irohEndpointsOf)),
  });
});

export const layer = Layer.effect(RelayAccess, make);
