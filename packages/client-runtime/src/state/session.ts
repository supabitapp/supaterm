import * as Function from "effect/Function";
import {
  type AuthEnvironmentScope,
  type AuthSessionState,
  sessionGrantsScope,
} from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  EnvironmentAuthInvalidError,
  EnvironmentOperationForbiddenError,
  EnvironmentScopeRequiredError,
} from "@supaterm/contracts/environmentHttp";
import type { ServerConfig } from "@supaterm/contracts/server";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as HttpClient from "effect/http/HttpClient";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import * as EnvironmentRegistry from "../connection/registry.ts";
import type { ConnectionRoute } from "../connection/catalog.ts";
import {
  measureConnectionRouteLatency,
  type ConnectionRouteLatency,
} from "../connection/routeLatency.ts";
import { connectionRouteId, relayRouteIdentity } from "../connection/routes.ts";
import type { PreparedConnection } from "../connection/model.ts";
import type { RelayPath } from "@supaterm/shared/relay/loopbackPool";
import { RelayGateway } from "../relay/gateway.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import { RemoteEnvironmentAuthUndeclaredStatusError } from "../rpc/http.ts";
import type { PingLatency, RpcSession } from "../rpc/session.ts";
import { groupUpdates } from "./groupedUpdates.ts";
import {
  EnvironmentSessions,
  initialConfigChanges,
  loadEnvironmentSessionState,
  preparedConnectionChanges,
  SessionHttpClientUnavailable,
  transportSessionChanges,
} from "./environmentSessions.ts";

export {
  fetchEnvironmentSessionState,
  loadEnvironmentSessionState,
  SessionHttpClientUnavailable,
} from "./environmentSessions.ts";
export * as EnvironmentSessions from "./environmentSessions.ts";

const SESSION_STATE_RETRY_BASE_MS = 2_000;
const SESSION_STATE_RETRY_MAX_MS = 60_000;

/**
 * How long a failed session state read waits before asking again, after `failures` failures in
 * a row on one connection: doubling from 2 seconds, at most a minute.
 */
export const sessionStateRetryDelayMs = (failures: number) =>
  Math.min(SESSION_STATE_RETRY_BASE_MS * 2 ** failures, SESSION_STATE_RETRY_MAX_MS);

const isSessionRejectionError = Schema.is(
  Schema.Union([
    EnvironmentAuthInvalidError,
    EnvironmentScopeRequiredError,
    EnvironmentOperationForbiddenError,
  ]),
);

/**
 * True only when the host said no: its session lacks the scope, or it rejected the credential.
 * A lookup that is still pending or failed on the network is not a denial.
 */
export function sessionDeniesScope(
  result: AsyncResult.AsyncResult<AuthSessionState, unknown>,
  scope: AuthEnvironmentScope,
): boolean {
  if (result._tag === "Success") return !sessionGrantsScope(result.value, scope);
  return result._tag === "Failure" && isSessionRejection(result.cause);
}

const isRemoteEnvironmentAuthUndeclaredStatusError = Schema.is(
  RemoteEnvironmentAuthUndeclaredStatusError,
);

function isSessionRejection(cause: Cause.Cause<unknown>): boolean {
  const error = Option.getOrNull(Cause.findErrorOption(cause));
  if (isRemoteEnvironmentAuthUndeclaredStatusError(error)) {
    return error.status === 401 || error.status === 403;
  }
  return isSessionRejectionError(error);
}

const sharedOrDirectSessionStream = <A>(
  select: (sessions: EnvironmentSessions["Service"]) => Stream.Stream<A>,
  fallback: Stream.Stream<A, never, EnvironmentRegistry.EnvironmentRegistry>,
) =>
  Stream.unwrap(
    Effect.serviceOption(EnvironmentSessions).pipe(
      Effect.map(Option.match({ onNone: () => fallback, onSome: select })),
    ),
  );

function makeEnvironmentSessionAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, E>,
) {
  const initialConfigAtom = Atom.family((environmentId: EnvironmentId) =>
    groupUpdates(
      runtime.atom(
        sharedOrDirectSessionStream(
          (sessions) => sessions.initialConfig(environmentId),
          initialConfigChanges(environmentId),
        ),
        { initialValue: Option.none() },
      ),
    ),
  );

  // This is only the bootstrap config captured when a transport session is
  // established. Consumers that need current provider/settings state must use
  // createServerEnvironmentAtoms(...).configValueAtom instead.
  const initialConfigValueAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): ServerConfig | null =>
      Function.pipe(
        get(initialConfigAtom(environmentId)),
        AsyncResult.value,
        Option.flatten,
        Option.getOrNull,
      ),
    ).pipe(Atom.withLabel(`environment-config-value:${environmentId}`)),
  );

  const preparedConnectionAtom = Atom.family((environmentId: EnvironmentId) =>
    runtime.atom(
      sharedOrDirectSessionStream(
        (sessions) => sessions.preparedConnection(environmentId),
        preparedConnectionChanges(environmentId),
      ),
      {
        initialValue: Option.none<PreparedConnection>(),
      },
    ),
  );

  const preparedConnectionValueAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) =>
      AsyncResult.getOrElse(get(preparedConnectionAtom(environmentId)), () =>
        Option.none<PreparedConnection>(),
      ),
    ).pipe(Atom.withLabel(`environment-prepared-connection:${environmentId}`)),
  );

  const transportSessionAtom = Atom.family((environmentId: EnvironmentId) =>
    runtime.atom(
      sharedOrDirectSessionStream(
        (sessions) => sessions.transportSession(environmentId),
        transportSessionChanges(environmentId),
      ),
      { initialValue: Option.none() },
    ),
  );

  // Keyed on the transport session, so each reconnect re-runs the fetch and picks up re-pairing
  // scopes. A transient failure retries quickly before it settles; a settled failure retries with
  // a backoff that restarts per connection, since a failed read shows as missing grants.
  const sessionStateAtom = Atom.family((environmentId: EnvironmentId) => {
    let consecutiveFailures = 0;
    let backoffConnection: RpcSession | null = null;
    return runtime
      .atom((get) => {
        const prepared = Option.getOrNull(get(preparedConnectionValueAtom(environmentId)));
        // A fetch that failed mid-reconnect cannot outlive the socket that recovered.
        const connection = AsyncResult.getOrElse(get(transportSessionAtom(environmentId)), () =>
          Option.none(),
        );
        if (prepared === null || Option.isNone(connection)) {
          return Effect.never;
        }
        if (connection.value !== backoffConnection) {
          backoffConnection = connection.value;
          consecutiveFailures = 0;
        }
        return loadEnvironmentSessionState(prepared).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              consecutiveFailures = 0;
            }),
          ),
          Effect.tapError(() => {
            const delayMs = sessionStateRetryDelayMs(consecutiveFailures);
            consecutiveFailures += 1;
            return Effect.sleep(delayMs).pipe(
              Effect.andThen(Effect.sync(() => get.refreshSelf())),
              Effect.forkScoped,
            );
          }),
        );
      })
      .pipe(
        Atom.swr({ staleTime: 30_000, revalidateOnMount: true }),
        Atom.setIdleTTL(5 * 60_000),
        Atom.withLabel(`environment-session-state:${environmentId}`),
      );
  });

  const sessionStateValueAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make(
      (get): AuthSessionState | null =>
        AsyncResult.getOrElse(get(sessionStateAtom(environmentId)), () => null) ?? null,
    ).pipe(Atom.withLabel(`environment-session-state-value:${environmentId}`)),
  );

  // Structural keys keep a reorder or a newly allocated route wrapper from rechecking it.
  const makeLatencyResult = (route: ConnectionRoute, active: boolean) =>
    runtime
      .atom((get) => {
        if (route.target._tag !== "SshConnectionTarget") {
          let preparedOrigin: string | undefined;
          if (active) {
            const prepared = get(preparedConnectionValueAtom(route.target.environmentId));
            if (
              Option.isNone(prepared) ||
              connectionRouteId(prepared.value.target) !== connectionRouteId(route.target)
            )
              return Effect.succeed<ConnectionRouteLatency>({ status: "unmeasured" });
            get(relayRouteTransportAtom(route));
            preparedOrigin = prepared.value.httpBaseUrl;
          }
          return Effect.gen(function* () {
            const client = yield* Effect.serviceOption(HttpClient.HttpClient);
            if (Option.isNone(client)) return yield* new SessionHttpClientUnavailable();
            return yield* measureConnectionRouteLatency({ route, preparedOrigin }).pipe(
              Effect.provideService(HttpClient.HttpClient, client.value),
            );
          });
        }
        const environmentId = route.target.environmentId;
        const config = get(initialConfigValueAtom(environmentId));
        const prepared = get(preparedConnectionValueAtom(environmentId));
        if (
          config === null ||
          Option.isNone(prepared) ||
          connectionRouteId(prepared.value.target) !== connectionRouteId(route.target)
        ) {
          return Effect.succeed<ConnectionRouteLatency>({ status: "unmeasured" });
        }
        return EnvironmentRegistry.EnvironmentRegistry.pipe(
          Effect.flatMap((registry) =>
            registry.run(
              environmentId,
              Effect.gen(function* () {
                const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
                const session = yield* SubscriptionRef.get(supervisor.session);
                const current = yield* SubscriptionRef.get(supervisor.prepared);
                if (
                  Option.isNone(session) ||
                  Option.isNone(current) ||
                  connectionRouteId(current.value.target) !== connectionRouteId(route.target)
                ) {
                  return { status: "unmeasured" } as const;
                }
                const client = yield* Effect.serviceOption(HttpClient.HttpClient);
                if (Option.isNone(client)) return yield* new SessionHttpClientUnavailable();
                return yield* measureConnectionRouteLatency({
                  route,
                  sshProbe: session.value.probe,
                }).pipe(Effect.provideService(HttpClient.HttpClient, client.value));
              }),
            ),
          ),
        );
      })
      .pipe(
        Atom.swr({ staleTime: 30_000, revalidateOnMount: true }),
        Atom.setIdleTTL(30_000),
        Atom.withLabel(
          `environment-route-latency:${route.target.environmentId}:${connectionRouteId(route.target)}`,
        ),
      );
  const activeLatency = Atom.family((route: ConnectionRoute) => makeLatencyResult(route, true));
  const probeLatency = Atom.family((route: ConnectionRoute) => makeLatencyResult(route, false));
  const latencyValue = Atom.family((resultAtom: ReturnType<typeof makeLatencyResult>) =>
    Atom.make((get): ConnectionRouteLatency | null => {
      const result = get(resultAtom);
      return result._tag === "Initial"
        ? null
        : AsyncResult.getOrElse(result, (): ConnectionRouteLatency => ({ status: "unreachable" }));
    }),
  );
  const pingLatencyAtom = Atom.family((environmentId: EnvironmentId) =>
    runtime.atom((get): Stream.Stream<PingLatency | null> => {
      const session = AsyncResult.getOrElse(get(transportSessionAtom(environmentId)), () =>
        Option.none<RpcSession>(),
      );
      const readings = Option.getOrUndefined(session)?.pingLatency ?? Stream.empty;
      return Stream.concat(Stream.succeed(null), readings);
    }),
  );
  // The connection's own pings keep the reading current; a probe covers the time before the first.
  const latencyInUse = Atom.family((route: ConnectionRoute) =>
    Atom.make((get): ConnectionRouteLatency | null => {
      const probe = get(activeLatency(route));
      const probed = get(latencyValue(activeLatency(route)));
      if (probed === null || probed.status === "unmeasured") return probed;
      const ping = AsyncResult.getOrElse(
        get(pingLatencyAtom(route.target.environmentId)),
        () => null,
      );
      if (ping === null) return probed;
      const probedSince =
        probe._tag === "Success" &&
        probed.status === "reachable" &&
        probe.timestamp > ping.measuredAtMs;
      return probedSince ? probed : { status: "reachable", latencyMs: ping.latencyMs };
    }),
  );
  const routeLatencyAtoms = (route: ConnectionRoute, inUse = false) =>
    inUse
      ? { resultAtom: activeLatency(route), latencyAtom: latencyInUse(route) }
      : { resultAtom: probeLatency(route), latencyAtom: latencyValue(probeLatency(route)) };

  const relayGatewayAtom = runtime.atom(Effect.serviceOption(RelayGateway));
  const relayTransportAtom = Atom.family((identity: string) =>
    Atom.make((get): RelayPath | undefined => {
      const gateway = Option.getOrUndefined(
        Option.flatten(AsyncResult.value(get(relayGatewayAtom))),
      );
      if (gateway === undefined) return undefined;
      get.addFinalizer(gateway.subscribe(() => get.setSelf(gateway.path(identity))));
      return gateway.path(identity);
    }).pipe(Atom.withLabel(`relay-transport:${identity}`)),
  );
  const noRelayTransportAtom = Atom.make<RelayPath | undefined>(undefined).pipe(
    Atom.withLabel("relay-transport:none"),
  );
  const relayRouteTransportAtom = (route: ConnectionRoute) => {
    const identity = relayRouteIdentity(route);
    return identity === null ? noRelayTransportAtom : relayTransportAtom(identity);
  };

  return {
    initialConfigAtom,
    initialConfigValueAtom,
    preparedConnectionAtom,
    preparedConnectionValueAtom,
    sessionStateAtom,
    sessionStateValueAtom,
    routeLatencyAtoms,
    relayRouteTransportAtom,
    transportSessionAtom,
  };
}

const sessionAtomsByRuntime = new WeakMap<object, ReturnType<typeof makeEnvironmentSessionAtoms>>();

export function createEnvironmentSessionAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, E>,
): ReturnType<typeof makeEnvironmentSessionAtoms<R, E>> {
  const existing = sessionAtomsByRuntime.get(runtime);
  if (existing) return existing as ReturnType<typeof makeEnvironmentSessionAtoms<R, E>>;
  const atoms = makeEnvironmentSessionAtoms(runtime);
  sessionAtomsByRuntime.set(runtime, atoms);
  return atoms;
}
