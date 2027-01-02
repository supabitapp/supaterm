import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { WS_METHODS } from "@supaterm/contracts/rpc";
import type { ServerConfig } from "@supaterm/contracts/server";
import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Random from "effect/Random";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import * as Tracer from "effect/Tracer";

import * as Gateway from "../relay/gateway.ts";
import type { WsRpcProtocolClient } from "../rpc/protocol.ts";
import {
  BearerConnectionProfile,
  type ConnectionCatalogEntry,
  type ConnectionRoute,
} from "./catalog.ts";
import * as Connectivity from "./connectivity.ts";
import * as ConnectionDriver from "./driver.ts";
import {
  ConnectionBlockedError,
  ConnectionTransientError,
  BearerConnectionTarget,
  PrimaryConnectionTarget,
  SshConnectionTarget,
  type ConnectionAttemptError,
  type ConnectionTarget,
  type NetworkStatus,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "./model.ts";
import * as RpcSession from "../rpc/session.ts";
import { presentConnectionState } from "./presentation.ts";
import {
  connectionRouteId,
  entryWithRoutes,
  mergeLearnedRoutes,
  relayRouteIdentity,
} from "./routes.ts";
import * as EnvironmentSupervisor from "./supervisor.ts";
import * as ConnectionWakeups from "./wakeups.ts";

const TARGET = new PrimaryConnectionTarget({
  environmentId: EnvironmentId.make("environment-1"),
  label: "Test environment",
  httpBaseUrl: "https://environment.example.test",
  wsBaseUrl: "wss://environment.example.test",
});

const TARGET_ENTRY: ConnectionCatalogEntry = {
  target: TARGET,
  profile: Option.none(),
  enabled: true,
};
const LAN_TARGET = new BearerConnectionTarget({
  environmentId: TARGET.environmentId,
  label: TARGET.label,
  connectionId: "lan",
});
const TAILNET_TARGET = new BearerConnectionTarget({
  environmentId: TARGET.environmentId,
  label: TARGET.label,
  connectionId: "tailnet",
});
const LAN_ROUTE: ConnectionRoute = {
  target: LAN_TARGET,
  profile: Option.some(
    new BearerConnectionProfile({
      connectionId: "lan",
      environmentId: TARGET.environmentId,
      label: TARGET.label,
      httpBaseUrl: "http://192.168.1.2:4389/",
      wsBaseUrl: "ws://192.168.1.2:4389/",
    }),
  ),
};
const routeAt = (httpBaseUrl: string): ConnectionRoute => ({
  target: TAILNET_TARGET,
  profile: Option.some(
    new BearerConnectionProfile({
      connectionId: "tailnet",
      environmentId: TARGET.environmentId,
      label: TARGET.label,
      httpBaseUrl,
      wsBaseUrl: httpBaseUrl.replace(/^http/, "ws"),
    }),
  ),
});
const TAILNET_ROUTE = routeAt("http://100.100.1.2:4389/");
const RELAY_TARGET = new BearerConnectionTarget({
  environmentId: TARGET.environmentId,
  label: TARGET.label,
  connectionId: "relay",
});
const RELAY_ROUTE: ConnectionRoute = {
  target: RELAY_TARGET,
  profile: Option.some(
    new BearerConnectionProfile({
      connectionId: "relay",
      environmentId: TARGET.environmentId,
      label: TARGET.label,
      httpBaseUrl: `https://${"11".repeat(16)}.${"22".repeat(16)}.relay.supaterm.alt/`,
      wsBaseUrl: `wss://${"11".repeat(16)}.${"22".repeat(16)}.relay.supaterm.alt/`,
    }),
  ),
};

const LAN_ENTRY: ConnectionCatalogEntry = { ...LAN_ROUTE, enabled: true };
const RELAY_ENTRY: ConnectionCatalogEntry = { ...RELAY_ROUTE, enabled: true };

const PREPARED_CONNECTION: PreparedConnection = {
  environmentId: TARGET.environmentId,
  label: TARGET.label,
  httpBaseUrl: TARGET.httpBaseUrl,
  socketUrl: "wss://environment.example.test/ws",
  httpAuthorization: null,
  target: TARGET,
};

const TEST_RPC_CLIENT = {} as WsRpcProtocolClient;

const SSH_ENTRY: ConnectionCatalogEntry = {
  target: new SshConnectionTarget({
    environmentId: TARGET.environmentId,
    label: TARGET.label,
    connectionId: "ssh-connection",
  }),
  profile: Option.none(),
  enabled: true,
};

function transient(message = "Connection failed.") {
  return new ConnectionTransientError({
    reason: "transport",
    detail: message,
  });
}

function blocked(message = "Authentication required.") {
  return new ConnectionBlockedError({
    reason: "authentication",
    detail: message,
  });
}

function hostRefusal() {
  return new ConnectionBlockedError({
    reason: "authentication",
    detail: "The environment credential is invalid.",
    hop: "server",
  });
}

function preparedFor(target: ConnectionTarget): PreparedConnection {
  return { ...PREPARED_CONNECTION, target };
}

const LAN_THEN_TAILNET_ENTRY: ConnectionCatalogEntry = {
  ...LAN_ROUTE,
  alternateRoutes: [TAILNET_ROUTE],
  enabled: true,
};
function awaitState(
  state: SubscriptionRef.SubscriptionRef<SupervisorConnectionState>,
  predicate: (value: SupervisorConnectionState) => boolean,
) {
  return SubscriptionRef.changes(state).pipe(
    Stream.filter(predicate),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
  );
}

const makeHarness = Effect.fn("TestConnectionHarness.make")(function* (options?: {
  readonly backgrounded?: boolean;
  readonly networkStatus?: NetworkStatus;
  readonly prepare?: (
    attempt: number,
    target: ConnectionTarget,
  ) => Effect.Effect<PreparedConnection, ConnectionAttemptError>;
  readonly opened?: (attempt: number) => Effect.Effect<void, ConnectionAttemptError>;
  readonly ready?: (attempt: number) => Effect.Effect<void, ConnectionAttemptError>;
  readonly release?: (attempt: number) => Effect.Effect<void>;
  readonly probe?: (attempt: number) => Effect.Effect<void, ConnectionAttemptError>;
  readonly checkRoute?: (route: ConnectionRoute) => Effect.Effect<ConnectionDriver.RouteCheck>;
  readonly checkHost?: (prepared: PreparedConnection) => Effect.Effect<ConnectionDriver.RouteCheck>;
  readonly preflight?: (route: ConnectionRoute) => Effect.Effect<ConnectionDriver.RoutePreflight>;
  readonly diagnose?: RpcSession.RpcSession["diagnose"];
  readonly inboundFrames?: Effect.Effect<number>;
  readonly awaitRequest?: Effect.Effect<void>;
  readonly awaitingReply?: (attempt: number) => Effect.Effect<boolean>;
  readonly configChanges?: Stream.Stream<ServerConfig>;
  readonly serverGetConfig?: (
    attempt: number,
  ) => Effect.Effect<ServerConfig, ConnectionAttemptError>;
}) {
  const networkStatus = yield* SubscriptionRef.make<NetworkStatus>(
    options?.networkStatus ?? "online",
  );
  const prepareCount = yield* Ref.make(0);
  const sessionCount = yield* Ref.make(0);
  const releaseCount = yield* SubscriptionRef.make(0);
  const wakeups = yield* SubscriptionRef.make<{
    readonly sequence: number;
    readonly reason: ConnectionWakeups.ConnectionWakeup;
  }>({
    sequence: 0,
    reason: "application-active",
  });
  const closedSessions = yield* Ref.make<
    ReadonlyArray<Deferred.Deferred<never, ConnectionTransientError>>
  >([]);

  const connectivity = Connectivity.Connectivity.of({
    status: SubscriptionRef.get(networkStatus),
    changes: SubscriptionRef.changes(networkStatus),
  });

  const prepare = Effect.fn("TestConnectionDriver.prepare")(function* (target: ConnectionTarget) {
    const attempt = yield* Ref.updateAndGet(prepareCount, (count) => count + 1);
    if (options?.prepare) {
      return yield* options.prepare(attempt, target);
    }
    return PREPARED_CONNECTION;
  });

  const connect = Effect.fn("TestConnectionDriver.connect")(function* (
    entry: ConnectionCatalogEntry,
    reportProgress: (progress: ConnectionDriver.ConnectionDriverProgress) => Effect.Effect<void>,
    connectOptions?: ConnectionDriver.ConnectOptions,
  ) {
    yield* reportProgress({ stage: "preparing" });
    return yield* ConnectionDriver.connectOverRoutes(
      entry,
      (route) => options?.checkRoute?.(route) ?? Effect.succeed("unchecked"),
      Effect.fnUntraced(function* (route, reportProgress) {
        yield* reportProgress({ stage: "preparing" });
        const prepared = { ...(yield* prepare(route.target)), target: route.target };
        yield* reportProgress({ stage: "opening", prepared });

        const attempt = yield* Ref.updateAndGet(sessionCount, (count) => count + 1);
        const closed = yield* Deferred.make<never, ConnectionTransientError>();
        yield* Ref.update(closedSessions, (sessions) => [...sessions, closed]);

        const session = yield* Effect.acquireRelease(
          Effect.succeed({
            client: options?.serverGetConfig
              ? ({
                  [WS_METHODS.serverGetConfig]: () => options.serverGetConfig!(attempt),
                } as unknown as WsRpcProtocolClient)
              : TEST_RPC_CLIENT,
            initialConfig: Effect.die(new Error("Initial config is not used by supervisor tests.")),
            configChanges: options?.configChanges ?? Stream.empty,
            subscribeServerConfig: (input) => TEST_RPC_CLIENT.subscribeServerConfig(input),
            opened: options?.opened?.(attempt) ?? Effect.void,
            ready: options?.ready?.(attempt) ?? Effect.void,
            probe: options?.probe?.(attempt) ?? Effect.void,
            diagnose: options?.diagnose,
            inboundFrames: options?.inboundFrames ?? Effect.succeed(0),
            ...(options?.awaitRequest && { awaitRequest: options.awaitRequest }),
            awaitingReply: options?.awaitingReply?.(attempt) ?? Effect.succeed(false),
            closed: Deferred.await(closed),
          } satisfies RpcSession.RpcSession),
          () =>
            SubscriptionRef.update(releaseCount, (count) => count + 1).pipe(
              Effect.andThen(options?.release?.(attempt) ?? Effect.void),
            ),
        );

        yield* reportProgress({ stage: "synchronizing", prepared });
        return { prepared, session } satisfies ConnectionDriver.RouteConnection;
      }),
      reportProgress,
      connectOptions,
    );
  });

  const layerDependencies = Layer.mergeAll(
    Layer.succeed(Random.Random, {
      nextDoubleUnsafe: () => 1 - Number.EPSILON,
      nextIntUnsafe: () => 0,
    }),
    Layer.succeed(Connectivity.Connectivity, connectivity),
    Layer.succeed(
      ConnectionWakeups.ConnectionWakeups,
      ConnectionWakeups.ConnectionWakeups.of({
        isBackgrounded: Effect.succeed(options?.backgrounded ?? false),
        changes: SubscriptionRef.changes(wakeups).pipe(
          Stream.drop(1),
          Stream.map((event) => event.reason),
        ),
      }),
    ),
    Layer.succeed(
      ConnectionDriver.ConnectionDriver,
      ConnectionDriver.ConnectionDriver.of({
        connect,
        checkRoute: (_entry, route) =>
          options?.checkRoute?.(route) ?? Effect.succeed<ConnectionDriver.RouteCheck>("unchecked"),
        preflight: (_entry, route) =>
          options?.preflight?.(route) ??
          (
            options?.checkRoute?.(route) ?? Effect.succeed<ConnectionDriver.RouteCheck>("unchecked")
          ).pipe(
            Effect.filterOrElse(
              (check): check is Exclude<ConnectionDriver.RouteCheck, "answered"> =>
                check !== "answered",
              () =>
                Clock.monotonicTimeNanos.pipe(
                  Effect.map((now): ConnectionDriver.RoutePreflight => ({
                    route,
                    prepared: { ...PREPARED_CONNECTION, target: route.target },
                    expiresAtNanos: now + 10_000_000_000n,
                  })),
                ),
            ),
          ),
        checkHost: (prepared) =>
          options?.checkHost?.(prepared) ??
          Effect.succeed<ConnectionDriver.RouteCheck>("unchecked"),
      }),
    ),
  );

  return {
    dependencies: layerDependencies,
    prepareCount,
    sessionCount,
    releaseCount,
    awaitReleases: (count: number) =>
      SubscriptionRef.changes(releaseCount).pipe(
        Stream.filter((released) => released >= count),
        Stream.runHead,
      ),
    setNetworkStatus: (status: NetworkStatus) => SubscriptionRef.set(networkStatus, status),
    wake: (reason: ConnectionWakeups.ConnectionWakeup) =>
      SubscriptionRef.update(wakeups, (event) => ({
        sequence: event.sequence + 1,
        reason,
      })),
    resumeAfterLongBackground: Effect.fn("TestConnectionHarness.resumeAfterLongBackground")(
      function* (offlineMs = 0) {
        if (offlineMs > 0) yield* SubscriptionRef.set(networkStatus, "offline");
        yield* SubscriptionRef.update(wakeups, (event) => ({
          sequence: event.sequence + 1,
          reason: "application-background" as const,
        }));
        yield* TestClock.adjust("10 seconds");
        yield* SubscriptionRef.update(wakeups, (event) => ({
          sequence: event.sequence + 1,
          reason: "application-resumed" as const,
        }));
        if (offlineMs > 0) {
          yield* TestClock.adjust(offlineMs);
          yield* SubscriptionRef.set(networkStatus, "online");
        }
      },
    ),
    closeLatestSession: Effect.fn("TestConnectionHarness.closeLatestSession")(function* (
      exit: Exit.Exit<never, ConnectionTransientError> = Exit.fail(transient("Session closed.")),
    ) {
      const sessions = yield* Ref.get(closedSessions);
      const latest = sessions.at(-1);
      if (latest) {
        yield* Deferred.done(latest, exit);
      }
    }),
  };
});

describe("retryDelayMs", () => {
  it("doubles from 2 seconds to a 30 second cap, jittered within the upper half of each step", () => {
    const ceilings = [2_000, 4_000, 8_000, 16_000, 30_000];
    for (const [failureCount, ceiling] of [...ceilings, 30_000].entries()) {
      expect(EnvironmentSupervisor.retryDelayMs(failureCount, 0)).toBe(ceiling / 2);
      expect(EnvironmentSupervisor.retryDelayMs(failureCount, 0.5)).toBe((ceiling * 3) / 4);
      expect(EnvironmentSupervisor.retryDelayMs(failureCount, 1 - Number.EPSILON)).toBe(ceiling);
    }
  });
});

describe("EnvironmentSupervisor", () => {
  it.effect("records connection attempt outcomes with the original failure", () =>
    Effect.gen(function* () {
      const spans: Array<Tracer.NativeSpan> = [];
      const tracer = Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options);
          const end = span.end.bind(span);
          span.end = (endTime, exit) => {
            end(endTime, exit);
            spans.push(span);
          };
          return span;
        },
      });
      const firstFailure = transient();
      const harness = yield* makeHarness({
        prepare: (attempt) =>
          attempt === 1 ? Effect.fail(firstFailure) : Effect.succeed(PREPARED_CONNECTION),
      });
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies), Effect.withTracer(tracer));
      yield* awaitState(supervisor.state, (state) => state.phase === "backoff");
      yield* TestClock.adjust("3 seconds");
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      const attempts = spans.filter((span) => span.name === "environment.connection.attempt");
      expect(attempts).toHaveLength(2);
      const [failed, connected] = attempts;
      const failedExit = failed?.status._tag === "Ended" ? failed.status.exit : undefined;
      expect(failedExit && Exit.isFailure(failedExit) ? Cause.squash(failedExit.cause) : null).toBe(
        firstFailure,
      );
      expect(Object.fromEntries(failed?.attributes ?? [])).toMatchObject({
        "connection.outcome": "failed",
        "connection.failure.tag": "ConnectionTransientError",
        "connection.failure.reason": "transport",
      });
      expect(Object.fromEntries(connected?.attributes ?? [])).toMatchObject({
        "connection.outcome": "connected",
        "connection.route": "public",
      });
    }).pipe(Effect.provide(TestClock.layer())),
  );
  it.effect("keeps desktop activation parked while offline", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ networkStatus: "offline" });
      const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));
      yield* awaitState(supervisor.state, (state) => state.phase === "offline");
      yield* harness.wake("application-active");
      yield* TestClock.adjust("5 minutes");
      expect(yield* Ref.get(harness.prepareCount)).toBe(0);
      yield* harness.setNetworkStatus("online");
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("ignores a late offline report during the mobile resume attempt", () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const finish = yield* Deferred.make<PreparedConnection>();
      const harness = yield* makeHarness({
        backgrounded: true,
        prepare: () =>
          Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(finish))),
      });
      const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));
      yield* TestClock.adjust(1);
      yield* harness.wake("application-resumed");
      yield* Deferred.await(started);
      yield* harness.setNetworkStatus("offline");
      yield* TestClock.adjust(1);
      yield* Deferred.succeed(finish, PREPARED_CONNECTION);
      const resumed = yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      expect(resumed.network).toBe("offline");
      expect(yield* Ref.get(harness.prepareCount)).toBe(1);
      expect(yield* Ref.get(harness.sessionCount)).toBe(1);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("does not dial a mobile connection that starts in the background", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ backgrounded: true });
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));
      yield* TestClock.adjust("5 minutes");
      expect(yield* Ref.get(harness.prepareCount)).toBe(0);
      yield* harness.wake("application-resumed");
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      expect(yield* Ref.get(harness.sessionCount)).toBe(1);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("parks a background disconnect without errors or retry traffic", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* harness.wake("application-background");
      yield* harness.closeLatestSession(Exit.fail(transient("Backgrounded")));
      const parked = yield* awaitState(
        supervisor.state,
        (state) =>
          state.phase === "connecting" && state.generation === 1 && state.lastFailure === null,
      );
      expect(parked.retryAt).toBeNull();
      yield* harness.setNetworkStatus("offline");
      yield* TestClock.adjust("5 minutes");
      expect(yield* Ref.get(harness.prepareCount)).toBe(1);
      yield* harness.wake("application-resumed");
      const resumed = yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
      expect(resumed.lastFailure).toBeNull();
      expect(resumed.attempt).toBe(1);
      expect(resumed.network).toBe("offline");
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("cancels connection setup while backgrounded and restarts on return", () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const cancelled = yield* Deferred.make<void>();
      const harness = yield* makeHarness({
        prepare: (attempt) =>
          attempt === 1
            ? Deferred.succeed(started, undefined).pipe(
                Effect.andThen(Effect.never),
                Effect.onInterrupt(() => Deferred.succeed(cancelled, undefined)),
              )
            : Effect.succeed(PREPARED_CONNECTION),
      });
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));
      yield* Deferred.await(started);
      yield* harness.wake("application-background");
      yield* Deferred.await(cancelled);
      yield* TestClock.adjust("5 minutes");
      expect(yield* Ref.get(harness.prepareCount)).toBe(1);
      yield* harness.wake("application-resumed");
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      expect(yield* Ref.get(harness.prepareCount)).toBe(2);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("reconnects after a failed resume probe despite an offline report", () =>
    Effect.gen(function* () {
      const count = yield* Ref.make(0);
      const offlineProbed = yield* Deferred.make<void>();
      const harness = yield* makeHarness({
        probe: () =>
          Ref.updateAndGet(count, (value) => value + 1).pipe(
            Effect.flatMap((value) =>
              value === 1
                ? Deferred.succeed(offlineProbed, undefined).pipe(Effect.asVoid)
                : Effect.fail(transient()),
            ),
          ),
      });
      const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* harness.setNetworkStatus("offline");
      yield* Deferred.await(offlineProbed);
      yield* harness.wake("application-resumed");
      const resumed = yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
      expect(resumed.network).toBe("offline");
      expect(resumed.attempt).toBe(1);
    }),
  );

  it.effect("does not attempt a connection until it is desired", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY).pipe(
        Effect.provide(harness.dependencies),
      );

      expect((yield* SubscriptionRef.get(supervisor.state)).phase).toBe("available");
      expect(yield* Ref.get(harness.prepareCount)).toBe(0);
    }),
  );

  it.effect("does not let the initial connect signal cancel the first attempt", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY).pipe(
        Effect.provide(harness.dependencies),
      );

      yield* supervisor.connect;
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");

      expect(yield* Ref.get(harness.sessionCount)).toBe(1);
      expect(yield* SubscriptionRef.get(harness.releaseCount)).toBe(0);
    }),
  );

  it.effect("waits while offline and connects immediately when the network returns", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ networkStatus: "offline" });
      const supervisor = yield* EnvironmentSupervisor.make(RELAY_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "offline");
      expect(yield* Ref.get(harness.prepareCount)).toBe(0);

      yield* harness.setNetworkStatus("online");
      const ready = yield* awaitState(supervisor.state, (state) => state.phase === "connected");

      expect(ready).toMatchObject({
        desired: true,
        network: "online",
        phase: "connected",
        attempt: 1,
        generation: 1,
        lastFailure: null,
      });
      expect(yield* Ref.get(harness.prepareCount)).toBe(1);
    }),
  );

  it.effect("resumes before the network report catches up", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* harness.closeLatestSession();
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "backoff" && state.attempt === 1,
      );
      yield* harness.setNetworkStatus("offline");
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "offline" && state.attempt === 2,
      );

      yield* harness.wake("application-resumed");
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2 && state.attempt === 1,
      );
    }),
  );

  it.effect("retries forever with exponential backoff capped at 30 seconds", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        prepare: () => Effect.fail(transient()),
      });
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "backoff" && state.attempt === 1,
      );
      expect(yield* Ref.get(harness.prepareCount)).toBe(1);

      const delays = [2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000];
      for (const [index, delay] of delays.entries()) {
        yield* TestClock.adjust(delay - 1);
        expect(yield* Ref.get(harness.prepareCount)).toBe(index + 1);
        yield* TestClock.adjust(1);
        yield* awaitState(
          supervisor.state,
          (state) => state.phase === "backoff" && state.attempt === index + 2,
        );
      }

      expect(yield* Ref.get(harness.prepareCount)).toBe(delays.length + 1);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("explicit retry connects while the network still reports offline", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        networkStatus: "offline",
        prepare: () => Effect.sleep("1 second").pipe(Effect.as(PREPARED_CONNECTION)),
      });
      const supervisor = yield* EnvironmentSupervisor.make(RELAY_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "offline");
      // The loop wakes on the earlier signal and takes the retry's flag while
      // RetryRequested is still queued, so that signal must not cancel the attempt.
      yield* supervisor.connect;
      yield* supervisor.retryNow;
      yield* TestClock.adjust("1 second");
      const done = yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" || state.phase === "offline",
      );

      expect(done.phase).toBe("connected");
      expect(yield* Ref.get(harness.prepareCount)).toBe(1);
      expect(yield* SubscriptionRef.get(harness.releaseCount)).toBe(0);
    }),
  );

  it.effect.each([
    { label: "cancels connection setup", retry: false, phase: "offline", sessions: 0 },
  ])("an offline report during setup $label", ({ retry, phase, sessions }) =>
    Effect.gen(function* () {
      const firstAttemptStarted = yield* Deferred.make<void>();
      const harness = yield* makeHarness({
        prepare: () =>
          Deferred.succeed(firstAttemptStarted, undefined).pipe(
            Effect.andThen(Effect.sleep("1 second")),
            Effect.as(PREPARED_CONNECTION),
          ),
      });
      const supervisor = yield* EnvironmentSupervisor.make(RELAY_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* Deferred.await(firstAttemptStarted);
      if (retry) {
        yield* supervisor.retryNow;
      }
      yield* harness.setNetworkStatus("offline");
      yield* TestClock.adjust("1 second");
      const done = yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" || state.phase === "offline",
      );

      expect(done.phase).toBe(phase);
      expect(yield* Ref.get(harness.sessionCount)).toBe(sessions);
    }),
  );

  it.effect("connects to the primary environment while the device reports offline", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ networkStatus: "offline" });
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      const done = yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" || state.phase === "offline",
      );

      expect(done).toMatchObject({
        phase: "connected",
        network: "unknown",
        attempt: 1,
        lastFailure: null,
      });
      expect(yield* Ref.get(harness.prepareCount)).toBe(1);
    }),
  );

  it.effect("converts unexpected driver defects into retryable failures", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        prepare: (attempt) =>
          attempt === 1
            ? Effect.die(new Error("Native transport defect."))
            : Effect.succeed(PREPARED_CONNECTION),
      });
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      const failed = yield* awaitState(
        supervisor.state,
        (state) => state.phase === "backoff" && state.attempt === 1,
      );
      expect(failed).toMatchObject({
        lastFailure: {
          _tag: "ConnectionTransientError",
          reason: "transport",
          message: "Test environment connection failed unexpectedly.",
        },
      });

      yield* TestClock.adjust("3 seconds");
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      expect(yield* Ref.get(harness.prepareCount)).toBe(2);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("a fresh record for the waiting host interrupts relay backoff", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        prepare: (attempt, target) =>
          attempt === 1 ? Effect.fail(transient()) : Effect.succeed(preparedFor(target)),
      });
      let notify!: Gateway.RelayReport;
      const gateway = Gateway.layer({
        fetch: globalThis.fetch,
        open: async (_, report) => {
          notify = report;
          return { prepare: async () => "http://127.0.0.1:9000", close: async () => {} };
        },
      });
      yield* Effect.gen(function* () {
        const relay = yield* Gateway.RelayGateway;
        const address = relayRouteIdentity(RELAY_ROUTE)!;
        yield* Effect.promise(() => relay.resolve(address));
        const supervisor = yield* EnvironmentSupervisor.make(RELAY_ENTRY, {
          initiallyDesired: true,
        }).pipe(Effect.provide(harness.dependencies));
        yield* awaitState(supervisor.state, (state) => state.phase === "backoff");
        notify(undefined, true);
        yield* awaitState(supervisor.state, (state) => state.phase === "connected");
        expect(yield* Ref.get(harness.prepareCount)).toBe(2);
      }).pipe(Effect.provide(gateway));
    }),
  );

  it.effect("explicit retry interrupts the current backoff", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        prepare: (attempt) =>
          attempt === 1 ? Effect.fail(transient()) : Effect.succeed(PREPARED_CONNECTION),
      });
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "backoff");
      yield* supervisor.retryNow;
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");

      expect(yield* Ref.get(harness.prepareCount)).toBe(2);
    }),
  );

  it.effect.each(["network-changed", "offline-online"] as const)(
    "retries soon when the first attempt on a new network fails (%s)",
    (change) =>
      Effect.gen(function* () {
        let reachable = false;
        const harness = yield* makeHarness({
          prepare: () =>
            Effect.suspend(() =>
              reachable ? Effect.succeed(PREPARED_CONNECTION) : Effect.fail(transient()),
            ),
        });
        const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
          initiallyDesired: true,
        }).pipe(Effect.provide(harness.dependencies));
        yield* TestClock.adjust("2 minutes");

        if (change === "offline-online") {
          yield* harness.setNetworkStatus("offline");
          yield* harness.setNetworkStatus("online");
        } else yield* harness.wake("network-changed");
        yield* TestClock.adjust("500 millis");
        expect((yield* SubscriptionRef.get(supervisor.state)).phase).toBe("backoff");
        reachable = true;
        yield* TestClock.adjust("2 seconds");

        expect((yield* SubscriptionRef.get(supervisor.state)).phase).toBe("connected");
      }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("foregrounding during failed setup shortens one wait and preserves backoff", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        prepare: () => Effect.sleep("100 millis").pipe(Effect.andThen(Effect.fail(transient()))),
      });
      const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      for (const [index, delay] of [2_000, 2_000, 8_000].entries()) {
        if (index > 0) yield* harness.wake("application-active");
        yield* TestClock.adjust("100 millis");
        const state = yield* SubscriptionRef.get(supervisor.state);
        expect(state).toMatchObject({
          phase: "backoff",
          attempt: index + 1,
          retryAt: (yield* Clock.currentTimeMillis) + delay,
        });
        yield* TestClock.adjust(delay);
      }
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("keeps blocked failures idle until an external signal requests another attempt", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        prepare: (attempt) =>
          attempt === 1 ? Effect.fail(blocked()) : Effect.succeed(PREPARED_CONNECTION),
      });
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "blocked");
      yield* TestClock.adjust("1 hour");
      expect(yield* Ref.get(harness.prepareCount)).toBe(1);

      yield* supervisor.retryNow;
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      expect(yield* Ref.get(harness.prepareCount)).toBe(2);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("resets retries when activation wakes a blocked connection", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        prepare: (attempt) =>
          attempt === 1
            ? Effect.fail(transient())
            : attempt === 2
              ? Effect.fail(blocked())
              : Effect.succeed(PREPARED_CONNECTION),
      });
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "backoff" && state.attempt === 1,
      );
      yield* TestClock.adjust("3 seconds");
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "blocked" && state.attempt === 2,
      );

      yield* harness.wake("application-resumed");
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.attempt === 1,
      );
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("keeps a healthy session when resuming with an offline report", () =>
    Effect.gen(function* () {
      const probeCount = yield* Ref.make(0);
      const resumed = yield* Deferred.make<void>();
      const harness = yield* makeHarness({
        probe: () =>
          Ref.updateAndGet(probeCount, (count) => count + 1).pipe(
            Effect.andThen(Deferred.succeed(resumed, undefined)),
            Effect.asVoid,
          ),
      });
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* harness.setNetworkStatus("offline");
      yield* harness.wake("application-resumed");
      yield* Deferred.await(resumed);
      expect(yield* Ref.get(harness.sessionCount)).toBe(1);
      expect(yield* SubscriptionRef.get(harness.releaseCount)).toBe(0);
      expect(yield* SubscriptionRef.get(supervisor.state)).toMatchObject({
        phase: "connected",
        generation: 1,
      });
    }),
  );

  it.effect("retries a blocked connection when the application becomes active", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        prepare: (attempt) =>
          attempt === 1 ? Effect.fail(blocked()) : Effect.succeed(PREPARED_CONNECTION),
      });
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "blocked");
      yield* harness.wake("application-active");
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");

      expect(yield* Ref.get(harness.prepareCount)).toBe(2);
    }),
  );

  it.effect("does not let desktop activation reset an in-flight attempt", () =>
    Effect.gen(function* () {
      const firstAttemptStarted = yield* Deferred.make<void>();
      const harness = yield* makeHarness({
        prepare: () =>
          Deferred.succeed(firstAttemptStarted, undefined).pipe(Effect.andThen(Effect.never)),
      });
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* Deferred.await(firstAttemptStarted);
      yield* Effect.all(
        [
          harness.wake("application-active"),
          harness.wake("application-active"),
          harness.wake("application-active"),
        ],
        { concurrency: "unbounded" },
      );
      yield* Effect.yieldNow;

      expect(yield* Ref.get(harness.prepareCount)).toBe(1);

      yield* TestClock.adjust("15 seconds");
      const retrying = yield* awaitState(
        supervisor.state,
        (state) => state.phase === "backoff" && state.attempt === 1,
      );

      expect(retrying).toMatchObject({
        lastFailure: {
          _tag: "ConnectionTransientError",
          reason: "timeout",
          message: "Test environment did not respond during connection setup.",
        },
      });
      expect(yield* Ref.get(harness.prepareCount)).toBe(1);
      expect(yield* Ref.get(harness.sessionCount)).toBe(0);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect.each(["network-changed", "system-resumed"] as const)(
    "starts an in-flight attempt over on %s",
    (reason) =>
      Effect.gen(function* () {
        const firstAttemptStarted = yield* Deferred.make<void>();
        const harness = yield* makeHarness({
          prepare: (attempt) =>
            attempt === 1
              ? Deferred.succeed(firstAttemptStarted, undefined).pipe(Effect.andThen(Effect.never))
              : Effect.succeed(PREPARED_CONNECTION),
        });
        const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
          initiallyDesired: true,
        }).pipe(Effect.provide(harness.dependencies));

        yield* Deferred.await(firstAttemptStarted);
        yield* harness.wake(reason);
        yield* awaitState(
          supervisor.state,
          (state) => state.phase === "connected" && state.generation === 1,
        );

        expect(yield* Ref.get(harness.prepareCount)).toBe(2);
      }).pipe(Effect.provide(TestClock.layer())),
  );

  const unansweredFirstProbe = (attempt: number) => (attempt === 1 ? Effect.never : Effect.void);

  it.effect.each([
    { from: "connected", stall: "preparation" },
    { from: "connected", stall: "handshake" },
    { from: "offline", stall: "preparation" },
  ] as const)(
    "retries a post-wake attempt stalled in $stall from $from once, at 3 seconds",
    ({ from, stall }) =>
      Effect.gen(function* () {
        const stalled = yield* Deferred.make<void>();
        const stallCancelled = yield* Deferred.make<void>();
        const hang = Deferred.succeed(stalled, undefined).pipe(
          Effect.andThen(Effect.never),
          Effect.onInterrupt(() => Deferred.succeed(stallCancelled, undefined)),
        );
        const harness = yield* makeHarness({
          prepare: (attempt) =>
            attempt === 2 && stall === "preparation" ? hang : Effect.succeed(PREPARED_CONNECTION),
          opened: (attempt) => (attempt === 2 && stall === "handshake" ? hang : Effect.void),
          probe: unansweredFirstProbe,
        });
        const supervisor = yield* EnvironmentSupervisor.make(RELAY_ENTRY, {
          initiallyDesired: true,
        }).pipe(Effect.provide(harness.dependencies));
        yield* awaitState(supervisor.state, (state) => state.phase === "connected");

        if (from === "offline") {
          yield* harness.setNetworkStatus("offline");
          yield* harness.closeLatestSession();
          yield* awaitState(supervisor.state, (state) => state.phase === "offline");
          yield* harness.wake("system-resumed");
          yield* TestClock.adjust("0 millis");
          yield* harness.setNetworkStatus("online");
        } else {
          yield* harness.wake("system-resumed");
          yield* TestClock.adjust("3 seconds");
        }
        yield* Deferred.await(stalled);
        yield* TestClock.adjust("2999 millis");
        expect(yield* Deferred.isDone(stallCancelled)).toBe(false);
        expect(yield* Ref.get(harness.prepareCount)).toBe(2);

        yield* TestClock.adjust("1 millis");
        expect(yield* Deferred.isDone(stallCancelled)).toBe(true);
        expect(yield* Ref.get(harness.prepareCount)).toBe(3);
        const connected = yield* awaitState(
          supervisor.state,
          (state) => state.phase === "connected",
        );
        expect(connected.lastFailure).toBeNull();
      }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("keeps a wake's recovery when an older probe answers as the wake arrives", () =>
    Effect.gen(function* () {
      const olderProbeStarted = yield* Deferred.make<void>();
      const releaseOlderProbe = yield* Deferred.make<void>();
      const probeCalls = yield* Ref.make(0);
      const harness = yield* makeHarness({
        prepare: (attempt) => (attempt === 2 ? Effect.never : Effect.succeed(PREPARED_CONNECTION)),
        probe: (attempt) =>
          attempt === 1
            ? Ref.updateAndGet(probeCalls, (count) => count + 1).pipe(
                Effect.flatMap((call) =>
                  call === 1
                    ? Deferred.succeed(olderProbeStarted, undefined).pipe(
                        Effect.andThen(Deferred.await(releaseOlderProbe)),
                      )
                    : Effect.never,
                ),
              )
            : Effect.void,
      });
      const supervisor = yield* EnvironmentSupervisor.make(RELAY_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");

      yield* harness.wake("application-active");
      yield* Deferred.await(olderProbeStarted);
      yield* Deferred.succeed(releaseOlderProbe, undefined);
      yield* harness.wake("system-resumed");
      yield* TestClock.adjust("3 seconds");
      expect(yield* Ref.get(harness.prepareCount)).toBe(2);

      yield* TestClock.adjust("3 seconds");
      expect(yield* Ref.get(harness.prepareCount)).toBe(3);
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("gives the attempt after a stalled post-wake attempt the full setup time", () =>
    Effect.gen(function* () {
      const retryStarted = yield* Deferred.make<void>();
      const harness = yield* makeHarness({
        prepare: (attempt) =>
          attempt === 1
            ? Effect.succeed(PREPARED_CONNECTION)
            : attempt === 3
              ? Deferred.succeed(retryStarted, undefined).pipe(Effect.andThen(Effect.never))
              : Effect.never,
        probe: unansweredFirstProbe,
      });
      const supervisor = yield* EnvironmentSupervisor.make(RELAY_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");

      yield* harness.wake("system-resumed");
      yield* TestClock.adjust("3 seconds");
      expect(yield* Ref.get(harness.prepareCount)).toBe(2);
      yield* TestClock.adjust("3 seconds");
      yield* Deferred.await(retryStarted);

      yield* TestClock.adjust("14999 millis");
      expect(yield* SubscriptionRef.get(supervisor.state)).toMatchObject({
        phase: "connecting",
        attempt: 1,
      });
      expect(yield* Ref.get(harness.prepareCount)).toBe(3);

      yield* TestClock.adjust("1 millis");
      const retrying = yield* awaitState(supervisor.state, (state) => state.phase === "backoff");
      expect(retrying.lastFailure).toMatchObject({ reason: "timeout" });
      expect(yield* Ref.get(harness.prepareCount)).toBe(3);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("keeps a slow route's snapshot budget when the route started beside it fails", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        checkRoute: () => Effect.succeed("answered"),
        prepare: (_attempt, target) =>
          target === LAN_ROUTE.target
            ? Effect.sleep("5 seconds").pipe(Effect.as(PREPARED_CONNECTION))
            : Effect.fail(transient()),
        ready: () => Effect.sleep("50 seconds"),
      });
      const supervisor = yield* EnvironmentSupervisor.make(
        { ...LAN_ENTRY, alternateRoutes: [TAILNET_ROUTE] },
        { initiallyDesired: true },
      ).pipe(Effect.provide(harness.dependencies));
      yield* TestClock.adjust("55 seconds");

      expect((yield* SubscriptionRef.get(supervisor.state)).phase).toBe("connected");
      expect(yield* Ref.get(harness.sessionCount)).toBe(1);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("keeps the snapshot budget for a post-wake attempt whose socket opened", () =>
    Effect.gen(function* () {
      const snapshotStarted = yield* Deferred.make<void>();
      const allowSnapshot = yield* Deferred.make<void>();
      const harness = yield* makeHarness({
        ready: (attempt) =>
          attempt === 2
            ? Deferred.succeed(snapshotStarted, undefined).pipe(
                Effect.andThen(Deferred.await(allowSnapshot)),
              )
            : Effect.void,
        probe: unansweredFirstProbe,
      });
      const supervisor = yield* EnvironmentSupervisor.make(RELAY_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");

      yield* harness.wake("system-resumed");
      yield* TestClock.adjust("3 seconds");
      yield* Deferred.await(snapshotStarted);
      yield* TestClock.adjust("20 seconds");

      expect(yield* SubscriptionRef.get(supervisor.state)).toMatchObject({
        phase: "connecting",
        stage: "synchronizing",
      });
      expect(yield* Ref.get(harness.prepareCount)).toBe(2);

      yield* Deferred.succeed(allowSnapshot, undefined);
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      expect(yield* Ref.get(harness.prepareCount)).toBe(2);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect(
    "gives the next route its own 3 seconds when a post-wake route fails after opening",
    () =>
      Effect.gen(function* () {
        const woke = yield* Ref.make(false);
        const stallCancelled = yield* Deferred.make<void>();
        const harness = yield* makeHarness({
          prepare: (_attempt, target) =>
            Effect.gen(function* () {
              if (target === TAILNET_TARGET && (yield* Ref.get(woke))) {
                return yield* Effect.never.pipe(
                  Effect.onInterrupt(() => Deferred.succeed(stallCancelled, undefined)),
                );
              }
              return PREPARED_CONNECTION;
            }),
          ready: (attempt) =>
            attempt === 2
              ? Effect.sleep("2 seconds").pipe(Effect.andThen(Effect.fail(transient())))
              : Effect.void,
          probe: unansweredFirstProbe,
        });
        const supervisor = yield* EnvironmentSupervisor.make(
          { ...LAN_ROUTE, enabled: true, alternateRoutes: [TAILNET_ROUTE] },
          { initiallyDesired: true },
        ).pipe(Effect.provide(harness.dependencies));
        yield* awaitState(supervisor.state, (state) => state.phase === "connected");

        yield* Ref.set(woke, true);
        yield* harness.wake("system-resumed");
        yield* TestClock.adjust("3 seconds");
        expect(yield* Ref.get(harness.sessionCount)).toBe(2);
        yield* TestClock.adjust("2 seconds");
        const stalledAt = yield* Ref.get(harness.prepareCount);
        yield* TestClock.adjust("2999 millis");
        expect(yield* Deferred.isDone(stallCancelled)).toBe(false);
        expect(yield* Ref.get(harness.prepareCount)).toBe(stalledAt);

        yield* TestClock.adjust("1 millis");
        expect(yield* Deferred.isDone(stallCancelled)).toBe(true);
        expect(yield* Ref.get(harness.prepareCount)).toBe(stalledAt + 1);
        const connected = yield* awaitState(
          supervisor.state,
          (state) => state.phase === "connected",
        );
        expect(connected.lastFailure).toBeNull();
      }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("reports a slow SSH preparation failure instead of the setup timeout", () =>
    Effect.gen(function* () {
      const preparationFailure = new ConnectionTransientError({
        reason: "remote-unavailable",
        detail:
          "Could not prepare the SSH environment: curl: (28) Operation timed out after 240003 milliseconds",
      });
      const harness = yield* makeHarness({
        prepare: () =>
          Effect.sleep("4 minutes").pipe(Effect.andThen(Effect.fail(preparationFailure))),
      });
      const supervisor = yield* EnvironmentSupervisor.make(SSH_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connecting" && state.stage === "preparing",
      );
      const firstFailure = yield* awaitState(
        supervisor.state,
        (state) => state.phase === "backoff",
      ).pipe(Effect.forkChild({ startImmediately: true }));
      yield* TestClock.adjust("4 minutes");

      expect(yield* Fiber.join(firstFailure)).toMatchObject({
        attempt: 1,
        lastFailure: {
          _tag: "ConnectionTransientError",
          reason: "remote-unavailable",
          message: preparationFailure.message,
        },
      });
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("times out an SSH route that stops answering after a slow preparation", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        prepare: () => Effect.sleep("4 minutes").pipe(Effect.as(PREPARED_CONNECTION)),
        ready: () => Effect.never,
      });
      const supervisor = yield* EnvironmentSupervisor.make(SSH_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connecting" && state.stage === "preparing",
      );
      yield* TestClock.adjust("4 minutes");
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connecting" && state.stage === "synchronizing",
      );
      const firstFailure = yield* awaitState(
        supervisor.state,
        (state) => state.phase === "backoff",
      ).pipe(Effect.forkChild({ startImmediately: true }));
      yield* TestClock.adjust("90 seconds");

      expect(yield* Fiber.join(firstFailure)).toMatchObject({
        attempt: 1,
        lastFailure: {
          _tag: "ConnectionTransientError",
          reason: "timeout",
          message: "Test environment did not respond during connection setup.",
        },
      });
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("treats an involuntary session close as transient and reconnects", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* harness.closeLatestSession();
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "backoff" && state.attempt === 1,
      );
      expect(Option.isNone(yield* SubscriptionRef.get(supervisor.prepared))).toBe(true);

      yield* TestClock.adjust("250 millis");
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );

      expect(yield* Ref.get(harness.sessionCount)).toBe(2);
      expect(Option.isSome(yield* SubscriptionRef.get(supervisor.prepared))).toBe(true);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("publishes each step of a reconnect once", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");

      const states = yield* SubscriptionRef.changes(supervisor.state).pipe(
        Stream.takeUntil((state) => state.phase === "connected" && state.generation === 2),
        Stream.map((state) => [state.phase, state.stage]),
        Stream.runCollect,
        Effect.forkChild({ startImmediately: true }),
      );
      // Ends at the lease the disconnect below clears, which every version publishes.
      let cleared = 0;
      const leases = yield* SubscriptionRef.changes(supervisor.prepared).pipe(
        Stream.takeUntil((prepared) => Option.isNone(prepared) && ++cleared === 2),
        Stream.map(Option.isSome),
        Stream.runCollect,
        Effect.forkChild({ startImmediately: true }),
      );

      yield* harness.closeLatestSession();
      yield* TestClock.adjust("250 millis");
      expect(yield* Fiber.join(states)).toEqual([
        ["connected", null],
        ["backoff", null],
        ["connecting", "preparing"],
        ["connecting", "opening"],
        ["connecting", "synchronizing"],
        ["connected", null],
      ]);

      yield* supervisor.disconnect;
      expect(yield* Fiber.join(leases)).toEqual([true, false, true, false]);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("does not report a session lost while suspended as a failed connection", () =>
    Effect.gen(function* () {
      const allowReconnect = yield* Deferred.make<void>();
      const harness = yield* makeHarness({
        prepare: (attempt) =>
          attempt === 2
            ? Deferred.await(allowReconnect).pipe(Effect.as(PREPARED_CONNECTION))
            : Effect.succeed(PREPARED_CONNECTION),
      });
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "connected");

      yield* harness.closeLatestSession();
      const waiting = yield* awaitState(supervisor.state, (state) => state.phase === "backoff");
      expect(presentConnectionState(waiting)).toEqual({
        phase: "reconnecting",
        error: null,
        traceId: null,
      });

      yield* harness.wake("application-active");
      const replacing = yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connecting" && state.stage === "preparing",
      );
      expect(presentConnectionState(replacing).error).toBeNull();

      yield* Deferred.succeed(allowReconnect, undefined);
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("restarts the retry ladder when mobile returns to the foreground", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* harness.closeLatestSession();
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "backoff" && state.attempt === 1,
      );
      yield* TestClock.adjust("3 seconds");
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
      yield* harness.closeLatestSession();
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "backoff" && state.attempt === 2,
      );

      yield* harness.wake("application-resumed");
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 3 && state.attempt === 1,
      );
      yield* harness.closeLatestSession();
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "backoff" && state.attempt === 1,
      );

      expect(yield* Ref.get(harness.sessionCount)).toBe(3);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("keeps retry history when a resume probe succeeds", () =>
    Effect.gen(function* () {
      const probed = yield* Deferred.make<void>();
      const harness = yield* makeHarness({
        probe: () => Deferred.succeed(probed, undefined).pipe(Effect.asVoid),
      });
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* harness.closeLatestSession();
      yield* awaitState(supervisor.state, (state) => state.phase === "backoff");
      yield* TestClock.adjust("2 seconds");
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
      yield* harness.wake("application-resumed");
      yield* Deferred.await(probed);
      yield* TestClock.adjust(1);
      expect(yield* Ref.get(harness.sessionCount)).toBe(2);
      yield* harness.closeLatestSession();
      const state = yield* awaitState(supervisor.state, (state) => state.phase === "backoff");
      expect(state.attempt).toBe(2);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("probes the active session without reconnecting on application activation", () =>
    Effect.gen(function* () {
      const probeCount = yield* Ref.make(0);
      const probeCalled = yield* Deferred.make<void>();
      const harness = yield* makeHarness({
        probe: () =>
          Ref.update(probeCount, (count) => count + 1).pipe(
            Effect.andThen(Deferred.succeed(probeCalled, undefined)),
          ),
      });
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* harness.wake("application-active");
      yield* Deferred.await(probeCalled);

      expect(yield* Ref.get(probeCount)).toBe(1);
      expect(yield* Ref.get(harness.sessionCount)).toBe(1);
      expect(yield* SubscriptionRef.get(harness.releaseCount)).toBe(0);
      expect((yield* SubscriptionRef.get(supervisor.state)).phase).toBe("connected");
    }),
  );

  it.effect("reuses a healthy mobile session after a short background", () =>
    Effect.gen(function* () {
      const probed = yield* Deferred.make<void>();
      const harness = yield* makeHarness({
        probe: () => Deferred.succeed(probed, undefined).pipe(Effect.asVoid),
      });
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* harness.wake("application-background");
      yield* TestClock.adjust("3 seconds");
      yield* harness.wake("application-resumed");
      yield* Deferred.await(probed);
      expect(yield* Ref.get(harness.sessionCount)).toBe(1);
      expect(yield* SubscriptionRef.get(harness.releaseCount)).toBe(0);
      // Thread lists wait for this answer before they count the socket as current.
      expect(
        yield* awaitState(supervisor.state, (state) => state.confirmedResumes === 1),
      ).toMatchObject({
        phase: "connected",
        generation: 1,
        confirmedResumes: 1,
      });
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect.each(["12 seconds", "45 seconds"] as const)(
    "keeps a healthy mobile session after %s in the background and closes its replacement",
    (duration) =>
      Effect.gen(function* () {
        const replacementOpened = yield* Deferred.make<void>();
        const finishClose = yield* Deferred.make<void>();
        const harness = yield* makeHarness({
          release: (attempt) => (attempt === 2 ? Deferred.await(finishClose) : Effect.void),
          ready: (attempt) =>
            attempt === 2
              ? Deferred.succeed(replacementOpened, undefined).pipe(Effect.andThen(Effect.never))
              : Effect.void,
          probe: (attempt) => (attempt === 1 ? Deferred.await(replacementOpened) : Effect.void),
        });
        const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
          initiallyDesired: true,
        }).pipe(Effect.provide(harness.dependencies));
        yield* awaitState(supervisor.state, (state) => state.phase === "connected");
        yield* harness.wake("application-background");
        yield* TestClock.adjust(duration);
        yield* harness.wake("application-resumed");
        yield* harness.awaitReleases(1);
        const resumed = yield* SubscriptionRef.get(supervisor.state);
        yield* Deferred.succeed(finishClose, undefined);
        expect(yield* Ref.get(harness.sessionCount)).toBe(2);
        expect(resumed).toMatchObject({
          phase: "connected",
          generation: 1,
          confirmedResumes: 1,
        });
      }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("times out repeated resume probes without retry backoff", () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const harness = yield* makeHarness({
        probe: (attempt) =>
          attempt === 1
            ? Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never))
            : Effect.void,
      });
      const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* harness.wake("application-resumed");
      yield* Deferred.await(started);
      yield* harness.wake("application-resumed");
      yield* TestClock.adjust("3 seconds");
      const state = yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
      expect(state.attempt).toBe(1);
      expect(yield* SubscriptionRef.get(harness.releaseCount)).toBe(1);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("reconnects immediately when the foreground liveness probe fails", () =>
    Effect.gen(function* () {
      const allowReconnect = yield* Deferred.make<void>();
      const harness = yield* makeHarness({
        prepare: (attempt) =>
          attempt === 2
            ? Deferred.await(allowReconnect).pipe(Effect.as(PREPARED_CONNECTION))
            : Effect.succeed(PREPARED_CONNECTION),
        probe: (attempt) =>
          attempt === 1 ? Effect.fail(transient("The live session is stale.")) : Effect.void,
      });
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* harness.wake("application-active");
      const reconnecting = yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connecting",
      );
      expect(reconnecting.attempt).toBe(1);
      expect(reconnecting.lastFailure).toBeNull();
      expect(Option.isNone(yield* SubscriptionRef.get(supervisor.session))).toBe(true);

      yield* Deferred.succeed(allowReconnect, undefined);
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2 && state.attempt === 1,
      );

      expect(yield* Ref.get(harness.sessionCount)).toBe(2);
      expect(yield* SubscriptionRef.get(harness.releaseCount)).toBe(1);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("quickly times out a stalled mobile foreground liveness probe", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        probe: (attempt) => (attempt === 1 ? Effect.never : Effect.void),
      });
      const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* harness.wake("application-resumed");
      yield* TestClock.adjust("3 seconds");
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2 && state.attempt === 1,
      );

      expect(yield* Ref.get(harness.sessionCount)).toBe(2);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  const makeSilentSocketHarness = (options?: {
    readonly diagnose?: RpcSession.RpcSession["diagnose"];
    readonly probe?: (attempt: number) => Effect.Effect<void, ConnectionAttemptError>;
    readonly checkHost?: (check: number) => ConnectionDriver.RouteCheck;
    readonly awaitingReply?: (attempt: number) => boolean;
    readonly prepare?: (attempt: number) => Effect.Effect<PreparedConnection>;
  }) =>
    Effect.gen(function* () {
      const hostChecks = yield* Ref.make<ReadonlyArray<string>>([]);
      const harness = yield* makeHarness({
        diagnose: options?.diagnose,
        ...(options?.prepare && { prepare: options.prepare }),
        probe: options?.probe ?? ((attempt) => (attempt === 1 ? Effect.never : Effect.void)),
        // The first socket is the silent one, so what was sent on it stays unanswered.
        awaitingReply: (attempt) =>
          Effect.succeed(options?.awaitingReply?.(attempt) ?? attempt === 1),
        checkHost: (prepared) =>
          Ref.updateAndGet(hostChecks, (checks) => [...checks, prepared.target._tag]).pipe(
            Effect.map((checks) => options?.checkHost?.(checks.length) ?? "answered"),
          ),
      });
      return { ...harness, hostChecks };
    });

  it.effect("replaces a LAN socket that stays silent while its host answers afresh", () =>
    Effect.gen(function* () {
      const harness = yield* makeSilentSocketHarness();
      const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* harness.wake("application-resumed");
      yield* TestClock.adjust("499 millis");
      expect(yield* Ref.get(harness.sessionCount)).toBe(1);

      yield* TestClock.adjust("1 millis");
      const replaced = yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
      expect(replaced.attempt).toBe(1);
      expect(yield* Ref.get(harness.hostChecks)).toEqual(["BearerConnectionTarget"]);
      expect(yield* SubscriptionRef.get(harness.releaseCount)).toBe(1);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  // A socket stalls in the foreground (no wakeup, retry or network
  // change) while its host keeps answering fresh requests.
  it.effect(
    "replaces a tailnet socket that goes silent while connected, before the ping timeout",
    () =>
      Effect.gen(function* () {
        const tailnetTarget = new BearerConnectionTarget({
          environmentId: TARGET.environmentId,
          label: TARGET.label,
          connectionId: "bearer:tailnet",
        });
        const entry: ConnectionCatalogEntry = {
          target: tailnetTarget,
          profile: Option.some(
            new BearerConnectionProfile({
              connectionId: tailnetTarget.connectionId,
              environmentId: TARGET.environmentId,
              label: TARGET.label,
              httpBaseUrl: "http://100.100.1.2:3773/",
              wsBaseUrl: "ws://100.100.1.2:3773/",
              network: "tailscale",
            }),
          ),
          enabled: true,
        };
        const harness = yield* makeSilentSocketHarness();
        const supervisor = yield* EnvironmentSupervisor.make(entry, {
          initiallyDesired: true,
        }).pipe(Effect.provide(harness.dependencies));

        yield* awaitState(supervisor.state, (state) => state.phase === "connected");
        yield* TestClock.adjust("2 seconds");
        yield* TestClock.adjust("999 millis");
        expect(yield* Ref.get(harness.hostChecks)).toContain("BearerConnectionTarget");
        expect(yield* Ref.get(harness.sessionCount)).toBe(1);

        yield* TestClock.adjust("1 millis");
        expect(yield* Ref.get(harness.sessionCount)).toBe(2);
      }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect(
    "keeps a socket that delivers a frame just after an unanswered request triggers a probe",
    () =>
      Effect.gen(function* () {
        const frames = yield* Ref.make(0);
        const requestSent = yield* Deferred.make<void>();
        const harness = yield* makeHarness({
          awaitRequest: Deferred.await(requestSent),
          awaitingReply: () => Ref.get(frames).pipe(Effect.map((count) => count === 0)),
          inboundFrames: Ref.get(frames),
          probe: () =>
            Effect.sleep("400 millis").pipe(
              Effect.andThen(Ref.set(frames, 1)),
              Effect.andThen(Effect.sleep("2200 millis")),
            ),
          checkHost: () => Effect.succeed("answered"),
        });
        const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
          initiallyDesired: true,
        }).pipe(Effect.provide(harness.dependencies));

        yield* awaitState(supervisor.state, (state) => state.phase === "connected");
        yield* TestClock.adjust("2500 millis");
        expect(yield* Ref.get(frames)).toBe(0);
        yield* Deferred.succeed(requestSent, undefined);
        yield* TestClock.adjust("5 seconds");
        expect(yield* Ref.get(frames)).toBe(1);
        expect(yield* Ref.get(harness.sessionCount)).toBe(1);
      }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect.each([
    { result: "answers late", probe: Effect.sleep("4 seconds"), sessions: 1 },
    { result: "never answers", probe: Effect.never, sessions: 2 },
  ])(
    "waits for the relay probe after an unanswered request when it $result",
    ({ probe, sessions }) =>
      Effect.gen(function* () {
        const harness = yield* makeSilentSocketHarness({ probe: () => probe });
        const supervisor = yield* EnvironmentSupervisor.make(RELAY_ENTRY, {
          initiallyDesired: true,
        }).pipe(Effect.provide(harness.dependencies));

        yield* awaitState(supervisor.state, (state) => state.phase === "connected");
        yield* TestClock.adjust("7 seconds");
        expect(yield* Ref.get(harness.sessionCount)).toBe(1);
        yield* TestClock.adjust("13 seconds");
        expect(yield* Ref.get(harness.sessionCount)).toBe(sessions);
      }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("switches a long resume to a replacement that connects before the probe answers", () =>
    Effect.gen(function* () {
      const harness = yield* makeSilentSocketHarness();
      const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* harness.resumeAfterLongBackground();
      const replaced = yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
      expect(replaced).toMatchObject({ attempt: 1, lastFailure: null });
      expect(yield* Ref.get(harness.hostChecks)).toEqual([]);
      expect(yield* Ref.get(harness.sessionCount)).toBe(2);
      yield* SubscriptionRef.changes(harness.releaseCount).pipe(
        Stream.filter((count) => count === 1),
        Stream.runHead,
      );
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("adopts a replacement still connecting when the old socket goes silent", () =>
    Effect.gen(function* () {
      const replacementReady = yield* Deferred.make<void>();
      const hostChecks = yield* Ref.make(0);
      const harness = yield* makeHarness({
        probe: (attempt) => (attempt === 1 ? Effect.never : Effect.void),
        ready: (attempt) => (attempt === 2 ? Deferred.await(replacementReady) : Effect.void),
        checkHost: () =>
          Ref.update(hostChecks, (count) => count + 1).pipe(Effect.as("answered" as const)),
      });
      const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* harness.resumeAfterLongBackground();
      yield* TestClock.adjust("499 millis");
      expect(yield* Ref.get(harness.sessionCount)).toBe(2);
      expect((yield* SubscriptionRef.get(supervisor.state)).generation).toBe(1);
      yield* TestClock.adjust("1 millis");
      yield* awaitState(supervisor.state, (state) => state.phase === "connecting");
      expect(yield* Ref.get(hostChecks)).toBe(1);
      // An open session waiting for its first snapshot keeps the snapshot budget.
      yield* TestClock.adjust("20 seconds");
      expect(yield* SubscriptionRef.get(supervisor.state)).toMatchObject({
        phase: "connecting",
        stage: "synchronizing",
      });
      yield* Deferred.succeed(replacementReady, undefined);
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
      expect(yield* Ref.get(harness.sessionCount)).toBe(2);
      expect(yield* Ref.get(harness.prepareCount)).toBe(2);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("connects afresh when an adopted replacement fails", () =>
    Effect.gen(function* () {
      const replacementReady = yield* Deferred.make<void, ConnectionAttemptError>();
      const harness = yield* makeHarness({
        probe: (attempt) => (attempt === 1 ? Effect.never : Effect.void),
        ready: (attempt) => (attempt === 2 ? Deferred.await(replacementReady) : Effect.void),
        checkHost: () => Effect.succeed("answered"),
      });
      const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* harness.resumeAfterLongBackground();
      yield* TestClock.adjust("500 millis");
      yield* awaitState(supervisor.state, (state) => state.phase === "connecting");
      yield* Deferred.fail(replacementReady, transient("Replacement failed."));
      const reconnected = yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
      expect(reconnected).toMatchObject({ attempt: 1, lastFailure: null });
      expect(yield* Ref.get(harness.sessionCount)).toBe(3);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("closes the replacement when the app returns to the background mid-probe", () =>
    Effect.gen(function* () {
      const replacementOpened = yield* Deferred.make<void>();
      const harness = yield* makeHarness({
        probe: (attempt) => (attempt === 1 ? Effect.never : Effect.void),
        ready: (attempt) =>
          attempt === 2
            ? Deferred.succeed(replacementOpened, undefined).pipe(Effect.andThen(Effect.never))
            : Effect.void,
      });
      const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* harness.resumeAfterLongBackground();
      yield* Deferred.await(replacementOpened);
      yield* harness.wake("application-background");
      yield* harness.awaitReleases(1);
      expect(yield* Ref.get(harness.sessionCount)).toBe(2);
      expect((yield* SubscriptionRef.get(supervisor.state)).generation).toBe(1);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("races a relay replacement when the network changes during a request's probe", () =>
    Effect.gen(function* () {
      const diagnostics: RpcSession.SocketDiagnostic[] = [];
      const harness = yield* makeSilentSocketHarness({
        diagnose: (event) => diagnostics.push(event),
      });
      const supervisor = yield* EnvironmentSupervisor.make(RELAY_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* TestClock.adjust("3 seconds");
      yield* harness.wake("network-changed");
      yield* TestClock.adjust(3_000 - 1);
      expect(yield* Ref.get(harness.sessionCount)).toBe(1);

      yield* TestClock.adjust("1 millis");
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
      expect(yield* Ref.get(harness.hostChecks)).toEqual([]);
      expect(diagnostics).toMatchObject([
        {
          type: "probe",
          trigger: "RequestUnanswered",
          generation: 1,
          routeKind: "relay",
          checksHost: false,
          budgetMs: 15000,
        },
        { type: "escalation", trigger: "network-changed", checksHost: false, budgetMs: 3000 },
        { type: "finished", outcome: "replaced" },
      ]);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("checks the tailnet host when the network changes during a foreground probe", () =>
    Effect.gen(function* () {
      const diagnostics: RpcSession.SocketDiagnostic[] = [];
      const harness = yield* makeSilentSocketHarness({
        diagnose: (event) => diagnostics.push(event),
        awaitingReply: () => false,
        // The replacement hangs, so the silent old socket decides.
        prepare: (attempt) => (attempt === 1 ? Effect.succeed(PREPARED_CONNECTION) : Effect.never),
      });
      const supervisor = yield* EnvironmentSupervisor.make(
        { ...TAILNET_ROUTE, enabled: true },
        { initiallyDesired: true },
      ).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* harness.wake("application-active");
      yield* TestClock.adjust("1 second");
      yield* harness.wake("network-changed");
      yield* TestClock.adjust("999 millis");
      expect((yield* SubscriptionRef.get(supervisor.state)).phase).toBe("connected");

      yield* TestClock.adjust("1 millis");
      yield* awaitState(supervisor.state, (state) => state.phase === "connecting");
      expect(diagnostics).toMatchObject([
        { type: "probe", trigger: "application-active", checksHost: false },
        { type: "escalation", trigger: "network-changed", checksHost: true, budgetMs: 14000 },
        { type: "host-check" },
        { type: "host-result", result: "answered" },
        { type: "finished", outcome: "silent" },
      ]);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("replaces a silent socket even while the network reports offline", () =>
    Effect.gen(function* () {
      const harness = yield* makeSilentSocketHarness();
      const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* harness.setNetworkStatus("offline");
      yield* TestClock.adjust("500 millis");
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("checks the host again when one check goes unanswered", () =>
    Effect.gen(function* () {
      const harness = yield* makeSilentSocketHarness({
        checkHost: (check) => (check === 1 ? "silent" : "answered"),
      });
      const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* harness.wake("application-resumed");
      yield* TestClock.adjust("1499 millis");
      expect(yield* Ref.get(harness.sessionCount)).toBe(1);

      yield* TestClock.adjust("1 millis");
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
      expect(yield* Ref.get(harness.hostChecks)).toHaveLength(2);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("leaves a web or desktop foreground probe to its own deadline", () =>
    Effect.gen(function* () {
      const harness = yield* makeSilentSocketHarness({
        probe: (attempt) => (attempt === 1 ? Effect.sleep("4 seconds") : Effect.void),
        // The probe's late answer is a frame, so nothing stays unanswered.
        awaitingReply: () => false,
      });
      const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* harness.wake("application-active");
      yield* TestClock.adjust("20 seconds");

      expect(yield* Ref.get(harness.hostChecks)).toEqual([]);
      expect(yield* Ref.get(harness.sessionCount)).toBe(1);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("keeps waiting for the probe when a frame arrives during the host check", () =>
    Effect.gen(function* () {
      const frames = yield* Ref.make(0);
      const harness = yield* makeHarness({
        probe: (attempt) => (attempt === 1 ? Effect.sleep("2 seconds") : Effect.void),
        inboundFrames: Ref.get(frames),
        checkHost: () => Ref.update(frames, (count) => count + 1).pipe(Effect.as("answered")),
      });
      const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* harness.wake("application-resumed");
      yield* TestClock.adjust("5 seconds");

      expect(yield* Ref.get(harness.sessionCount)).toBe(1);
      expect((yield* SubscriptionRef.get(supervisor.state)).generation).toBe(1);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("waits out a LAN resume probe when the host does not answer a fresh request", () =>
    Effect.gen(function* () {
      const harness = yield* makeSilentSocketHarness({ checkHost: () => "silent" });
      const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* harness.wake("application-resumed");
      yield* TestClock.adjust("2999 millis");
      expect(yield* Ref.get(harness.sessionCount)).toBe(1);

      yield* TestClock.adjust("1 millis");
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect.each([
    { trigger: "application-resumed" },
    { trigger: "network-changed" },
    { trigger: "long-resume" },
  ] as const)(
    "keeps a slow relay socket on $trigger even when HTTP answers right away",
    ({ trigger }) =>
      Effect.gen(function* () {
        const harness = yield* makeSilentSocketHarness({
          probe: () => Effect.sleep("2 seconds"),
          awaitingReply: () => false,
        });
        const supervisor = yield* EnvironmentSupervisor.make(RELAY_ENTRY, {
          initiallyDesired: true,
        }).pipe(Effect.provide(harness.dependencies));

        yield* awaitState(supervisor.state, (state) => state.phase === "connected");
        if (trigger === "long-resume") yield* harness.resumeAfterLongBackground();
        else yield* harness.wake(trigger);
        yield* TestClock.adjust("3 seconds");

        expect(yield* Ref.get(harness.sessionCount)).toBe(1);
        expect((yield* SubscriptionRef.get(supervisor.state)).generation).toBe(1);
      }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("publishes no state while a healthy relay socket answers its probe", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ probe: () => Effect.sleep("100 millis") });
      const supervisor = yield* EnvironmentSupervisor.make(RELAY_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      const published = yield* Ref.make(0);
      yield* SubscriptionRef.changes(supervisor.state).pipe(
        Stream.drop(1),
        Stream.runForEach(() => Ref.update(published, (count) => count + 1)),
        Effect.forkScoped,
      );
      yield* harness.wake("network-changed");
      yield* TestClock.adjust("1 second");

      expect(yield* Ref.get(published)).toBe(0);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("trusts a relay socket that answers while the device wrongly reports offline", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ probe: () => Effect.sleep("100 millis") });
      const supervisor = yield* EnvironmentSupervisor.make(RELAY_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* harness.setNetworkStatus("offline");
      yield* TestClock.adjust("1 second");

      const state = yield* SubscriptionRef.get(supervisor.state);
      expect(state).toMatchObject({ phase: "connected", generation: 1 });
      expect(presentConnectionState(state).phase).toBe("connected");
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect(
    "keeps a relay socket whose host answers HTTP the moment the network is back from an outage",
    () =>
      Effect.gen(function* () {
        const online = yield* Ref.make(true);
        const harness = yield* makeHarness({
          probe: (attempt) => (attempt === 1 ? Effect.sleep("6 seconds") : Effect.void),
          checkHost: () =>
            Ref.get(online).pipe(Effect.map((up) => (up ? "answered" : "unchecked"))),
        });
        const supervisor = yield* EnvironmentSupervisor.make(RELAY_ENTRY, {
          initiallyDesired: true,
        }).pipe(Effect.provide(harness.dependencies));

        yield* awaitState(supervisor.state, (state) => state.phase === "connected");
        yield* Ref.set(online, false);
        yield* harness.setNetworkStatus("offline");
        yield* TestClock.adjust("5 seconds");
        yield* Ref.set(online, true);
        yield* harness.setNetworkStatus("online");
        yield* TestClock.adjust("3 seconds");

        expect(yield* Ref.get(harness.sessionCount)).toBe(1);
        expect(yield* SubscriptionRef.get(supervisor.state)).toMatchObject({
          phase: "connected",
          generation: 1,
        });
      }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect.each([
    { trigger: "an offline report", resume: false, answersAfter: "21 seconds", expected: 1 },
    { trigger: "a resume while offline", resume: true, answersAfter: "22 seconds", expected: 1 },
    {
      trigger: "a resume with a faster replacement",
      resume: true,
      answersAfter: "31 seconds",
      expected: 2,
    },
    { trigger: "an offline report", resume: false, answersAfter: "1 hour", expected: 2 },
  ] as const)(
    "a relay session rides out $trigger and keeps it once the network is back unless replaced",
    ({ resume, answersAfter, expected }) =>
      Effect.gen(function* () {
        const harness = yield* makeHarness({
          probe: (attempt) => (attempt === 1 ? Effect.sleep(answersAfter) : Effect.void),
        });
        const supervisor = yield* EnvironmentSupervisor.make(RELAY_ENTRY, {
          initiallyDesired: true,
        }).pipe(Effect.provide(harness.dependencies));

        yield* awaitState(supervisor.state, (state) => state.phase === "connected");
        yield* harness.setNetworkStatus("offline");
        if (resume) {
          yield* TestClock.adjust("1 second");
          yield* harness.resumeAfterLongBackground();
        }
        yield* TestClock.adjust("20 seconds");
        const offline = yield* SubscriptionRef.get(supervisor.state);
        expect(offline).toMatchObject({ phase: "connected", generation: 1 });
        expect(presentConnectionState(offline).phase).toBe("offline");

        yield* harness.setNetworkStatus("online");
        yield* TestClock.adjust("16 seconds");
        const back = yield* SubscriptionRef.get(supervisor.state);
        expect(back).toMatchObject({ phase: "connected", generation: expected });
        expect(presentConnectionState(back).phase).toBe("connected");
      }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect.each([
    { trigger: "long-resume", offlineMs: 0 },
    { trigger: "long-resume", offlineMs: 20_000 },
    { trigger: "application-resumed", offlineMs: 0 },
    { trigger: "network-changed", offlineMs: 0 },
  ] as const)(
    "keeps a slow relay socket that beats its replacement on $trigger with $offlineMs ms offline, even when the network changes again",
    ({ trigger, offlineMs }) =>
      Effect.gen(function* () {
        const harness = yield* makeHarness({
          probe: (attempt) => (attempt === 1 ? Effect.sleep(offlineMs + 8_000) : Effect.void),
          prepare: (attempt) =>
            Effect.sleep(attempt === 1 ? 0 : "10 seconds").pipe(Effect.as(PREPARED_CONNECTION)),
        });
        const supervisor = yield* EnvironmentSupervisor.make(RELAY_ENTRY, {
          initiallyDesired: true,
        }).pipe(Effect.provide(harness.dependencies));

        yield* awaitState(supervisor.state, (state) => state.phase === "connected");
        if (trigger === "long-resume") yield* harness.resumeAfterLongBackground(offlineMs);
        else yield* harness.wake(trigger);
        yield* TestClock.adjust("4 seconds");
        yield* harness.wake("network-changed");
        yield* TestClock.adjust("11 seconds");

        expect(yield* Ref.get(harness.prepareCount)).toBe(2);
        expect(yield* Ref.get(harness.sessionCount)).toBe(1);
        expect(yield* SubscriptionRef.get(supervisor.state)).toMatchObject({
          phase: "connected",
          generation: 1,
        });
      }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("drops a dead relay socket on time while the network keeps changing", () =>
    Effect.gen(function* () {
      let reachable = true;
      const harness = yield* makeHarness({
        probe: (attempt) => (attempt === 1 ? Effect.never : Effect.void),
        prepare: () =>
          Effect.suspend(() =>
            reachable ? Effect.succeed(PREPARED_CONNECTION) : Effect.fail(transient()),
          ),
      });
      const supervisor = yield* EnvironmentSupervisor.make(RELAY_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");

      reachable = false;
      for (let change = 0; change < 3; change += 1) {
        yield* harness.wake("network-changed");
        yield* TestClock.adjust("5 seconds");
      }
      expect((yield* SubscriptionRef.get(supervisor.state)).phase).not.toBe("connected");
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("tries a failed relay replacement again until the host is reachable", () =>
    Effect.gen(function* () {
      let reachable = true;
      const harness = yield* makeHarness({
        probe: (attempt) => (attempt === 1 ? Effect.never : Effect.void),
        prepare: () =>
          Effect.suspend(() =>
            reachable ? Effect.succeed(PREPARED_CONNECTION) : Effect.fail(transient()),
          ),
      });
      const supervisor = yield* EnvironmentSupervisor.make(RELAY_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");

      reachable = false;
      yield* harness.wake("network-changed");
      yield* TestClock.adjust("5500 millis");
      reachable = true;
      yield* TestClock.adjust("1 second");
      expect(yield* SubscriptionRef.get(supervisor.state)).toMatchObject({
        phase: "connected",
        generation: 2,
      });
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect.each([
    { trigger: "application-resumed", offlineMs: 0 },
    { trigger: "network-changed", offlineMs: 0 },
    { trigger: "long-resume", offlineMs: 0 },
    { trigger: "long-resume", offlineMs: 20_000 },
  ] as const)(
    "replaces a silent relay socket 3 seconds after $trigger with $offlineMs ms offline",
    ({ trigger, offlineMs }) =>
      Effect.gen(function* () {
        const harness = yield* makeSilentSocketHarness({ awaitingReply: () => false });
        const supervisor = yield* EnvironmentSupervisor.make(RELAY_ENTRY, {
          initiallyDesired: true,
        }).pipe(Effect.provide(harness.dependencies));

        yield* awaitState(supervisor.state, (state) => state.phase === "connected");
        if (trigger === "long-resume") yield* harness.resumeAfterLongBackground(offlineMs);
        else yield* harness.wake(trigger);
        yield* TestClock.adjust(3_000 - 1);
        expect(yield* Ref.get(harness.sessionCount)).toBe(1);

        yield* TestClock.adjust(1);
        expect(yield* SubscriptionRef.get(supervisor.state)).toMatchObject({
          phase: "connected",
          generation: 2,
        });
      }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect.each(
    [LAN_ROUTE, TAILNET_ROUTE, routeAt("https://host.example.test/")].flatMap((route) => [
      { route, trigger: "network-changed" as const },
      { route, trigger: "offline-online" as const },
    ]),
  )(
    "dials a direct route again at once on $trigger and keeps the old session until it connects",
    ({ route, trigger }) =>
      Effect.gen(function* () {
        const replacementReady = yield* Deferred.make<void>();
        const replacementOpened = yield* Deferred.make<void>();
        const harness = yield* makeHarness({
          probe: (attempt) => (attempt === 1 ? Effect.never : Effect.void),
          ready: (attempt) =>
            attempt === 2
              ? Deferred.succeed(replacementOpened, undefined).pipe(
                  Effect.andThen(Deferred.await(replacementReady)),
                )
              : Effect.void,
        });
        const supervisor = yield* EnvironmentSupervisor.make(
          { ...route, enabled: true },
          { initiallyDesired: true },
        ).pipe(Effect.provide(harness.dependencies));
        yield* awaitState(supervisor.state, (state) => state.phase === "connected");

        if (trigger === "offline-online") {
          yield* harness.setNetworkStatus("offline");
          yield* TestClock.adjust("20 seconds");
          expect(yield* Ref.get(harness.sessionCount)).toBe(1);
          yield* harness.setNetworkStatus("online");
        } else yield* harness.wake("network-changed");
        // The clock stands still: the replacement waits for neither a timer nor the old socket.
        yield* Deferred.await(replacementOpened);
        expect(yield* SubscriptionRef.get(supervisor.state)).toMatchObject({
          phase: "connected",
          generation: 1,
        });

        yield* Deferred.succeed(replacementReady, undefined);
        yield* awaitState(
          supervisor.state,
          (state) => state.phase === "connected" && state.generation === 2,
        );
        expect(yield* Ref.get(harness.sessionCount)).toBe(2);
      }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect.each([
    { kind: "relay", entry: RELAY_ENTRY },
    { kind: "ssh", entry: SSH_ENTRY },
    { kind: "loopback", entry: { ...routeAt("http://127.0.0.1:4389/"), enabled: true } },
  ])("keeps a live $kind socket without a second dial when the network changes", ({ entry }) =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ probe: () => Effect.sleep("2 seconds") });
      const supervisor = yield* EnvironmentSupervisor.make(entry, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");

      yield* harness.wake("network-changed");
      yield* TestClock.adjust("20 seconds");
      expect(yield* Ref.get(harness.prepareCount)).toBe(1);
      expect((yield* SubscriptionRef.get(supervisor.state)).generation).toBe(1);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("tries a failed direct replacement again while the new network comes up", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        probe: (attempt) => (attempt === 1 ? Effect.never : Effect.void),
        prepare: (attempt) =>
          attempt === 1 || attempt === 4
            ? Effect.succeed(PREPARED_CONNECTION)
            : Effect.fail(transient()),
      });
      const supervisor = yield* EnvironmentSupervisor.make(
        { ...TAILNET_ROUTE, enabled: true },
        { initiallyDesired: true },
      ).pipe(Effect.provide(harness.dependencies));
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");

      yield* harness.wake("network-changed");
      yield* TestClock.adjust("249 millis");
      expect(yield* Ref.get(harness.prepareCount)).toBe(2);
      yield* TestClock.adjust("1 millis");
      expect(yield* Ref.get(harness.prepareCount)).toBe(3);
      yield* TestClock.adjust("499 millis");
      expect(yield* Ref.get(harness.prepareCount)).toBe(3);
      yield* TestClock.adjust("1 millis");
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("stops dialing once the old direct socket answers on the new network", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        probe: () => Effect.sleep("600 millis"),
        prepare: (attempt) =>
          attempt === 1 ? Effect.succeed(PREPARED_CONNECTION) : Effect.fail(transient()),
      });
      const supervisor = yield* EnvironmentSupervisor.make(
        { ...TAILNET_ROUTE, enabled: true },
        { initiallyDesired: true },
      ).pipe(Effect.provide(harness.dependencies));
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");

      yield* harness.wake("network-changed");
      yield* TestClock.adjust("30 seconds");
      expect(yield* Ref.get(harness.prepareCount)).toBe(3);
      expect((yield* SubscriptionRef.get(supervisor.state)).generation).toBe(1);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("dials afresh when the network changes again during a replacement", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        probe: (attempt) => (attempt === 1 ? Effect.never : Effect.void),
        // The replacement from the network that is gone hangs.
        prepare: (attempt) => (attempt === 2 ? Effect.never : Effect.succeed(PREPARED_CONNECTION)),
      });
      const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");

      yield* harness.wake("network-changed");
      yield* TestClock.adjust("1 second");
      expect(yield* Ref.get(harness.prepareCount)).toBe(2);
      yield* harness.wake("network-changed");
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
      expect(yield* Ref.get(harness.prepareCount)).toBe(3);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect(
    "keeps a live session when the automatic follow-up to a slow foreground probe answers",
    () =>
      Effect.gen(function* () {
        const probeCount = yield* Ref.make(0);
        const probeStarted = yield* Queue.unbounded<number>();
        const harness = yield* makeHarness({
          probe: () =>
            Ref.updateAndGet(probeCount, (count) => count + 1).pipe(
              Effect.tap((call) => Queue.offer(probeStarted, call)),
              Effect.flatMap((call) => (call === 1 ? Effect.never : Effect.void)),
            ),
        });
        const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
          initiallyDesired: true,
        }).pipe(Effect.provide(harness.dependencies));

        yield* awaitState(
          supervisor.state,
          (state) => state.phase === "connected" && state.generation === 1,
        );
        yield* harness.wake("application-active");
        expect(yield* Queue.take(probeStarted)).toBe(1);
        // A busy server misses the foreground probe deadline once while the
        // socket stays open; the supervisor asks again on its own.
        yield* TestClock.adjust("15 seconds");
        expect(yield* Queue.take(probeStarted)).toBe(2);
        yield* TestClock.adjust("30 seconds");

        expect(yield* SubscriptionRef.get(harness.releaseCount)).toBe(0);
        expect(yield* Ref.get(harness.sessionCount)).toBe(1);
        expect(yield* SubscriptionRef.get(supervisor.state)).toMatchObject({
          phase: "connected",
          generation: 1,
        });
      }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("replaces a session when the automatic follow-up probe also goes unanswered", () =>
    Effect.gen(function* () {
      const probeCount = yield* Ref.make(0);
      const harness = yield* makeHarness({
        probe: () =>
          Ref.update(probeCount, (count) => count + 1).pipe(Effect.andThen(Effect.never)),
      });
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 1,
      );
      // One foreground event and no other signal: the follow-up's miss alone
      // replaces the session.
      yield* harness.wake("application-active");
      yield* TestClock.adjust("15 seconds");
      yield* TestClock.adjust("15 seconds");
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );

      expect(yield* Ref.get(probeCount)).toBe(2);
      expect(yield* SubscriptionRef.get(harness.releaseCount)).toBe(1);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("does not lose an explicit disconnect among concurrent wakeup signals", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* Effect.all(
        [
          supervisor.disconnect,
          harness.wake("application-resumed"),
          harness.wake("application-active"),
          harness.wake("application-resumed"),
        ],
        { concurrency: "unbounded" },
      );
      yield* awaitState(supervisor.state, (state) => state.phase === "available");

      expect(yield* SubscriptionRef.get(harness.releaseCount)).toBe(1);
      expect(Option.isNone(yield* SubscriptionRef.get(supervisor.session))).toBe(true);
    }),
  );
  it.effect(
    "keeps a manually preferred relay when a lower-priority direct route is reachable",
    () =>
      Effect.gen(function* () {
        const probed = yield* Deferred.make<void>();
        const harness = yield* makeHarness({
          checkRoute: () => Effect.succeed("answered"),
          probe: () => Deferred.succeed(probed, undefined).pipe(Effect.asVoid),
        });
        const supervisor = yield* EnvironmentSupervisor.make({
          ...RELAY_ROUTE,
          alternateRoutes: [LAN_ROUTE],
          enabled: true,
        }).pipe(Effect.provide(harness.dependencies));
        yield* supervisor.connect;
        yield* awaitState(supervisor.state, (state) => state.phase === "connected");
        expect(Option.getOrThrow(yield* SubscriptionRef.get(supervisor.prepared)).target).toEqual(
          RELAY_TARGET,
        );
        yield* harness.wake("application-resumed");
        yield* Deferred.await(probed);
        yield* TestClock.adjust("60 seconds");
        expect(Option.getOrThrow(yield* SubscriptionRef.get(supervisor.prepared)).target).toEqual(
          RELAY_TARGET,
        );
        expect(yield* Ref.get(harness.sessionCount)).toBe(1);
        expect(yield* SubscriptionRef.get(harness.releaseCount)).toBe(0);
      }),
  );

  it.effect("checks for LAN when the network returns during a relay resume probe", () =>
    Effect.gen(function* () {
      let lanAvailable = false;
      const harness = yield* makeHarness({
        checkRoute: (route) =>
          Effect.succeed(route.target === LAN_TARGET && !lanAvailable ? "silent" : "answered"),
        probe: () => Effect.never,
      });
      const supervisor = yield* EnvironmentSupervisor.make(
        { ...LAN_ENTRY, alternateRoutes: [RELAY_ROUTE] },
        { initiallyDesired: true },
      ).pipe(Effect.provide(harness.dependencies));
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* harness.setNetworkStatus("offline");
      yield* harness.resumeAfterLongBackground();
      yield* TestClock.adjust("20 seconds");
      lanAvailable = true;
      yield* harness.setNetworkStatus("online");
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
      expect(Option.getOrThrow(yield* SubscriptionRef.get(supervisor.prepared)).target).toEqual(
        LAN_TARGET,
      );
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect.each(["startup", "resume"] as const)(
    "returns to LAN on %s without waiting for a slower backup route",
    (trigger) =>
      Effect.gen(function* () {
        let directRoutesEnabled = trigger === "startup";
        const harness = yield* makeHarness({
          checkRoute: (route) => {
            if (route.target === TAILNET_TARGET)
              return directRoutesEnabled ? Effect.never : Effect.succeed("silent");
            return Effect.succeed(
              route.target === LAN_TARGET && !directRoutesEnabled ? "silent" : "answered",
            );
          },
        });
        const supervisor = yield* EnvironmentSupervisor.make(
          { ...LAN_ENTRY, alternateRoutes: [TAILNET_ROUTE, RELAY_ROUTE] },
          {
            initiallyDesired: true,
            initialPreferredRouteId: trigger === "startup" ? Option.some("relay") : Option.none(),
          },
        ).pipe(Effect.provide(harness.dependencies));
        yield* awaitState(supervisor.state, (state) => state.phase === "connected");
        if (trigger === "resume") {
          directRoutesEnabled = true;
          yield* harness.wake("application-resumed");
        }
        yield* awaitState(
          supervisor.state,
          (state) => state.phase === "connected" && state.generation === 2,
        );
        expect(Option.getOrThrow(yield* SubscriptionRef.get(supervisor.prepared)).target).toEqual(
          LAN_TARGET,
        );
      }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("keeps LAN ahead of a faster backup when leaving relay", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        checkRoute: () => Effect.succeed("answered"),
        preflight: (route) =>
          ConnectionDriver.preflightRoute(
            route,
            route.target === LAN_TARGET
              ? Effect.sleep("1 second").pipe(Effect.as("answered" as const))
              : Effect.succeed("answered"),
            Effect.succeed(preparedFor(route.target)),
          ),
      });
      const supervisor = yield* EnvironmentSupervisor.make(
        { ...LAN_ENTRY, alternateRoutes: [TAILNET_ROUTE, RELAY_ROUTE] },
        { initiallyDesired: true, initialPreferredRouteId: Option.some("relay") },
      ).pipe(Effect.provide(harness.dependencies));
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* TestClock.adjust("2 seconds");
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation >= 2,
      );
      expect(yield* Ref.get(harness.sessionCount)).toBe(2);
      expect(Option.getOrThrow(yield* SubscriptionRef.get(supervisor.prepared)).target).toEqual(
        LAN_TARGET,
      );
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect.each([LAN_ROUTE, TAILNET_ROUTE])(
    "switches from relay to a newly reachable preferred direct route: %#",
    (direct) =>
      Effect.gen(function* () {
        const reachable = yield* Ref.make(false);
        const harness = yield* makeHarness({
          prepare: (_attempt, target) =>
            target === direct.target
              ? Ref.get(reachable).pipe(
                  Effect.flatMap((available) =>
                    available
                      ? Effect.succeed(PREPARED_CONNECTION)
                      : Effect.fail(transient("Direct route unavailable")),
                  ),
                )
              : Effect.succeed(PREPARED_CONNECTION),
          checkRoute: (route) =>
            route.target === direct.target
              ? Ref.get(reachable).pipe(
                  Effect.map((available) => (available ? "answered" : "silent")),
                )
              : Effect.succeed("answered"),
        });
        const supervisor = yield* EnvironmentSupervisor.make({
          ...direct,
          alternateRoutes: [RELAY_ROUTE],
          enabled: true,
        }).pipe(Effect.provide(harness.dependencies));
        yield* supervisor.connect;
        yield* awaitState(supervisor.state, (state) => state.phase === "connected");
        expect(Option.getOrThrow(yield* SubscriptionRef.get(supervisor.prepared)).target).toEqual(
          RELAY_TARGET,
        );
        yield* Ref.set(reachable, true);
        yield* harness.wake("network-changed");
        yield* awaitState(
          supervisor.state,
          (state) => state.generation >= 2 && state.phase === "connected",
        );
        expect(Option.getOrThrow(yield* SubscriptionRef.get(supervisor.prepared)).target).toEqual(
          direct.target,
        );
        yield* harness.awaitReleases(1);
      }),
  );

  it.effect.each(["application-resumed", "network-changed", "periodic"] as const)(
    "returns from Tailscale to LAN after %s",
    (trigger) =>
      Effect.gen(function* () {
        const lanReachable = yield* Ref.make(false);
        const harness = yield* makeHarness({
          prepare: (_attempt, target) =>
            target._tag === "BearerConnectionTarget" && target.connectionId === "lan"
              ? Ref.get(lanReachable).pipe(
                  Effect.flatMap((reachable) =>
                    reachable
                      ? Effect.succeed(PREPARED_CONNECTION)
                      : Effect.fail(transient("LAN unavailable")),
                  ),
                )
              : Effect.succeed(PREPARED_CONNECTION),
          checkRoute: (route) =>
            route.target._tag === "BearerConnectionTarget" && route.target.connectionId === "lan"
              ? Ref.get(lanReachable).pipe(
                  Effect.map((reachable) => (reachable ? "answered" : "silent")),
                )
              : Effect.succeed("answered"),
        });
        const entry: ConnectionCatalogEntry = {
          target: LAN_ROUTE.target,
          profile: LAN_ROUTE.profile,
          alternateRoutes: [TAILNET_ROUTE],
          enabled: true,
        };
        const supervisor = yield* EnvironmentSupervisor.make(entry).pipe(
          Effect.provide(harness.dependencies),
        );
        yield* supervisor.connect;
        yield* awaitState(supervisor.state, (state) => state.phase === "connected");
        expect(Option.getOrThrow(yield* SubscriptionRef.get(supervisor.prepared)).target).toEqual(
          TAILNET_TARGET,
        );
        yield* Ref.set(lanReachable, true);
        if (trigger === "periodic") yield* TestClock.adjust("60 seconds");
        else yield* harness.wake(trigger);
        yield* awaitState(
          supervisor.state,
          (state) => state.generation >= 2 && state.phase === "connected",
        );
        expect(Option.getOrThrow(yield* SubscriptionRef.get(supervisor.prepared)).target).toEqual(
          LAN_TARGET,
        );
      }),
  );
  it.effect.each([LAN_TARGET, RELAY_TARGET])(
    "bases setup timeout advice on the route that stalled ($connectionId)",
    (target) =>
      Effect.gen(function* () {
        const harness = yield* makeHarness();
        const entry = { ...LAN_ENTRY, alternateRoutes: [RELAY_ROUTE] };
        const supervisor = yield* EnvironmentSupervisor.make(entry, {
          initiallyDesired: true,
        }).pipe(
          Effect.provideService(ConnectionDriver.ConnectionDriver, {
            connect: (_entry, progress) =>
              progress({ stage: "opening", prepared: preparedFor(target) }).pipe(
                Effect.andThen(Effect.never),
              ),
            checkHost: () => Effect.succeed("unchecked"),
            checkRoute: () => Effect.succeed("unchecked"),
            preflight: () => Effect.succeed("unchecked"),
          }),
          Effect.provide(harness.dependencies),
        );
        yield* awaitState(supervisor.state, (state) => state.stage === "opening");
        yield* TestClock.adjust("45 seconds");
        const failed = yield* awaitState(supervisor.state, (state) => state.lastFailure !== null);
        expect(failed.lastFailure?.via).toBe(target === RELAY_TARGET ? "relay" : "direct");
        expect(failed.lastFailure?.message.includes("Encrypted Relay")).toBe(
          target === RELAY_TARGET,
        );
      }),
  );

  it.effect("gives the last route its full setup time after slow route checks", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        checkRoute: () => Effect.sleep("15 seconds").pipe(Effect.as("silent" as const)),
        prepare: (_attempt, target) =>
          target === LAN_TARGET
            ? Effect.never
            : Effect.sleep("10 seconds").pipe(Effect.as(PREPARED_CONNECTION)),
      });
      const entry: ConnectionCatalogEntry = {
        ...LAN_ROUTE,
        alternateRoutes: [TAILNET_ROUTE],
        enabled: true,
      };
      const supervisor = yield* EnvironmentSupervisor.make(entry, { initiallyDesired: true }).pipe(
        Effect.provide(harness.dependencies),
      );
      yield* TestClock.adjust("40 seconds");
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      expect(Option.getOrThrow(yield* SubscriptionRef.get(supervisor.prepared)).target).toEqual(
        TAILNET_TARGET,
      );
    }),
  );

  it.effect("reports a preferred route whose host refuses sign-in once it answers again", () =>
    Effect.gen(function* () {
      const lanReachable = yield* Ref.make(false);
      const lanRefuses = yield* Ref.make(true);
      const checkRoute = (route: ConnectionRoute) =>
        route.target === LAN_TARGET
          ? Ref.get(lanReachable).pipe(
              Effect.map((reachable): ConnectionDriver.RouteCheck =>
                reachable ? "answered" : "silent",
              ),
            )
          : Effect.succeed<ConnectionDriver.RouteCheck>("unchecked");
      const harness = yield* makeHarness({
        checkRoute,
        preflight: (route) =>
          ConnectionDriver.preflightRoute(
            route,
            checkRoute(route),
            Ref.get(lanRefuses).pipe(
              Effect.flatMap((refuses) =>
                refuses && route.target === LAN_TARGET
                  ? Effect.fail(hostRefusal())
                  : Effect.succeed(preparedFor(route.target)),
              ),
            ),
          ),
        prepare: (_attempt, target) => Effect.succeed(preparedFor(target)),
      });
      const supervisor = yield* EnvironmentSupervisor.make(LAN_THEN_TAILNET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      const connected = yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      expect(connected.refusedRouteIds).toEqual([]);

      yield* Ref.set(lanReachable, true);
      yield* harness.wake("network-changed");
      const state = yield* awaitState(
        supervisor.state,
        (value) => value.refusedRouteIds.length > 0,
      );
      expect(state).toMatchObject({
        phase: "connected",
        generation: connected.generation,
        refusedRouteIds: [LAN_TARGET.connectionId],
      });
      expect(Option.getOrThrow(yield* SubscriptionRef.get(supervisor.prepared)).target).toEqual(
        TAILNET_TARGET,
      );

      yield* Ref.set(lanRefuses, false);
      yield* harness.wake("network-changed");
      const overLan = yield* awaitState(
        supervisor.state,
        (value) => value.phase === "connected" && value.generation > connected.generation,
      );
      expect(Option.getOrThrow(yield* SubscriptionRef.get(supervisor.prepared)).target).toEqual(
        LAN_TARGET,
      );
      expect(overLan.refusedRouteIds).toEqual([]);
    }),
  );

  it.effect("checks a dead LAN route less often until the network changes", () =>
    Effect.gen(function* () {
      const lanReachable = yield* Ref.make(false);
      const lanChecks = yield* Ref.make(0);
      const harness = yield* makeHarness({
        checkRoute: (route) =>
          route.target === LAN_TARGET
            ? Ref.update(lanChecks, (count) => count + 1).pipe(
                Effect.andThen(Ref.get(lanReachable)),
                Effect.map((reachable) => (reachable ? "answered" : "silent")),
              )
            : Effect.succeed("answered"),
      });
      const entry: ConnectionCatalogEntry = {
        ...LAN_ROUTE,
        alternateRoutes: [TAILNET_ROUTE],
        enabled: true,
      };
      const supervisor = yield* EnvironmentSupervisor.make(entry, { initiallyDesired: true }).pipe(
        Effect.provide(harness.dependencies),
      );
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 1,
      );
      expect(Option.getOrThrow(yield* SubscriptionRef.get(supervisor.prepared)).target).toEqual(
        TAILNET_TARGET,
      );
      yield* Ref.set(lanChecks, 0);

      // Checked at 1, 3 and 7 minutes instead of every minute.
      for (let minute = 0; minute < 10; minute += 1) {
        yield* TestClock.adjust("60 seconds");
      }
      expect(yield* Ref.get(lanChecks)).toBe(3);

      yield* Ref.set(lanReachable, true);
      yield* harness.wake("network-changed");
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
      expect(Option.getOrThrow(yield* SubscriptionRef.get(supervisor.prepared)).target).toEqual(
        LAN_TARGET,
      );
    }),
  );

  it.effect("keeps the live session until a better route has connected", () =>
    Effect.gen(function* () {
      const lanAnswers = yield* Ref.make(false);
      const lanConnects = yield* Ref.make(false);
      const harness = yield* makeHarness({
        checkRoute: (route) =>
          route.target === LAN_TARGET
            ? Ref.get(lanAnswers).pipe(Effect.map((answers) => (answers ? "answered" : "silent")))
            : Effect.succeed("answered"),
        prepare: (_attempt, target) =>
          target === LAN_TARGET
            ? Ref.get(lanConnects).pipe(
                Effect.flatMap((connects) =>
                  connects
                    ? Effect.succeed(PREPARED_CONNECTION)
                    : Effect.fail(transient("LAN socket refused")),
                ),
              )
            : Effect.succeed(PREPARED_CONNECTION),
      });
      const supervisor = yield* EnvironmentSupervisor.make(LAN_THEN_TAILNET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      const live = yield* SubscriptionRef.get(supervisor.session);
      const prepares = yield* Ref.get(harness.prepareCount);

      yield* Ref.set(lanAnswers, true);
      yield* TestClock.adjust("60 seconds");
      expect(yield* Ref.get(harness.prepareCount)).toBe(prepares + 1);
      yield* TestClock.adjust("60 seconds");
      expect(yield* Ref.get(harness.prepareCount)).toBe(prepares + 1);
      expect(yield* SubscriptionRef.get(supervisor.session)).toEqual(live);
      expect(yield* SubscriptionRef.get(supervisor.state)).toMatchObject({
        phase: "connected",
        generation: 1,
      });
      expect(yield* SubscriptionRef.get(harness.releaseCount)).toBe(0);

      yield* Ref.set(lanConnects, true);
      yield* TestClock.adjust("5 minutes");
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
      expect(Option.getOrThrow(yield* SubscriptionRef.get(supervisor.prepared)).target).toEqual(
        LAN_TARGET,
      );
      yield* harness.awaitReleases(1);
      expect(yield* Ref.get(harness.sessionCount)).toBe(2);
    }),
  );

  it.effect("keeps the live session when a better route's address changes while it connects", () =>
    Effect.gen(function* () {
      let lanAvailable = false;
      const entryRef = yield* Ref.make(LAN_THEN_TAILNET_ENTRY);
      const lanOpened = yield* Deferred.make<void>();
      const lanReady = yield* Deferred.make<void>();
      const harness = yield* makeHarness({
        checkRoute: (route) =>
          Effect.succeed(route.target === LAN_TARGET && !lanAvailable ? "silent" : "answered"),
        ready: (attempt) =>
          attempt === 2
            ? Deferred.succeed(lanOpened, undefined).pipe(Effect.andThen(Deferred.await(lanReady)))
            : Effect.void,
      });
      const supervisor = yield* EnvironmentSupervisor.make(LAN_THEN_TAILNET_ENTRY, {
        initiallyDesired: true,
        entryRef,
      }).pipe(Effect.provide(harness.dependencies));
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      const live = yield* SubscriptionRef.get(supervisor.session);

      lanAvailable = true;
      yield* harness.wake("network-changed");
      yield* Deferred.await(lanOpened);
      const movedLan: ConnectionRoute = {
        ...LAN_ROUTE,
        profile: Option.some(
          new BearerConnectionProfile({
            connectionId: "lan",
            environmentId: TARGET.environmentId,
            label: TARGET.label,
            httpBaseUrl: "http://192.168.1.9:4389/",
            wsBaseUrl: "ws://192.168.1.9:4389/",
          }),
        ),
      };
      yield* Ref.set(entryRef, entryWithRoutes(LAN_THEN_TAILNET_ENTRY, [movedLan, TAILNET_ROUTE]));
      yield* Deferred.succeed(lanReady, undefined);
      yield* harness.awaitReleases(1);
      expect(yield* SubscriptionRef.get(supervisor.session)).toEqual(live);
      expect(yield* SubscriptionRef.get(supervisor.state)).toMatchObject({
        phase: "connected",
        generation: 1,
      });

      yield* TestClock.adjust("60 seconds");
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
    }),
  );

  it.effect("moves to a better route whose address changed after its preflight", () =>
    Effect.gen(function* () {
      const movedLan: ConnectionRoute = {
        ...LAN_ROUTE,
        profile: Option.some(
          new BearerConnectionProfile({
            connectionId: "lan",
            environmentId: TARGET.environmentId,
            label: TARGET.label,
            httpBaseUrl: "http://192.168.1.9:4389/",
            wsBaseUrl: "ws://192.168.1.9:4389/",
          }),
        ),
      };
      let lanAvailable = false;
      const entryRef = yield* Ref.make(LAN_THEN_TAILNET_ENTRY);
      const harness = yield* makeHarness({
        preflight: (route) =>
          Effect.gen(function* () {
            if (route.target === LAN_TARGET && !lanAvailable) return "silent" as const;
            yield* Ref.set(
              entryRef,
              entryWithRoutes(LAN_THEN_TAILNET_ENTRY, [movedLan, TAILNET_ROUTE]),
            );
            return {
              route,
              prepared: { ...PREPARED_CONNECTION, target: route.target },
              expiresAtNanos: (yield* Clock.monotonicTimeNanos) + 10_000_000_000n,
            };
          }),
        checkRoute: (route) =>
          Effect.succeed(route.target === LAN_TARGET && !lanAvailable ? "silent" : "answered"),
      });
      const supervisor = yield* EnvironmentSupervisor.make(LAN_THEN_TAILNET_ENTRY, {
        initiallyDesired: true,
        entryRef,
      }).pipe(Effect.provide(harness.dependencies));
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");

      lanAvailable = true;
      yield* harness.wake("network-changed");
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
      expect(yield* Ref.get(harness.sessionCount)).toBe(2);
    }),
  );

  it.effect.each(["background", "offline"] as const)(
    "gives up connecting a better route on %s and tries it again afterwards",
    (interruption) =>
      Effect.gen(function* () {
        let lanAvailable = false;
        const lanStarted = yield* Queue.unbounded<void>();
        const lanOpens = yield* Deferred.make<void>();
        const harness = yield* makeHarness({
          checkRoute: (route) =>
            Effect.succeed(route.target === LAN_TARGET && !lanAvailable ? "silent" : "answered"),
          ready: (attempt) =>
            attempt === 1
              ? Effect.void
              : Queue.offer(lanStarted, undefined).pipe(Effect.andThen(Deferred.await(lanOpens))),
        });
        const supervisor = yield* EnvironmentSupervisor.make(LAN_THEN_TAILNET_ENTRY, {
          initiallyDesired: true,
        }).pipe(Effect.provide(harness.dependencies));
        yield* awaitState(supervisor.state, (state) => state.phase === "connected");
        lanAvailable = true;
        yield* harness.wake("network-changed");
        yield* Queue.take(lanStarted);

        if (interruption === "background") yield* harness.wake("application-background");
        else yield* harness.setNetworkStatus("offline");
        yield* harness.awaitReleases(1);
        yield* TestClock.adjust("1 second");
        expect(yield* Ref.get(harness.sessionCount)).toBe(2);
        expect(yield* SubscriptionRef.get(supervisor.state)).toMatchObject({
          phase: "connected",
          generation: 1,
        });

        yield* Deferred.succeed(lanOpens, undefined);
        if (interruption === "background") yield* harness.wake("application-resumed");
        else yield* harness.setNetworkStatus("online");
        yield* awaitState(
          supervisor.state,
          (state) => state.phase === "connected" && state.generation === 2,
        );
        expect(Option.getOrThrow(yield* SubscriptionRef.get(supervisor.prepared)).target).toEqual(
          LAN_TARGET,
        );
        yield* harness.awaitReleases(2);
        expect(yield* Ref.get(harness.sessionCount)).toBe(3);
      }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("moves to a better route while a resume's replacement is still connecting", () =>
    Effect.gen(function* () {
      let lanAvailable = false;
      const connecting: Array<ConnectionTarget> = [];
      const harness = yield* makeHarness({
        checkRoute: (route) =>
          Effect.succeed(route.target === LAN_TARGET && !lanAvailable ? "silent" : "answered"),
        prepare: (_attempt, target) =>
          Effect.sync(() => connecting.push(target)).pipe(Effect.as(preparedFor(target))),
        probe: () => Effect.never,
        ready: (attempt) =>
          connecting[attempt - 1] === TAILNET_TARGET && attempt > 1 ? Effect.never : Effect.void,
      });
      const supervisor = yield* EnvironmentSupervisor.make(LAN_THEN_TAILNET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      lanAvailable = true;
      yield* harness.resumeAfterLongBackground();
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
      expect(connecting).toEqual([TAILNET_TARGET, TAILNET_TARGET, LAN_TARGET]);
      expect(Option.getOrThrow(yield* SubscriptionRef.get(supervisor.prepared)).target).toEqual(
        LAN_TARGET,
      );
      yield* harness.awaitReleases(2);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect.each([
    {
      name: "over the route that worked last",
      routes: [LAN_ROUTE, TAILNET_ROUTE, RELAY_ROUTE],
      first: TAILNET_ROUTE,
      expected: TAILNET_ROUTE,
    },
    {
      name: "under an order the user changed meanwhile",
      routes: [LAN_ROUTE, TAILNET_ROUTE, RELAY_ROUTE],
      reorderedTo: [RELAY_ROUTE, LAN_ROUTE, TAILNET_ROUTE],
      first: TAILNET_ROUTE,
      expected: RELAY_ROUTE,
    },
    {
      name: "over an SSH route saved first, which no check can find",
      routes: [SSH_ENTRY, TAILNET_ROUTE],
      first: TAILNET_ROUTE,
      expected: SSH_ENTRY,
    },
  ])("reconnects $name", ({ routes, reorderedTo, first, expected }) =>
    Effect.gen(function* () {
      const entry = entryWithRoutes(LAN_ENTRY, routes);
      const entryRef = yield* Ref.make(entry);
      const connected: Array<ConnectionTarget> = [];
      const harness = yield* makeHarness({
        checkRoute: (route) =>
          Effect.succeed(
            route.target === LAN_TARGET
              ? "silent"
              : route.target === SSH_ENTRY.target
                ? "unchecked"
                : "answered",
          ),
        prepare: (_attempt, target) =>
          target === SSH_ENTRY.target && connected.length === 0
            ? Effect.fail(transient("SSH unavailable"))
            : Effect.sync(() => connected.push(target)).pipe(Effect.as(preparedFor(target))),
      });
      const supervisor = yield* EnvironmentSupervisor.make(entry, {
        initiallyDesired: true,
        entryRef,
      }).pipe(Effect.provide(harness.dependencies));
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      if (reorderedTo) yield* Ref.set(entryRef, entryWithRoutes(entry, reorderedTo));
      yield* harness.closeLatestSession();
      yield* awaitState(supervisor.state, (state) => state.phase === "backoff");
      yield* TestClock.adjust("250 millis");
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
      expect(connected).toEqual([first.target, expected.target]);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("falls back from a route that keeps dropping its session before it stabilizes", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ checkRoute: () => Effect.succeed("answered") });
      const supervisor = yield* EnvironmentSupervisor.make(LAN_THEN_TAILNET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));
      const connectedRoute = (generation: number) =>
        awaitState(
          supervisor.state,
          (state) => state.phase === "connected" && state.generation === generation,
        ).pipe(
          Effect.andThen(SubscriptionRef.get(supervisor.prepared)),
          Effect.map((current) => Option.getOrThrow(current).target),
        );

      expect(yield* connectedRoute(1)).toEqual(LAN_TARGET);
      yield* harness.closeLatestSession();
      yield* awaitState(supervisor.state, (state) => state.phase === "backoff");
      yield* TestClock.adjust("250 millis");
      expect(yield* connectedRoute(2)).toEqual(LAN_TARGET);
      yield* harness.closeLatestSession();
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "backoff" && state.attempt === 2,
      );
      yield* TestClock.adjust("4 seconds");
      expect(yield* connectedRoute(3)).toEqual(TAILNET_TARGET);
    }),
  );

  it.effect("dials last session's route first, then upgrades to a better one", () =>
    Effect.gen(function* () {
      const allowUpgrade = yield* Deferred.make<void>();
      const harness = yield* makeHarness({
        checkRoute: () => Effect.succeed("answered"),
        preflight: (route) =>
          Deferred.await(allowUpgrade).pipe(
            Effect.andThen(Clock.monotonicTimeNanos),
            Effect.map((now): ConnectionDriver.RoutePreflight => ({
              route,
              prepared: preparedFor(route.target),
              expiresAtNanos: now + 10_000_000_000n,
            })),
          ),
      });
      const supervisor = yield* EnvironmentSupervisor.make(LAN_THEN_TAILNET_ENTRY, {
        initiallyDesired: true,
        initialPreferredRouteId: Option.some(TAILNET_TARGET.connectionId),
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 1,
      );
      expect(Option.getOrThrow(yield* SubscriptionRef.get(supervisor.prepared)).target).toEqual(
        TAILNET_TARGET,
      );
      yield* Deferred.succeed(allowUpgrade, undefined);
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
      expect(Option.getOrThrow(yield* SubscriptionRef.get(supervisor.prepared)).target).toEqual(
        LAN_TARGET,
      );
    }),
  );
});

describe("EnvironmentSupervisor HTTP origin checks", () => {
  const tailnetRoute = (connectionId: string, httpBaseUrl: string): ConnectionRoute => ({
    target: new BearerConnectionTarget({
      environmentId: TARGET.environmentId,
      label: TARGET.label,
      connectionId,
    }),
    profile: Option.some(
      new BearerConnectionProfile({
        connectionId,
        environmentId: TARGET.environmentId,
        label: TARGET.label,
        httpBaseUrl,
        wsBaseUrl: httpBaseUrl.replace(/^http/, "ws"),
        network: "tailscale",
      }),
    ),
  });
  const entryOf = (
    primary: ConnectionRoute,
    alternates: ReadonlyArray<ConnectionRoute> = [],
  ): ConnectionCatalogEntry => ({
    target: primary.target,
    profile: primary.profile,
    ...(alternates.length > 0 ? { alternateRoutes: alternates } : {}),
    enabled: true,
  });
  const activeRouteId = (supervisor: EnvironmentSupervisor.EnvironmentSupervisor["Service"]) =>
    SubscriptionRef.get(supervisor.prepared).pipe(
      Effect.map((prepared) => connectionRouteId(Option.getOrThrow(prepared).target)),
    );
  const checkHttpOrigin = (supervisor: EnvironmentSupervisor.EnvironmentSupervisor["Service"]) =>
    supervisor.checkHttpOrigin ?? Effect.die(new Error("missing checkHttpOrigin"));

  it.effect("switches to a ready alternate route when the live HTTP origin stops answering", () =>
    Effect.gen(function* () {
      const entry = entryOf(
        tailnetRoute("bearer:tailnet-dns", "https://old-host.tail1234.ts.net:4001/"),
        [tailnetRoute("bearer:tailnet-ip", "http://100.100.1.2:3773/")],
      );
      const dnsAlive = yield* Ref.make(true);
      const dnsCheck = Ref.get(dnsAlive).pipe(
        Effect.map((alive): ConnectionDriver.RouteCheck => (alive ? "answered" : "silent")),
      );
      const harness = yield* makeHarness({
        checkRoute: (route) =>
          connectionRouteId(route.target) === "bearer:tailnet-dns"
            ? dnsCheck
            : Effect.succeed("answered"),
        checkHost: (prepared) =>
          connectionRouteId(prepared.target) === "bearer:tailnet-dns"
            ? dnsCheck
            : Effect.succeed("answered"),
        prepare: (_attempt, target) => Effect.succeed(preparedFor(target)),
      });
      const supervisor = yield* EnvironmentSupervisor.make(entry, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 1,
      );
      expect(yield* activeRouteId(supervisor)).toBe("bearer:tailnet-dns");

      // The host's DNS name stops resolving while the existing WebSocket stays open.
      yield* Ref.set(dnsAlive, false);
      yield* checkHttpOrigin(supervisor);

      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
      expect(yield* activeRouteId(supervisor)).toBe("bearer:tailnet-ip");
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("switches to an alternate whose profile was relearned while it was preflighted", () =>
    Effect.gen(function* () {
      const alternate = tailnetRoute("bearer:tailnet-ip", "http://100.100.1.2:3773/");
      const relearned = tailnetRoute("bearer:tailnet-ip", "http://100.100.1.3:3773/");
      const entry = entryOf(
        tailnetRoute("bearer:tailnet-dns", "https://old-host.tail1234.ts.net:4001/"),
        [alternate],
      );
      const entryRef = yield* Ref.make(entry);
      const dnsAlive = yield* Ref.make(true);
      const dnsCheck = Ref.get(dnsAlive).pipe(
        Effect.map((alive): ConnectionDriver.RouteCheck => (alive ? "answered" : "silent")),
      );
      const harness = yield* makeHarness({
        checkRoute: (route) =>
          connectionRouteId(route.target) === "bearer:tailnet-dns"
            ? dnsCheck
            : Effect.succeed("answered"),
        checkHost: (prepared) =>
          connectionRouteId(prepared.target) === "bearer:tailnet-dns"
            ? dnsCheck
            : Effect.succeed("answered"),
        preflight: (route) =>
          Effect.gen(function* () {
            yield* Ref.set(entryRef, { ...entry, alternateRoutes: [relearned] });
            return {
              route,
              prepared: { ...PREPARED_CONNECTION, target: route.target },
              expiresAtNanos: (yield* Clock.monotonicTimeNanos) + 10_000_000_000n,
            };
          }),
        prepare: (_attempt, target) => Effect.succeed(preparedFor(target)),
      });
      const supervisor = yield* EnvironmentSupervisor.make(entry, {
        initiallyDesired: true,
        entryRef,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 1,
      );
      yield* Ref.set(dnsAlive, false);
      yield* checkHttpOrigin(supervisor);

      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
      expect(yield* activeRouteId(supervisor)).toBe("bearer:tailnet-ip");
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect(
    "keeps the live session when the HTTP origin still answers or no alternate route is ready, and throttles repeated checks",
    () =>
      Effect.gen(function* () {
        const entry = entryOf(
          tailnetRoute("bearer:primary", "https://primary.tail1234.ts.net:4001/"),
          [tailnetRoute("bearer:backup", "http://100.100.1.2:3773/")],
        );
        const hostCheck = yield* Ref.make<ConnectionDriver.RouteCheck>("answered");
        const backupCheck = yield* Ref.make<ConnectionDriver.RouteCheck>("answered");
        const hostCheckCount = yield* Ref.make(0);
        const hostChecked = yield* Deferred.make<void>();
        const harness = yield* makeHarness({
          checkRoute: (route) =>
            connectionRouteId(route.target) === "bearer:primary"
              ? Effect.succeed("answered")
              : Ref.get(backupCheck),
          checkHost: () =>
            Ref.updateAndGet(hostCheckCount, (count) => count + 1).pipe(
              Effect.tap(() => Deferred.succeed(hostChecked, undefined)),
              Effect.andThen(Ref.get(hostCheck)),
            ),
          prepare: (_attempt, target) => Effect.succeed(preparedFor(target)),
        });
        const supervisor = yield* EnvironmentSupervisor.make(entry, {
          initiallyDesired: true,
        }).pipe(Effect.provide(harness.dependencies));

        yield* awaitState(
          supervisor.state,
          (state) => state.phase === "connected" && state.generation === 1,
        );

        // The origin still answers: keep the live session and coalesce bursts.
        yield* checkHttpOrigin(supervisor);
        yield* Deferred.await(hostChecked);
        yield* checkHttpOrigin(supervisor);
        yield* TestClock.adjust("1 second");
        expect(yield* Ref.get(hostCheckCount)).toBe(1);
        expect((yield* SubscriptionRef.get(supervisor.state)).generation).toBe(1);

        // After the cooldown the origin and the backup are both silent: still keep the session.
        yield* Ref.set(hostCheck, "silent");
        yield* Ref.set(backupCheck, "silent");
        yield* TestClock.adjust("5 seconds");
        yield* checkHttpOrigin(supervisor);
        yield* TestClock.adjust("1 second");
        expect(yield* Ref.get(hostCheckCount)).toBe(2);
        expect((yield* SubscriptionRef.get(supervisor.state)).generation).toBe(1);
      }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect(
    "keeps the live session if the HTTP origin recovers while the alternate preflight is pending",
    () =>
      Effect.gen(function* () {
        const entry = entryOf(
          tailnetRoute("bearer:tailnet-dns", "https://host.tail1234.ts.net:4001/"),
          [tailnetRoute("bearer:tailnet-ip", "http://100.100.1.2:3773/")],
        );
        const originAlive = yield* Ref.make(true);
        const preflightStarted = yield* Deferred.make<void>();
        const finishPreflight = yield* Deferred.make<void>();
        const harness = yield* makeHarness({
          checkRoute: () => Effect.succeed("answered"),
          checkHost: () =>
            Ref.get(originAlive).pipe(Effect.map((alive) => (alive ? "answered" : "silent"))),
          preflight: (route) =>
            Deferred.succeed(preflightStarted, undefined).pipe(
              Effect.andThen(Deferred.await(finishPreflight)),
              Effect.andThen(Clock.monotonicTimeNanos),
              Effect.map((now): ConnectionDriver.RoutePreflight => ({
                route,
                prepared: preparedFor(route.target),
                expiresAtNanos: now + 10_000_000_000n,
              })),
            ),
          prepare: (_attempt, target) => Effect.succeed(preparedFor(target)),
        });
        const supervisor = yield* EnvironmentSupervisor.make(entry, {
          initiallyDesired: true,
        }).pipe(Effect.provide(harness.dependencies));

        yield* awaitState(
          supervisor.state,
          (state) => state.phase === "connected" && state.generation === 1,
        );
        yield* Ref.set(originAlive, false);
        yield* checkHttpOrigin(supervisor);
        yield* Deferred.await(preflightStarted);

        // DNS recovers before the preflight finishes: keep the working session.
        yield* Ref.set(originAlive, true);
        yield* Deferred.succeed(finishPreflight, undefined);
        yield* TestClock.adjust("1 second");

        expect((yield* SubscriptionRef.get(supervisor.state)).generation).toBe(1);
        expect(yield* activeRouteId(supervisor)).toBe("bearer:tailnet-dns");
      }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("checks the HTTP origin again once routes it learned are saved on a retry", () =>
    Effect.gen(function* () {
      const entry = entryOf(
        tailnetRoute("bearer:old-dns", "https://old-host.tail1234.ts.net:4001/"),
      );
      const renamedUrl = "https://renamed-host.tail1234.ts.net:4001/";
      const current = yield* Ref.make(entry);
      const saveAttempts = yield* Ref.make(0);
      const oldAlive = yield* Ref.make(true);
      const oldCheck = Ref.get(oldAlive).pipe(
        Effect.map((alive): ConnectionDriver.RouteCheck => (alive ? "answered" : "silent")),
      );
      const harness = yield* makeHarness({
        serverGetConfig: () =>
          Effect.sleep("6 seconds").pipe(
            Effect.as({
              environment: {},
              directEndpoints: [{ kind: "tailnet", httpBaseUrl: renamedUrl }],
            } as unknown as ServerConfig),
          ),
        checkRoute: (route) =>
          connectionRouteId(route.target) === "bearer:old-dns"
            ? oldCheck
            : Effect.succeed("answered"),
        checkHost: (prepared) =>
          connectionRouteId(prepared.target) === "bearer:old-dns"
            ? oldCheck
            : Effect.succeed("answered"),
        prepare: (_attempt, target) => Effect.succeed(preparedFor(target)),
      });
      const supervisor = yield* EnvironmentSupervisor.make(entry, {
        initiallyDesired: true,
        learnRoutes: ({ activeRoute, reported, relayAdvertisement }) =>
          Effect.gen(function* () {
            if ((yield* Ref.updateAndGet(saveAttempts, (count) => count + 1)) === 1) {
              return yield* transient("Temporary storage failure.");
            }
            const saved = yield* Ref.get(current);
            const routes = mergeLearnedRoutes({
              entry: saved,
              activeRoute,
              reported,
              relayAdvertisement,
              allowInsecure: false,
            });
            if (routes === null) return Option.none();
            const next = entryWithRoutes(saved, routes);
            yield* Ref.set(current, next);
            return Option.some(next);
          }),
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 1,
      );
      yield* Ref.set(oldAlive, false);
      yield* checkHttpOrigin(supervisor);
      yield* TestClock.adjust("6 seconds");
      expect((yield* SubscriptionRef.get(supervisor.state)).generation).toBe(1);
      yield* TestClock.adjust("1 second");
      yield* TestClock.adjust("6 seconds");

      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "connected" && state.generation === 2,
      );
      expect(yield* activeRouteId(supervisor)).toBe(
        `learned:${TARGET.environmentId}:https://renamed-host.tail1234.ts.net:4001@bearer:old-dns`,
      );
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect.each(["retry", "retry-disconnect"] as const)(
    "learns a direct endpoint whose first save failed (%s)",
    (scenario) =>
      Effect.gen(function* () {
        const entry = entryOf(
          tailnetRoute("bearer:primary", "https://primary.tail1234.ts.net:4001/"),
        );
        const current = yield* Ref.make(entry);
        const saveAttempts = yield* Ref.make(0);
        const retryWaiting = yield* Deferred.make<void>();
        const releaseSave = yield* Deferred.make<void>();
        const learned = yield* Ref.make<ReadonlyArray<string>>([]);
        const harness = yield* makeHarness({
          configChanges: Stream.make({
            environment: {},
            directEndpoints: [
              { kind: "tailnet", httpBaseUrl: "https://late.tail1234.ts.net:4001/" },
            ],
          } as unknown as ServerConfig).pipe(Stream.concat(Stream.never)),
          prepare: (_attempt, target) => Effect.succeed(preparedFor(target)),
        });
        const supervisor = yield* EnvironmentSupervisor.make(entry, {
          initiallyDesired: true,
          learnRoutes: ({ activeRoute, reported, relayAdvertisement }) =>
            Effect.gen(function* () {
              const attempt = yield* Ref.updateAndGet(saveAttempts, (count) => count + 1);
              if (attempt === 1 || (attempt === 2 && scenario === "retry")) {
                return yield* transient("Temporary storage failure.");
              }
              if (scenario === "retry-disconnect") {
                yield* Deferred.succeed(retryWaiting, undefined);
                yield* Deferred.await(releaseSave);
              }
              const saved = yield* Ref.get(current);
              const routes = mergeLearnedRoutes({
                entry: saved,
                activeRoute,
                reported,
                relayAdvertisement,
                allowInsecure: false,
              });
              if (routes === null) return Option.none();
              const next = entryWithRoutes(saved, routes);
              yield* Ref.set(current, next);
              yield* Ref.set(
                learned,
                routes.map((route) => connectionRouteId(route.target)),
              );
              return Option.some(next);
            }),
        }).pipe(Effect.provide(harness.dependencies));

        yield* awaitState(supervisor.state, (state) => state.phase === "connected");
        if (scenario === "retry") {
          yield* TestClock.adjust("5 seconds");
          expect(yield* Ref.get(learned)).toContain(
            `learned:${TARGET.environmentId}:https://late.tail1234.ts.net:4001@bearer:primary`,
          );
          return;
        }
        yield* TestClock.adjust("2 seconds");
        yield* Deferred.await(retryWaiting);
        yield* supervisor.disconnect;
        yield* TestClock.adjust(0);
        const released = yield* SubscriptionRef.get(harness.releaseCount);
        yield* Deferred.succeed(releaseSave, undefined);
        expect(released).toBe(1);
      }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("cancels a pending HTTP recovery when its session disconnects", () =>
    Effect.gen(function* () {
      const entry = entryOf(
        tailnetRoute("bearer:tailnet-dns", "https://host.tail1234.ts.net:4001/"),
      );
      const refreshStarted = yield* Deferred.make<void>();
      const refreshCancelled = yield* Ref.make(false);
      const harness = yield* makeHarness({
        checkHost: () => Effect.succeed("silent"),
        serverGetConfig: () =>
          Deferred.succeed(refreshStarted, undefined).pipe(
            Effect.andThen(Effect.never),
            Effect.onInterrupt(() => Ref.set(refreshCancelled, true)),
          ),
      });
      const supervisor = yield* EnvironmentSupervisor.make(entry, {
        initiallyDesired: true,
        learnRoutes: () => Effect.succeedNone,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      yield* checkHttpOrigin(supervisor);
      yield* Deferred.await(refreshStarted);

      yield* supervisor.disconnect;
      yield* awaitState(supervisor.state, (state) => state.phase === "available");
      expect(yield* Ref.get(refreshCancelled)).toBe(true);
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

describe("EnvironmentSupervisor background fibers", () => {
  it.effect("hears the network return after its connectivity stream died", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      const status = yield* SubscriptionRef.make<NetworkStatus>("offline");
      const subscriptions = yield* Ref.make(0);
      const dying = Connectivity.Connectivity.of({
        status: SubscriptionRef.get(status),
        changes: Stream.unwrap(
          Ref.updateAndGet(subscriptions, (count) => count + 1).pipe(
            Effect.map((count) =>
              count === 1
                ? Stream.die(new Error("platform connectivity stream died"))
                : SubscriptionRef.changes(status),
            ),
          ),
        ),
      });
      const supervisor = yield* EnvironmentSupervisor.make(RELAY_ENTRY, {
        initiallyDesired: true,
      }).pipe(
        Effect.provideService(Connectivity.Connectivity, dying),
        Effect.provide(harness.dependencies),
      );
      yield* TestClock.adjust("10 minutes");
      expect((yield* SubscriptionRef.get(supervisor.state)).phase).toBe("offline");

      yield* SubscriptionRef.set(status, "online");
      yield* TestClock.adjust("10 minutes");
      expect((yield* SubscriptionRef.get(supervisor.state)).phase).toBe("connected");
    }).pipe(Effect.provide(TestClock.layer())),
  );
});
