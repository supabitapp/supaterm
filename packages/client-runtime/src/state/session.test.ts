import { makeFakePlatform, layerWithoutSockets } from "../../testkit/FakePlatform.ts";
import * as ConnectionLayer from "../connection/layer.ts";
import { BearerConnectionCredential, BearerConnectionRegistration } from "../connection/catalog.ts";
import {
  type AuthSessionState,
  EnvironmentId,
  type ServerConfig,
  ORCHESTRATION_PROTOCOL_VERSION,
} from "@supaterm/contracts";
import { describe, expect, it } from "@effect/vitest";
import { relayHttpBaseUrl, relayPublicKey } from "@supaterm/shared/relay/protocol";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import * as TestClock from "effect/testing/TestClock";

import { BearerConnectionProfile, type ConnectionRoute } from "../connection/catalog.ts";
import { connectionRouteLatencyLabel } from "../connection/routeLatency.ts";
import {
  BearerConnectionTarget,
  SshConnectionTarget,
  type PreparedConnection,
} from "../connection/model.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import { layer as layerRelayGateway, RelayGateway, type RelayReport } from "../relay/gateway.ts";
import type { WsRpcProtocolClient } from "../rpc/protocol.ts";
import {
  RemoteEnvironmentAuthFetchError,
  RemoteEnvironmentAuthUndeclaredStatusError,
} from "../rpc/http.ts";
import type { RpcSession } from "../rpc/session.ts";
import { createEnvironmentSessionAtoms, sessionDeniesScope } from "./session.ts";

const environmentId = EnvironmentId.make("latency-state-test");
const descriptor = {
  environmentId,
  label: "Test",
  platform: { os: "linux", arch: "x64" },
  serverVersion: "0.0.0-test",
  orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
  capabilities: {},
};

function routeTo(id: string, httpBaseUrl: string): ConnectionRoute {
  return {
    target: new BearerConnectionTarget({ environmentId, connectionId: id, label: "Test" }),
    profile: Option.some(
      new BearerConnectionProfile({
        environmentId,
        connectionId: id,
        label: "Test",
        httpBaseUrl,
        wsBaseUrl: httpBaseUrl.replace(/^http/, "ws"),
      }),
    ),
  };
}

function directRoute(id: string): ConnectionRoute {
  return routeTo(id, `https://${id}.example.test/`);
}

const makeHarness = Effect.fn("RouteLatencyTest.makeHarness")(function* (options?: {
  readonly reply?: (url: string) => Effect.Effect<Response, "connection reset">;
  readonly activeRoute?: ConnectionRoute;
  readonly relay?: Layer.Layer<RelayGateway>;
}) {
  const session: RpcSession = {
    client: {} as WsRpcProtocolClient,
    initialConfig: Effect.succeed({ environment: descriptor } as ServerConfig),
    configChanges: Stream.empty,
    subscribeServerConfig: () => Stream.never,
    opened: Effect.void,
    ready: Effect.void,
    probe: Effect.sync(() => {
      probes += 1;
    }),
    inboundFrames: Effect.succeed(0),
    awaitingReply: Effect.succeed(false),
    closed: Effect.never,
  };
  let probes = 0;
  const httpClient = HttpClient.make((request) =>
    (options?.reply?.(request.url) ?? Effect.succeed(Response.json(descriptor))).pipe(
      Effect.map((response) => HttpClientResponse.fromWeb(request, response)),
      Effect.mapError(
        (cause) =>
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({ request, cause }),
          }),
      ),
    ),
  );
  const platform = yield* makeFakePlatform({ initialNetworkStatus: "offline" });
  const layers = ConnectionLayer.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        platform.makeLayer(),
        layerWithoutSockets,
        Layer.succeed(HttpClient.HttpClient, httpClient),
      ),
    ),
  );
  const environments = Context.get(
    yield* Layer.build(layers),
    EnvironmentRegistry.EnvironmentRegistry,
  );
  const profile = new BearerConnectionProfile({
    environmentId,
    connectionId: "lan",
    label: "Test",
    httpBaseUrl: "https://lan.example.test/",
    wsBaseUrl: "wss://lan.example.test/",
  });
  yield* environments.register(
    new BearerConnectionRegistration({
      target: new BearerConnectionTarget({ environmentId, connectionId: "lan", label: "Test" }),
      profile,
      credential: new BearerConnectionCredential({ token: "token" }),
    }),
  );
  const supervisor = yield* environments.run(
    environmentId,
    EnvironmentSupervisor.EnvironmentSupervisor,
  );
  yield* TestClock.adjust(0);
  if (options?.activeRoute !== undefined) {
    yield* SubscriptionRef.set(supervisor.prepared, Option.some(prepared(options.activeRoute)));
    yield* SubscriptionRef.set(supervisor.session, Option.some(session));
  }
  const initialState = yield* environments.state(environmentId);
  yield* Effect.addFinalizer(() =>
    environments.state(environmentId).pipe(
      Effect.orDie,
      Effect.map((current) => expect(current).toEqual(initialState)),
    ),
  );
  const runtime = Atom.runtime(
    Layer.mergeAll(
      Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, environments),
      Layer.succeed(HttpClient.HttpClient, httpClient),
      Layer.succeed(Clock.Clock, yield* Clock.Clock),
      options?.relay ?? Layer.empty,
    ),
  );
  const atoms = createEnvironmentSessionAtoms(runtime);
  const registry = yield* Effect.acquireRelease(Effect.sync(AtomRegistry.make), (registry) =>
    Effect.sync(() => registry.dispose()),
  );
  return { atoms, registry, supervisor, session, probes: () => probes };
});

/** Prepares a route and brings up a transport session, as the supervisor does on connect. */
const connect = Effect.fn("SessionStateTest.connect")(function* (
  supervisor: EnvironmentSupervisor.EnvironmentSupervisor["Service"],
  session: RpcSession,
) {
  yield* SubscriptionRef.set(supervisor.prepared, Option.some(prepared(directRoute("lan"))));
  yield* SubscriptionRef.set(supervisor.session, Option.some(session));
});

function prepared(route: ConnectionRoute): PreparedConnection {
  return {
    environmentId,
    label: "Test",
    httpBaseUrl: "http://127.0.0.1:4389/",
    socketUrl: "ws://127.0.0.1:4389/ws",
    httpAuthorization: null,
    target: route.target,
  };
}

describe("route latency state", () => {
  it.effect("remeasures the active relay when its path changes", () =>
    Effect.gen(function* () {
      const address = relayHttpBaseUrl(relayPublicKey(new Uint8Array(32).fill(7)));
      const route = routeTo("relay", address);
      const reports: Array<RelayReport> = [];
      const relay = layerRelayGateway({
        fetch,
        open: async (_address, _relayUrl, _directUrls, report) => {
          reports.push(report);
          if (reports.length < 5) report({ via: "iroh-relay" });
          return { prepare: async () => "http://127.0.0.1:3000", close: async () => {} };
        },
      });
      const gateway = Context.get(yield* Layer.build(relay), RelayGateway);
      yield* Effect.promise(() => gateway.resolve(address));
      const requests: string[] = [];
      const { atoms, registry } = yield* makeHarness({
        activeRoute: route,
        relay: Layer.succeed(RelayGateway, gateway),
        reply: (url) =>
          Effect.sync(() => {
            requests.push(url);
            return Response.json(descriptor);
          }),
      });
      yield* AtomRegistry.toStream(registry, atoms.preparedConnectionValueAtom(environmentId)).pipe(
        Stream.filter(Option.isSome),
        Stream.runHead,
      );
      const latency = atoms.routeLatencyAtoms(route, true);
      registry.mount(latency.latencyAtom);
      yield* AtomRegistry.getResult(registry, latency.resultAtom, { suspendOnWaiting: true });
      const baseline = requests.length;
      expect(baseline).toBeGreaterThan(0);
      reports[0]!({ via: "iroh-direct", peerIp: "192.168.1.8" });
      yield* AtomRegistry.getResult(registry, latency.resultAtom, { suspendOnWaiting: true });
      expect(requests).toHaveLength(baseline * 2);
      reports[0]!({ via: "iroh-direct", peerIp: "100.88.14.7" });
      yield* AtomRegistry.getResult(registry, latency.resultAtom, { suspendOnWaiting: true });
      expect(requests).toHaveLength(baseline * 3);
      yield* Effect.promise(() => gateway.release(address));
      yield* AtomRegistry.getResult(registry, latency.resultAtom, { suspendOnWaiting: true });
      expect(reports).toHaveLength(1);
      expect(new URL(requests.at(-1)!).origin).toBe("http://127.0.0.1:4389");
    }),
  );

  it.effect("shows each result without waiting on a slower route", () =>
    Effect.gen(function* () {
      const slowStarted = yield* Deferred.make<void>();
      const slowResponse = yield* Deferred.make<void>();
      const { atoms, registry } = yield* makeHarness({
        reply: (url) =>
          url.includes("slow.example.test")
            ? Deferred.succeed(slowStarted, undefined).pipe(
                Effect.andThen(Deferred.await(slowResponse)),
                Effect.map(() => Response.json(descriptor)),
              )
            : Effect.sync(() => Response.json(descriptor)),
      });
      const slow = atoms.routeLatencyAtoms(directRoute("slow"));
      const fast = atoms.routeLatencyAtoms(directRoute("fast"));
      registry.mount(slow.latencyAtom);
      registry.mount(fast.latencyAtom);
      yield* Deferred.await(slowStarted);
      expect(connectionRouteLatencyLabel(registry.get(slow.latencyAtom))).toBe("Checking…");
      expect(
        yield* AtomRegistry.getResult(registry, fast.resultAtom, { suspendOnWaiting: true }),
      ).toMatchObject({ status: "reachable" });
      expect(connectionRouteLatencyLabel(registry.get(fast.latencyAtom))).toMatch(/^\d+ ms$/);
      expect(connectionRouteLatencyLabel(registry.get(slow.latencyAtom))).toBe("Checking…");
      yield* Deferred.succeed(slowResponse, undefined);
      yield* AtomRegistry.getResult(registry, slow.resultAtom, { suspendOnWaiting: true });
      expect(connectionRouteLatencyLabel(registry.get(slow.latencyAtom))).toMatch(/^\d+ ms$/);
    }),
  );

  it.effect("keeps a result across route reallocations and while a refresh rechecks it", () =>
    Effect.gen(function* () {
      let requests = 0;
      const outage = yield* Deferred.make<void>();
      let failing = false;
      const { atoms, registry } = yield* makeHarness({
        reply: () =>
          Effect.suspend(() => {
            requests += 1;
            return failing
              ? Deferred.await(outage).pipe(Effect.as(new Response(null, { status: 503 })))
              : Effect.succeed(Response.json(descriptor));
          }),
      });
      const latency = atoms.routeLatencyAtoms(directRoute("lan"));
      registry.mount(latency.latencyAtom);
      yield* AtomRegistry.getResult(registry, latency.resultAtom, { suspendOnWaiting: true });
      const measured = connectionRouteLatencyLabel(registry.get(latency.latencyAtom));
      expect(measured).toMatch(/^\d+ ms$/);
      const reordered = atoms.routeLatencyAtoms(directRoute("lan"));
      yield* AtomRegistry.getResult(registry, reordered.resultAtom, { suspendOnWaiting: true });
      expect(requests).toBe(3);
      failing = true;
      registry.refresh(reordered.resultAtom);
      expect(connectionRouteLatencyLabel(registry.get(latency.latencyAtom))).toBe(measured);
      yield* Deferred.succeed(outage, undefined);
      yield* AtomRegistry.getResult(registry, latency.resultAtom, { suspendOnWaiting: true });
      expect(connectionRouteLatencyLabel(registry.get(latency.latencyAtom))).toBe("Unreachable");
      expect(requests).toBe(4);
    }),
  );

  it.effect("measures only the active SSH route and updates when the route changes", () =>
    Effect.gen(function* () {
      const ssh: ConnectionRoute = {
        target: new SshConnectionTarget({ environmentId, connectionId: "ssh", label: "Test" }),
        profile: Option.none(),
      };
      const alternate: ConnectionRoute = {
        target: new SshConnectionTarget({
          environmentId,
          connectionId: "other-ssh",
          label: "Test",
        }),
        profile: Option.none(),
      };
      const { atoms, registry, supervisor, probes } = yield* makeHarness({
        activeRoute: ssh,
        reply: () => Effect.die("SSH latency must use the existing session"),
      });
      const active = atoms.routeLatencyAtoms(ssh);
      const inactive = atoms.routeLatencyAtoms(alternate);
      registry.mount(active.latencyAtom);
      registry.mount(inactive.latencyAtom);
      yield* AtomRegistry.toStream(registry, active.latencyAtom).pipe(
        Stream.filter((latency) => latency?.status === "reachable"),
        Stream.runHead,
      );
      expect(connectionRouteLatencyLabel(registry.get(inactive.latencyAtom))).toBe("Not measured");
      expect(probes()).toBe(3);
      yield* SubscriptionRef.set(supervisor.prepared, Option.some(prepared(alternate)));
      yield* AtomRegistry.toStream(registry, inactive.latencyAtom).pipe(
        Stream.filter((latency) => latency?.status === "reachable"),
        Stream.runHead,
      );
      expect(connectionRouteLatencyLabel(registry.get(active.latencyAtom))).toBe("Not measured");
      expect(probes()).toBe(6);
      yield* SubscriptionRef.set(supervisor.session, Option.none());
      yield* AtomRegistry.toStream(registry, inactive.latencyAtom).pipe(
        Stream.filter((latency) => latency?.status === "unmeasured"),
        Stream.runHead,
      );
      expect(probes()).toBe(6);
    }),
  );
});

const grantedSession = {
  authenticated: true,
  auth: {
    policy: "remote-reachable",
    bootstrapMethods: ["one-time-token"],
    sessionMethods: ["bearer-access-token"],
    sessionCookieName: "supaterm_session",
  },
  scopes: ["orchestration:read", "orchestration:operate"],
} satisfies AuthSessionState;

describe("session state", () => {
  it.effect("retries an unreachable environment before settling its grants", () =>
    Effect.gen(function* () {
      const failed = yield* Deferred.make<void>();
      let requests = 0;
      const { atoms, registry, supervisor, session } = yield* makeHarness({
        reply: () =>
          Effect.suspend(() => {
            requests += 1;
            return requests === 1
              ? Deferred.succeed(failed, undefined).pipe(
                  Effect.andThen(Effect.fail("connection reset" as const)),
                )
              : Effect.succeed(Response.json(grantedSession));
          }),
      });
      const atom = atoms.sessionStateAtom(environmentId);
      registry.mount(atom);
      yield* connect(supervisor, session);
      yield* Deferred.await(failed);
      yield* TestClock.adjust("1 second");
      expect(
        yield* AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true }),
      ).toMatchObject({ scopes: grantedSession.scopes });
      expect(requests).toBe(2);
    }),
  );

  it.effect("settles on the failure once the retries run out", () =>
    Effect.gen(function* () {
      const failures = yield* Queue.unbounded<void>();
      const { atoms, registry, supervisor, session } = yield* makeHarness({
        reply: () =>
          Queue.offer(failures, undefined).pipe(
            Effect.andThen(Effect.fail("connection reset" as const)),
          ),
      });
      const atom = atoms.sessionStateAtom(environmentId);
      registry.mount(atom);
      yield* connect(supervisor, session);
      for (const backoff of ["1 second", "2 seconds", "4 seconds"] as const) {
        yield* Queue.take(failures);
        yield* TestClock.adjust(backoff);
      }
      const result = yield* AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true }).pipe(
        Effect.flip,
      );
      expect(result).toMatchObject({ _tag: "RemoteEnvironmentAuthFetchError" });
      expect(yield* Queue.size(failures)).toBe(1);
    }),
  );

  it.effect("fetches permissions again when the connection is re-established", () =>
    Effect.gen(function* () {
      const failures = yield* Queue.unbounded<void>();
      let requests = 0;
      const { atoms, registry, supervisor, session } = yield* makeHarness({
        reply: () =>
          Effect.suspend(() => {
            requests += 1;
            return requests <= 4
              ? Queue.offer(failures, undefined).pipe(
                  Effect.andThen(Effect.fail("connection reset" as const)),
                )
              : Effect.succeed(Response.json(grantedSession));
          }),
      });
      const atom = atoms.sessionStateAtom(environmentId);
      registry.mount(atom);
      yield* connect(supervisor, session);
      for (const backoff of ["1 second", "2 seconds", "4 seconds"] as const) {
        yield* Queue.take(failures);
        yield* TestClock.adjust(backoff);
      }
      yield* AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true }).pipe(Effect.flip);

      yield* SubscriptionRef.set(supervisor.session, Option.some({ ...session }));
      yield* TestClock.adjust(0);
      expect(
        yield* AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true }),
      ).toMatchObject({ scopes: grantedSession.scopes });
      expect(requests).toBe(5);
    }),
  );

  it.effect("keeps retrying a settled failure while the connection stays up", () =>
    Effect.gen(function* () {
      const failures = yield* Queue.unbounded<void>();
      let requests = 0;
      const { atoms, registry, supervisor, session } = yield* makeHarness({
        reply: () =>
          Effect.suspend(() => {
            requests += 1;
            return requests <= 4
              ? Queue.offer(failures, undefined).pipe(
                  Effect.andThen(Effect.fail("connection reset" as const)),
                )
              : Effect.succeed(Response.json(grantedSession));
          }),
      });
      const atom = atoms.sessionStateAtom(environmentId);
      registry.mount(atom);
      yield* connect(supervisor, session);
      for (const backoff of ["1 second", "2 seconds", "4 seconds"] as const) {
        yield* Queue.take(failures);
        yield* TestClock.adjust(backoff);
      }
      yield* AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true }).pipe(Effect.flip);

      yield* TestClock.adjust("2 seconds");

      expect(
        yield* AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true }),
      ).toMatchObject({ scopes: grantedSession.scopes });
      expect(requests).toBe(5);
    }),
  );
  it.effect("restarts the settled-failure backoff on a new connection", () =>
    Effect.gen(function* () {
      const failures = yield* Queue.unbounded<void>();
      let requests = 0;
      const { atoms, registry, supervisor, session } = yield* makeHarness({
        reply: () =>
          Effect.suspend(() => {
            requests += 1;
            return requests <= 12
              ? Queue.offer(failures, undefined).pipe(
                  Effect.andThen(Effect.fail("connection reset" as const)),
                )
              : Effect.succeed(Response.json(grantedSession));
          }),
      });
      const atom = atoms.sessionStateAtom(environmentId);
      registry.mount(atom);
      const settleFailure = Effect.gen(function* () {
        for (const backoff of ["1 second", "2 seconds", "4 seconds"] as const) {
          yield* Queue.take(failures);
          yield* TestClock.adjust(backoff);
        }
        yield* Queue.take(failures);
        yield* AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true }).pipe(Effect.flip);
      });

      yield* connect(supervisor, session);
      yield* settleFailure;
      yield* TestClock.adjust("2 seconds");
      yield* settleFailure;

      yield* SubscriptionRef.set(supervisor.session, Option.some({ ...session }));
      yield* settleFailure;
      yield* TestClock.adjust("2 seconds");

      expect(
        yield* AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true }),
      ).toMatchObject({ scopes: grantedSession.scopes });
      expect(requests).toBe(13);
    }),
  );
});

describe("relay transport", () => {
  it.effect("follows the gateway's reports for a relay route until unmounted", () =>
    Effect.gen(function* () {
      const reports: Array<RelayReport> = [];
      const gateway = Context.get(
        yield* Layer.build(
          layerRelayGateway({
            fetch,
            open: async (_address, _relayUrl, _directUrls, report) => {
              reports.push(report);
              return { prepare: async () => "http://127.0.0.1:3000", close: async () => {} };
            },
          }),
        ),
        RelayGateway,
      );
      let subscriptions = 0;
      const runtime = Atom.runtime(
        Layer.mergeAll(
          Layer.succeed(
            EnvironmentRegistry.EnvironmentRegistry,
            {} as EnvironmentRegistry.EnvironmentRegistry["Service"],
          ),
          Layer.succeed(RelayGateway, {
            ...gateway,
            subscribe: (listener) => {
              subscriptions++;
              const unsubscribe = gateway.subscribe(listener);
              return () => {
                subscriptions--;
                unsubscribe();
              };
            },
          }),
        ),
      );
      const atoms = createEnvironmentSessionAtoms(runtime);
      const tasks: Array<() => void> = [];
      const registry = yield* Effect.acquireRelease(
        Effect.sync(() =>
          AtomRegistry.make({
            scheduleTask: (task) => {
              tasks.push(task);
              return () => {};
            },
          }),
        ),
        (registry) => Effect.sync(() => registry.dispose()),
      );
      const relayAddress = relayHttpBaseUrl(relayPublicKey(new Uint8Array(32).fill(7)));
      const transport = atoms.relayRouteTransportAtom(routeTo("relay", relayAddress));
      const seen: Array<string | undefined> = [];
      const unmount = registry.subscribe(transport, (value) => seen.push(value?.via), {
        immediate: true,
      });
      registry.mount(atoms.relayRouteTransportAtom(directRoute("lan")));
      expect(subscriptions).toBe(1);

      yield* Effect.promise(() => gateway.resolve(relayAddress));
      reports[0]!({ via: "direct" });
      reports[0]!({ via: "relay" });
      yield* Effect.promise(() => gateway.release(relayAddress));
      expect(seen).toEqual([undefined, "direct", "relay", undefined]);

      unmount();
      for (let task = tasks.shift(); task !== undefined; task = tasks.shift()) task();
      expect(subscriptions).toBe(0);
    }),
  );
});

describe("sessionDeniesScope", () => {
  // "Cannot control" must reflect the host's answer, not a lookup still pending or lost on the network.
  it("denies a scope only once the host has answered without it", () => {
    const failed = (error: unknown) =>
      AsyncResult.failure<AuthSessionState, unknown>(Cause.fail(error));
    const readOnly = {
      ...grantedSession,
      scopes: ["orchestration:read"],
    } satisfies AuthSessionState;

    expect(sessionDeniesScope(AsyncResult.initial(), "orchestration:read")).toBe(false);
    expect(sessionDeniesScope(AsyncResult.success(readOnly), "orchestration:read")).toBe(false);
    expect(sessionDeniesScope(AsyncResult.success(readOnly), "orchestration:operate")).toBe(true);
    expect(
      sessionDeniesScope(
        failed(new RemoteEnvironmentAuthFetchError({ message: "offline", cause: "reset" })),
        "orchestration:operate",
      ),
    ).toBe(false);
    expect(
      sessionDeniesScope(
        failed(
          new RemoteEnvironmentAuthUndeclaredStatusError({
            requestUrl: "https://host/api/auth/session",
            status: 401,
          }),
        ),
        "orchestration:read",
      ),
    ).toBe(true);
    expect(
      sessionDeniesScope(
        failed(
          new RemoteEnvironmentAuthUndeclaredStatusError({
            requestUrl: "https://host/api/auth/session",
            status: 502,
          }),
        ),
        "orchestration:read",
      ),
    ).toBe(false);
  });
});
