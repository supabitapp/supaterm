import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { ORCHESTRATION_PROTOCOL_VERSION } from "@supaterm/contracts/environment";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import {
  BearerConnectionProfile,
  type ConnectionCatalogEntry,
  type ConnectionRoute,
} from "./catalog.ts";
import * as ConnectionDriver from "./driver.ts";
import * as ConnectionResolver from "./resolver.ts";
import { BearerConnectionTarget, type PreparedConnection } from "./model.ts";
import { connectionRouteId } from "./routes.ts";
import * as RpcSession from "../rpc/session.ts";
import * as ConnectionWakeups from "./wakeups.ts";

const target = new BearerConnectionTarget({
  environmentId: EnvironmentId.make("preflight-test"),
  connectionId: "lan",
  label: "Test",
});
const profile = new BearerConnectionProfile({
  environmentId: target.environmentId,
  connectionId: target.connectionId,
  label: target.label,
  httpBaseUrl: "http://192.168.1.2:4389/",
  wsBaseUrl: "ws://192.168.1.2:4389/",
});
const route: ConnectionRoute = { target, profile: Option.some(profile) };
const entry: ConnectionCatalogEntry = { ...route, enabled: true };

const makeHarness = Effect.fnUntraced(function* (options?: {
  readonly wakeups?: Partial<ConnectionWakeups.ConnectionWakeups["Service"]>;
  readonly checkDelayMs?: (url: string) => number;
}) {
  const prepares = yield* Ref.make(0);
  const prepared = yield* Ref.make<ReadonlyArray<string>>([]);
  const checks = yield* Ref.make(0);
  const requested = yield* Ref.make<ReadonlyArray<string>>([]);
  const connections = yield* Ref.make<ReadonlyArray<PreparedConnection>>([]);
  const resolver = ConnectionResolver.ConnectionResolver.of({
    prepare: (entry) =>
      Ref.update(prepared, (ids) => [...ids, connectionRouteId(entry.target)]).pipe(
        Effect.andThen(Ref.updateAndGet(prepares, (count) => count + 1)),
        Effect.map(
          (count) =>
            ({
              environmentId: entry.target.environmentId,
              label: entry.target.label,
              target: entry.target,
              httpBaseUrl: profile.httpBaseUrl,
              socketUrl: `${profile.wsBaseUrl}ws?wsTicket=ticket-${count}`,
              httpAuthorization: { _tag: "Bearer", token: "test-token" },
            }) satisfies PreparedConnection,
        ),
      ),
    prepareForUpdate: () => Effect.die("Update preparation is not used by these tests"),
  });
  const factory = RpcSession.RpcSessionFactory.of({
    connect: (prepared) =>
      Ref.update(connections, (current) => [...current, prepared]).pipe(
        Effect.as({
          client: {} as RpcSession.RpcSession["client"],
          initialConfig: Effect.die("Config is not used by these tests"),
          configChanges: Stream.never,
          subscribeServerConfig: () => Stream.empty,
          opened: Effect.void,
          ready: Effect.void,
          probe: Effect.void,
          inboundFrames: Effect.succeed(0),
          awaitingReply: Effect.succeed(false),
          closed: Effect.never,
        } satisfies RpcSession.RpcSession),
      ),
  });
  const client = HttpClient.make((request) =>
    Ref.update(checks, (count) => count + 1).pipe(
      Effect.andThen(Ref.update(requested, (urls) => [...urls, request.url])),
      Effect.andThen(Effect.sleep(options?.checkDelayMs?.(request.url) ?? 0)),
      Effect.as(
        HttpClientResponse.fromWeb(
          request,
          Response.json({
            environmentId: target.environmentId,
            label: target.label,
            platform: { os: "linux", arch: "x64" },
            serverVersion: "0.0.0-test",
            orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
            capabilities: {},
          }),
        ),
      ),
    ),
  );
  const driver = yield* ConnectionDriver.make.pipe(
    Effect.provideService(ConnectionResolver.ConnectionResolver, resolver),
    Effect.provideService(RpcSession.RpcSessionFactory, factory),
    Effect.provideService(HttpClient.HttpClient, client),
    Effect.provideService(ConnectionWakeups.ConnectionWakeups, {
      changes: Stream.never,
      ...options?.wakeups,
    }),
  );
  return { driver, prepares, prepared, checks, requested, connections };
});

function preparedRoute(result: ConnectionDriver.RoutePreflight): ConnectionDriver.PreparedRoute {
  if (typeof result === "string") throw new Error(`Expected a prepared route, got ${result}.`);
  return result;
}

describe("route preflight preparation", () => {
  it.effect(
    "opens a socket using fresh preparation without repeating HTTP checks or authentication",
    () =>
      Effect.gen(function* () {
        const harness = yield* makeHarness();
        const preflight = preparedRoute(yield* harness.driver.preflight(entry, route));
        expect(yield* Ref.get(harness.connections)).toEqual([]);
        const lease = yield* harness.driver.connect(entry, () => Effect.void, { preflight });
        expect(lease.prepared).toBe(preflight.prepared);
        expect(yield* Ref.get(harness.prepares)).toBe(1);
        expect(yield* Ref.get(harness.checks)).toBe(1);
        expect(yield* Ref.get(harness.connections)).toEqual([preflight.prepared]);
      }),
  );

  it.effect("renews expired preparation before opening a socket", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      const preflight = preparedRoute(yield* harness.driver.preflight(entry, route));
      yield* TestClock.adjust("10 seconds");
      const lease = yield* harness.driver.connect(entry, () => Effect.void, { preflight });
      expect(lease.prepared.socketUrl).toContain("ticket-2");
      expect(yield* Ref.get(harness.prepares)).toBe(2);
      expect(yield* Ref.get(harness.connections)).toHaveLength(1);
    }),
  );

  it.effect("prepares again when a route with the same ID changes address", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      const preflight = preparedRoute(yield* harness.driver.preflight(entry, route));
      const changed: ConnectionCatalogEntry = {
        ...entry,
        profile: Option.some(
          new BearerConnectionProfile({
            ...profile,
            httpBaseUrl: "http://192.168.2.2:4389/",
            wsBaseUrl: "ws://192.168.2.2:4389/",
          }),
        ),
      };
      const lease = yield* harness.driver.connect(changed, () => Effect.void, { preflight });
      expect(lease.prepared.socketUrl).toContain("ticket-2");
      expect(yield* Ref.get(harness.prepares)).toBe(2);
      expect(yield* Ref.get(harness.connections)).toHaveLength(1);
    }),
  );

  it.effect("skips only the check of a route whose host just answered", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      const tailnet: ConnectionRoute = {
        target: new BearerConnectionTarget({ ...target, connectionId: "tailnet" }),
        profile: Option.some(
          new BearerConnectionProfile({
            ...profile,
            connectionId: "tailnet",
            httpBaseUrl: "http://100.100.1.2:4389/",
            wsBaseUrl: "ws://100.100.1.2:4389/",
          }),
        ),
      };
      const both: ConnectionCatalogEntry = { ...entry, alternateRoutes: [tailnet] };
      const answered = { route: tailnet, expiresAtNanos: 10_000_000_000n };
      const lease = yield* harness.driver.connect(both, () => Effect.void, { answered });
      expect(lease.prepared.target).toEqual(target);
      const requested = yield* Ref.get(harness.requested);
      expect(requested.some((url) => url.startsWith(profile.httpBaseUrl))).toBe(true);
      expect(requested.filter((url) => url.startsWith("http://100.100.1.2:4389/"))).toEqual([]);

      yield* TestClock.adjust("10 seconds");
      yield* harness.driver.connect(both, () => Effect.void, { answered });
      expect(
        (yield* Ref.get(harness.requested)).some((url) =>
          url.startsWith("http://100.100.1.2:4389/"),
        ),
      ).toBe(true);
    }),
  );

  it.effect.each([
    { os: "iOS", closes: "before", checkMs: 1_000, winner: "saved-first" },
    { os: "Android", closes: "before", checkMs: 1_000, winner: "saved-first" },
    { os: "iOS", closes: "during", checkMs: 200, winner: "saved-first" },
    { os: "Android", closes: "during", checkMs: 200, winner: "lan" },
  ])(
    "connects over $winner when $os closes the app $closes the attempt",
    ({ os, closes, checkMs, winner }) =>
      Effect.gen(function* () {
        let state = closes === "before" ? "background" : "active";
        const listeners = new Set<(state: string) => void>();
        const savedFirst = "https://saved-first.example/";
        const harness = yield* makeHarness({
          checkDelayMs: (url) => (url.startsWith(savedFirst) ? checkMs : 20),
          wakeups: {
            timersStopWhenClosed: os === "Android",
            appState: {
              current: () => state,
              onChange: (listener) => {
                listeners.add(listener);
                return () => listeners.delete(listener);
              },
            },
          },
        });
        const first: ConnectionRoute = {
          target: new BearerConnectionTarget({ ...target, connectionId: "saved-first" }),
          profile: Option.some(
            new BearerConnectionProfile({
              ...profile,
              connectionId: "saved-first",
              httpBaseUrl: savedFirst,
              wsBaseUrl: savedFirst.replace("https:", "wss:"),
            }),
          ),
        };
        const fiber = yield* harness.driver
          .connect({ ...first, enabled: true, alternateRoutes: [route] }, () => Effect.void)
          .pipe(Effect.forkChild({ startImmediately: true }));
        yield* TestClock.adjust("50 millis");
        if (closes === "during") {
          state = "background";
          for (const listener of listeners) listener(state);
        }
        yield* TestClock.adjust("2 seconds");
        yield* Fiber.join(fiber);
        expect(yield* Ref.get(harness.prepared)).toEqual([winner]);
      }).pipe(Effect.scoped),
  );

  it.effect("sends a relay-paired token to no plain HTTP route it learned", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      const relayAddress = `https://${"11".repeat(16)}.${"22".repeat(16)}.relay.supaterm.alt/`;
      const relayTarget = new BearerConnectionTarget({ ...target, connectionId: "relay" });
      const relay: ConnectionRoute = {
        target: relayTarget,
        profile: Option.some(
          new BearerConnectionProfile({
            ...profile,
            connectionId: "relay",
            httpBaseUrl: relayAddress,
            wsBaseUrl: relayAddress.replace("https:", "wss:"),
          }),
        ),
      };
      const learnedId = `learned:${target.environmentId}:http://192.168.1.2:4389@relay`;
      const learned: ConnectionRoute = {
        target: new BearerConnectionTarget({ ...target, connectionId: learnedId }),
        profile: Option.some(
          new BearerConnectionProfile({ ...profile, connectionId: learnedId, learned: true }),
        ),
      };
      const both: ConnectionCatalogEntry = { ...learned, enabled: true, alternateRoutes: [relay] };
      expect(yield* harness.driver.preflight(both, learned)).toBe("silent");
      const lease = yield* harness.driver.connect(both, () => Effect.void);
      expect(lease.prepared.target).toEqual(relayTarget);
      expect(yield* Ref.get(harness.prepared)).toEqual(["relay"]);
      expect((yield* Ref.get(harness.requested)).filter((url) => url.startsWith("http:"))).toEqual(
        [],
      );
    }),
  );
});
