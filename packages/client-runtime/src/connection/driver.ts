import * as Context from "effect/Context";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";

import type { ConnectionCatalogEntry, ConnectionRoute } from "./catalog.ts";
import type {
  ConnectionAttemptError,
  ConnectionAttemptStage,
  ConnectionTransientReason,
  ConnectionTarget,
  PreparedConnection,
} from "./model.ts";
import { ConnectionTransientError } from "./model.ts";
import { isHostCredentialRefusal, mapRemoteEnvironmentError } from "./errors.ts";
import * as ConnectionResolver from "./resolver.ts";
import {
  connectionRouteKind,
  connectionRouteId,
  connectionRoutes,
  routeEntry,
  routeHttpBaseUrl,
  routeKeepsItsHost,
  sendsTokenInClear,
  usableRoutes,
} from "./routes.ts";
import { issueRemoteWebSocketTicket } from "../authorization/remote.ts";
import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import * as RpcSession from "../rpc/session.ts";
import { fetchRemoteEnvironmentDescriptor } from "../environment/descriptor.ts";
import { leaseRelayOrigin } from "../relay/gateway.ts";
import { msg } from "gt-i18n";
import { translatableDetail } from "../errors/translatable.ts";
import * as ConnectionWakeups from "./wakeups.ts";

export type ConnectionDriverProgress =
  | {
      readonly stage: "preparing";
      readonly target?: ConnectionTarget;
    }
  | {
      readonly stage: Exclude<ConnectionAttemptStage, "preparing">;
      readonly prepared: PreparedConnection;
      readonly session?: RpcSession.RpcSession;
    }
  | {
      // The socket opened; the stage stays synchronizing until the first snapshot.
      readonly stage: "synchronizing";
      readonly prepared: PreparedConnection;
      readonly session: RpcSession.RpcSession;
      readonly transportOpened: true;
    };

type ReportProgress = (progress: ConnectionDriverProgress) => Effect.Effect<void>;
const ignoreProgress: ReportProgress = () => Effect.void;

export interface RouteConnection {
  readonly prepared: PreparedConnection;
  readonly session: RpcSession.RpcSession;
}

export interface EnvironmentConnectionLease extends RouteConnection {
  /** Saved routes whose host refused this device's credential before another route connected. */
  readonly refusedRouteIds: ReadonlyArray<string>;
}

export interface PreparedRoute {
  readonly route: ConnectionRoute;
  readonly prepared: PreparedConnection;
  readonly expiresAtNanos: bigint;
}

/** A route whose host answered a fresh request from here, so a connect skips its check. */
export interface AnsweredRoute {
  readonly route: ConnectionRoute;
  readonly expiresAtNanos: bigint;
}

export interface ConnectOptions {
  readonly stalledSshRouteIds?: ReadonlySet<string>;
  readonly preflight?: PreparedRoute | undefined;
  readonly answered?: AnsweredRoute | undefined;
  /** Cooled-down routes wait for the other routes' initial checks and attempts. */
  readonly cooledDownRouteIds?: ReadonlySet<string> | undefined;
  /** Remembered route that keeps its own head start ahead of same-kind peers. */
  readonly prioritizedRouteId?: string | undefined;
  /** Dials this route alone; the others stay in the entry for a credential it borrows. */
  readonly onlyRouteId?: string | undefined;
}

/**
 * The result of an unauthenticated reachability check. SSH routes have no
 * cheap check, so they are "unchecked".
 */
export type RouteCheck = "answered" | "silent" | "unchecked";
/**
 * A prepared route, or why there is none: "unprepared" answered its check but failed to prepare,
 * and "refused" means its host refused this device's credential.
 */
export type RoutePreflight = PreparedRoute | "refused" | "unprepared" | "silent" | "unchecked";

/** How the app being closed changes the waits between the routes of one attempt. */
export interface RouteWaits {
  /** Ends every wait, for an app whose timers stop once it closes. */
  readonly appClosed?: Effect.Effect<void>;
  /**
   * Set when the attempt starts in a closed app. Until it ends, each route in saved order gets its
   * whole check and attempt before the next one.
   */
  readonly appOpened?: Effect.Effect<void> | undefined;
}

/** How long a route has to answer before it counts as unreachable from here. */
export const ROUTE_CHECK_TIMEOUT_MS = 2_500;
/** How long a connection attempt keeps listening for a route that missed the first check. */
export const LATE_ROUTE_CHECK_TIMEOUT_MS = 15_000;
/** How long a route has to resolve credentials and open its session. */
const ROUTE_SETUP_TIMEOUT_MS = 15_000;
/**
 * How long a route that opened its session waits for the first config
 * snapshot. A cold server with a large database can take longer than the
 * setup budget to answer, and that is not a reason to drop a working socket.
 */
export const ROUTE_SNAPSHOT_TIMEOUT_MS = 75_000;
const ROUTE_PREFERENCE_WAIT_MS = 250;
// Preferred routes share one head start, so a fallback does not wait the full
// check timeout for a LAN the device has already left. A route that misses it
// connects over a fallback, then upgrades beside the live session.
const ROUTE_CHECK_HEAD_START_MS = 500;
/** How long a route may take to connect before the next one starts beside it. */
const STALLED_ATTEMPT_MS = 3_000;
const FAILED_ROUTE_RECHECK_MS = 1_000;
const PREFLIGHT_VALIDITY_NANOS = 10_000_000_000n;

export class ConnectionDriver extends Context.Service<
  ConnectionDriver,
  {
    readonly connect: (
      entry: ConnectionCatalogEntry,
      reportProgress: (progress: ConnectionDriverProgress) => Effect.Effect<void>,
      options?: ConnectOptions,
    ) => Effect.Effect<EnvironmentConnectionLease, ConnectionAttemptError, Scope.Scope>;
    /** Whether a route answers as the entry's environment, without credentials. */
    readonly checkRoute: (
      entry: ConnectionCatalogEntry,
      route: ConnectionRoute,
    ) => Effect.Effect<RouteCheck>;
    /**
     * Whether a route answers and accepts this client's credential,
     * without opening a socket.
     */
    readonly preflight: (
      entry: ConnectionCatalogEntry,
      route: ConnectionRoute,
    ) => Effect.Effect<RoutePreflight>;
    /** Asks the host behind a live session to answer a fresh request on the session's own origin. */
    readonly checkHost: (prepared: PreparedConnection) => Effect.Effect<RouteCheck>;
  }
>()("@supaterm/client-runtime/connection/driver/ConnectionDriver") {}

/**
 * How well a failure explains why no route connected. A route whose host or
 * relay answered with a reason, such as an offline host, explains more than
 * one that never answered, and a transient failure is reported over a blocked
 * one so the connection keeps retrying.
 */
const TRANSIENT_FAILURE_RANK: Record<ConnectionTransientReason, number> = {
  network: 1,
  timeout: 1,
  transport: 1,
  "endpoint-unavailable": 2,
  "remote-unavailable": 2,
};
const HOST_REFUSAL_RANK = 0;
const failureRank = (failure: ConnectionAttemptError) =>
  failure._tag === "ConnectionTransientError"
    ? TRANSIENT_FAILURE_RANK[failure.reason]
    : // A relay refusal cannot explain why a direct route failed.
      failure.hop === "relay" || failure.hop === "tunnel"
      ? HOST_REFUSAL_RANK - 1
      : HOST_REFUSAL_RANK;

/** The origin that reaches a route's address from here, through a leased relay tunnel if it has one. */
export const leaseRouteOrigin = (route: ConnectionRoute, httpBaseUrl: string) => {
  const profile = Option.getOrNull(route.profile);
  const iroh = profile?._tag === "BearerConnectionProfile" ? profile.iroh : undefined;
  return leaseRelayOrigin(httpBaseUrl, iroh).pipe(Effect.map(({ origin }) => origin));
};

type CheckRoute = (route: ConnectionRoute) => Effect.Effect<RouteCheck, never, Scope.Scope>;
/** Resolves once the route's session is open; the driver then waits for its first snapshot. */
type ConnectRoute<R> = (
  route: ConnectionRoute,
  reportProgress: ReportProgress,
) => Effect.Effect<RouteConnection, ConnectionAttemptError, R | Scope.Scope>;

export const connectOverRoutes = Effect.fn("ConnectionDriver.connectOverRoutes")(function* <R>(
  entry: ConnectionCatalogEntry,
  checkRoute: CheckRoute,
  connectRoute: ConnectRoute<R>,
  reportProgress: ReportProgress = ignoreProgress,
  options?: ConnectOptions,
  waits: RouteWaits = {},
) {
  // Checks, and the relay tunnels they lease, end with route selection.
  // Connecting over a relay resolves its origin, which retains its tunnel.
  const connectionScope = yield* Scope.Scope;
  return yield* selectAndConnect(
    entry,
    connectionScope,
    checkRoute,
    connectRoute,
    reportProgress,
    options,
    waits,
  ).pipe(Effect.scoped);
});

function routeTiers(
  routes: ReadonlyArray<ConnectionRoute>,
  options: ConnectOptions | undefined,
): ReadonlyArray<ReadonlyArray<ConnectionRoute>> {
  const ready: ConnectionRoute[] = [];
  const cooled: ConnectionRoute[] = [];
  const stalled: ConnectionRoute[] = [];
  for (const route of routes) {
    const id = connectionRouteId(route.target);
    if (options?.stalledSshRouteIds?.has(id)) stalled.push(route);
    else if (options?.cooledDownRouteIds?.has(id)) cooled.push(route);
    else ready.push(route);
  }
  return [ready, cooled, stalled].filter((tier) => tier.length > 0);
}

const selectAndConnect = Effect.fnUntraced(function* <R>(
  entry: ConnectionCatalogEntry,
  connectionScope: Scope.Scope,
  checkRoute: CheckRoute,
  connectRoute: ConnectRoute<R>,
  reportProgress: ReportProgress,
  options: ConnectOptions | undefined,
  { appClosed = Effect.never, appOpened }: RouteWaits,
) {
  let inSavedOrder = appOpened !== undefined;
  const opened = (appOpened ?? Effect.void).pipe(
    Effect.andThen(
      Effect.sync(() => {
        inSavedOrder = false;
      }),
    ),
  );
  const pause = (ms: number) => {
    const wait = appClosed.pipe(Effect.timeoutOption(ms), Effect.asVoid);
    return inSavedOrder ? Effect.andThen(opened, wait) : wait;
  };
  const allRoutes = usableRoutes(entry).filter(
    (route) =>
      options?.onlyRouteId === undefined || connectionRouteId(route.target) === options.onlyRouteId,
  );
  const tiers = routeTiers(allRoutes, options);
  let failure: ConnectionAttemptError | undefined;
  const refusedRouteIds: Array<string> = [];
  const winner = yield* Deferred.make<EnvironmentConnectionLease, ConnectionAttemptError>();
  const attempts = yield* Scope.fork(connectionScope);
  const running: Array<Fiber.Fiber<void>> = [];
  const failedForNow = new Set<ConnectionRoute>();
  const silentRoutes = new Set<ConnectionRoute>();
  // The supervisor follows one attempt: the oldest still running, whose progress also extends the
  // time it allows. The next oldest takes over from where it has got to.
  const reporting: Array<Array<ConnectionDriverProgress>> = [];
  // Each attempt gets its own scope, so one that fails or loses closes without touching the others.
  const runAttempt = Effect.fnUntraced(function* (route: ConnectionRoute, silent: boolean) {
    const progressSoFar: Array<ConnectionDriverProgress> = [];
    reporting.push(progressSoFar);
    const report: ReportProgress = (progress) => {
      progressSoFar.push(progress);
      return reporting[0] === progressSoFar ? reportProgress(progress) : Effect.void;
    };
    const routeScope = yield* Scope.fork(connectionScope);
    const timeout = (duration: number) =>
      Effect.timeoutOrElse({
        duration,
        orElse: () =>
          Effect.fail(
            new ConnectionTransientError({
              reason: "timeout",
              ...translatableDetail(
                msg`${{ host: route.target.label }} did not respond during connection setup.`,
              ),
            }),
          ),
      });
    // The desktop bounds SSH preparation, which may download a server
    // release; the supervisor times the rest of an SSH route.
    const setup =
      connectionRouteKind(route) === "ssh"
        ? connectRoute(route, report)
        : connectRoute(route, report).pipe(timeout(ROUTE_SETUP_TIMEOUT_MS));
    const result = yield* setup.pipe(
      Effect.tap((lease) =>
        lease.session.opened.pipe(
          Effect.andThen(
            report({
              stage: "synchronizing",
              prepared: lease.prepared,
              session: lease.session,
              transportOpened: true,
            }),
          ),
          Effect.andThen(lease.session.ready),
          timeout(ROUTE_SNAPSHOT_TIMEOUT_MS),
        ),
      ),
      Scope.provide(routeScope),
      Effect.onError((cause) => Scope.close(routeScope, Exit.failCause(cause))),
      Effect.result,
    );
    if (result._tag === "Success") {
      const won = yield* Deferred.succeed(winner, { ...result.success, refusedRouteIds });
      if (!won) yield* Scope.close(routeScope, Exit.void);
      return;
    }
    // An incompatible server is the same server on every route.
    if (result.failure.reason === "unsupported") {
      yield* Deferred.fail(winner, result.failure);
      return;
    }
    if (result.failure._tag === "ConnectionTransientError") failedForNow.add(route);
    if (isHostCredentialRefusal(result.failure))
      refusedRouteIds.push(connectionRouteId(route.target));
    // A route that never answered cannot explain why a host that answered refused.
    const hostRefused = failure !== undefined && failureRank(failure) === HOST_REFUSAL_RANK;
    if (
      failure === undefined ||
      (failureRank(result.failure) > failureRank(failure) && !(silent && hostRefused))
    )
      failure = result.failure;
    // The failed route may have opened its socket; the next route starts over.
    yield* report({ stage: "preparing" });
    const reported = reporting[0] === progressSoFar;
    reporting.splice(reporting.indexOf(progressSoFar), 1);
    if (reported) yield* Effect.forEach(reporting[0] ?? [], reportProgress, { discard: true });
  });
  const attemptsSettled = Effect.suspend(() => Fiber.awaitAll(running));
  const attempt = Effect.fnUntraced(function* (route: ConnectionRoute, silent = false) {
    // An SSH tunnel costs too much to open on speculation, and no check can find its route again
    // once another one wins, so SSH neither overlaps an attempt nor is overlapped.
    const overlaps = connectionRouteKind(route) !== "ssh";
    if (!overlaps) yield* attemptsSettled;
    // A recheck can want its turn while another route is connecting.
    while (inSavedOrder && running.some((fiber) => fiber.pollUnsafe() === undefined))
      yield* Effect.raceFirst(attemptsSettled, opened);
    if (Deferred.isDoneUnsafe(winner)) return yield* Effect.never;
    failedForNow.delete(route);
    silentRoutes.delete(route);
    const fiber = yield* runAttempt(route, silent).pipe(
      Effect.tapDefect((defect) => Deferred.die(winner, defect)),
      Effect.forkIn(attempts, { startImmediately: true }),
    );
    running.push(fiber);
    const settled = Fiber.await(fiber);
    yield* overlaps ? settled.pipe(Effect.raceFirst(pause(STALLED_ATTEMPT_MS))) : settled;
    if (Deferred.isDoneUnsafe(winner)) return yield* Effect.never;
  });
  const slow = new Map<ConnectionRoute, Fiber.Fiber<RouteCheck>>();
  const attemptChecked = (route: ConnectionRoute, check: RouteCheck) => {
    if (check !== "silent") return attempt(route);
    silentRoutes.add(route);
    failedForNow.add(route);
    return Effect.void;
  };
  const attemptSettled = Effect.fnUntraced(function* () {
    for (const [route, fiber] of slow) {
      const settled = fiber.pollUnsafe();
      if (settled === undefined) continue;
      slow.delete(route);
      yield* attemptChecked(route, yield* settled);
    }
  });
  const attemptTier = Effect.fnUntraced(function* (routes: ReadonlyArray<ConnectionRoute>) {
    yield* attemptSettled();
    const checks =
      allRoutes.length === 1
        ? []
        : yield* Effect.forEach(routes, (route) => Effect.forkScoped(checkRoute(route)));
    const firstChecks = yield* Effect.forEach(checks, (check) =>
      Effect.forkScoped(Fiber.join(check).pipe(Effect.timeoutOption(ROUTE_CHECK_TIMEOUT_MS))),
    );
    const preferenceWindow = yield* Effect.forkScoped(
      (checks.length === 0
        ? Effect.never
        : Effect.raceAll(
            checks.map((check) =>
              Fiber.join(check).pipe(
                Effect.flatMap((result) => (result === "answered" ? Effect.void : Effect.never)),
              ),
            ),
          )
      ).pipe(
        Effect.andThen(pause(ROUTE_PREFERENCE_WAIT_MS)),
        Effect.raceFirst(pause(ROUTE_CHECK_HEAD_START_MS)),
        Effect.as(Option.none<RouteCheck>()),
      ),
    );
    const slowInTier: Array<number> = [];
    for (let start = 0; start < routes.length;) {
      const kind = connectionRouteKind(routes[start]!);
      const prioritized = options?.prioritizedRouteId === connectionRouteId(routes[start]!.target);
      const pending = [start++];
      if (!prioritized && !inSavedOrder) {
        while (start < routes.length && connectionRouteKind(routes[start]!) === kind) {
          pending.push(start++);
        }
      }
      while (pending.length > 0) {
        const { index, check } =
          firstChecks.length === 0
            ? { index: pending[0]!, check: Option.some<RouteCheck>("unchecked") }
            : yield* Effect.raceAll(
                pending.map((index) =>
                  Effect.raceFirst(
                    Fiber.join(firstChecks[index]!),
                    Fiber.join(preferenceWindow),
                  ).pipe(Effect.map((check) => ({ index, check }))),
                ),
              );
        pending.splice(pending.indexOf(index), 1);
        if (Option.isNone(check)) {
          slowInTier.push(index);
          continue;
        }
        if (check.value !== "silent" && slow.size > 0) yield* attemptSettled();
        yield* attemptChecked(routes[index]!, check.value);
      }
    }
    for (const index of slowInTier) slow.set(routes[index]!, checks[index]!);
  });
  const attemptSlow = Effect.fnUntraced(function* () {
    while (slow.size > 0) {
      const [route, check] = yield* Effect.raceAll(
        Array.from(slow, ([route, fiber]) =>
          Fiber.join(fiber).pipe(Effect.map((check) => [route, check] as const)),
        ),
      );
      slow.delete(route);
      yield* attemptChecked(route, check);
    }
    yield* attemptsSettled;
  });
  // A route can fail only because its network or host was still coming up, so it is checked again
  // for as long as another route keeps this attempt waiting.
  const recheckFailed = Effect.fnUntraced(function* () {
    for (let delay = FAILED_ROUTE_RECHECK_MS; ; delay *= 2) {
      yield* Effect.sleep(delay);
      yield* Effect.forEach(
        Array.from(failedForNow),
        (route) =>
          checkRoute(route).pipe(
            Effect.timeoutOption(ROUTE_CHECK_TIMEOUT_MS),
            Effect.scoped,
            Effect.flatMap((check) =>
              Option.contains(check, "answered") ? attempt(route) : Effect.void,
            ),
          ),
        { concurrency: "unbounded", discard: true },
      );
    }
  });
  const select = Effect.gen(function* () {
    for (const tier of tiers) {
      // A cooled-down route drops soon after it connects, so it never starts beside a slow one.
      yield* attemptsSettled;
      yield* attemptTier(tier);
    }
    yield* Effect.raceFirst(attemptSlow(), recheckFailed());
    for (const tier of tiers) {
      for (const route of tier) {
        if (silentRoutes.has(route)) yield* attempt(route, true);
      }
    }
    yield* attemptsSettled;
    return yield* (
      failure ??
      new ConnectionTransientError({
        reason: "endpoint-unavailable",
        ...translatableDetail(
          msg`${{ host: entry.target.label }} did not answer on any saved route.`,
        ),
      })
    );
  });
  return yield* Effect.raceFirst(Deferred.await(winner), select).pipe(
    // A losing socket can take a second to close, which the winner need not wait for.
    Effect.ensuring(
      Scope.close(attempts, Exit.void).pipe(
        Effect.forkIn(connectionScope, { startImmediately: true }),
      ),
    ),
  );
});

export const preflightRoute = <R>(
  route: ConnectionRoute,
  check: Effect.Effect<RouteCheck, never, R>,
  prepare: Effect.Effect<PreparedConnection, ConnectionAttemptError>,
): Effect.Effect<RoutePreflight, never, R> =>
  check.pipe(
    Effect.filterOrElse(
      (check): check is Exclude<RouteCheck, "answered"> => check !== "answered",
      () =>
        Effect.gen(function* () {
          const expiresAtNanos = (yield* Clock.monotonicTimeNanos) + PREFLIGHT_VALIDITY_NANOS;
          const prepared = yield* prepare;
          return { route, prepared, expiresAtNanos } satisfies PreparedRoute;
        }).pipe(
          Effect.catch((error) =>
            Effect.succeed<RoutePreflight>(
              isHostCredentialRefusal(error) ? "refused" : "unprepared",
            ),
          ),
        ),
    ),
  );

/** @public */
export const make = Effect.gen(function* () {
  const resolver = yield* ConnectionResolver.ConnectionResolver;
  const sessions = yield* RpcSession.RpcSessionFactory;
  const httpClient = yield* HttpClient.HttpClient;
  const { appState, timersStopWhenClosed } = Option.getOrElse(
    yield* Effect.serviceOption(ConnectionWakeups.ConnectionWakeups),
    () => ({ appState: undefined, timersStopWhenClosed: false }),
  );
  const routeWaits = (): RouteWaits => ({
    ...(timersStopWhenClosed ? { appClosed: ConnectionWakeups.awaitAppClosed(appState) } : {}),
    ...(ConnectionWakeups.isAppClosed(appState?.current())
      ? { appOpened: ConnectionWakeups.awaitAppOpened(appState) }
      : {}),
  });
  const remote = yield* Effect.serviceOption(
    RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization,
  );

  // The descriptor is public, so this sends no credential to whatever
  // answers at a saved LAN address on a different network.
  const checkDescriptor = <E, R>(
    httpBaseUrl: Effect.Effect<string, E, R>,
    environmentId: string,
    timeoutMs: number,
    keepsItsHost: (resolved: string) => boolean,
  ) =>
    httpBaseUrl.pipe(
      Effect.flatMap((resolved) =>
        fetchRemoteEnvironmentDescriptor({
          httpBaseUrl: resolved,
          timeoutMs,
          // A hedge waits 2s, so within a 2.5s check a second request would only run for 500ms.
          hedge: timeoutMs > ROUTE_CHECK_TIMEOUT_MS,
        }).pipe(
          Effect.option,
          // The connect this check leads to skips its own read. Every answer, even a
          // failure, replaces what an older check remembered.
          Effect.tap((descriptor) =>
            Option.isSome(remote)
              ? remote.value.rememberCheckedDescriptor(resolved, descriptor, keepsItsHost(resolved))
              : Effect.void,
          ),
        ),
      ),
      Effect.map((descriptor): RouteCheck =>
        Option.exists(descriptor, (value) => value.environmentId === environmentId)
          ? "answered"
          : "silent",
      ),
      Effect.timeoutOrElse({
        duration: timeoutMs,
        orElse: () => Effect.succeed<RouteCheck>("silent"),
      }),
      Effect.orElseSucceed((): RouteCheck => "silent"),
      // A cached descriptor would answer for a host that cannot be reached.
      Effect.provideService(FetchHttpClient.RequestInit, { cache: "no-store" }),
      Effect.provideService(HttpClient.HttpClient, httpClient),
    );

  const checkRoute = (entry: ConnectionCatalogEntry, route: ConnectionRoute, timeoutMs: number) => {
    const httpBaseUrl = routeHttpBaseUrl(route);
    if (httpBaseUrl === null) return Effect.succeed<RouteCheck>("unchecked");
    return checkDescriptor(
      leaseRouteOrigin(route, httpBaseUrl),
      entry.target.environmentId,
      timeoutMs,
      // A relay tunnel's plain http origin is not the route's own address, but the tunnel
      // proved the key that names the host.
      (resolved) =>
        resolved.startsWith("https:") ||
        connectionRouteKind(route) === "relay" ||
        (resolved === httpBaseUrl && routeKeepsItsHost(route)),
    ).pipe(
      Effect.withSpan("ConnectionDriver.checkRoute", {
        attributes: { "connection.target.kind": route.target._tag },
      }),
    );
  };

  // A relay session's httpBaseUrl is already its tunnel's origin, so the request
  // takes the session's own path to the host.
  const checkHost = (prepared: PreparedConnection) =>
    checkDescriptor(
      Effect.succeed(prepared.httpBaseUrl),
      prepared.environmentId,
      ROUTE_CHECK_TIMEOUT_MS,
      (resolved) => resolved.startsWith("https:") || prepared.connectionMethod === "relay",
    ).pipe(
      Effect.withSpan("ConnectionDriver.checkHost", {
        attributes: { "connection.target.kind": prepared.target._tag },
      }),
    );

  // Header-authenticated sockets skip the ticket request, so a refused upgrade
  // looks like any transport failure until a ticket request asks the host why.
  const explainRefusedHandshake = (
    prepared: PreparedConnection,
    session: RpcSession.RpcSession,
  ): RpcSession.RpcSession => {
    const bearerToken =
      prepared.socketHeaders !== undefined && prepared.httpAuthorization?._tag === "Bearer"
        ? prepared.httpAuthorization.token
        : undefined;
    if (bearerToken === undefined) return session;
    return {
      ...session,
      opened: session.opened.pipe(
        Effect.catchIf(
          (error) => error._tag === "ConnectionTransientError" && error.reason === "transport",
          (transportError) =>
            issueRemoteWebSocketTicket({
              httpBaseUrl: prepared.httpBaseUrl,
              bearerToken,
              use: "rpc",
              timeoutMs: ROUTE_CHECK_TIMEOUT_MS,
            }).pipe(
              Effect.mapError((error) =>
                mapRemoteEnvironmentError(error, prepared.connectionMethod),
              ),
              Effect.provideService(HttpClient.HttpClient, httpClient),
              Effect.matchEffect({
                onSuccess: () => Effect.fail(transportError),
                onFailure: (mapped) =>
                  Effect.fail(isHostCredentialRefusal(mapped) ? mapped : transportError),
              }),
            ),
        ),
      ),
    };
  };

  const connect = Effect.fn("ConnectionDriver.connect")(function* (
    entry: ConnectionCatalogEntry,
    reportProgress: (progress: ConnectionDriverProgress) => Effect.Effect<void>,
    options?: ConnectOptions,
  ) {
    const target = entry.target;
    yield* Effect.annotateCurrentSpan({
      "connection.environment.id": target.environmentId,
      "connection.target.kind": target._tag,
      "connection.route.count": connectionRoutes(entry).length,
    });
    yield* reportProgress({ stage: "preparing" });
    const now = yield* Clock.monotonicTimeNanos;
    const fresh = <A extends { readonly expiresAtNanos: bigint }>(evidence: A | undefined) =>
      evidence !== undefined && evidence.expiresAtNanos > now ? evidence : undefined;
    const freshPreflight = fresh(options?.preflight);
    const answered = fresh(options?.answered);
    const preparationFor = (route: ConnectionRoute) =>
      freshPreflight !== undefined && Equal.equals(freshPreflight.route, route)
        ? freshPreflight
        : undefined;
    const trusted = new Set<ConnectionRoute>();
    return yield* connectOverRoutes(
      entry,
      (route) => {
        const evidence =
          preparationFor(route) !== undefined ||
          (answered !== undefined && Equal.equals(answered.route, route));
        // Earlier evidence stands in for the first check only. A recheck follows a failure.
        if (!evidence || trusted.has(route))
          return checkRoute(entry, route, LATE_ROUTE_CHECK_TIMEOUT_MS);
        trusted.add(route);
        return Effect.succeed<RouteCheck>("answered");
      },
      Effect.fnUntraced(function* (route, reportProgress) {
        yield* reportProgress({ stage: "preparing", target: route.target });
        const cached = preparationFor(route);
        const prepared =
          cached !== undefined && cached.expiresAtNanos > (yield* Clock.monotonicTimeNanos)
            ? cached.prepared
            : yield* resolver
                .prepare(routeEntry(entry, route))
                .pipe(Effect.tapError(() => reportProgress({ stage: "preparing" })));
        yield* reportProgress({ stage: "opening", prepared });
        const session = yield* sessions.connect(prepared);
        yield* reportProgress({ stage: "synchronizing", prepared, session });
        return {
          prepared,
          session: explainRefusedHandshake(prepared, session),
        } satisfies RouteConnection;
      }),
      reportProgress,
      options,
      routeWaits(),
    );
  });

  const preflight = (entry: ConnectionCatalogEntry, route: ConnectionRoute) =>
    preflightRoute(
      route,
      sendsTokenInClear(connectionRoutes(entry), route)
        ? Effect.succeed("silent" as const)
        : checkRoute(entry, route, ROUTE_CHECK_TIMEOUT_MS),
      resolver.prepare(routeEntry(entry, route)),
    ).pipe(Effect.scoped, Effect.withSpan("ConnectionDriver.preflight"));

  return ConnectionDriver.of({
    connect,
    checkRoute: Effect.fn("ConnectionDriver.checkRoute")(function (entry, route) {
      return Effect.scoped(checkRoute(entry, route, ROUTE_CHECK_TIMEOUT_MS));
    }),
    preflight,
    checkHost,
  });
});

export const layer = Layer.effect(ConnectionDriver, make);
