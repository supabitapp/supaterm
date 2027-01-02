import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as TestClock from "effect/testing/TestClock";
import * as RpcSession from "../rpc/session.ts";
import {
  BearerConnectionProfile,
  type ConnectionCatalogEntry,
  type ConnectionRoute,
} from "./catalog.ts";
import {
  BearerConnectionTarget,
  ConnectionBlockedError,
  ConnectionTransientError,
  type PreparedConnection,
  SshConnectionTarget,
} from "./model.ts";
import {
  connectOverRoutes,
  ConnectionDriver,
  layer as connectionDriverLayer,
  ROUTE_CHECK_TIMEOUT_MS,
  type EnvironmentConnectionLease,
  type RouteCheck,
} from "./driver.ts";
import * as ConnectionResolver from "./resolver.ts";
import { connectionRouteId } from "./routes.ts";

function route(id: string, host: string): ConnectionRoute {
  const httpBaseUrl = host.startsWith("https://") ? host : `http://${host}/`;
  const target = new BearerConnectionTarget({
    connectionId: id,
    environmentId: EnvironmentId.make("test"),
    label: "Test",
  });
  return {
    target,
    profile: Option.some(
      new BearerConnectionProfile({
        connectionId: id,
        environmentId: target.environmentId,
        label: target.label,
        httpBaseUrl,
        wsBaseUrl: httpBaseUrl.replace(/^http/, "ws"),
      }),
    ),
  };
}
const lan = route("lan", "192.168.1.2:4389");
const tailnet = route("tailnet", "100.100.1.2:4389");
const relay = route("relay", `https://${"11".repeat(16)}.${"22".repeat(16)}.relay.supaterm.alt/`);
const ssh: ConnectionRoute = {
  target: new SshConnectionTarget({
    connectionId: "ssh",
    environmentId: EnvironmentId.make("test"),
    label: "Test",
  }),
  profile: Option.none(),
};
const entry = { ...lan, enabled: true, alternateRoutes: [tailnet] };
const opened: EnvironmentConnectionLease["session"]["opened"] = Effect.void;
const lease = (
  route: ConnectionRoute,
  ready: EnvironmentConnectionLease["session"]["ready"] = Effect.void,
) =>
  ({
    prepared: { target: route.target },
    session: { opened, ready },
  }) as EnvironmentConnectionLease;
const blocked = () =>
  new ConnectionBlockedError({ reason: "authentication", detail: "Token revoked" });
const transient = () =>
  new ConnectionTransientError({ reason: "transport", detail: "Network lost" });

describe("direct route connection attempts", () => {
  it.effect.each([[relay, lan] as const, [lan, relay, tailnet] as const])(
    "honors a saved relay preference ahead of a reachable direct route: %#",
    (routes) =>
      Effect.gen(function* () {
        const [first, ...rest] = routes;
        const attempted: ConnectionRoute[] = [];
        const result = yield* connectOverRoutes(
          { ...first, enabled: true, alternateRoutes: rest },
          (route) =>
            Effect.succeed(
              route.target === lan.target && first.target !== relay.target ? "silent" : "answered",
            ),
          (route) =>
            Effect.sync(() => {
              attempted.push(route);
              return lease(route);
            }),
        );
        expect(result.prepared.target).toEqual(relay.target);
        expect(attempted).toEqual([relay]);
      }),
  );

  it.effect("falls back from a manually preferred relay to a reachable direct route", () =>
    Effect.gen(function* () {
      const attempted: ConnectionRoute[] = [];
      const result = yield* connectOverRoutes(
        { ...relay, enabled: true, alternateRoutes: [lan] },
        () => Effect.succeed("answered"),
        (route) =>
          Effect.gen(function* () {
            attempted.push(route);
            if (route.target === relay.target) return yield* transient();
            return lease(route);
          }),
      );
      expect(result.prepared.target).toEqual(lan.target);
      expect(attempted).toEqual([relay, lan]);
    }),
  );

  it.effect("gives the remembered LAN address a head start over a faster LAN peer", () =>
    Effect.gen(function* () {
      const home = route("home", "192.168.1.9:4389");
      const checking = yield* Deferred.make<void>();
      const fiber = yield* connectOverRoutes(
        { ...lan, enabled: true, alternateRoutes: [home] },
        (candidate) =>
          candidate.target === lan.target
            ? Deferred.succeed(checking, undefined).pipe(
                Effect.andThen(Effect.sleep(100)),
                Effect.as("answered" as const),
              )
            : Effect.succeed("answered"),
        (candidate) => Effect.succeed(lease(candidate)),
        undefined,
        { prioritizedRouteId: "lan" },
      ).pipe(Effect.forkChild);
      yield* Deferred.await(checking);
      yield* TestClock.adjust(100);
      expect((yield* Fiber.join(fiber)).prepared.target).toEqual(lan.target);
    }),
  );

  it.effect("races same-kind backups when the first saved route is unreachable", () =>
    Effect.gen(function* () {
      const home = route("home", "192.168.1.9:4389");
      const fast = route("fast", "192.168.1.10:4389");
      const fiber = yield* connectOverRoutes(
        { ...lan, enabled: true, alternateRoutes: [home, fast] },
        (candidate) => {
          if (candidate === home) return Effect.never;
          return Effect.succeed(candidate === fast ? "answered" : "silent");
        },
        (candidate) => Effect.succeed(lease(candidate)),
        undefined,
        { prioritizedRouteId: "lan" },
      ).pipe(Effect.forkChild);
      yield* TestClock.adjust(0);
      const exit = fiber.pollUnsafe();
      expect(exit && Exit.isSuccess(exit) ? exit.value.prepared.target : undefined).toEqual(
        fast.target,
      );
    }),
  );

  it.effect("never dials the one route asked for when it would send a relay token in clear", () =>
    Effect.gen(function* () {
      const attempted: ConnectionRoute[] = [];
      const learned = route("learned:test:http://192.168.1.2:4389@relay", "192.168.1.2:4389");
      const dial = (onlyRouteId: string) =>
        connectOverRoutes(
          { ...learned, enabled: true, alternateRoutes: [relay] },
          () => Effect.succeed("answered"),
          (candidate) => Effect.sync(() => (attempted.push(candidate), lease(candidate))),
          undefined,
          { onlyRouteId },
        );
      expect(yield* Effect.flip(dial(connectionRouteId(learned.target)))).toMatchObject({
        reason: "endpoint-unavailable",
      });
      expect((yield* dial("relay")).prepared.target).toEqual(relay.target);
      expect(attempted).toEqual([relay]);
    }),
  );

  it.effect("tries a cooled-down route only after every other route fails", () =>
    Effect.gen(function* () {
      const attempted: ConnectionRoute[] = [];
      const result = yield* connectOverRoutes(
        { ...lan, enabled: true, alternateRoutes: [tailnet, relay] },
        () => Effect.succeed("answered"),
        (route) =>
          Effect.gen(function* () {
            attempted.push(route);
            if (route.target !== lan.target) return yield* transient();
            return lease(route);
          }),
        undefined,
        { cooledDownRouteIds: new Set(["lan"]) },
      );
      expect(result.prepared.target).toEqual(lan.target);
      expect(attempted).toEqual([tailnet, relay, lan]);
    }),
  );

  it.effect.each([
    {
      name: "the answered cooldown route while a fallback is silent",
      late: false,
      expected: lan,
      attempts: ["tailnet", "lan"],
    },
    {
      name: "the fallback that answers before the cooldown route",
      late: true,
      expected: tailnet,
      attempts: ["tailnet"],
    },
  ])("connects over $name", ({ late, expected, attempts }) =>
    Effect.gen(function* () {
      const attempted: Array<string> = [];
      const fiber = yield* connectOverRoutes(
        { ...lan, enabled: true, alternateRoutes: [tailnet, relay] },
        (candidate) => {
          if (candidate === relay) {
            return Effect.sleep("15 seconds").pipe(Effect.as<RouteCheck>("silent"));
          }
          const answered = Effect.succeed<RouteCheck>("answered");
          return late
            ? Effect.sleep(candidate === tailnet ? 600 : 200).pipe(Effect.andThen(answered))
            : answered;
        },
        (candidate) => {
          attempted.push(connectionRouteId(candidate.target));
          if (candidate === relay) return Effect.never;
          if (candidate === tailnet && !late) return transient();
          return Effect.succeed(lease(candidate));
        },
        undefined,
        { cooledDownRouteIds: new Set(["lan"]) },
      ).pipe(Effect.forkChild);
      yield* TestClock.adjust(700);
      const exit = fiber.pollUnsafe();
      expect(exit && Exit.isSuccess(exit) ? exit.value : undefined).toMatchObject({
        prepared: { target: expected.target },
      });
      expect(attempted).toEqual(attempts);
    }),
  );

  it.effect.each([lan, tailnet])(
    "prefers a direct route over a relay that also answers: %#",
    (direct) =>
      Effect.gen(function* () {
        const attempted: ConnectionRoute[] = [];
        const result = yield* connectOverRoutes(
          { ...direct, enabled: true, alternateRoutes: [relay] },
          () => Effect.succeed("answered"),
          (route) =>
            Effect.sync(() => {
              attempted.push(route);
              return lease(route);
            }),
        );
        expect(result.prepared.target).toEqual(direct.target);
        expect(attempted).toEqual([direct]);
      }),
  );

  it.effect("does not let a silent direct check delay another direct answer before relay", () =>
    Effect.gen(function* () {
      const checked = yield* Deferred.make<void>();
      const attempted: ConnectionRoute[] = [];
      const publicRoute = route("public", "https://remote.example.test");
      const fiber = yield* connectOverRoutes(
        { ...lan, enabled: true, alternateRoutes: [tailnet, publicRoute, relay] },
        (route) => {
          if (route.target === lan.target)
            return Deferred.succeed(checked, undefined).pipe(Effect.as("answered" as const));
          if (route.target === tailnet.target || route.target === relay.target) return Effect.never;
          return Effect.sleep(500).pipe(Effect.as("answered" as const));
        },
        (route) =>
          Effect.gen(function* () {
            attempted.push(route);
            if (route.target === lan.target) return yield* transient();
            return lease(route);
          }),
      ).pipe(Effect.forkChild);
      yield* Deferred.await(checked);
      yield* TestClock.adjust(500);
      expect(attempted).toEqual([lan, publicRoute]);
      expect((yield* Fiber.join(fiber)).prepared.target).toEqual(publicRoute.target);
    }),
  );

  it.effect("connects through relay without waiting for the direct check deadline", () =>
    Effect.gen(function* () {
      const checking = yield* Deferred.make<void>();
      const attempted: ConnectionRoute[] = [];
      const fiber = yield* connectOverRoutes(
        { ...lan, enabled: true, alternateRoutes: [tailnet, relay] },
        (route) =>
          route.target === relay.target
            ? Effect.succeed("answered")
            : Deferred.succeed(checking, undefined).pipe(Effect.andThen(Effect.never)),
        (route) =>
          Effect.sync(() => {
            attempted.push(route);
            return lease(route);
          }),
      ).pipe(Effect.forkChild);
      yield* Deferred.await(checking);
      yield* TestClock.adjust(ROUTE_CHECK_TIMEOUT_MS / 2);
      expect(attempted).toEqual([relay]);
      expect((yield* Fiber.join(fiber)).prepared.target).toEqual(relay.target);
    }),
  );
  it.effect("releases a relay checked during selection when a direct route wins", () =>
    Effect.gen(function* () {
      const checking = yield* Deferred.make<void>();
      const lifecycle: string[] = [];
      const fiber = yield* connectOverRoutes(
        { ...tailnet, enabled: true, alternateRoutes: [relay] },
        (route) =>
          route.target === relay.target
            ? Effect.acquireRelease(
                Effect.sync(() => {
                  lifecycle.push("opened relay");
                  return "answered" as const;
                }),
                () =>
                  Effect.sync(() => {
                    lifecycle.push("closed relay");
                  }),
              )
            : Deferred.succeed(checking, undefined).pipe(
                Effect.andThen(Effect.sleep(100)),
                Effect.as("answered" as const),
              ),
        (route) =>
          Effect.sync(() => {
            lifecycle.push("connected");
            return lease(route);
          }),
      ).pipe(Effect.forkChild);
      yield* Deferred.await(checking);
      yield* TestClock.adjust(100);
      expect((yield* Fiber.join(fiber)).prepared.target).toEqual(tailnet.target);
      expect(lifecycle).toEqual(["opened relay", "connected", "closed relay"]);
    }),
  );

  it.effect("opens relay when direct routes are silent", () =>
    Effect.gen(function* () {
      const attempted: ConnectionRoute[] = [];
      const result = yield* connectOverRoutes(
        { ...lan, enabled: true, alternateRoutes: [tailnet, relay] },
        (route) => Effect.succeed(route.target === relay.target ? "answered" : "silent"),
        (route) =>
          Effect.sync(() => {
            attempted.push(route);
            return lease(route);
          }),
      );
      expect(result.prepared.target).toEqual(relay.target);
      expect(attempted).toEqual([relay]);
    }),
  );
  it.effect("reports the relay's reason over a route that never answered", () =>
    Effect.gen(function* () {
      const checking = yield* Deferred.make<void>();
      const attempted: ConnectionRoute[] = [];
      const fiber = yield* connectOverRoutes(
        { ...lan, enabled: true, alternateRoutes: [relay] },
        (route) =>
          route.target === relay.target
            ? Effect.succeed("silent")
            : Deferred.succeed(checking, undefined).pipe(
                Effect.andThen(Effect.sleep(ROUTE_CHECK_TIMEOUT_MS + 500)),
                Effect.as("silent" as const),
              ),
        (route) =>
          Effect.gen(function* () {
            attempted.push(route);
            return yield* route.target === relay.target
              ? new ConnectionTransientError({
                  reason: "endpoint-unavailable",
                  detail: "Host offline",
                })
              : new ConnectionTransientError({ reason: "timeout", detail: "LAN did not respond" });
          }),
      ).pipe(Effect.forkChild);
      yield* Deferred.await(checking);
      yield* TestClock.adjust(ROUTE_CHECK_TIMEOUT_MS + 500);
      const result = yield* Fiber.join(fiber).pipe(Effect.result);
      expect(result).toMatchObject({ _tag: "Failure", failure: { detail: "Host offline" } });
      expect(attempted.map((route) => route.target)).toEqual([lan.target, relay.target]);
    }),
  );

  it.effect("still tries a silent direct route when relay fails", () =>
    Effect.gen(function* () {
      const attempted: ConnectionRoute[] = [];
      const result = yield* connectOverRoutes(
        { ...lan, enabled: true, alternateRoutes: [relay] },
        (route) => Effect.succeed(route.target === relay.target ? "answered" : "silent"),
        (route) =>
          Effect.gen(function* () {
            attempted.push(route);
            if (route.target === relay.target) return yield* transient();
            return lease(route);
          }),
      );
      expect(result.prepared.target).toEqual(lan.target);
      expect(attempted).toEqual([relay, lan]);
    }),
  );

  it.effect("closes failed direct resources before opening relay", () =>
    Effect.gen(function* () {
      const lifecycle: string[] = [];
      const result = yield* connectOverRoutes(
        { ...lan, enabled: true, alternateRoutes: [relay] },
        () => Effect.succeed("answered"),
        (route) =>
          Effect.gen(function* () {
            if (route.target === lan.target) {
              yield* Effect.addFinalizer(() =>
                Effect.sync(() => {
                  lifecycle.push("closed LAN");
                }),
              );
              return yield* blocked();
            }
            lifecycle.push("opened relay");
            return lease(route);
          }),
      );
      expect(result.prepared.target).toEqual(relay.target);
      expect(lifecycle).toEqual(["closed LAN", "opened relay"]);
    }),
  );

  it.effect("opens an answered fallback before a preferred route check times out", () =>
    Effect.gen(function* () {
      const checked = yield* Deferred.make<void>();
      const fiber = yield* connectOverRoutes(
        entry,
        (route) =>
          route.target === lan.target
            ? Effect.never
            : Deferred.succeed(checked, undefined).pipe(Effect.as("answered" as const)),
        (route) => Effect.succeed(lease(route)),
      ).pipe(Effect.forkChild);
      yield* Deferred.await(checked);
      yield* TestClock.adjust(300);
      expect((yield* Fiber.join(fiber)).prepared.target).toEqual(tailnet.target);
    }),
  );

  it.effect(
    "keeps preference order when the preferred route answers shortly after a fallback",
    () =>
      Effect.gen(function* () {
        const checked = yield* Deferred.make<void>();
        const fiber = yield* connectOverRoutes(
          entry,
          (route) =>
            route.target === lan.target
              ? Effect.sleep(200).pipe(Effect.as("answered" as const))
              : Deferred.succeed(checked, undefined).pipe(Effect.as("answered" as const)),
          (route) => Effect.succeed(lease(route)),
        ).pipe(Effect.forkChild);
        yield* Deferred.await(checked);
        yield* TestClock.adjust(200);
        expect((yield* Fiber.join(fiber)).prepared.target).toEqual(lan.target);
      }),
  );

  it.effect("opens an unchecked fallback once a silent preferred route misses its head start", () =>
    Effect.gen(function* () {
      const checking = yield* Deferred.make<void>();
      const attempted: ConnectionRoute[] = [];
      const fiber = yield* connectOverRoutes(
        entry,
        (route) =>
          route.target === lan.target
            ? Deferred.succeed(checking, undefined).pipe(Effect.andThen(Effect.never))
            : Effect.succeed("unchecked" as const),
        (route) =>
          Effect.sync(() => {
            attempted.push(route);
            return lease(route);
          }),
      ).pipe(Effect.forkChild);
      yield* Deferred.await(checking);
      yield* TestClock.adjust(500);
      expect((yield* Fiber.join(fiber)).prepared.target).toEqual(tailnet.target);
      expect(attempted).toEqual([tailnet]);
    }),
  );

  it.effect("still prefers a route that answers within its head start", () =>
    Effect.gen(function* () {
      const checking = yield* Deferred.make<void>();
      const fiber = yield* connectOverRoutes(
        entry,
        (route) =>
          route.target === lan.target
            ? Deferred.succeed(checking, undefined).pipe(
                Effect.andThen(Effect.sleep(100)),
                Effect.as("answered" as const),
              )
            : Effect.succeed("unchecked" as const),
        (route) => Effect.succeed(lease(route)),
      ).pipe(Effect.forkChild);
      yield* Deferred.await(checking);
      yield* TestClock.adjust(100);
      expect((yield* Fiber.join(fiber)).prepared.target).toEqual(lan.target);
    }),
  );

  it.effect("skips an unreachable LAN and opens the reachable Tailscale route", () =>
    Effect.gen(function* () {
      const attempted: ConnectionRoute[] = [];
      const result = yield* connectOverRoutes(
        entry,
        (route) => Effect.succeed(route === tailnet ? "answered" : "silent"),
        (route) =>
          Effect.sync(() => {
            attempted.push(route);
            return lease(route);
          }),
      );
      expect(result.prepared.target).toEqual(tailnet.target);
      expect(attempted).toEqual([tailnet]);
    }),
  );

  it.effect("does not wait for a fallback probe after LAN connects", () =>
    Effect.gen(function* () {
      const result = yield* connectOverRoutes(
        entry,
        (route) => (route.target === lan.target ? Effect.succeed("answered") : Effect.never),
        (route) => Effect.succeed(lease(route)),
      );
      expect(result.prepared.target).toEqual(lan.target);
    }),
  );

  it.effect("closes failed route resources before trying the next route", () =>
    Effect.gen(function* () {
      const lifecycle: string[] = [];
      const result = yield* connectOverRoutes(
        entry,
        () => Effect.succeed("answered"),
        (route) =>
          Effect.gen(function* () {
            if (route.target === lan.target) {
              yield* Effect.addFinalizer(() =>
                Effect.sync(() => {
                  lifecycle.push("closed LAN");
                }),
              );
              return yield* blocked();
            }
            lifecycle.push("opened Tailscale");
            return lease(route);
          }),
      );
      expect(result.prepared.target).toEqual(tailnet.target);
      expect(lifecycle).toEqual(["closed LAN", "opened Tailscale"]);
    }),
  );

  it.effect("reaches Tailscale beside a stalled LAN setup and then closes it", () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const released = yield* Deferred.make<void>();
      const fiber = yield* connectOverRoutes(
        entry,
        () => Effect.succeed("answered"),
        (route) =>
          route.target === lan.target
            ? Effect.addFinalizer(() => Deferred.succeed(released, undefined)).pipe(
                Effect.andThen(Deferred.succeed(started, undefined)),
                Effect.andThen(Effect.never),
              )
            : Effect.succeed(lease(route)),
      ).pipe(Effect.forkChild);
      yield* Deferred.await(started);
      yield* TestClock.adjust("3 seconds");
      expect((yield* Fiber.join(fiber)).prepared.target).toEqual(tailnet.target);
      yield* Deferred.await(released);
    }),
  );

  // Android stops the timers of a closed app, so the clock stands still here.
  it.effect.each(["check", "setup"] as const)(
    "does not wait for a LAN whose %s hangs once the app is closed",
    (hangs) =>
      Effect.gen(function* () {
        const closed = yield* Deferred.make<void>();
        const fiber = yield* connectOverRoutes(
          entry,
          (route) =>
            hangs === "check" && route.target === lan.target
              ? Effect.never
              : Effect.succeed("answered"),
          (route) => (route.target === lan.target ? Effect.never : Effect.succeed(lease(route))),
          undefined,
          undefined,
          { appClosed: Deferred.await(closed) },
        ).pipe(Effect.forkChild({ startImmediately: true }));
        yield* Effect.yieldNow;
        expect(fiber.pollUnsafe()).toBeUndefined();
        yield* Deferred.succeed(closed, undefined);
        expect((yield* Fiber.join(fiber)).prepared.target).toEqual(tailnet.target);
      }),
  );

  it.effect("dials one route at a time in saved order when it starts in a closed app", () =>
    Effect.gen(function* () {
      const home = route("home", "192.168.1.9:4389");
      const dialed: string[] = [];
      const appOpened = yield* Deferred.make<void>();
      const fiber = yield* connectOverRoutes(
        { ...lan, enabled: true, alternateRoutes: [home, tailnet] },
        (route) =>
          Effect.sleep(route.target === lan.target ? "1 second" : 0).pipe(
            Effect.as("answered" as const),
          ),
        (route) => {
          dialed.push(connectionRouteId(route.target));
          if (route.target === lan.target)
            return Effect.sleep("10 seconds").pipe(Effect.andThen(Effect.fail(transient())));
          return route.target === home.target ? Effect.never : Effect.succeed(lease(route));
        },
        undefined,
        undefined,
        { appOpened: Deferred.await(appOpened) },
      ).pipe(Effect.forkChild({ startImmediately: true }));
      yield* TestClock.adjust("10 seconds");
      expect(dialed).toEqual(["lan"]);
      yield* TestClock.adjust("5 seconds");
      expect(dialed).toEqual(["lan", "home"]);
      // Opening the app brings the overlap of stalled routes back.
      yield* Deferred.succeed(appOpened, undefined);
      yield* TestClock.adjust("3 seconds");
      expect((yield* Fiber.join(fiber)).prepared.target).toEqual(tailnet.target);
      expect(dialed).toEqual(["lan", "home", "tailnet"]);
    }),
  );

  it.effect("keeps a slow first route that is ready before the one started beside it", () =>
    Effect.gen(function* () {
      const closed: string[] = [];
      const fiber = yield* connectOverRoutes(
        entry,
        () => Effect.succeed("answered"),
        (route) =>
          Effect.addFinalizer(() =>
            Effect.sync(() => closed.push(connectionRouteId(route.target))),
          ).pipe(
            Effect.andThen(Effect.sleep(route.target === lan.target ? "4 seconds" : "2 seconds")),
            Effect.as(lease(route)),
          ),
      ).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      yield* TestClock.adjust("4 seconds");
      expect((yield* Fiber.join(fiber)).prepared.target).toEqual(lan.target);
      yield* TestClock.adjust("2 seconds");
      expect(closed).toEqual(["tailnet"]);
    }),
  );

  it.effect("tries a failed route again while another route's check hangs", () =>
    Effect.gen(function* () {
      let reachable = false;
      const fiber = yield* connectOverRoutes(
        entry,
        (route) =>
          route.target === lan.target
            ? Effect.never
            : Effect.sync(() => (reachable ? "answered" : "silent")),
        (route) => Effect.succeed(lease(route)),
      ).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      yield* TestClock.adjust("2 seconds");
      expect(fiber.pollUnsafe()).toBeUndefined();
      reachable = true;
      yield* TestClock.adjust("2 seconds");
      expect((yield* Fiber.join(fiber)).prepared.target).toEqual(tailnet.target);
    }),
  );

  it.effect("dials a recovered route once while it is still connecting", () =>
    Effect.gen(function* () {
      let reachable = false;
      const dialed: string[] = [];
      const fiber = yield* connectOverRoutes(
        entry,
        (route) =>
          Effect.sync(() => (route.target === lan.target || reachable ? "answered" : "silent")),
        (route) => {
          dialed.push(connectionRouteId(route.target));
          return route.target === lan.target
            ? Effect.sleep("5 seconds").pipe(Effect.andThen(Effect.fail(transient())))
            : Effect.sleep("8 seconds").pipe(Effect.as(lease(route)));
        },
      ).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      yield* TestClock.adjust("1 second");
      reachable = true;
      yield* TestClock.adjust("20 seconds");
      expect((yield* Fiber.join(fiber)).prepared.target).toEqual(tailnet.target);
      expect(dialed.filter((id) => id === "tailnet")).toHaveLength(1);
    }),
  );

  it.effect("starts a cooled-down route only after a slow healthy one has finished", () =>
    Effect.gen(function* () {
      const attempted: ConnectionRoute[] = [];
      const fiber = yield* connectOverRoutes(
        entry,
        () => Effect.succeed("answered"),
        (route) =>
          Effect.sync(() => attempted.push(route)).pipe(
            Effect.andThen(Effect.sleep("4 seconds")),
            Effect.as(lease(route)),
          ),
        undefined,
        { cooledDownRouteIds: new Set(["tailnet"]) },
      ).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      yield* TestClock.adjust("4 seconds");
      expect((yield* Fiber.join(fiber)).prepared.target).toEqual(lan.target);
      expect(attempted).toEqual([lan]);
    }),
  );

  it.effect("reports one attempt at a time and hands over when it ends", () =>
    Effect.gen(function* () {
      const reported: string[] = [];
      const fiber = yield* connectOverRoutes(
        entry,
        () => Effect.succeed("answered"),
        (route, report) => {
          const progress = report({ stage: "preparing", target: route.target });
          return route.target === lan.target
            ? progress.pipe(
                Effect.andThen(Effect.sleep("5 seconds")),
                Effect.andThen(Effect.fail(transient())),
              )
            : progress.pipe(Effect.as(lease(route, Effect.sleep("10 seconds"))));
        },
        (progress) =>
          Effect.sync(() => {
            reported.push(
              "target" in progress && progress.target
                ? connectionRouteId(progress.target)
                : "transportOpened" in progress
                  ? "opened"
                  : progress.stage,
            );
          }),
      ).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      yield* TestClock.adjust("4 seconds");
      expect(reported).toEqual(["lan"]);
      yield* TestClock.adjust("1 second");
      expect(reported).toEqual(["lan", "preparing", "tailnet", "opened"]);
      yield* TestClock.adjust("8 seconds");
      expect((yield* Fiber.join(fiber)).prepared.target).toEqual(tailnet.target);
    }),
  );

  it.effect.each([
    { first: ssh, second: lan },
    { first: lan, second: ssh },
  ])("never overlaps SSH with another route: %#", ({ first, second }) =>
    Effect.gen(function* () {
      const attempted: ConnectionRoute[] = [];
      const fiber = yield* connectOverRoutes(
        { ...first, enabled: true, alternateRoutes: [second] },
        (route) => Effect.succeed(route.target === ssh.target ? "unchecked" : "answered"),
        (route) =>
          Effect.sync(() => attempted.push(route)).pipe(
            Effect.andThen(Effect.sleep("10 seconds")),
            Effect.as(lease(route)),
          ),
      ).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      yield* TestClock.adjust("10 seconds");
      expect((yield* Fiber.join(fiber)).prepared.target).toEqual(first.target);
      expect(attempted).toEqual([first]);
    }),
  );

  it.effect("gives an open session its snapshot budget after the setup budget", () =>
    Effect.gen(function* () {
      const opening = yield* Deferred.make<void>();
      const synchronizing = yield* Deferred.make<void>();
      const fiber = yield* connectOverRoutes(
        { ...lan, enabled: true },
        () => Effect.succeed("answered"),
        (route) =>
          Deferred.succeed(opening, undefined).pipe(
            Effect.andThen(Effect.sleep("10 seconds")),
            Effect.as(
              lease(
                route,
                Deferred.succeed(synchronizing, undefined).pipe(
                  Effect.andThen(Effect.sleep("70 seconds")),
                ),
              ),
            ),
          ),
      ).pipe(Effect.forkChild);
      yield* Deferred.await(opening);
      yield* TestClock.adjust("10 seconds");
      yield* Deferred.await(synchronizing);
      yield* TestClock.adjust("70 seconds");
      expect((yield* Fiber.join(fiber)).prepared.target).toEqual(lan.target);
    }),
  );

  it.effect("closes a session that never sends its first snapshot", () =>
    Effect.gen(function* () {
      const synchronizing = yield* Deferred.make<void>();
      const released = yield* Deferred.make<void>();
      const fiber = yield* connectOverRoutes(
        { ...lan, enabled: true },
        () => Effect.succeed("answered"),
        (route) =>
          Effect.addFinalizer(() => Deferred.succeed(released, undefined)).pipe(
            Effect.as(
              lease(
                route,
                Deferred.succeed(synchronizing, undefined).pipe(Effect.andThen(Effect.never)),
              ),
            ),
          ),
      ).pipe(Effect.forkChild);
      yield* Deferred.await(synchronizing);
      yield* TestClock.adjust("74 seconds");
      expect(fiber.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust("1 second");
      const result = yield* Fiber.join(fiber).pipe(Effect.result);
      expect(result).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "ConnectionTransientError", reason: "timeout" },
      });
      yield* Deferred.await(released);
    }),
  );

  it.effect("tries a route that answers late before one that never answers", () =>
    Effect.gen(function* () {
      const attempted: ConnectionRoute[] = [];
      const checking = yield* Deferred.make<void>();
      const fiber = yield* connectOverRoutes(
        entry,
        (route) =>
          route === tailnet
            ? Effect.sleep("5 seconds").pipe(Effect.as("answered" as const))
            : Deferred.succeed(checking, undefined).pipe(Effect.andThen(Effect.never)),
        (route) =>
          Effect.sync(() => {
            attempted.push(route);
            return lease(route);
          }),
      ).pipe(Effect.forkChild);
      yield* Deferred.await(checking);
      yield* TestClock.adjust("5 seconds");
      expect((yield* Fiber.join(fiber)).prepared.target).toEqual(tailnet.target);
      expect(attempted).toEqual([tailnet]);
    }),
  );

  it.effect("retries silent routes after reachable routes reject authentication", () =>
    Effect.gen(function* () {
      const result = yield* connectOverRoutes(
        entry,
        (route) => Effect.succeed(route.target === lan.target ? "silent" : "answered"),
        (route) =>
          route.target === lan.target ? Effect.succeed(lease(route)) : Effect.fail(blocked()),
      );
      expect(result.prepared.target).toEqual(lan.target);
    }),
  );

  it.effect("reports transient failure when one path can recover", () =>
    Effect.gen(function* () {
      const result = yield* connectOverRoutes(
        entry,
        () => Effect.succeed("answered"),
        (route) => Effect.fail(route.target === lan.target ? transient() : blocked()),
      ).pipe(Effect.result);
      expect(result).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "ConnectionTransientError" },
      });
    }),
  );

  it.effect("a silent route's network failure does not hide an answered route's refusal", () =>
    Effect.gen(function* () {
      const refused = new ConnectionBlockedError({
        reason: "authentication",
        hop: "server",
        detail: "Session token revoked.",
      });
      const attempted: ConnectionRoute[] = [];
      const error = yield* connectOverRoutes(
        entry,
        (route) => Effect.succeed(route.target === lan.target ? "answered" : "silent"),
        (route) => {
          attempted.push(route);
          return Effect.fail(route.target === lan.target ? refused : transient());
        },
      ).pipe(Effect.flip);

      // A refusal does not retry, so the silent route still gets its chance to connect.
      expect(attempted).toEqual([lan, tailnet]);
      expect(error).toBe(refused);
    }),
  );

  it.effect("connects over a late-answering route without waiting for still-silent routes", () =>
    Effect.gen(function* () {
      let deadCheckInterrupted = false;
      const attempted: ConnectionRoute[] = [];
      const fiber = yield* connectOverRoutes(
        { ...tailnet, enabled: true, alternateRoutes: [lan] },
        (route) =>
          route.target === tailnet.target
            ? Effect.sleep("2500 millis").pipe(
                Effect.as<RouteCheck>("silent"),
                Effect.onInterrupt(() =>
                  Effect.sync(() => {
                    deadCheckInterrupted = true;
                  }),
                ),
              )
            : Effect.sleep("600 millis").pipe(Effect.as<RouteCheck>("answered")),
        (route) =>
          Effect.sync(() => {
            attempted.push(route);
            return lease(route);
          }),
      ).pipe(Effect.scoped, Effect.forkChild);

      yield* TestClock.adjust("600 millis");

      const exit = fiber.pollUnsafe();
      expect(exit && Exit.isSuccess(exit) ? exit.value.prepared.target : undefined).toEqual(
        lan.target,
      );
      expect(attempted).toEqual([lan]);
      expect(deadCheckInterrupted).toBe(true);
    }),
  );

  describe("relay refusals", () => {
    const tunnelRefusal = new ConnectionBlockedError({
      reason: "permission",
      hop: "tunnel",
      detail: "The host does not accept relay connections.",
    });
    const unreachable = new ConnectionTransientError({
      reason: "transport",
      detail: "The host is restarting.",
    });
    const checkRoute = (route: ConnectionRoute) =>
      Effect.succeed<RouteCheck>(route.target === relay.target ? "unchecked" : "silent");

    it.effect.each([
      {
        name: "keeps the refusal when relay is the only route",
        routes: [[relay, tunnelRefusal]] as const,
        expected: tunnelRefusal,
      },
      {
        name: "allows retries when a direct route cannot reach the host",
        routes: [
          [lan, unreachable],
          [relay, tunnelRefusal],
        ] as const,
        expected: unreachable,
      },
    ])("$name", ({ routes, expected }) =>
      Effect.gen(function* () {
        const [[first], ...rest] = routes;
        const error = yield* connectOverRoutes(
          { ...first, enabled: true, alternateRoutes: rest.map(([route]) => route) },
          checkRoute,
          (route) =>
            Effect.fail(routes.find(([candidate]) => candidate.target === route.target)![1]),
        ).pipe(Effect.flip);

        expect(error).toBe(expected);
      }),
    );

    it.effect("still tries a later silent direct route after the first one fails", () =>
      Effect.gen(function* () {
        const result = yield* connectOverRoutes(
          { ...lan, enabled: true, alternateRoutes: [tailnet, relay] },
          checkRoute,
          (route) =>
            route.target === tailnet.target
              ? Effect.succeed(lease(route))
              : Effect.fail(route.target === relay.target ? tunnelRefusal : unreachable),
        );

        expect(result.prepared.target).toEqual(tailnet.target);
      }),
    );
  });

  describe("direct-header bearer handshake diagnosis", () => {
    const environmentId = EnvironmentId.make("environment-1");
    const target = new BearerConnectionTarget({
      environmentId,
      label: "Mac mini",
      connectionId: "bearer-1",
    });
    const entry: ConnectionCatalogEntry = {
      target,
      profile: Option.none(),
      enabled: true,
      alternateRoutes: [],
    };
    const transportFailure = new ConnectionTransientError({
      reason: "transport",
      detail: "Mac mini could not establish a WebSocket connection.",
      hop: "server",
      via: "direct",
    });

    const makeDriverLayer = (input: {
      readonly socketHeaders?: Readonly<Record<string, string>>;
      readonly fetchResponse: () => Promise<Response>;
    }) => {
      const fetchCalls: Array<string> = [];
      const prepared: PreparedConnection = {
        environmentId,
        label: "Mac mini",
        httpBaseUrl: "https://host.example.test",
        socketUrl: "wss://host.example.test/ws",
        ...(input.socketHeaders ? { socketHeaders: input.socketHeaders } : {}),
        httpAuthorization: { _tag: "Bearer", token: "legacy-bearer-token" },
        target,
      };
      const layer = connectionDriverLayer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(ConnectionResolver.ConnectionResolver, {
              prepare: () => Effect.succeed(prepared),
              prepareForUpdate: () => Effect.die("unused"),
            }),
            Layer.succeed(RpcSession.RpcSessionFactory, {
              connect: () =>
                Effect.succeed({
                  opened: Effect.fail(transportFailure),
                  ready: Effect.void,
                } as unknown as RpcSession.RpcSession),
            }),
            FetchHttpClient.layer.pipe(
              Layer.provide(
                Layer.succeed(FetchHttpClient.Fetch, (url) => {
                  fetchCalls.push(String(url));
                  return input.fetchResponse();
                }),
              ),
            ),
          ),
        ),
      );
      return { layer, fetchCalls };
    };

    it.effect.each([
      { credentialFailureReason: "session_expired", expectedCause: "session_expired" },
      { credentialFailureReason: "session_revoked", expectedCause: "session_revoked" },
    ] as const)(
      "probes /api/auth/websocket-ticket/rpc on direct-header bearer handshake failure ($credentialFailureReason)",
      ({ credentialFailureReason, expectedCause }) =>
        Effect.gen(function* () {
          const { layer, fetchCalls } = makeDriverLayer({
            socketHeaders: { authorization: "Bearer legacy-bearer-token" },
            fetchResponse: () =>
              Promise.resolve(
                Response.json(
                  {
                    _tag: "EnvironmentAuthInvalidError",
                    code: "auth_invalid",
                    reason: "invalid_credential",
                    credentialFailureReason,
                    traceId: `trace-${credentialFailureReason}`,
                  },
                  { status: 401 },
                ),
              ),
          });

          const error = yield* Effect.gen(function* () {
            const driver = yield* ConnectionDriver;
            return yield* driver.connect(entry, () => Effect.void);
          }).pipe(Effect.scoped, Effect.provide(layer), Effect.flip);

          expect(error).toMatchObject({
            _tag: "ConnectionBlockedError",
            reason: "authentication",
            failureCause: expectedCause,
            hop: "server",
            via: "direct",
            traceId: `trace-${credentialFailureReason}`,
          });
          expect(fetchCalls).toEqual(["https://host.example.test/api/auth/websocket-ticket/rpc"]);
        }),
    );

    it.effect(
      "keeps the transport error when the bearer credential is still valid on the probe",
      () =>
        Effect.gen(function* () {
          const { layer, fetchCalls } = makeDriverLayer({
            socketHeaders: { authorization: "Bearer legacy-bearer-token" },
            fetchResponse: () =>
              Promise.resolve(
                Response.json({
                  ticket: "still-valid-ticket",
                  expiresAt: "2026-06-06T01:00:00.000Z",
                }),
              ),
          });

          const error = yield* Effect.gen(function* () {
            const driver = yield* ConnectionDriver;
            return yield* driver.connect(entry, () => Effect.void);
          }).pipe(Effect.scoped, Effect.provide(layer), Effect.flip);

          expect(error).toBe(transportFailure);
          expect(fetchCalls).toEqual(["https://host.example.test/api/auth/websocket-ticket/rpc"]);
        }),
    );

    it.effect("does not probe on transport failure when socketHeaders are absent", () =>
      Effect.gen(function* () {
        const { layer, fetchCalls } = makeDriverLayer({
          fetchResponse: () => Promise.reject(new Error("unexpected probe")),
        });

        const error = yield* Effect.gen(function* () {
          const driver = yield* ConnectionDriver;
          return yield* driver.connect(entry, () => Effect.void);
        }).pipe(Effect.scoped, Effect.provide(layer), Effect.flip);

        expect(error).toBe(transportFailure);
        expect(fetchCalls).toEqual([]);
      }),
    );
  });
});
