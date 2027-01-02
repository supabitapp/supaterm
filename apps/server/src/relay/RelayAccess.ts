import {
  effectiveIrohRelayUrls,
  RelayPreparationError,
  RETIRED_RELAY_URL,
  type IrohRelayUrls,
  type RelayConnectionInfo,
  type RelayHostStatus,
} from "@supaterm/contracts/relay";
import type { ServerIrohEndpoints } from "@supaterm/contracts/server";
import type { ServerSettings } from "@supaterm/contracts/settings";
import * as Context from "effect/Context";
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

const isRelayPreparationError = Schema.is(RelayPreparationError);

interface Reach {
  readonly address: string;
  readonly relayUrls: IrohRelayUrls;
}

type HostState =
  | { readonly _tag: "Off"; readonly state: "off" | "idle" | "invalid-url" }
  | { readonly _tag: "Superseded"; readonly reach: Reach }
  | {
      readonly _tag: "Running";
      /** Also tells one run from the next. */
      readonly reach: Reach;
      /** `unavailable` when this install cannot run the transport at all. */
      readonly relay: "connecting" | "connected" | "unavailable";
      readonly endpoints: ServerIrohEndpoints | null;
    };

const OFF: HostState = { _tag: "Off", state: "off" };

const RELAY_STATES = {
  connecting: "connecting",
  connected: "registered",
  unavailable: "idle",
} as const;

// A host that is connecting, or changing to another of its relays, stays advertised: a client
// that saw the address go would drop its route.
const advertisementOf = (host: HostState) =>
  host._tag === "Off"
    ? null
    : {
        relayEndpoint: host.reach.address,
        relayUrl: RETIRED_RELAY_URL,
        irohRelayUrls: host.reach.relayUrls,
      };

const statusOf = (host: HostState): RelayHostStatus => ({
  state:
    host._tag === "Off"
      ? host.state
      : host._tag === "Superseded"
        ? "superseded"
        : RELAY_STATES[host.relay],
  ...advertisementOf(host),
});

const endpointsOf = (host: HostState) => (host._tag === "Running" ? host.endpoints : null);

const hostAfter = (
  host: Extract<HostState, { readonly _tag: "Running" }>,
  event: Exclude<IrohHost.IrohHostEvent, { readonly _tag: "Duplicate" }>,
): HostState => {
  const { address, relayUrls } = host.reach;
  const endpoints = host.endpoints ?? { address, addrs: [] };
  switch (event._tag) {
    case "Stopped":
      return { ...host, relay: "connecting", endpoints: null };
    case "Unavailable":
      return { ...host, relay: "unavailable", endpoints: null };
    case "DirectAddrs":
      return {
        ...host,
        endpoints: {
          address,
          addrs: event.addrs,
          ...(event.tailscaleIps?.length ? { tailscaleIps: event.tailscaleIps } : {}),
          ...(endpoints.homeRelayUrl === undefined ? {} : { homeRelayUrl: endpoints.homeRelayUrl }),
        },
      };
    case "Relay":
      return event.connected
        ? {
            ...host,
            relay: "connected",
            endpoints: relayUrls.includes(event.url)
              ? { ...endpoints, homeRelayUrl: event.url }
              : host.endpoints,
          }
        : { ...host, relay: "connecting" };
  }
};

export class RelayAccess extends Context.Service<
  RelayAccess,
  {
    readonly start: Effect.Effect<void, never, Scope.Scope>;
    /** Starts an allowed host without waiting for the network to register its address. */
    readonly activate: Effect.Effect<void, RelayPreparationError>;
    /** Turns the relay on if it is allowed, and waits until this host is connected to it. */
    readonly prepare: Effect.Effect<
      RelayConnectionInfo & { readonly irohRelayUrls: IrohRelayUrls },
      RelayPreparationError
    >;
    readonly status: Stream.Stream<RelayHostStatus>;
    readonly advertisements: Stream.Stream<RelayConnectionInfo | null>;
    readonly advertisement: Effect.Effect<Partial<RelayConnectionInfo>>;
    /** Where a paired client may try this host next time: its addresses and its home relay. */
    readonly irohEndpoints: Stream.Stream<ServerIrohEndpoints | null>;
    readonly irohEndpoint: Effect.Effect<ServerIrohEndpoints | null>;
  }
>()("supaterm/relay/RelayAccess") {}

const make = Effect.gen(function* () {
  const identity = yield* RelayIdentity.RelayIdentity;
  const irohHost = yield* IrohHost.IrohHost;
  const settings = yield* ServerSettingsService.ServerSettingsService;
  const policy = yield* ManagedPolicy.ManagedPolicy;
  // The policy is fixed for the server's life; without the relay, publicRelayEnabled has no effect.
  const relayAllowed = ManagedLimits.allowsRelay(policy);
  const isEnabled = (value: ServerSettings) => relayAllowed && value.publicRelayEnabled;
  const state = yield* SubscriptionRef.make<HostState>(OFF);
  const changesOf = <A>(select: (host: HostState) => A) =>
    SubscriptionRef.changes(state).pipe(Stream.map(select), Stream.changesWith<A>(Equal.equals));
  const lock = yield* Semaphore.make(1);
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  let running:
    | {
        readonly relayUrls: IrohRelayUrls;
        /** Ends the host's run and waits until it has let go of the helper. */
        readonly stop: Effect.Effect<void>;
      }
    | undefined;
  let started = false;
  let disposed = false;

  const stop = Effect.suspend(() => {
    const previous = running;
    running = undefined;
    return previous?.stop ?? Effect.void;
  });
  const report = Effect.fn("RelayAccess.report")(function* (
    event: IrohHost.IrohHostEvent,
    reach: Reach,
  ) {
    const current = yield* SubscriptionRef.get(state);
    // Nothing an ended run still reports counts.
    if (current._tag !== "Running" || current.reach !== reach) return;
    if (event._tag === "Duplicate") {
      yield* Effect.logWarning(
        "Encrypted Relay identity is active on another host; reconnect is stopped.",
      );
      return yield* SubscriptionRef.set(state, { _tag: "Superseded", reach });
    }
    const next = hostAfter(current, event);
    if (event._tag === "Relay" && event.connected && current.relay !== "connected")
      yield* Effect.logInfo("Encrypted Relay registered", { relayUrl: event.url });
    yield* SubscriptionRef.set(state, next);
  }, lock.withPermit);
  const reconcile = Effect.fn("RelayAccess.reconcile")(
    function* (activate: boolean) {
      if (disposed) return yield* new RelayPreparationError({ reason: "unavailable" });
      const value = yield* settings.getSettings;
      const relayUrls = isEnabled(value) ? effectiveIrohRelayUrls(value) : null;
      if (running !== undefined && Equal.equals(running.relayUrls, relayUrls)) return;
      // The old run lets go of the helper's host before the next one takes it.
      yield* stop;
      const off = (state_: "off" | "idle" | "invalid-url") =>
        SubscriptionRef.set(state, { _tag: "Off", state: state_ });
      if (!isEnabled(value)) return yield* off("off");
      if (relayUrls === null) return yield* off("invalid-url");
      const existing = yield* identity.existing;
      if (!activate && Option.isNone(existing)) return yield* off("idle");
      const { secret, address } = Option.isSome(existing) ? existing.value : yield* identity.get;
      const reach: Reach = { address, relayUrls };
      yield* SubscriptionRef.set(state, {
        _tag: "Running",
        relay: "connecting",
        endpoints: null,
        reach,
      });
      const run = runFork(
        irohHost.run({
          secret,
          relayUrls,
          report: (event) => report(event, reach),
        }),
      );
      running = { relayUrls, stop: Fiber.interrupt(run) };
    },
    lock.withPermit,
    Effect.mapError((cause) =>
      isRelayPreparationError(cause)
        ? cause
        : new RelayPreparationError({ reason: "unavailable", cause }),
    ),
  );
  const prepare = Effect.fn("RelayAccess.prepare")(function* () {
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
      Stream.filter((host) => host._tag !== "Running" || host.relay !== "connecting"),
      Stream.runHead,
      Effect.timeoutOrElse({
        duration: "20 seconds",
        orElse: () => Effect.fail(new RelayPreparationError({ reason: "timeout" })),
      }),
    );
    const host = Option.getOrElse(settled, () => OFF);
    if (host._tag === "Superseded")
      return yield* new RelayPreparationError({ reason: "superseded" });
    if (host._tag === "Off")
      return yield* new RelayPreparationError({
        reason: host.state === "idle" ? "unavailable" : host.state,
      });
    const advertised = host.relay === "connected" ? advertisementOf(host) : null;
    return yield* advertised === null
      ? new RelayPreparationError({ reason: "unavailable" })
      : Effect.succeed(advertised);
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
    activate: reconcile(true),
    prepare: prepare(),
    status: changesOf(statusOf),
    advertisements: changesOf(advertisementOf),
    advertisement: SubscriptionRef.get(state).pipe(
      Effect.map((host) => advertisementOf(host) ?? {}),
    ),
    irohEndpoints: changesOf(endpointsOf),
    irohEndpoint: SubscriptionRef.get(state).pipe(Effect.map(endpointsOf)),
  });
});

export const layer = Layer.effect(RelayAccess, make);
