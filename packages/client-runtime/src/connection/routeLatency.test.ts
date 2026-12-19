import * as Layer from "effect/Layer";
import {
  DEFAULT_PUBLIC_RELAY_URL,
  EnvironmentId,
  ORCHESTRATION_PROTOCOL_VERSION,
} from "@supaterm/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as TestClock from "effect/testing/TestClock";

import { makeFakePlatform, layerWithoutSockets } from "../../testkit/FakePlatform.ts";
import * as Auth from "../authorization/service.ts";
import * as Gateway from "../relay/gateway.ts";
import { RelayGateway } from "../relay/gateway.ts";
import * as RpcSession from "../rpc/session.ts";
import { layerRemoteHttpClient } from "../rpc/http.ts";
import { BearerConnectionProfile, type ConnectionRoute } from "./catalog.ts";
import { ROUTE_CHECK_TIMEOUT_MS } from "./driver.ts";
import {
  BearerConnectionTarget,
  ConnectionTransientError,
  PrimaryConnectionTarget,
  SshConnectionTarget,
} from "./model.ts";
import { measureConnectionRouteLatency } from "./routeLatency.ts";
import * as Driver from "./driver.ts";
import * as Resolver from "./resolver.ts";

const environmentId = EnvironmentId.make("latency-test");
const httpBaseUrl = "http://192.168.1.2:4389/";
const directRoute: ConnectionRoute = {
  target: new BearerConnectionTarget({ environmentId, connectionId: "lan", label: "Test" }),
  profile: Option.some(
    new BearerConnectionProfile({
      environmentId,
      connectionId: "lan",
      label: "Test",
      httpBaseUrl,
      wsBaseUrl: "ws://192.168.1.2:4389/",
    }),
  ),
};
const sshRoute: ConnectionRoute = {
  target: new SshConnectionTarget({ environmentId, connectionId: "ssh", label: "Test" }),
  profile: Option.none(),
};
const descriptor = {
  environmentId,
  label: "Test",
  platform: { os: "linux", arch: "x64" },
  serverVersion: "0.0.0-test",
  orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
  capabilities: {},
};

describe("route latency", () => {
  it.effect("reports the fastest response from the expected environment", () =>
    Effect.gen(function* () {
      const delays = [140, 37, 52];
      const client = HttpClient.make((request) =>
        Effect.sleep(delays.shift()!).pipe(
          Effect.as(HttpClientResponse.fromWeb(request, Response.json(descriptor))),
        ),
      );
      const fiber = yield* measureConnectionRouteLatency({ route: directRoute }).pipe(
        Effect.provideService(HttpClient.HttpClient, client),
        Effect.forkChild,
      );
      yield* TestClock.adjust(1_000);
      expect(yield* Fiber.join(fiber)).toEqual({ status: "reachable", latencyMs: 37 });
      expect(delays).toEqual([]);
    }),
  );

  it.effect("bypasses cached responses and sends no credential", () =>
    Effect.gen(function* () {
      const calls: RequestInit[] = [];
      const fetchFn: typeof fetch = async (_request, init) => {
        calls.push(init ?? {});
        return Response.json(descriptor);
      };
      const result = yield* measureConnectionRouteLatency({ route: directRoute }).pipe(
        Effect.provide(layerRemoteHttpClient(fetchFn)),
      );
      expect(result.status).toBe("reachable");
      expect(calls).toHaveLength(3);
      for (const call of calls) {
        expect(call.cache).toBe("no-store");
        expect(call.credentials).toBe("omit");
        expect(new Headers(call.headers).has("authorization")).toBe(false);
      }
    }),
  );

  it.effect("measures the primary route without a saved profile", () =>
    Effect.gen(function* () {
      const primary: ConnectionRoute = {
        target: new PrimaryConnectionTarget({
          environmentId,
          label: "Local",
          httpBaseUrl: "http://localhost:4389/",
          wsBaseUrl: "ws://localhost:4389/",
        }),
        profile: Option.none(),
      };
      const result = yield* measureConnectionRouteLatency({ route: primary }).pipe(
        Effect.provide(layerRemoteHttpClient(async () => Response.json(descriptor))),
      );
      expect(result.status).toBe("reachable");
    }),
  );

  it.effect.each([
    {
      name: "a different environment",
      reply: () => Response.json({ ...descriptor, environmentId: "another" }),
    },
    { name: "an invalid descriptor", reply: () => Response.json({}) },
    { name: "an HTTP failure", reply: () => new Response(null, { status: 503 }) },
    {
      name: "a network failure",
      reply: () => Promise.reject(new TypeError("Network request failed")),
    },
  ])("marks $name unreachable", ({ reply }) =>
    measureConnectionRouteLatency({ route: directRoute }).pipe(
      Effect.provide(layerRemoteHttpClient(async () => reply())),
      Effect.tap((result) => Effect.sync(() => expect(result).toEqual({ status: "unreachable" }))),
    ),
  );

  it.effect("times out and cancels a silent route", () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const cancelled = yield* Deferred.make<void>();
      const client = HttpClient.make(() =>
        Deferred.succeed(started, undefined).pipe(
          Effect.andThen(Effect.never),
          Effect.onInterrupt(() => Deferred.succeed(cancelled, undefined)),
        ),
      );
      const fiber = yield* measureConnectionRouteLatency({ route: directRoute }).pipe(
        Effect.provideService(HttpClient.HttpClient, client),
        Effect.forkChild,
      );
      yield* Deferred.await(started);
      yield* TestClock.adjust(ROUTE_CHECK_TIMEOUT_MS);
      expect(yield* Fiber.join(fiber)).toEqual({ status: "unreachable" });
      yield* Deferred.await(cancelled);
    }),
  );

  it.effect("leaves SSH unmeasured without an active session", () =>
    measureConnectionRouteLatency({ route: sshRoute }).pipe(
      Effect.tap((result) => Effect.sync(() => expect(result).toEqual({ status: "unmeasured" }))),
      Effect.provideService(
        HttpClient.HttpClient,
        HttpClient.make(() => Effect.die("Unexpected HTTP request")),
      ),
    ),
  );

  it.effect("measures the fastest probe through an active SSH session", () =>
    Effect.gen(function* () {
      const delays = [60, 31, 24];
      const fiber = yield* measureConnectionRouteLatency({
        route: sshRoute,
        sshProbe: Effect.suspend(() => Effect.sleep(delays.shift()!)),
      }).pipe(
        Effect.provideService(
          HttpClient.HttpClient,
          HttpClient.make(() => Effect.die("Unexpected HTTP request")),
        ),
        Effect.forkChild,
      );
      yield* TestClock.adjust(1_000);
      expect(yield* Fiber.join(fiber)).toEqual({ status: "reachable", latencyMs: 24 });
    }),
  );

  it.effect("marks a failed SSH probe unreachable", () =>
    measureConnectionRouteLatency({
      route: sshRoute,
      sshProbe: Effect.fail(
        new ConnectionTransientError({ reason: "transport", detail: "Disconnected" }),
      ),
    }).pipe(
      Effect.provideService(
        HttpClient.HttpClient,
        HttpClient.make(() => Effect.die("Unexpected HTTP request")),
      ),
      Effect.tap((result) => Effect.sync(() => expect(result).toEqual({ status: "unreachable" }))),
    ),
  );
});

const relayEndpoint = `https://${"11".repeat(16)}.${"22".repeat(16)}.relay.supaterm.alt/`;
function relayRoute(relayUrl?: string): ConnectionRoute {
  return {
    ...directRoute,
    profile: Option.some(
      new BearerConnectionProfile({
        connectionId: "lan",
        environmentId,
        label: "Test",
        httpBaseUrl: relayEndpoint,
        wsBaseUrl: relayEndpoint.replace(/^https:/, "wss:"),
        ...(relayUrl === undefined ? {} : { relayUrl }),
      }),
    ),
  };
}
const checkRoute = Effect.fn("RouteLatencyTest.checkRoute")(function* (route: ConnectionRoute) {
  let prepares = 0;
  const platform = yield* makeFakePlatform();
  const result = yield* Driver.make.pipe(
    Effect.updateService(Resolver.ConnectionResolver, (service) => ({
      ...service,
      prepare: (entry) => {
        prepares++;
        return service.prepare(entry);
      },
      prepareForUpdate: (entry) => {
        prepares++;
        return service.prepareForUpdate(entry);
      },
    })),
    Effect.flatMap((driver) => driver.checkRoute({ ...route, enabled: true }, route)),
    Effect.provide(
      Layer.mergeAll(Resolver.layer, RpcSession.layer({})).pipe(
        Layer.provide(Auth.layer),
        Layer.provide(platform.makeLayer()),
        Layer.provide(layerWithoutSockets),
      ),
    ),
  );
  expect(prepares).toBe(0);
  return result;
});

it.effect.each([undefined, "wss://custom.example.test/relay"])(
  "uses the saved relay URL %j for latency and route selection without credentials",
  (relayUrl) =>
    Effect.gen(function* () {
      const origins: string[] = [];
      const relayUrls: Array<string | undefined> = [];
      let closedLeases = 0;
      let retainedConnections = 0;
      const route = relayRoute(relayUrl);
      const gateway = Gateway.layer({
        fetch,
        open: async (address, url) => {
          expect(address).toBe(new URL(relayEndpoint).origin);
          relayUrls.push(url);
          return {
            prepare: async () => "http://127.0.0.1:49000/",
            close: async () => {
              closedLeases++;
            },
          };
        },
      });
      yield* Effect.gen(function* () {
        expect((yield* measureConnectionRouteLatency({ route })).status).toBe("reachable");
        expect(yield* checkRoute(route)).toBe("answered");
      }).pipe(
        Effect.updateService(RelayGateway, (service) => ({
          ...service,
          resolve: (...args) => {
            retainedConnections++;
            return service.resolve(...args);
          },
          upgrade: (...args) => {
            retainedConnections++;
            return service.upgrade(...args);
          },
        })),
        Effect.provide(
          Layer.mergeAll(
            gateway,
            layerRemoteHttpClient(async (request, init) => {
              origins.push(String(request));
              expect(new Headers(init?.headers).has("authorization")).toBe(false);
              return Response.json(descriptor);
            }),
          ),
        ),
      );
      expect(relayUrls).toEqual([
        relayUrl ?? DEFAULT_PUBLIC_RELAY_URL,
        relayUrl ?? DEFAULT_PUBLIC_RELAY_URL,
      ]);
      expect(origins).toEqual(
        Array(4).fill("http://127.0.0.1:49000/.well-known/supaterm/environment"),
      );
      expect(closedLeases).toBe(2);
      expect(retainedConnections).toBe(0);
    }),
);

it.effect.each(["latency", "route"] as const)(
  "bounds stalled relay preparation during %s checks",
  (kind) =>
    Effect.gen(function* () {
      const started = Promise.withResolvers<void>();
      const resolve = () => {
        started.resolve();
        return new Promise<string>(() => {});
      };
      const route = relayRoute();
      const probe =
        kind === "latency"
          ? measureConnectionRouteLatency({ route }).pipe(Effect.map((result) => result.status))
          : checkRoute(route);
      const fiber = yield* probe.pipe(
        Effect.provideService(RelayGateway, {
          available: true,
          path: () => undefined,
          subscribe: () => () => {},
          lease: () => ({ prepare: resolve, retain: () => {}, close: async () => {} }),
          resolve,
          upgrade: async () => false,
          release: async () => {},
          fetch: globalThis.fetch,
        }),
        Effect.provide(
          layerRemoteHttpClient(async () => {
            throw new Error("Unexpected HTTP request");
          }),
        ),
        Effect.forkChild,
      );
      yield* Effect.promise(() => started.promise);
      yield* TestClock.adjust(ROUTE_CHECK_TIMEOUT_MS);
      expect(yield* Fiber.join(fiber)).toEqual(kind === "latency" ? "unreachable" : "silent");
    }),
);
