import { RELAY_TIMEOUT_HINT } from "../errors/network.ts";
import { WS_METHODS } from "@supaterm/contracts/rpc";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Random from "effect/Random";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { msg } from "gt-i18n";

import { isUsedInBackground, onBackgroundUseChange } from "./backgroundUse.ts";
import type { ConnectionCatalogEntry, ConnectionRoute } from "./catalog.ts";
import * as Connectivity from "./connectivity.ts";
import * as ConnectionDriver from "./driver.ts";
import {
  type ConnectionAttemptError,
  type ConnectionTarget,
  ConnectionTransientError,
  type NetworkStatus,
  NO_REFUSED_ROUTES,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "./model.ts";
import { RelayGateway } from "../relay/gateway.ts";
import * as RpcSession from "../rpc/session.ts";
import type { ConnectionPersistenceError } from "../platform/persistence.ts";
import { safeErrorLogAttributes } from "../errors/safeLog.ts";
import { translatableDetail } from "../errors/translatable.ts";
import { makeReplacementSlot } from "./replacement.ts";
import * as ConnectionWakeups from "./wakeups.ts";
import {
  advertisedConnectionRoutes,
  type ConnectionRouteAdvertisements,
  connectionRouteId,
  connectionRouteKind,
  connectionRoutes,
  type ConnectionRouteKind,
  entryWithLabel,
  entryWithRoutes,
  relayRouteIdentity,
  routeHttpBaseUrl,
  routeForTarget,
  usableRoutes,
} from "./routes.ts";
const ANSWERED_ROUTE_VALIDITY_NANOS = 10_000_000_000n;
const WAKE_RECOVERY_OPEN_TIMEOUT = "3 seconds";
const LONG_BACKGROUND_AFTER_MS = 10_000;

const RETRY_BASE_DELAY_MS = 1_000;
const LEARNED_ROUTE_SAVE_RETRY_DELAY_MS = 1_000;
const RETRY_MAX_DELAY_MS = 30_000;
const SESSION_LOSS_RETRY_DELAY_MS = 250;
// A cold server with a large database can take longer than 15 seconds to
// answer, and that is not a reason to drop a working connection.
const CONNECTION_ESTABLISHMENT_TIMEOUT = "15 seconds";
const synchronizationTimeout = Duration.millis(ConnectionDriver.ROUTE_SNAPSHOT_TIMEOUT_MS);
const REPLACEMENT_RETRY_NANOS = Duration.toNanosUnsafe("1 second");
// A replacement can fail while the new network still comes up. It is tried again, each time after
// twice as long, for as long as the old socket's probe is unanswered.
const REDIAL_RETRY_NANOS = Duration.toNanosUnsafe("250 millis");
const QUICK_PROBE = { timeout: "3 seconds", checksHost: true } as const;
const STANDARD_PROBE = { timeout: "15 seconds", checksHost: true } as const;
const SOCKET_ONLY_PROBE = { timeout: STANDARD_PROBE.timeout, checksHost: false } as const;
// A live socket on a slow relay link can answer past the quick deadline, so at that deadline a
// replacement races it until the standard one instead of closing it.
interface ProbePlan {
  readonly timeout: Duration.Input;
  readonly checksHost: boolean;
  readonly racesUntil?: Duration.Input;
}
const RELAY_RECOVERY_PROBE = {
  timeout: QUICK_PROBE.timeout,
  checksHost: false,
  racesUntil: STANDARD_PROBE.timeout,
} as const;
const SILENT_SOCKET_CHECK_AFTER = "500 millis";
const SILENT_SOCKET_RECHECK_EVERY = "1 second";
const FRAME_CHECK_EVERY = "100 millis";
const UNANSWERED_REQUEST_CHECK_NANOS = Duration.toNanosUnsafe("1 second");
// Off the LAN one lost packet can stall a live socket for a second, so a remote
// socket must stay silent this long, except after a long resume. It must end
// before the quick probe deadline so a resume replaces a silent socket.
const REMOTE_SILENT_SOCKET_MIN_NANOS = Duration.toNanosUnsafe("1 second");
const REMOTE_SILENT_SOCKET_HOST_CHECKS = 5n;
const REMOTE_SILENT_SOCKET_MAX_NANOS = Duration.toNanosUnsafe("2500 millis");
const BACKOFF_RESET_AFTER_MS = 30_000;
// Long enough for a message sent right before leaving the app, or once its upload is done.
const CONNECTS_AFTER_USE_MS = 30_000;
const BETTER_ROUTE_CHECK_INTERVAL_MS = 60_000;
// Each check of a dead route can wait out the full probe timeout, so a route
// that keeps failing is checked half as often each time, until the network
// changes and it may answer again.
const SILENT_ROUTE_BACKOFF_MAX_MS = 1_800_000;
// A better route that answered the check but then failed to connect is not
// tried again for this long.
const BETTER_ROUTE_COOLDOWN_MS = 300_000;
const HTTP_ORIGIN_CHECK_COOLDOWN_MS = 5_000;
// Server config discovery runs sequential 5s timeouts (editors -> file manager), so wait past both.
const HTTP_ORIGIN_CONFIG_REFRESH_TIMEOUT = "15 seconds";

interface SupervisorIntent {
  readonly desired: boolean;
  readonly network: NetworkStatus;
  readonly backgrounded: boolean;
}

type SupervisorSignal =
  | { readonly _tag: "ConnectRequested" }
  | { readonly _tag: "DisconnectRequested" }
  | { readonly _tag: "RetryRequested" }
  | {
      readonly _tag: "NetworkChanged";
      readonly network: NetworkStatus;
      readonly wasOffline: boolean;
    }
  | {
      readonly _tag: "Wakeup";
      readonly reason: ConnectionWakeups.ConnectionWakeup;
      readonly afterLongBackground?: boolean;
    }
  | {
      readonly _tag: "BetterRouteAvailable";
      /** The address it dialed, which discovery can replace before the takeover. */
      readonly address: string | null;
      readonly routeId: string;
      readonly generation: number;
      /** The live route's HTTP origin stopped answering, so any usable route beats it. */
      readonly replacesSilentOrigin?: true;
    };

// What a connected lease reacts to: a queued signal, or its own check finding
// a request that the socket never answered.
type ConnectedLeaseSignal =
  | SupervisorSignal
  | { readonly _tag: "RequestUnanswered"; readonly frames: number };

type ConnectedLease = ConnectionDriver.EnvironmentConnectionLease & {
  readonly generation: number;
  readonly applyAdvertisedRoutes?: (
    advertised: ConnectionRouteAdvertisements,
  ) => Effect.Effect<void>;
};

function mergeRefusedRoutes(
  known: ReadonlyArray<string>,
  refused: ReadonlyArray<string>,
  keep: (routeId: string) => boolean,
): ReadonlyArray<string> {
  const next = [...new Set([...known, ...refused])].filter(keep);
  return next.length === known.length && next.every((id, index) => id === known[index])
    ? known
    : next;
}

// Every reader of these refs, every environment query among them, wakes on each publish, and
// an attempt reports a stage or lease it already holds. Only a change is published.
function setIfChanged<A>(
  ref: SubscriptionRef.SubscriptionRef<A>,
  next: A,
  same: (current: A, next: A) => boolean,
) {
  return SubscriptionRef.updateSome(ref, (current) =>
    same(current, next) ? Option.none() : Option.some(next),
  );
}

const sameConnectionState = (current: SupervisorConnectionState, next: SupervisorConnectionState) =>
  (Object.keys(next) as Array<keyof SupervisorConnectionState>).every((key) =>
    Object.is(current[key], next[key]),
  );

const setLease = <A>(
  ref: SubscriptionRef.SubscriptionRef<Option.Option<A>>,
  next: Option.Option<A>,
) =>
  setIfChanged(
    ref,
    next,
    (current, value) => Option.getOrUndefined(current) === Option.getOrUndefined(value),
  );

type AttemptOutcome =
  | {
      readonly _tag: "Interrupted";
      readonly established: boolean;
      readonly stable: boolean;
      readonly resetRetry: boolean;
    }
  | {
      readonly _tag: "Failure";
      readonly established: boolean;
      readonly stable: boolean;
      readonly error: ConnectionAttemptError;
    };

type EstablishmentEvent =
  | {
      readonly _tag: "Completed";
      readonly exit: Exit.Exit<ConnectionDriver.EnvironmentConnectionLease, ConnectionAttemptError>;
    }
  | { readonly _tag: "Interrupted"; readonly resetRetry: boolean }
  | { readonly _tag: "TimedOut" };

export interface EnvironmentSupervisorOptions {
  readonly initiallyDesired?: boolean;
  readonly entryRef?: Ref.Ref<ConnectionCatalogEntry>;
  /** Route that connected last session; tried first on cold start. */
  readonly initialPreferredRouteId?: Option.Option<string>;
  readonly learnRoutes?: (
    input: {
      readonly activeRoute: ConnectionRoute;
      readonly sourceSession: RpcSession.RpcSession;
    } & ConnectionRouteAdvertisements,
  ) => Effect.Effect<
    Option.Option<ConnectionCatalogEntry>,
    ConnectionAttemptError | ConnectionPersistenceError
  >;
  /** Saves the name the connected server reports for itself, as it changes. */
  readonly followLabel?: (
    label: string,
  ) => Effect.Effect<Option.Option<ConnectionCatalogEntry>, ConnectionPersistenceError>;
  /** Records the active route id after connecting so future cold starts skip dead routes. */
  readonly rememberConnectedRoute?: (routeId: string) => Effect.Effect<void>;
}

export function retryDelayMs(failureCount: number, random: number): number {
  const ceiling = Math.min(RETRY_MAX_DELAY_MS, RETRY_BASE_DELAY_MS * 2 ** (failureCount + 1));
  return Math.round(ceiling / 2 + (ceiling / 2) * random);
}

interface LastRoute {
  readonly routeId: string;
  /** The saved order it connected under. */
  readonly order: ReadonlyArray<string>;
}

const routeOrder = (routes: ReadonlyArray<ConnectionRoute>) =>
  routes.map((route) => connectionRouteId(route.target));

/** Learned routes come and go; only the user changes how the routes in both lists rank. */
function reordered(previous: ReadonlyArray<string>, next: ReadonlyArray<string>) {
  const kept = next.filter((id) => previous.includes(id));
  return previous.filter((id) => next.includes(id)).some((id, index) => id !== kept[index]);
}

interface SilentRoute {
  readonly failures: number;
  readonly until: bigint;
}

function raceEndFor(plan: ProbePlan, start: bigint) {
  return plan.racesUntil === undefined
    ? undefined
    : start + Duration.toNanosUnsafe(plan.racesUntil);
}

function backOffSilentRoute(previous: SilentRoute | undefined, now: bigint): SilentRoute {
  const failures = (previous?.failures ?? 0) + 1;
  const delayMs = Math.min(
    SILENT_ROUTE_BACKOFF_MAX_MS,
    BETTER_ROUTE_CHECK_INTERVAL_MS * 2 ** failures,
  );
  return { failures, until: now + BigInt(delayMs) * 1_000_000n };
}

function annotateTarget(target: ConnectionTarget) {
  return Effect.annotateCurrentSpan({
    "environment.id": target.environmentId,
    "environment.label": target.label,
    "environment.target.kind": target._tag,
  });
}

function availableState(intent: SupervisorIntent, generation: number): SupervisorConnectionState {
  return {
    desired: false,
    network: intent.network,
    phase: "available",
    stage: null,
    attempt: 0,
    generation,
    lastFailure: null,
    retryAt: null,
    refusedRouteIds: NO_REFUSED_ROUTES,
  };
}

function offlineState(
  intent: SupervisorIntent,
  generation: number,
  attempt: number,
  lastFailure: ConnectionAttemptError | null,
): SupervisorConnectionState {
  return {
    desired: true,
    network: intent.network,
    phase: "offline",
    stage: null,
    attempt,
    generation,
    lastFailure,
    retryAt: null,
    refusedRouteIds: NO_REFUSED_ROUTES,
  };
}

function connectingState(
  intent: SupervisorIntent,
  generation: number,
  attempt: number,
  lastFailure: ConnectionAttemptError | null,
  stage: SupervisorConnectionState["stage"] = "preparing",
): SupervisorConnectionState {
  return {
    desired: true,
    network: intent.network,
    phase: "connecting",
    stage,
    attempt,
    generation,
    lastFailure,
    retryAt: null,
    refusedRouteIds: NO_REFUSED_ROUTES,
  };
}

function failureFromCause(
  target: ConnectionTarget,
  cause: Cause.Cause<ConnectionAttemptError>,
  established: boolean,
  stable: boolean,
) {
  return {
    _tag: "Failure",
    established,
    stable,
    error: cause.reasons.find(Cause.isFailReason)?.error ?? unexpectedFailure(target),
  } satisfies AttemptOutcome;
}

function unexpectedFailure(target: ConnectionTarget): ConnectionAttemptError {
  return new ConnectionTransientError({
    reason: "transport",
    ...translatableDetail(msg`${{ host: target.label }} connection failed unexpectedly.`),
  });
}

export class EnvironmentSupervisor extends Context.Service<
  EnvironmentSupervisor,
  {
    readonly target: ConnectionTarget;
    readonly state: SubscriptionRef.SubscriptionRef<SupervisorConnectionState>;
    readonly session: SubscriptionRef.SubscriptionRef<Option.Option<RpcSession.RpcSession>>;
    /** Socket that is synchronizing initial config; lets shell sync pipeline on open. */
    readonly openingSession?: SubscriptionRef.SubscriptionRef<Option.Option<RpcSession.RpcSession>>;
    readonly prepared: SubscriptionRef.SubscriptionRef<Option.Option<PreparedConnection>>;
    readonly connect: Effect.Effect<void>;
    readonly disconnect: Effect.Effect<void>;
    readonly retryNow: Effect.Effect<void>;
    /** Verifies the live session's HTTP origin and switches to a ready alternate route if it stopped answering. */
    readonly checkHttpOrigin?: Effect.Effect<void>;
    /**
     * Resolves once the supervisor is torn down (environment replaced or removed). `state` keeps
     * its last phase then, since publishing one would show the environment as switched off.
     */
    readonly closed?: Effect.Effect<void>;
  }
>()("@supaterm/client-runtime/connection/supervisor/EnvironmentSupervisor") {}

export const make = Effect.fn("EnvironmentSupervisor.make")(function* (
  entry: ConnectionCatalogEntry,
  options?: EnvironmentSupervisorOptions,
): Effect.fn.Return<
  EnvironmentSupervisor["Service"],
  never,
  | Connectivity.Connectivity
  | ConnectionDriver.ConnectionDriver
  | Scope.Scope
  | ConnectionWakeups.ConnectionWakeups
> {
  const target = entry.target;
  const setupTimeout = msg`${{ host: target.label }} did not respond during connection setup.`;
  yield* annotateTarget(target);

  const supervisorScope = yield* Scope.Scope;
  const connectivity = yield* Connectivity.Connectivity;
  const driver = yield* ConnectionDriver.ConnectionDriver;
  const gateway = Option.getOrUndefined(yield* Effect.serviceOption(RelayGateway));
  const wakeups = yield* ConnectionWakeups.ConnectionWakeups;
  // The primary environment served this client or runs beside it on loopback,
  // so the device reporting offline (often wrongly) never parks it. The report
  // still probes its live session, like any other network change.
  const targetNetwork = (network: NetworkStatus): NetworkStatus =>
    network === "offline" && target._tag === "PrimaryConnectionTarget" ? "unknown" : network;
  const initialIntent: SupervisorIntent = {
    desired: options?.initiallyDesired ?? false,
    network: targetNetwork(yield* connectivity.status),
    backgrounded: yield* wakeups.isBackgrounded ?? Effect.succeed(false),
  };
  const intent = yield* Ref.make(initialIntent);
  // Wall-clock time: a monotonic clock can pause while the OS suspends the app.
  const backgroundedAt = yield* Ref.make(
    initialIntent.backgrounded ? yield* Clock.currentTimeMillis : null,
  );
  const signals = yield* Queue.unbounded<SupervisorSignal>();
  // Set while a phone app is closed and no work in it needs this environment.
  let unusedSinceMs: number | null = null;
  let backgroundWorkChanged = false;
  const { appState } = wakeups;
  if (appState !== undefined) {
    const clock = yield* Clock.Clock;
    let closed = appState.current() === "background";
    const track = () => {
      const unused = closed && !isUsedInBackground(target.environmentId);
      unusedSinceMs = unused ? (unusedSinceMs ?? clock.currentTimeMillisUnsafe()) : null;
    };
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        track();
        const stopAppState = appState.onChange((current) => {
          closed = current === "background";
          track();
        });
        const stopUse = onBackgroundUseChange(() => {
          const wasUnused = unusedSinceMs !== null;
          track();
          // Work that begins in a closed app connects at once, and so does work that ends, since
          // a retry delay from before could last longer than the time that is left to connect.
          if (closed && wasUnused !== (unusedSinceMs !== null)) {
            backgroundWorkChanged = true;
            Queue.offerUnsafe(signals, { _tag: "ConnectRequested" });
          }
        });
        return () => {
          stopAppState();
          stopUse();
        };
      }),
      (stop) => Effect.sync(stop),
    );
  }
  const probesPaused = Ref.get(intent).pipe(
    Effect.map(
      ({ backgrounded }) => backgrounded && (appState === undefined || unusedSinceMs !== null),
    ),
  );
  const resetRetryState = yield* Ref.make(false);
  const pendingProbe = yield* Ref.make<"idle" | "checking" | "mobile-resume">("idle");
  const wakeRecoveryPending = yield* Ref.make(false);
  const state = yield* SubscriptionRef.make<SupervisorConnectionState>(
    !initialIntent.desired
      ? availableState(initialIntent, 0)
      : initialIntent.network === "offline"
        ? offlineState(initialIntent, 0, 0, null)
        : connectingState(initialIntent, 0, 1, null),
  );
  const session = yield* SubscriptionRef.make<Option.Option<RpcSession.RpcSession>>(Option.none());
  const openingSession = yield* SubscriptionRef.make<Option.Option<RpcSession.RpcSession>>(
    Option.none(),
  );
  const prepared = yield* SubscriptionRef.make<Option.Option<PreparedConnection>>(Option.none());
  const closed = yield* Deferred.make<void>();
  const activeHttpOriginChecks = yield* Ref.make<
    | { readonly checks: Queue.Queue<void>; readonly lastCheck: Ref.Ref<bigint | undefined> }
    | undefined
  >(undefined);
  const currentEntry = options?.entryRef ?? (yield* Ref.make(entry));
  const currentRoutes = Ref.get(currentEntry).pipe(Effect.map(connectionRoutes));
  const answeredRoute = yield* Ref.make(Option.none<ConnectionDriver.AnsweredRoute>());
  const isUsableRoute = (routeId: string) =>
    Ref.get(currentEntry).pipe(
      Effect.map((latest) =>
        usableRoutes(latest).some((route) => connectionRouteId(route.target) === routeId),
      ),
    );
  // The route that worked last connects first, so a LAN the device has left does not hold up
  // every reconnect. A better route that answers takes over beside the live session.
  const lastRoute = yield* Ref.make(
    Option.map(options?.initialPreferredRouteId ?? Option.none<string>(), (routeId): LastRoute => ({
      routeId,
      order: routeOrder(connectionRoutes(entry)),
    })),
  );
  const routeCooldowns = yield* Ref.make<ReadonlyMap<string, bigint>>(new Map());
  // Outlives sessions so a reconnect shows a refusal seen earlier; a route leaves once it connects.
  const refusedRoutes = yield* Ref.make(NO_REFUSED_ROUTES);
  // The generation ends an upgrade that started before a reset, and keeps a check from before
  // it from recording its stale failures.
  const silentRoutes = yield* SubscriptionRef.make({
    generation: 0,
    routes: new Map<string, SilentRoute>() as ReadonlyMap<string, SilentRoute>,
  });
  const forgetSilentRoutes = SubscriptionRef.update(silentRoutes, ({ generation }) => ({
    generation: generation + 1,
    routes: new Map(),
  }));
  // A route that fails while the device is offline or suspended says nothing about the route.
  const abandonRouteChecks = SubscriptionRef.update(silentRoutes, ({ generation, routes }) => ({
    generation: generation + 1,
    routes,
  }));

  const coolDownRoute = (routeId: string) =>
    Clock.monotonicTimeNanos.pipe(
      Effect.flatMap((now) =>
        Ref.update(routeCooldowns, (current) =>
          new Map(current).set(routeId, now + BigInt(BETTER_ROUTE_COOLDOWN_MS) * 1_000_000n),
        ),
      ),
    );

  const activeCooldownIds = Effect.gen(function* () {
    const cooldowns = yield* Ref.get(routeCooldowns);
    if (cooldowns.size === 0) return undefined;
    const now = yield* Clock.monotonicTimeNanos;
    const active = new Set<string>();
    for (const [id, until] of cooldowns) {
      if (until > now) active.add(id);
    }
    return active.size === 0 ? undefined : active;
  });

  const replacement = yield* makeReplacementSlot(driver.connect);

  const planFrom = Effect.fnUntraced(function* (lead: Option.Option<LastRoute>) {
    const latest = yield* Ref.get(currentEntry);
    const cooledDownRouteIds = yield* activeCooldownIds;
    const saved = { entry: latest, options: { cooledDownRouteIds } };
    if (Option.isNone(lead)) return saved;
    const { routeId, order } = lead.value;
    const routes = connectionRoutes(latest);
    const index = routes.findIndex((route) => connectionRouteId(route.target) === routeId);
    const better = routes.slice(0, index);
    if (
      index === -1 ||
      cooledDownRouteIds?.has(routeId) === true ||
      reordered(order, routeOrder(routes)) ||
      // Better-route checks never find an SSH route, so one saved above it stays first.
      better.some((route) => routeHttpBaseUrl(route) === null)
    ) {
      return saved;
    }
    return {
      entry:
        index === 0
          ? latest
          : entryWithRoutes(latest, [routes[index]!, ...better, ...routes.slice(index + 1)]),
      options: { cooledDownRouteIds, prioritizedRouteId: routeId },
    };
  });

  /** Opens a connection beside a session on probation, leading with the route it uses. */
  const startReplacement = Effect.fnUntraced(function* (lease: ConnectedLease) {
    const plan = yield* planFrom(
      Option.some({
        routeId: connectionRouteId(lease.prepared.target),
        order: routeOrder(yield* currentRoutes),
      }),
    );
    return yield* replacement.start(plan.entry, plan.options);
  });

  // Renames arrive as config snapshots on the live session, so they show without a reconnect.
  const followServerLabel = (
    follow: NonNullable<EnvironmentSupervisorOptions["followLabel"]>,
    lease: ConnectedLease,
  ) =>
    lease.session.configChanges.pipe(
      Stream.map((config) => config.environment.label),
      Stream.changes,
      Stream.runForEach((label) =>
        follow(label).pipe(
          // A failed save retries and never ends the stream, so later renames still apply.
          Effect.retry({ schedule: Schedule.exponential("1 second"), times: 3 }),
          Effect.flatMap((updated) =>
            Option.isNone(updated)
              ? Effect.void
              : isLiveLease(lease).pipe(
                  Effect.flatMap((live) =>
                    // Only the name changed; a route learned meanwhile stays in the latest entry.
                    live
                      ? Ref.update(currentEntry, (latest) => entryWithLabel(latest, label))
                      : Effect.void,
                  ),
                ),
          ),
          Effect.catch((error) =>
            Effect.logWarning("Could not save the environment's new name.", {
              ...safeErrorLogAttributes(error),
            }),
          ),
        ),
      ),
      Effect.ignoreCause({ log: true }),
    );

  const routeIndex = (lease: ConnectionDriver.EnvironmentConnectionLease) =>
    currentRoutes.pipe(
      Effect.map((routes) =>
        routes.findIndex(
          (route) => connectionRouteId(route.target) === connectionRouteId(lease.prepared.target),
        ),
      ),
    );

  const isLiveLease = (lease: ConnectedLease) =>
    SubscriptionRef.get(session).pipe(
      Effect.map((live) => Option.isSome(live) && live.value === lease.session),
    );

  /** Ends once `previous` is no longer the live session. */
  const sessionReplaced = (previous: RpcSession.RpcSession) =>
    SubscriptionRef.changes(session).pipe(
      Stream.filter((live) => Option.isNone(live) || live.value !== previous),
      Stream.runHead,
      Effect.asVoid,
    );

  const preflightRoute = (entry: ConnectionCatalogEntry, route: ConnectionRoute) =>
    driver.preflight(entry, route).pipe(Effect.map((result) => ({ route, result })));

  const recordRefusedRoutes = Effect.fnUntraced(function* (
    lease: ConnectedLease,
    results: ReadonlyArray<{ route: ConnectionRoute; result: ConnectionDriver.RoutePreflight }>,
  ) {
    const refused = results.flatMap(({ route, result }) =>
      result === "refused" ? [connectionRouteId(route.target)] : [],
    );
    if (refused.length === 0) return;
    const known = yield* Ref.updateAndGet(refusedRoutes, (current) =>
      mergeRefusedRoutes(current, refused, () => true),
    );
    yield* SubscriptionRef.updateSome(state, (current) =>
      current.phase === "connected" &&
      current.generation === lease.generation &&
      current.refusedRouteIds !== known
        ? Option.some({ ...current, refusedRouteIds: known })
        : Option.none(),
    );
  });

  /** Connects a better route beside the live session, which ends only once the route works. */
  const upgradeTo = Effect.fnUntraced(function* (
    lease: ConnectedLease,
    preflight: ConnectionDriver.PreparedRoute,
    checkGeneration: number,
    options?: { readonly replacesSilentOrigin: true },
  ) {
    const routeId = connectionRouteId(preflight.route.target);
    const entry = yield* Ref.get(currentEntry);
    // The driver dials the entry's address, which can be newer than the one that answered.
    const dialed = connectionRoutes(entry).find(
      (route) => connectionRouteId(route.target) === routeId,
    );
    const outcome = yield* replacement.upgrade(
      entry,
      { onlyRouteId: routeId, preflight },
      {
        current: Effect.zipWith(
          isLiveLease(lease),
          SubscriptionRef.get(silentRoutes),
          (live, { generation }) => live && generation === checkGeneration,
        ),
        gone: Effect.raceFirst(
          sessionReplaced(lease.session),
          SubscriptionRef.changes(silentRoutes).pipe(
            Stream.filter(({ generation }) => generation !== checkGeneration),
            Stream.runHead,
          ),
        ),
      },
    );
    if (outcome === "failed") yield* coolDownRoute(routeId);
    if (outcome !== "connected") return;
    yield* signal({
      _tag: "BetterRouteAvailable",
      routeId,
      address: dialed === undefined ? null : routeHttpBaseUrl(dialed),
      generation: lease.generation,
      ...options,
    });
  });

  /**
   * Preflights the routes ranked above the one in use and moves to the best
   * that connects. Routes without a cheap check (SSH) never
   * pass, so they are fallbacks, not destinations.
   */
  const checkBetterRoutes = Effect.fnUntraced(function* (lease: ConnectedLease) {
    if (yield* probesPaused) return;
    const latest = yield* Ref.get(currentEntry);
    const current = yield* routeIndex(lease);
    if (current <= 0) return;
    const now = yield* Clock.monotonicTimeNanos;
    const cooldowns = yield* Ref.get(routeCooldowns);
    const silent = yield* SubscriptionRef.get(silentRoutes);
    const better = connectionRoutes(latest)
      .slice(0, current)
      .filter((route) => {
        const id = connectionRouteId(route.target);
        return (cooldowns.get(id) ?? 0n) <= now && (silent.routes.get(id)?.until ?? 0n) <= now;
      });
    if (better.length === 0) return;
    const results = yield* Stream.fromIterable(better).pipe(
      Stream.mapEffect((route) => preflightRoute(latest, route), { concurrency: "unbounded" }),
      Stream.takeUntil(({ result }) => typeof result !== "string"),
      Stream.runCollect,
    );
    yield* SubscriptionRef.update(silentRoutes, (previous) => {
      if (previous.generation !== silent.generation) return previous;
      const routes = new Map(previous.routes);
      for (const { route, result } of results) {
        const id = connectionRouteId(route.target);
        if (typeof result !== "string") routes.delete(id);
        else routes.set(id, backOffSilentRoute(previous.routes.get(id), now));
      }
      return { generation: previous.generation, routes };
    });
    if (!(yield* isLiveLease(lease))) return;
    yield* recordRefusedRoutes(lease, results);
    const preflight = results.at(-1)?.result;
    if (preflight === undefined || typeof preflight === "string") return;
    yield* upgradeTo(lease, preflight, silent.generation);
  });

  /**
   * A live socket can outlast its HTTP origin, as when a renamed host's old DNS name stops
   * resolving. When the origin is silent, rereads the advertised routes and switches to the
   * first usable alternate that preflights, whatever its rank.
   */
  const checkHttpOriginForLease = Effect.fnUntraced(function* (lease: ConnectedLease) {
    if (!(yield* isLiveLease(lease))) return;
    const { generation: checkGeneration } = yield* SubscriptionRef.get(silentRoutes);
    if ((yield* driver.checkHost(lease.prepared)) !== "silent") return;
    if (!(yield* isLiveLease(lease))) return;

    if (
      lease.applyAdvertisedRoutes !== undefined &&
      typeof lease.session.client[WS_METHODS.serverGetConfig] === "function"
    ) {
      const refreshed = yield* lease.session.client[WS_METHODS.serverGetConfig]({}).pipe(
        Effect.timeoutOption(HTTP_ORIGIN_CONFIG_REFRESH_TIMEOUT),
        Effect.catchCause(() => Effect.succeedNone),
      );
      if (!(yield* isLiveLease(lease))) return;
      if (Option.isSome(refreshed)) {
        yield* lease.applyAdvertisedRoutes(advertisedConnectionRoutes(refreshed.value));
      }
    }

    const latest = yield* Ref.get(currentEntry);
    const activeId = connectionRouteId(lease.prepared.target);
    const checkNow = yield* Clock.monotonicTimeNanos;
    const cooldowns = yield* Ref.get(routeCooldowns);
    const alternates = usableRoutes(latest).filter((route) => {
      const id = connectionRouteId(route.target);
      return id !== activeId && (cooldowns.get(id) ?? 0n) <= checkNow;
    });
    if (alternates.length === 0) return;
    const results = yield* Effect.forEach(alternates, (route) => preflightRoute(latest, route), {
      concurrency: "unbounded",
    });
    if (!(yield* isLiveLease(lease))) return;
    yield* recordRefusedRoutes(lease, results);
    const pickReady = () =>
      Ref.get(currentEntry).pipe(
        Effect.map((entry) => {
          const usableIds = new Set(
            usableRoutes(entry).map((route) => connectionRouteId(route.target)),
          );
          for (const { result } of results) {
            if (typeof result !== "string" && usableIds.has(connectionRouteId(result.route.target)))
              return result;
          }
          return undefined;
        }),
      );
    if ((yield* pickReady()) === undefined) return;
    // Recheck after discovery and preflight so a transient DNS blip never closes a recovered origin.
    if ((yield* driver.checkHost(lease.prepared)) !== "silent") return;
    if (!(yield* isLiveLease(lease))) return;
    const preflight = yield* pickReady();
    if (preflight === undefined) return;
    yield* upgradeTo(lease, preflight, checkGeneration, { replacesSilentOrigin: true });
  });

  const retryHttpOriginCheck = (lease: ConnectedLease) =>
    isLiveLease(lease).pipe(
      Effect.flatMap((live) => (live ? Ref.get(activeHttpOriginChecks) : Effect.undefined)),
      Effect.flatMap((active) =>
        active === undefined
          ? Effect.void
          : Ref.set(active.lastCheck, undefined).pipe(
              Effect.andThen(Queue.offer(active.checks, undefined)),
              Effect.asVoid,
            ),
      ),
    );

  // Run one check at a time and retain at most one pending trigger.
  const betterRouteChecks = yield* Queue.dropping<ConnectedLease>(1);
  const shouldCheckBetterRoutes = (next: ConnectedLeaseSignal) =>
    (next._tag === "NetworkChanged" && next.network !== "offline") ||
    next._tag === "Wakeup" ||
    next._tag === "RetryRequested";

  const requestBetterRouteCheck = (lease: ConnectedLease) =>
    routeIndex(lease).pipe(
      Effect.flatMap((index) =>
        index > 0 ? Queue.offer(betterRouteChecks, lease).pipe(Effect.asVoid) : Effect.void,
      ),
    );

  const clearLease = Effect.all(
    [
      Ref.set(activeHttpOriginChecks, undefined),
      setLease(session, Option.none()),
      setLease(openingSession, Option.none()),
      setLease(prepared, Option.none()),
    ],
    { discard: true },
  );

  const rememberAnsweredRoute = Effect.fnUntraced(function* (
    lease: ConnectionDriver.EnvironmentConnectionLease,
  ) {
    const route = (yield* currentRoutes).find(
      (candidate) =>
        connectionRouteId(candidate.target) === connectionRouteId(lease.prepared.target),
    );
    if (route === undefined) return;
    const expiresAtNanos = (yield* Clock.monotonicTimeNanos) + ANSWERED_ROUTE_VALIDITY_NANOS;
    yield* Ref.set(answeredRoute, Option.some({ route, expiresAtNanos }));
  });

  // Thread lists compare `confirmedResumes` with the count they saw last, so every later state
  // keeps it.
  let confirmedResumes = 0;
  // These and `reportProgress` are untraced: they run per event inside the attempt's span, and
  // a traced call captures a stack each time.
  const setState = (next: SupervisorConnectionState) =>
    setIfChanged(
      state,
      confirmedResumes === 0 ? next : { ...next, confirmedResumes },
      sameConnectionState,
    );
  const confirmResume = Effect.suspend(() => {
    confirmedResumes += 1;
    return SubscriptionRef.update(state, (current) => ({ ...current, confirmedResumes }));
  });

  const holdOffline = (held: boolean) =>
    SubscriptionRef.updateSome(state, (current) =>
      current.phase === "connected" && (current.heldOffline === true) !== held
        ? Option.some({ ...current, heldOffline: held })
        : Option.none(),
    );
  const signal = (next: SupervisorSignal) => Queue.offer(signals, next).pipe(Effect.asVoid);

  const logUnexpectedFailure = (
    failed: "attempt" | "release" | "loop",
    cause: Cause.Cause<ConnectionAttemptError>,
  ) => {
    const died = cause.reasons.find(Cause.isDieReason);
    if (!died && cause.reasons.some(Cause.isFailReason)) return Effect.void;
    return Effect.logError(
      `Connection ${failed} failed with an unexpected ${died ? "defect" : "interruption"}.`,
    ).pipe(
      Effect.annotateLogs({
        "environment.id": target.environmentId,
        "environment.label": target.label,
        "cause.reason_count": cause.reasons.length,
        ...(died ? safeErrorLogAttributes(died.defect) : {}),
      }),
    );
  };

  const reportProgress = Effect.fnUntraced(function* (
    attempt: number,
    generation: number,
    lastFailure: ConnectionAttemptError | null,
    progress: ConnectionDriver.ConnectionDriverProgress,
  ) {
    if ("prepared" in progress) {
      yield* setLease(prepared, Option.some(progress.prepared));
      yield* setLease(
        openingSession,
        progress.stage === "synchronizing"
          ? Option.fromUndefinedOr(progress.session)
          : Option.none(),
      );
    } else {
      yield* setLease(openingSession, Option.none());
    }
    yield* setState(
      connectingState(yield* Ref.get(intent), generation, attempt, lastFailure, progress.stage),
    );
  });

  const stalledSshRouteIds = new Set<string>();
  const establishConnection = Effect.fn("environment.connection.attempt")(function* (
    attempt: number,
    generation: number,
    lastFailure: ConnectionAttemptError | null,
    setupProgress: Ref.Ref<ConnectionDriver.ConnectionDriverProgress | undefined>,
    synchronizedRoutes: Ref.Ref<number>,
    routeOpen: SubscriptionRef.SubscriptionRef<boolean>,
  ) {
    yield* Effect.annotateCurrentSpan({
      "connection.attempt": attempt,
      "connection.generation": generation,
    });
    // Only the first attempt after a session leads with its route; retries use the saved order.
    const plan = yield* planFrom(yield* Ref.getAndSet(lastRoute, Option.none()));
    const answered = Option.getOrUndefined(yield* Ref.getAndSet(answeredRoute, Option.none()));
    const onProgress = (progress: ConnectionDriver.ConnectionDriverProgress) =>
      "transportOpened" in progress
        ? SubscriptionRef.set(routeOpen, true)
        : SubscriptionRef.set(routeOpen, false).pipe(
            Effect.andThen(Ref.set(setupProgress, progress)),
            Effect.andThen(
              progress.stage === "synchronizing"
                ? Ref.update(synchronizedRoutes, (count) => count + 1)
                : Effect.void,
            ),
            Effect.andThen(reportProgress(attempt, generation, lastFailure, progress)),
          );
    return yield* Effect.gen(function* () {
      const adopted = yield* replacement.adopt(onProgress);
      if (adopted !== undefined) {
        yield* Effect.annotateCurrentSpan("connection.replacement", "adopted");
        return adopted;
      }
      return yield* driver.connect(plan.entry, onProgress, {
        ...plan.options,
        answered,
        stalledSshRouteIds,
      });
    }).pipe(
      Effect.onExit(
        Effect.fnUntraced(function* (exit) {
          if (Exit.isSuccess(exit)) {
            const leaseTarget = exit.value.prepared.target;
            const route = (yield* currentRoutes).find(
              (candidate) => connectionRouteId(candidate.target) === connectionRouteId(leaseTarget),
            );
            return yield* Effect.annotateCurrentSpan({
              "connection.outcome": "connected",
              "connection.route": connectionRouteKind(
                route ?? { target: leaseTarget, profile: Option.none() },
              ),
            });
          }
          if (Cause.hasInterruptsOnly(exit.cause)) {
            return yield* Effect.annotateCurrentSpan("connection.outcome", "interrupted");
          }
          const failure = exit.cause.reasons.find(Cause.isFailReason)?.error;
          yield* Effect.annotateCurrentSpan({
            "connection.outcome": "failed",
            "connection.failure.tag": failure?._tag ?? "defect",
            "connection.failure.reason": failure?.reason ?? "defect",
          });
        }),
      ),
    );
  });

  let wokeDuringSetup = false;
  const waitForEstablishmentInterrupt = Effect.fnUntraced(function* (ignoreOffline: boolean) {
    // A primary attempt keeps running through an offline report, so the
    // network returning restarts it in case it stalled meanwhile.
    let deviceOffline = (yield* connectivity.status) === "offline";
    for (;;) {
      const next = yield* Queue.take(signals);
      switch (next._tag) {
        case "DisconnectRequested":
          return false;
        case "RetryRequested":
          // Once the loop has taken this retry's flag, the running attempt is
          // the one the retry asked for.
          if (yield* Ref.get(resetRetryState)) {
            return false;
          }
          break;
        case "NetworkChanged":
          if (target._tag !== "PrimaryConnectionTarget") {
            if (next.network === "offline" && !ignoreOffline) {
              return false;
            }
          } else if (next.network === "offline") {
            deviceOffline = true;
          } else if (deviceOffline) {
            return true;
          }
          break;
        case "ConnectRequested":
        case "BetterRouteAvailable":
          break;
        case "Wakeup":
          if (next.reason === "application-background") {
            if (appState === undefined) return false;
            continue;
          }
          // The attempt this restarts may have taken the wake's recovery already.
          if (next.reason === "system-resumed") yield* Ref.set(wakeRecoveryPending, true);
          if (
            next.reason === "application-resumed" ||
            next.reason === "network-changed" ||
            next.reason === "system-resumed"
          ) {
            return true;
          }
          wokeDuringSetup = true;
          break;
      }
    }
  });

  // Set while a connected replacement waits to take over, so this session stays the one on screen
  // until the next attempt publishes its successor.
  let handingOver: RpcSession.RpcSession | undefined;
  const connectedLeaseEnd = Effect.fnUntraced(function* (
    next: ConnectedLeaseSignal,
    lease: ConnectedLease,
  ) {
    // A lease that ends on request drops its replacement, which would carry its credential.
    if (next._tag === "DisconnectRequested") {
      yield* replacement.discard;
      return "end" as const;
    }
    if (next._tag === "BetterRouteAvailable") {
      if (next.generation !== lease.generation || !(yield* replacement.held).upgrade) {
        return undefined;
      }
      const latest = yield* Ref.get(currentEntry);
      const order = routeOrder(connectionRoutes(latest));
      // The routes can change while the better one connects.
      const route = usableRoutes(latest).find(
        (candidate) => connectionRouteId(candidate.target) === next.routeId,
      );
      const wanted =
        !(yield* probesPaused) &&
        route !== undefined &&
        // A silent origin leaves nothing to protect, so an address that just answered still wins.
        (next.replacesSilentOrigin === true ||
          (routeHttpBaseUrl(route) === next.address &&
            order.indexOf(next.routeId) < order.indexOf(connectionRouteId(lease.prepared.target))));
      if (!wanted) {
        yield* replacement.discard;
        return undefined;
      }
      handingOver = lease.session;
      return "reset" as const;
    }
    return undefined;
  });

  const leaseRoute = (lease: ConnectionDriver.EnvironmentConnectionLease) =>
    currentRoutes.pipe(
      Effect.map((routes) =>
        routes.find(
          (candidate) =>
            connectionRouteId(candidate.target) === connectionRouteId(lease.prepared.target),
        ),
      ),
    );

  const isLongResume = (signal: ConnectedLeaseSignal) =>
    signal._tag === "Wakeup" && signal.afterLongBackground === true;

  const entersNetwork = (signal: ConnectedLeaseSignal) =>
    signal._tag === "NetworkChanged"
      ? signal.wasOffline
      : signal._tag === "Wakeup" && signal.reason === "network-changed";

  const answersQuickly = (routeKind: ConnectionRouteKind | undefined) =>
    routeKind === "loopback" || routeKind === "lan";

  // Relay sockets close when iOS suspends the tunnel, and an SSH tunnel costs
  // too much to open on speculation, so only direct routes race a replacement at once.
  const racesReplacementAtOnce = (routeKind: ConnectionRouteKind | undefined) =>
    routeKind === "lan" || routeKind === "tailnet" || routeKind === "vpn" || routeKind === "public";

  // Only loopback and LAN answer within 3 seconds reliably. A tailnet
  // over DERP, a VPN, or the relay can spike past it on a live socket.
  const networkChangePlan = (routeKind: ConnectionRouteKind | undefined): ProbePlan => {
    if (routeKind === "relay") return RELAY_RECOVERY_PROBE;
    return answersQuickly(routeKind) ? QUICK_PROBE : STANDARD_PROBE;
  };
  const probePlanFor = (
    next: ConnectedLeaseSignal,
    routeKind: ConnectionRouteKind | undefined,
  ): ProbePlan | undefined => {
    switch (next._tag) {
      case "RetryRequested":
        return QUICK_PROBE;
      case "NetworkChanged":
        return next.network === "offline" ? QUICK_PROBE : undefined;
      case "Wakeup":
        // A busy host can answer HTTP before a queued web or desktop foreground probe.
        if (next.reason === "application-active") return SOCKET_ONLY_PROBE;
        // After a long suspension the data on screen is stale, so a slow
        // answer starts a reconnect as quickly as a missing one.
        // A socket from before a sleep is suspect in the same way.
        if (next.afterLongBackground === true) {
          return routeKind === "relay" ? RELAY_RECOVERY_PROBE : QUICK_PROBE;
        }
        if (next.reason === "system-resumed") return QUICK_PROBE;
        if (next.reason !== "application-resumed" && next.reason !== "network-changed") {
          return undefined;
        }
        return networkChangePlan(routeKind);
      case "RequestUnanswered":
        // Encrypted Relay carries HTTP and WebSocket replies on separate streams, even over
        // direct Wi-Fi.
        return routeKind === "relay" ? SOCKET_ONLY_PROBE : STANDARD_PROBE;
      case "ConnectRequested":
      case "DisconnectRequested":
      case "BetterRouteAvailable":
        return undefined;
    }
  };

  const probeTrigger = (signal: ConnectedLeaseSignal) => {
    if (signal._tag === "NetworkChanged") return "offline";
    if (signal._tag !== "Wakeup") return signal._tag;
    if (signal.reason !== "application-resumed") return signal.reason;
    return signal.afterLongBackground ? "long-resume" : "short-resume";
  };

  const isForegroundProbe = (next: ConnectedLeaseSignal) =>
    next._tag === "Wakeup" && next.reason === "application-active";

  // Ends "silent" when the host answers a fresh request while the socket
  // delivers nothing, as when iOS kills a suspended socket without a close
  // event, and "alive" once the socket delivers a frame. A slow or
  // unreachable host never ends it.
  const awaitSilentSocket = Effect.fn("EnvironmentSupervisor.awaitSilentSocket")(function* (
    lease: ConnectionDriver.EnvironmentConnectionLease,
    routeKind: ConnectionRouteKind | undefined,
    longResume: boolean,
    framesAtStall?: number,
  ) {
    const startedAt = yield* Clock.monotonicTimeNanos;
    yield* Effect.sleep(SILENT_SOCKET_CHECK_AFTER);
    // A resume can drain stale frames. An unanswered request can count every frame since it stalled.
    const framesBefore = yield* lease.session.inboundFrames;
    if (framesAtStall !== undefined && framesBefore !== framesAtStall) return "alive" as const;
    const socketSilent = lease.session.inboundFrames.pipe(
      Effect.map((frames) => frames === framesBefore),
    );
    // The session only counts frames, so a host check slower than the probe
    // deadline would otherwise hide a frame until after the socket is replaced.
    const frameArrives = Effect.sleep(FRAME_CHECK_EVERY).pipe(
      Effect.andThen(socketSilent),
      Effect.repeat({ while: (silent) => silent }),
      Effect.as("alive" as const),
    );
    const hostAnswersWhileSilent = Effect.gen(function* () {
      // A radio still waking up or a stale pooled connection can fail one check.
      let checkedAt = yield* Clock.monotonicTimeNanos;
      for (;;) {
        lease.session.diagnose?.({ type: "host-check" });
        const result = yield* driver.checkHost(lease.prepared);
        lease.session.diagnose?.({ type: "host-result", result });
        if (result === "answered") break;
        yield* Effect.sleep(SILENT_SOCKET_RECHECK_EVERY);
        checkedAt = yield* Clock.monotonicTimeNanos;
      }
      if (!answersQuickly(routeKind) && !longResume) {
        const answeredAt = yield* Clock.monotonicTimeNanos;
        const scaled =
          REMOTE_SILENT_SOCKET_MIN_NANOS +
          REMOTE_SILENT_SOCKET_HOST_CHECKS * (answeredAt - checkedAt);
        const silentAfter =
          scaled < REMOTE_SILENT_SOCKET_MAX_NANOS ? scaled : REMOTE_SILENT_SOCKET_MAX_NANOS;
        const remaining = silentAfter - (answeredAt - startedAt);
        if (remaining > 0n) yield* Effect.sleep(Duration.nanos(remaining));
      }
      return (yield* socketSilent) ? ("silent" as const) : ("alive" as const);
    });
    return yield* Effect.race(hostAnswersWhileSilent, frameArrives);
  });

  const monitorConnectedLease = Effect.fnUntraced(function* (lease: ConnectedLease) {
    // A probe answers an explicit retry here, so the retry must not also reset
    // the backoff of a later, unrelated failure.
    const takeSignal = Queue.take(signals).pipe(
      Effect.tap((next) =>
        next._tag === "RetryRequested" ? Ref.set(resetRetryState, false) : Effect.void,
      ),
    );
    yield* Stream.tick(Duration.millis(BETTER_ROUTE_CHECK_INTERVAL_MS)).pipe(
      Stream.drop(1),
      Stream.runForEach(() => requestBetterRouteCheck(lease)),
      Effect.forkScoped,
    );
    const route = yield* leaseRoute(lease);
    const routeKind = route && connectionRouteKind(route);
    const relay = route && lease.session.diagnose && relayRouteIdentity(route);
    const via = () => (relay ? gateway?.path(relay)?.via : undefined);
    // Ends once a request sent before one check still has no frame after the
    // next, so an idle socket is never checked.
    const requestUnanswered = Effect.gen(function* () {
      let awaitingAtFrames: number | undefined;
      for (;;) {
        let delay = UNANSWERED_REQUEST_CHECK_NANOS;
        if (awaitingAtFrames === undefined && lease.session.awaitRequest !== undefined) {
          const parkedAt = yield* Clock.monotonicTimeNanos;
          yield* lease.session.awaitRequest;
          delay -= ((yield* Clock.monotonicTimeNanos) - parkedAt) % UNANSWERED_REQUEST_CHECK_NANOS;
        }
        yield* Effect.sleep(Duration.nanos(delay));
        const frames = yield* lease.session.inboundFrames;
        if (awaitingAtFrames === frames) {
          return { _tag: "RequestUnanswered", frames } as const;
        }
        awaitingAtFrames = (yield* lease.session.awaitingReply) ? frames : undefined;
      }
    });
    for (;;) {
      const next: ConnectedLeaseSignal = yield* Effect.raceFirst(takeSignal, requestUnanswered);
      const end = yield* connectedLeaseEnd(next, lease);
      if (end !== undefined) {
        return end === "reset";
      }
      if (yield* probesPaused) continue;
      if (shouldCheckBetterRoutes(next)) yield* requestBetterRouteCheck(lease);
      const plan = probePlanFor(next, routeKind);
      if (plan === undefined) {
        continue;
      }
      yield* Ref.set(
        pendingProbe,
        next._tag === "Wakeup" && next.reason === "application-resumed"
          ? "mobile-resume"
          : "checking",
      );
      // A probe for an older signal can answer after the wake armed recovery.
      if (next._tag === "Wakeup" && next.reason === "system-resumed")
        yield* Ref.set(wakeRecoveryPending, true);
      const diagnose = lease.session.diagnose;
      const startProbe = () =>
        diagnose?.({
          type: "probe",
          trigger: probeTrigger(next),
          route: via(),
          generation: lease.generation,
          routeKind,
          budgetMs: Duration.toMillis(plan.timeout),
          checksHost: plan.checksHost,
        });
      startProbe();
      // Scoped to the attempt, so a monitor that ends the attempt does not wait
      // the second a dead socket takes to acknowledge the probe's interrupt.
      let probe = yield* Effect.forkScoped(lease.session.probe);
      // A busy server can miss one foreground probe while the socket is still
      // healthy, so the first miss asks again and only the follow-up's miss
      // replaces the session.
      let toleratesMiss = isForegroundProbe(next);
      let replacementFiber =
        next._tag === "Wakeup" &&
        next.afterLongBackground === true &&
        racesReplacementAtOnce(routeKind)
          ? yield* startReplacement(lease)
          : undefined;
      const cancelLosingReplacement = Effect.gen(function* () {
        if (replacementFiber === undefined) return;
        const losing = replacementFiber;
        replacementFiber = undefined;
        yield* replacement
          .discardStarted(losing)
          .pipe(Effect.forkScoped({ startImmediately: true, uninterruptible: true }));
      }).pipe(Effect.uninterruptible);
      // Counts the replacements that failed on the network the device just entered.
      let failedRedials: number | undefined;
      let redialAt: bigint | undefined;
      const redial = Effect.gen(function* () {
        redialAt = undefined;
        replacementFiber = yield* startReplacement(lease);
      });
      // A direct socket most likely went with its network, so its answer is not worth a wait. Nor
      // is a replacement that was dialed on the old one.
      const redialOnNewNetwork = Effect.fnUntraced(function* (signal: ConnectedLeaseSignal) {
        if (!entersNetwork(signal) || !racesReplacementAtOnce(routeKind)) return;
        failedRedials = 0;
        yield* cancelLosingReplacement;
        yield* redial;
      });
      yield* redialOnNewNetwork(next);
      let silentSocket: Fiber.Fiber<"silent" | "alive"> | undefined;
      // A signal during a running check, such as a network change that kills
      // the socket, needs a fresh check only if the running one sees a frame.
      let recheck = false;
      let longResume = isLongResume(next);
      const startSilentSocketCheck = Effect.fnUntraced(function* (framesAtStall?: number) {
        silentSocket = yield* Effect.forkChild(
          awaitSilentSocket(lease, routeKind, longResume, framesAtStall),
        );
        recheck = false;
      });
      if (plan.checksHost)
        yield* startSilentSocketCheck(next._tag === "RequestUnanswered" ? next.frames : undefined);
      const stopSilentSocketCheck = Effect.suspend(() =>
        silentSocket ? Fiber.interrupt(silentSocket) : Effect.void,
      );
      const stopProbe = Effect.suspend(() => Fiber.interrupt(probe)).pipe(
        Effect.andThen(stopSilentSocketCheck),
      );
      let longResumeStartedAt = yield* Clock.monotonicTimeNanos;
      // Only the end of an outage moves it, so signals and failed replacements cannot extend it.
      let raceEnd = raceEndFor(plan, longResumeStartedAt);
      let deadline = longResumeStartedAt + Duration.toNanosUnsafe(plan.timeout);
      for (;;) {
        const now = yield* Clock.monotonicTimeNanos;
        const remaining = deadline - now;
        // A socket cannot answer while the device reports offline, so the probe waits it out.
        const parked = (yield* Ref.get(intent)).network === "offline";
        yield* holdOffline(parked);
        const probeEvent = yield* Effect.raceAllFirst([
          Fiber.await(probe).pipe(
            Effect.map((exit) => ({ _tag: "ProbeCompleted" as const, exit })),
          ),
          takeSignal.pipe(Effect.map((signal) => ({ _tag: "Signal" as const, signal }))),
          (parked
            ? Effect.never
            : Effect.sleep(Duration.nanos(remaining > 0n ? remaining : 0n))
          ).pipe(Effect.as({ _tag: "TimedOut" as const })),
          (silentSocket ? Fiber.join(silentSocket) : Effect.never).pipe(
            Effect.map((check) =>
              check === "silent"
                ? { _tag: "SocketSilent" as const }
                : { _tag: "SocketAlive" as const },
            ),
          ),
          (replacementFiber ? Fiber.await(replacementFiber) : Effect.never).pipe(
            Effect.map((exit) => ({ _tag: "ReplacementSettled" as const, exit })),
          ),
          (redialAt === undefined || parked
            ? Effect.never
            : Effect.sleep(Duration.nanos(redialAt > now ? redialAt - now : 0n))
          ).pipe(Effect.as({ _tag: "RedialDue" as const })),
        ]);
        if (probeEvent._tag === "RedialDue") {
          yield* redial;
          continue;
        }
        if (probeEvent._tag === "ReplacementSettled") {
          if (Exit.isSuccess(probeEvent.exit)) {
            diagnose?.({ type: "finished", outcome: "replaced" });
            yield* stopSilentSocketCheck;
            handingOver = lease.session;
            return true;
          }
          if (replacementFiber) yield* replacement.discardStarted(replacementFiber);
          replacementFiber = undefined;
          const failure = probeEvent.exit.cause.reasons.find(Cause.isFailReason)?.error;
          if (failedRedials !== undefined && failure?._tag === "ConnectionTransientError") {
            const delay = REDIAL_RETRY_NANOS * 2n ** BigInt(failedRedials++);
            redialAt = (yield* Clock.monotonicTimeNanos) + delay;
          }
          if (raceEnd !== undefined) {
            const retryAt = (yield* Clock.monotonicTimeNanos) + REPLACEMENT_RETRY_NANOS;
            if (retryAt < deadline) deadline = retryAt;
          }
          continue;
        }
        if (probeEvent._tag === "SocketAlive") {
          silentSocket = undefined;
          failedRedials = redialAt = undefined;
          yield* cancelLosingReplacement;
          // A frame shows the socket still works, so its probe gets the usual resume time.
          if (longResume) {
            const aliveDeadline = longResumeStartedAt + Duration.toNanosUnsafe(QUICK_PROBE.timeout);
            if (aliveDeadline > deadline) deadline = aliveDeadline;
          }
          if (recheck) yield* startSilentSocketCheck();
          continue;
        }
        if (probeEvent._tag === "SocketSilent") {
          diagnose?.({ type: "finished", outcome: "silent" });
          // The host is reachable, so replace the socket at once, even while
          // the network reports offline.
          yield* stopSilentSocketCheck;
          yield* rememberAnsweredRoute(lease);
          return true;
        }
        if (probeEvent._tag === "TimedOut") {
          if (raceEnd !== undefined && deadline < raceEnd && replacementFiber === undefined) {
            deadline = raceEnd;
            replacementFiber = yield* startReplacement(lease);
            continue;
          }
          diagnose?.({ type: "finished", outcome: "timeout" });
          if (toleratesMiss) {
            toleratesMiss = false;
            yield* Fiber.interrupt(probe);
            startProbe();
            probe = yield* Effect.forkScoped(lease.session.probe);
            deadline = (yield* Clock.monotonicTimeNanos) + Duration.toNanosUnsafe(plan.timeout);
            continue;
          }
          yield* stopSilentSocketCheck;
          return yield* new ConnectionTransientError({
            reason: "timeout",
            ...translatableDetail(
              msg`${{ host: target.label }} did not respond to a connection health check.`,
            ),
          });
        }
        if (probeEvent._tag === "ProbeCompleted") {
          diagnose?.({
            type: "finished",
            outcome: Exit.isSuccess(probeEvent.exit) ? "answered" : "failed",
          });
          if (silentSocket) yield* Fiber.interrupt(silentSocket);
          if (Exit.isSuccess(probeEvent.exit)) {
            const resumeProbe = (yield* Ref.getAndSet(pendingProbe, "idle")) === "mobile-resume";
            yield* Ref.set(wakeRecoveryPending, false);
            yield* cancelLosingReplacement;
            if (resumeProbe) yield* confirmResume;
          }
          yield* probeEvent.exit;
          break;
        }
        const endDuringProbe = yield* connectedLeaseEnd(probeEvent.signal, lease);
        if (endDuringProbe !== undefined) {
          diagnose?.({ type: "finished", outcome: "interrupted" });
          yield* stopSilentSocketCheck;
          return endDuringProbe === "reset";
        }
        if (yield* probesPaused) {
          diagnose?.({ type: "finished", outcome: "background" });
          yield* stopProbe;
          yield* Ref.set(pendingProbe, "idle");
          yield* replacement.discard;
          break;
        }
        if (
          probeEvent.signal._tag === "Wakeup" &&
          probeEvent.signal.reason === "application-resumed"
        )
          yield* Ref.set(pendingProbe, "mobile-resume");
        if (shouldCheckBetterRoutes(probeEvent.signal)) yield* requestBetterRouteCheck(lease);
        if (probeEvent.signal._tag === "NetworkChanged" && probeEvent.signal.wasOffline) {
          const now = yield* Clock.monotonicTimeNanos;
          const back = networkChangePlan(routeKind);
          deadline = now + Duration.toNanosUnsafe(back.timeout);
          raceEnd = raceEndFor(back, now);
          // A replacement dialed before the outage may hang on the network that is gone.
          if (raceEnd !== undefined) yield* cancelLosingReplacement;
          // A host check from before the outage has spent its silence allowance offline.
          yield* stopSilentSocketCheck;
          silentSocket = undefined;
          if (back.checksHost) yield* startSilentSocketCheck();
        }
        yield* redialOnNewNetwork(probeEvent.signal);
        const signalPlan = probePlanFor(probeEvent.signal, routeKind);
        if (signalPlan !== undefined) {
          // A retry or network signal wants a definite answer, even when its
          // own deadline lands after the foreground one.
          if (!isForegroundProbe(probeEvent.signal)) toleratesMiss = false;
          const now = yield* Clock.monotonicTimeNanos;
          if (isLongResume(probeEvent.signal) && !longResume) {
            longResume = true;
            longResumeStartedAt = now;
          }
          if (signalPlan.checksHost) {
            if (silentSocket === undefined) yield* startSilentSocketCheck();
            else recheck = true;
          }
          const signalDeadline = now + Duration.toNanosUnsafe(signalPlan.timeout);
          // A race already under way keeps its deadline, or the signal would cut it to 3 seconds.
          if (signalPlan.racesUntil === undefined || replacementFiber === undefined) {
            if (signalDeadline < deadline) deadline = signalDeadline;
            raceEnd ??= raceEndFor(signalPlan, now);
          }
          diagnose?.({
            type: "escalation",
            trigger: probeTrigger(probeEvent.signal),
            route: via(),
            generation: lease.generation,
            routeKind,
            budgetMs: Math.max(0, Number(deadline - now) / 1_000_000),
            checksHost: signalPlan.checksHost,
          });
        }
      }
      yield* holdOffline(false);
    }
  });

  const makeRouteLearner = Effect.fnUntraced(function* (
    learn: NonNullable<EnvironmentSupervisorOptions["learnRoutes"]>,
    lease: ConnectedLease,
  ) {
    const scope = yield* Scope.Scope;
    const lock = yield* Semaphore.make(1);
    let handled: ConnectionRouteAdvertisements | undefined;
    let pendingRetry:
      | {
          cancel: Deferred.Deferred<void>;
          fiber: Fiber.Fiber<void>;
          requestUpgrade: boolean;
          requestHttpOriginCheck: boolean;
        }
      | undefined;
    const save = Effect.fnUntraced(function* (
      advertised: ConnectionRouteAdvertisements,
      requestUpgrade: boolean,
    ) {
      const activeId = connectionRouteId(lease.prepared.target);
      const previousEntry = yield* Ref.get(currentEntry);
      const activeRoute = connectionRoutes(previousEntry).find(
        (route) => connectionRouteId(route.target) === activeId,
      );
      if (activeRoute === undefined) return true;
      const updated = yield* learn({
        ...advertised,
        activeRoute,
        sourceSession: lease.session,
      }).pipe(Effect.orElseSucceed(() => undefined));
      handled = updated === undefined ? undefined : advertised;
      if (updated === undefined) return false;
      if (Option.isNone(updated) || !(yield* isLiveLease(lease))) return true;
      yield* Ref.update(currentEntry, (latest) =>
        latest === previousEntry ? updated.value : latest,
      );
      if (requestUpgrade) yield* requestBetterRouteCheck(lease);
      return true;
    });
    const apply = Effect.fnUntraced(function* (
      advertised: ConnectionRouteAdvertisements,
      options: {
        readonly requestUpgrade: boolean;
        readonly requestHttpOriginCheck: boolean;
      },
    ) {
      let retryRequestUpgrade = options.requestUpgrade;
      let pendingHttpOriginCheck = false;
      if (pendingRetry !== undefined) {
        retryRequestUpgrade = retryRequestUpgrade || pendingRetry.requestUpgrade;
        pendingHttpOriginCheck = pendingRetry.requestHttpOriginCheck;
        // Cancel the delay, or wait for an in-flight save without adopting its interruption.
        yield* Deferred.succeed(pendingRetry.cancel, undefined);
        yield* Fiber.await(pendingRetry.fiber);
        pendingRetry = undefined;
      }
      if (!(yield* isLiveLease(lease))) return;
      if (
        (handled !== undefined && Equal.equals(handled, advertised)) ||
        (yield* save(advertised, retryRequestUpgrade))
      ) {
        if (pendingHttpOriginCheck && !options.requestHttpOriginCheck) {
          yield* retryHttpOriginCheck(lease);
        }
        return;
      }
      const retryRequestHttpOriginCheck = options.requestHttpOriginCheck || pendingHttpOriginCheck;
      const cancel = yield* Deferred.make<void>();
      const fiber = yield* Effect.gen(function* () {
        let delay = LEARNED_ROUTE_SAVE_RETRY_DELAY_MS;
        while (true) {
          const canceled = yield* Deferred.await(cancel).pipe(Effect.timeoutOption(delay));
          if (Option.isSome(canceled)) return;
          if (yield* save(advertised, retryRequestUpgrade)) {
            if (retryRequestHttpOriginCheck) {
              yield* retryHttpOriginCheck(lease);
            }
            return;
          }
          delay = Math.min(delay * 2, RETRY_MAX_DELAY_MS);
        }
      }).pipe(Effect.forkIn(scope));
      pendingRetry = {
        cancel,
        fiber,
        requestUpgrade: retryRequestUpgrade,
        requestHttpOriginCheck: retryRequestHttpOriginCheck,
      };
    }, lock.withPermits(1));
    const subscribe = lease.session.configChanges.pipe(
      Stream.map(advertisedConnectionRoutes),
      Stream.runForEach((advertised) =>
        apply(advertised, { requestUpgrade: true, requestHttpOriginCheck: false }),
      ),
    );
    return {
      subscribe,
      applyNow: (advertised: ConnectionRouteAdvertisements) =>
        apply(advertised, { requestUpgrade: false, requestHttpOriginCheck: true }),
    };
  });

  // An open socket pauses the clock; a route that fails after opening gives
  // the next route its own time to open.
  const awaitWakeRecoveryStall = Effect.fnUntraced(function* (
    routeOpen: SubscriptionRef.SubscriptionRef<boolean>,
  ) {
    const awaitRouteOpen = (open: boolean) =>
      SubscriptionRef.changes(routeOpen).pipe(
        Stream.filter((value) => value === open),
        Stream.runHead,
      );
    while (
      Option.isSome(
        yield* awaitRouteOpen(true).pipe(Effect.timeoutOption(WAKE_RECOVERY_OPEN_TIMEOUT)),
      )
    ) {
      yield* awaitRouteOpen(false);
    }
    yield* Effect.logInfo("Connection after a wake did not open; retrying it once.").pipe(
      Effect.annotateLogs({
        "environment.id": target.environmentId,
        "environment.label": target.label,
      }),
    );
    return { _tag: "Interrupted", resetRetry: true } as const satisfies EstablishmentEvent;
  });

  // Advanced as a session goes live and kept across loop restarts, so no two sessions share one.
  let generation = 0;
  const endLease = Effect.suspend(() =>
    handingOver === undefined ? clearLease : Ref.set(activeHttpOriginChecks, undefined),
  );
  const runAttempt = Effect.fnUntraced(function* (
    attempt: number,
    nextGeneration: number,
    lastFailure: ConnectionAttemptError | null,
    ignoreOffline: boolean,
  ) {
    const ledWithLastRoute = Option.isSome(yield* Ref.get(lastRoute));
    const { connected: takingOver, upgrade: upgraded } = yield* replacement.held;
    const routes = connectionRoutes(yield* Ref.get(currentEntry));
    if (!takingOver) yield* clearLease;
    const setupProgress = yield* Ref.make<ConnectionDriver.ConnectionDriverProgress | undefined>(
      undefined,
    );
    const synchronizedRoutes = yield* Ref.make(0);
    const routeOpen = yield* SubscriptionRef.make(false);
    const wakeRecovery = yield* Ref.getAndSet(wakeRecoveryPending, false);
    const establishing = Effect.exit(
      establishConnection(
        attempt,
        nextGeneration,
        lastFailure,
        setupProgress,
        synchronizedRoutes,
        routeOpen,
      ),
    ).pipe(
      Effect.map((exit): EstablishmentEvent => ({
        _tag: "Completed",
        exit,
      })),
    );
    const racingEstablishment = Effect.raceAllFirst([
      establishing,
      waitForEstablishmentInterrupt(ignoreOffline).pipe(
        Effect.map((resetRetry): EstablishmentEvent => ({
          _tag: "Interrupted",
          resetRetry,
        })),
      ),
      // Every route gets a full setup timeout, after the driver has waited
      // for routes that were slow to answer their check. Each route that
      // reaches synchronizing adds its own snapshot budget, so a route that
      // fails late does not eat the next route's time.
      Effect.gen(function* () {
        const setup = Duration.toNanosUnsafe(
          Duration.sum(
            Duration.times(
              Duration.fromInputUnsafe(CONNECTION_ESTABLISHMENT_TIMEOUT),
              routes.length,
            ),
            Duration.millis(routes.length > 1 ? ConnectionDriver.LATE_ROUTE_CHECK_TIMEOUT_MS : 0),
          ),
        );
        // The desktop bounds SSH preparation, which may download a server
        // release, so for SSH-only entries the clock stops while preparing.
        const pausesWhilePreparing = routes.every((route) => connectionRouteKind(route) === "ssh");
        const preparing = (expected: boolean) =>
          SubscriptionRef.changes(state).pipe(
            Stream.filter((current) => (current.stage === "preparing") === expected),
            Stream.runHead,
          );
        let spent = 0n;
        while (true) {
          if (pausesWhilePreparing) yield* preparing(false);
          const synchronized = BigInt(yield* Ref.get(synchronizedRoutes));
          const remaining =
            setup + synchronized * Duration.toNanosUnsafe(synchronizationTimeout) - spent;
          if (remaining <= 0n) {
            return { _tag: "TimedOut" } as const satisfies EstablishmentEvent;
          }
          const resumedAt = yield* Clock.monotonicTimeNanos;
          const sleep = Effect.sleep(Duration.nanos(remaining));
          yield* pausesWhilePreparing ? Effect.raceFirst(sleep, preparing(true)) : sleep;
          spent += (yield* Clock.monotonicTimeNanos) - resumedAt;
        }
      }),
      ...(wakeRecovery ? [awaitWakeRecoveryStall(routeOpen)] : []),
    ]);
    // A connected replacement needs no more waiting, so a queued signal goes to its own monitor
    // rather than end it.
    const establishment = yield* takingOver ? establishing : racingEstablishment;

    // A stalled SSH setup can consume the whole budget on every retry. Give
    // the other routes a turn, then restore saved order if they fail too.
    const progress = yield* Ref.get(setupProgress);
    const preparing = progress?.stage === "preparing" ? progress.target : undefined;
    const stalledId =
      establishment._tag === "TimedOut" && preparing?._tag === "SshConnectionTarget"
        ? connectionRouteId(preparing)
        : undefined;
    if (stalledId !== undefined && !stalledSshRouteIds.has(stalledId)) {
      stalledSshRouteIds.add(stalledId);
    } else {
      stalledSshRouteIds.clear();
    }

    if (establishment._tag === "Interrupted") {
      return {
        _tag: "Interrupted",
        established: false,
        stable: false,
        resetRetry: establishment.resetRetry,
      } satisfies AttemptOutcome;
    }
    if (establishment._tag === "TimedOut") {
      const prepared = progress?.stage === "preparing" ? undefined : progress?.prepared;
      const attempted = routeForTarget(routes, prepared?.target ?? preparing);
      const method = prepared?.connectionMethod ?? (attempted && connectionRouteKind(attempted));
      return {
        _tag: "Failure",
        established: false,
        stable: false,
        error: new ConnectionTransientError({
          reason: "timeout",
          ...(method === undefined ? {} : { via: method === "relay" ? "relay" : "direct" }),
          ...(method === "relay"
            ? translatableDetail(setupTimeout, RELAY_TIMEOUT_HINT)
            : translatableDetail(setupTimeout)),
        }),
      } satisfies AttemptOutcome;
    }
    if (Exit.isFailure(establishment.exit)) {
      yield* logUnexpectedFailure("attempt", establishment.exit.cause);
      return failureFromCause(target, establishment.exit.cause, false, false);
    }

    const lease = establishment.exit.value;
    const currentIntent = yield* Ref.get(intent);
    if (!currentIntent.desired || (currentIntent.network === "offline" && !ignoreOffline)) {
      return {
        _tag: "Interrupted",
        established: false,
        stable: false,
        resetRetry: false,
      } satisfies AttemptOutcome;
    }

    const latestRoutes = yield* currentRoutes;
    const activeRouteId = connectionRouteId(lease.prepared.target);
    if (takingOver && !(yield* isUsableRoute(activeRouteId))) {
      return {
        _tag: "Interrupted",
        established: false,
        stable: false,
        resetRetry: ignoreOffline,
      } satisfies AttemptOutcome;
    }
    const baseLease: ConnectedLease = { ...lease, generation: nextGeneration };
    const learner =
      options?.learnRoutes === undefined
        ? undefined
        : yield* makeRouteLearner(options.learnRoutes, baseLease);
    const connectedLease: ConnectedLease =
      learner === undefined ? baseLease : { ...baseLease, applyAdvertisedRoutes: learner.applyNow };
    const refusedRouteIds = yield* Ref.updateAndGet(refusedRoutes, (known) =>
      mergeRefusedRoutes(
        known,
        lease.refusedRouteIds,
        (id) =>
          id !== activeRouteId &&
          latestRoutes.some((route) => connectionRouteId(route.target) === id),
      ),
    );
    const connectedAt = yield* Clock.currentTimeMillis;
    generation = nextGeneration;
    yield* startHttpOriginChecks(connectedLease);
    yield* setLease(prepared, Option.some(lease.prepared));
    yield* setLease(session, Option.some(lease.session));
    yield* setLease(openingSession, Option.none());
    if (learner !== undefined) yield* learner.subscribe.pipe(Effect.forkScoped);
    if (options?.followLabel !== undefined) {
      yield* followServerLabel(options.followLabel, connectedLease).pipe(Effect.forkScoped);
    }
    yield* setState({
      desired: true,
      network: currentIntent.network,
      phase: "connected",
      stage: null,
      attempt,
      generation: nextGeneration,
      lastFailure: null,
      retryAt: null,
      refusedRouteIds,
    });
    yield* Ref.set(
      lastRoute,
      Option.some({ routeId: activeRouteId, order: routeOrder(latestRoutes) }),
    );
    if (options?.rememberConnectedRoute !== undefined) {
      yield* options.rememberConnectedRoute(activeRouteId).pipe(Effect.forkIn(supervisorScope));
    }
    if (ledWithLastRoute && !upgraded) {
      yield* requestBetterRouteCheck(connectedLease);
    }

    const connectedExit = yield* Effect.raceFirst(
      lease.session.closed,
      monitorConnectedLease(connectedLease).pipe(
        Effect.onInterrupt(() =>
          Effect.sync(() => lease.session.diagnose?.({ type: "finished", outcome: "interrupted" })),
        ),
      ),
    ).pipe(Effect.exit);
    const connectedForMs = (yield* Clock.currentTimeMillis) - connectedAt;
    const stable = connectedForMs >= BACKOFF_RESET_AFTER_MS;
    if (Exit.isSuccess(connectedExit)) {
      return {
        _tag: "Interrupted",
        established: true,
        stable,
        resetRetry: connectedExit.value,
      } satisfies AttemptOutcome;
    }
    // A route that opens and drops before stabilizing should yield to a healthy
    // fallback rather than trapping the client in a flapping loop.
    if (!stable && routes.length > 1 && (upgraded || attempt >= 2)) {
      yield* coolDownRoute(activeRouteId);
    }
    yield* logUnexpectedFailure("attempt", connectedExit.cause);
    const outcome = failureFromCause(target, connectedExit.cause, true, stable);
    yield* Effect.void.pipe(
      Effect.withSpan("EnvironmentSupervisor.connectionLost", {
        root: true,
        attributes: {
          "environment.id": target.environmentId,
          "environment.label": target.label,
          "environment.target.kind": target._tag,
          "connection.connected_ms": connectedForMs,
          "connection.failure.reason": outcome.error.reason,
          "connection.failure.detail": outcome.error.detail,
        },
      }),
    );
    return outcome;
  }, Effect.ensuring(endLease));

  // A new network can take a moment to carry traffic, so a failure on it retries soon instead of
  // after the delay that grew on the old one.
  const recoverySignal = (next: SupervisorSignal): ConnectionWakeups.ConnectionWakeup | null => {
    if (next._tag === "NetworkChanged")
      return next.network === "offline" ? null : "network-changed";
    if (next._tag !== "Wakeup" || next.reason === "application-background") return null;
    return next.reason;
  };

  const waitForSignal = Queue.take(signals).pipe(
    Effect.repeat({ while: (next) => next._tag === "BetterRouteAvailable" }),
    Effect.map(recoverySignal),
  );

  const waitForRetrySignal = (delayMs: number) =>
    // oxlint-disable-next-line effecttsgo/race-first-with-sleep-to-timeout -- The sleep is the retry delay, not a timeout around the signal wait.
    Effect.raceFirst(Effect.sleep(delayMs).pipe(Effect.as(null)), waitForSignal);

  const run = Effect.fnUntraced(function* () {
    let failureCount = 0;
    let retryAfterWake = false;
    let latestFailure: ConnectionAttemptError | null = null;
    const resetRetryLadder = () => {
      stalledSshRouteIds.clear();
      failureCount = 0;
      retryAfterWake = false;
    };
    let attemptWhileOffline = false;
    const retryImmediately = (allowOffline: boolean) => {
      resetRetryLadder();
      if (allowOffline && latestFailure?._tag === "ConnectionTransientError") latestFailure = null;
      attemptWhileOffline = allowOffline;
    };

    for (;;) {
      const retryRequested = yield* Ref.getAndSet(resetRetryState, false);
      if (retryRequested) {
        resetRetryLadder();
        latestFailure = null;
        // The platform's offline report can stay wrong after the network is back,
        // so an explicit retry still tries instead of waiting for it to change.
        attemptWhileOffline = true;
      }
      const currentIntent = yield* Ref.get(intent);
      if (!currentIntent.desired) {
        resetRetryLadder();
        latestFailure = null;
        yield* Ref.set(wakeRecoveryPending, false);
        yield* clearLease;
        yield* replacement.discard;
        yield* setState(availableState(currentIntent, generation));
        yield* waitForSignal;
        continue;
      }
      if (appState === undefined && currentIntent.backgrounded) {
        yield* clearLease;
        yield* replacement.discard;
        if (latestFailure?._tag !== "ConnectionBlockedError") {
          latestFailure = null;
          yield* setState(connectingState(currentIntent, generation, 1, null));
        }
        const recovered = yield* waitForSignal;
        if (recovered !== null) {
          retryImmediately(recovered === "application-resumed");
        }
        continue;
      }
      if (currentIntent.network === "offline" && !attemptWhileOffline) {
        yield* clearLease;
        yield* replacement.discard;
        yield* setState(offlineState(currentIntent, generation, failureCount + 1, latestFailure));
        const recovered = yield* waitForSignal;
        if (recovered !== null) {
          retryImmediately(recovered === "application-resumed");
        }
        continue;
      }

      // The system can cut a closed app's sockets whenever it suspends it, so a new one may not
      // last and serves nobody. The return is a wakeup, which connects at once. Retries wait too:
      // nobody can ask for one in a closed app, so they are automatic. A move to a better route
      // goes on, since its live session waits for the replacement.
      if (
        unusedSinceMs !== null &&
        !(yield* replacement.held).upgrade &&
        (yield* Clock.currentTimeMillis) - unusedSinceMs >= CONNECTS_AFTER_USE_MS
      ) {
        // Only the attempt that would follow now may ignore an offline report.
        attemptWhileOffline = false;
        if (currentIntent.network === "offline") continue;
        resetRetryLadder();
        yield* clearLease;
        yield* setState(connectingState(currentIntent, generation, 1, latestFailure));
        yield* waitForSignal;
        continue;
      }

      const attempt = failureCount + 1;
      const nextGeneration = generation + 1;
      wokeDuringSetup = false;
      const relays = (yield* currentRoutes)
        .map(relayRouteIdentity)
        .filter((address) => address !== null);
      const records = relays.length > 0 ? gateway?.watchRecords?.(relays) : undefined;
      const outcome: AttemptOutcome = yield* Effect.acquireUseRelease(
        Scope.make(),
        (scope) =>
          runAttempt(attempt, nextGeneration, latestFailure, attemptWhileOffline).pipe(
            Scope.provide(scope),
            Effect.catchCause((cause) =>
              logUnexpectedFailure("attempt", cause).pipe(
                Effect.as(failureFromCause(target, cause, generation === nextGeneration, false)),
              ),
            ),
          ),
        (scope, exit) => {
          const close = Scope.close(scope, exit).pipe(
            Effect.catchCause((cause) => logUnexpectedFailure("release", cause)),
          );
          const previous = handingOver;
          handingOver = undefined;
          // A dead socket takes a second to close, and its replacement need not wait for it.
          // Await on shutdown/interrupt so teardown never resolves with a socket still open.
          return previous !== undefined && Exit.isSuccess(exit)
            ? sessionReplaced(previous).pipe(
                Effect.andThen(close),
                Effect.forkDetach({ uninterruptible: true }),
                Effect.asVoid,
              )
            : close;
        },
      );
      attemptWhileOffline = false;
      const probeStatus = yield* Ref.getAndSet(pendingProbe, "idle");
      if (backgroundWorkChanged) {
        backgroundWorkChanged = false;
        resetRetryLadder();
      }
      if (outcome.established) {
        latestFailure = null;
        if (outcome.stable) {
          resetRetryLadder();
        }
      }
      if (outcome._tag === "Interrupted") {
        if (outcome.resetRetry) {
          retryImmediately(true);
        }
        continue;
      }

      const error: ConnectionAttemptError = outcome.error;
      if (
        appState === undefined &&
        (yield* Ref.get(intent)).backgrounded &&
        error._tag === "ConnectionTransientError"
      ) {
        latestFailure = null;
        continue;
      }
      if (!outcome.established) {
        latestFailure = error;
      }
      if (error._tag === "ConnectionBlockedError") {
        const blockedIntent = yield* Ref.get(intent);
        yield* setState({
          desired: blockedIntent.desired,
          network: blockedIntent.network,
          phase: "blocked",
          stage: null,
          attempt,
          generation,
          lastFailure: error,
          retryAt: null,
          refusedRouteIds: NO_REFUSED_ROUTES,
        });
        const recovered = yield* waitForSignal;
        if (recovered !== null) {
          retryImmediately(recovered === "application-resumed");
        }
        continue;
      }

      if (probeStatus !== "idle") {
        resetRetryLadder();
        attemptWhileOffline = probeStatus === "mobile-resume";
        yield* setState(connectingState(yield* Ref.get(intent), generation, 1, latestFailure));
        continue;
      }

      // The first loss of a live session retries almost at once; the ladder
      // still counts it, so a host that keeps dropping sessions backs off.
      const firstLoss = outcome.established && failureCount === 0;
      failureCount += 1;
      retryAfterWake =
        wokeDuringSetup &&
        !outcome.established &&
        !retryAfterWake &&
        failureCount > 1 &&
        error.httpStatus === undefined &&
        (error.reason === "network" || error.reason === "transport" || error.reason === "timeout");
      const delayMs = firstLoss
        ? Math.round(SESSION_LOSS_RETRY_DELAY_MS * (0.5 + (yield* Random.next) / 2))
        : retryDelayMs(retryAfterWake ? 0 : failureCount - 1, yield* Random.next);
      const failedIntent = yield* Ref.get(intent);
      yield* setState({
        desired: failedIntent.desired,
        network: failedIntent.network,
        phase: "backoff",
        stage: null,
        attempt,
        generation,
        lastFailure: latestFailure,
        retryAt: (yield* Clock.currentTimeMillis) + delayMs,
        refusedRouteIds: NO_REFUSED_ROUTES,
      });
      const retry = waitForRetrySignal(delayMs);
      const recovered = yield* records ? Effect.raceFirst(retry, records.changed) : retry;
      if (recovered !== null) {
        retryImmediately(recovered === "application-resumed");
      }
    }
  });

  // Registered before the fibers below so closing the scope interrupts them first.
  // A loop still running when the queue shuts down would report that as a failure.
  yield* Effect.addFinalizer(() =>
    Queue.shutdown(signals).pipe(
      Effect.andThen(clearLease),
      Effect.andThen(Deferred.succeed(closed, undefined)),
    ),
  );
  // A defect in a background listener would otherwise end it for good, silently.
  // Untraced: a span here would stay open for the supervisor's whole lifetime.
  const keepRunning = Effect.fnUntraced(function* (
    task: string,
    effect: Effect.Effect<void>,
    onRestart?: Effect.Effect<void>,
  ) {
    let current = effect;
    while (true) {
      const exit = yield* Effect.exit(current);
      if (Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause)) return yield* exit;
      yield* Effect.logError("Connection supervisor task failed; restarting it.").pipe(
        Effect.annotateLogs({
          "environment.id": target.environmentId,
          "environment.label": target.label,
          task,
          ...safeErrorLogAttributes(exit.cause.reasons.find(Cause.isDieReason)?.defect),
        }),
      );
      yield* Effect.sleep(RETRY_BASE_DELAY_MS);
      current = onRestart ? onRestart.pipe(Effect.andThen(effect)) : effect;
    }
  });

  const startHttpOriginChecks = Effect.fnUntraced(function* (lease: ConnectedLease) {
    if (lease.prepared.target._tag === "PrimaryConnectionTarget") return;
    const checks = yield* Queue.sliding<void>(1);
    const lastCheck = yield* Ref.make<bigint | undefined>(undefined);
    yield* keepRunning(
      "http-origin-checker",
      Effect.gen(function* () {
        yield* Queue.take(checks);
        const now = yield* Clock.monotonicTimeNanos;
        const last = yield* Ref.get(lastCheck);
        if (last !== undefined && now - last < BigInt(HTTP_ORIGIN_CHECK_COOLDOWN_MS) * 1_000_000n) {
          return;
        }
        yield* Ref.set(lastCheck, now);
        yield* checkHttpOriginForLease(lease);
      }).pipe(Effect.forever),
    ).pipe(Effect.forkScoped);
    yield* Ref.set(activeHttpOriginChecks, { checks, lastCheck });
  });

  const applyNetwork = (network: NetworkStatus) =>
    Ref.modify(intent, (current) => {
      const next = targetNetwork(network);
      return current.network === next
        ? [undefined, current]
        : ([current.network, { ...current, network: next }] as const);
    }).pipe(
      Effect.flatMap((previous) =>
        previous === undefined
          ? Effect.void
          : (network === "offline" ? abandonRouteChecks : forgetSilentRoutes).pipe(
              Effect.andThen(
                signal({ _tag: "NetworkChanged", network, wasOffline: previous === "offline" }),
              ),
            ),
      ),
    );
  // A restarted listener may have missed changes while it was down.
  yield* keepRunning(
    "network-listener",
    connectivity.changes.pipe(Stream.runForEach(applyNetwork)),
    connectivity.status.pipe(Effect.flatMap(applyNetwork)),
  ).pipe(Effect.forkScoped);
  yield* keepRunning(
    "wakeup-listener",
    wakeups.changes.pipe(
      Stream.runForEach((reason) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const since = yield* Ref.getAndUpdate(backgroundedAt, (current) =>
            reason === "application-background"
              ? (current ?? now)
              : reason === "application-resumed"
                ? null
                : current,
          );
          yield* Ref.update(intent, (current) => ({
            ...current,
            backgrounded:
              reason === "application-background"
                ? true
                : ConnectionWakeups.isForegroundWakeup(reason)
                  ? false
                  : current.backgrounded,
          }));
          const afterLongBackground =
            reason === "application-resumed" &&
            since !== null &&
            now - since >= LONG_BACKGROUND_AFTER_MS;
          // A long suspension can hide a network change the platform never reported.
          if (reason === "network-changed" || reason === "system-resumed" || afterLongBackground)
            yield* forgetSilentRoutes;
          else if (reason === "application-background" && (yield* probesPaused))
            yield* abandonRouteChecks;
          // The next attempt is a post-wake attempt until a probe shows the
          // socket survived, even across an offline wait.
          if (reason === "system-resumed") yield* Ref.set(wakeRecoveryPending, true);
          yield* signal({
            _tag: "Wakeup",
            reason,
            ...(afterLongBackground ? { afterLongBackground } : {}),
          });
        }),
      ),
    ),
  ).pipe(Effect.forkScoped({ startImmediately: true }));
  yield* keepRunning(
    "better-route-checker",
    Queue.take(betterRouteChecks).pipe(Effect.flatMap(checkBetterRoutes), Effect.forever),
  ).pipe(Effect.forkScoped);
  // A restarted loop has forgotten its retry ladder, so it waits out the
  // ladder's ceiling unless a signal cuts the wait short.
  yield* run().pipe(
    Effect.catchCause((cause) =>
      Effect.gen(function* () {
        yield* logUnexpectedFailure("loop", cause);
        const currentIntent = yield* Ref.get(intent);
        const lastFailure = unexpectedFailure(target);
        yield* setState(
          !currentIntent.desired
            ? availableState(currentIntent, generation)
            : currentIntent.network === "offline"
              ? offlineState(currentIntent, generation, 1, lastFailure)
              : {
                  desired: true,
                  network: currentIntent.network,
                  phase: "backoff",
                  stage: null,
                  attempt: 1,
                  generation,
                  lastFailure,
                  retryAt: (yield* Clock.currentTimeMillis) + RETRY_MAX_DELAY_MS,
                  refusedRouteIds: NO_REFUSED_ROUTES,
                },
        );
        yield* waitForRetrySignal(RETRY_MAX_DELAY_MS);
      }),
    ),
    Effect.forever,
    Effect.forkScoped,
  );

  const connect = Ref.update(intent, (current) => ({
    ...current,
    desired: true,
  })).pipe(
    Effect.andThen(signal({ _tag: "ConnectRequested" })),
    Effect.withSpan("EnvironmentSupervisor.connect"),
  );

  const disconnect = Ref.update(intent, (current) => ({
    ...current,
    desired: false,
  })).pipe(
    Effect.andThen(signal({ _tag: "DisconnectRequested" })),
    Effect.withSpan("EnvironmentSupervisor.disconnect"),
  );

  const retryNow = Ref.set(resetRetryState, true).pipe(
    Effect.andThen(signal({ _tag: "RetryRequested" })),
    Effect.withSpan("EnvironmentSupervisor.retryNow"),
  );

  const checkHttpOrigin = Ref.get(activeHttpOriginChecks).pipe(
    Effect.flatMap((active) =>
      active === undefined
        ? Effect.void
        : Queue.offer(active.checks, undefined).pipe(Effect.asVoid),
    ),
    Effect.withSpan("EnvironmentSupervisor.checkHttpOrigin"),
  );

  return EnvironmentSupervisor.of({
    target,
    state,
    session,
    openingSession,
    prepared,
    connect,
    disconnect,
    retryNow,
    checkHttpOrigin,
    closed: Deferred.await(closed),
  });
});
