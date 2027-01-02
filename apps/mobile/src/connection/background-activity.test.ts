import { EnvironmentRegistry } from "@supaterm/client-runtime/connection";
import type { ClientActivityReportInput } from "@supaterm/contracts/background";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { WS_METHODS } from "@supaterm/contracts/rpc";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vite-plus/test";

const appState = vi.hoisted(() => {
  const state: { current: string; listener: ((next: string) => void) | undefined } = {
    current: "active",
    listener: undefined,
  };
  return state;
});

vi.mock("react-native", () => ({
  AppState: {
    get currentState() {
      return appState.current;
    },
    addEventListener: (_event: string, listener: (next: string) => void) => {
      appState.listener = listener;
      return { remove: () => (appState.listener = undefined) };
    },
  },
}));

const reports = vi.hoisted((): Array<ClientActivityReportInput> => []);

vi.mock("@supaterm/client-runtime/rpc", async (importOriginal) => {
  const { void: sent } = await import("effect/Effect");
  return {
    ...(await importOriginal<typeof import("@supaterm/client-runtime/rpc")>()),
    request: (_method: string, input: ClientActivityReportInput) => {
      reports.push(input);
      return sent;
    },
  };
});

// The launch is over.
vi.mock("../lib/launchSettled", () => ({ whenLaunchQuietOnScreen: () => Promise.resolve() }));

vi.mock("expo-secure-store", () => ({
  deleteItemAsync: vi.fn(),
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
}));

import * as MobileSecureStorage from "../persistence/mobile-secure-storage";
import * as MobileStorage from "../persistence/mobile-storage";
import { layerReporter } from "./background-activity";
import {
  onRetainedMobileBackgroundScopesChange,
  observeMobileBackgroundActivitySubscription,
  retainedMobileBackgroundScopes,
} from "./background-activity-scopes";

function setup() {
  appState.current = "active";
  appState.listener = undefined;
  reports.length = 0;
}

function changeAppState(next: string) {
  appState.current = next;
  appState.listener?.(next);
}

const startReporter = Effect.fnUntraced(function* (
  registry: EnvironmentRegistry.EnvironmentRegistry["Service"],
) {
  const secureStorage = MobileSecureStorage.MobileSecureStorage.of({
    getItem: () => Effect.succeed("device"),
    setItem: () => Effect.void,
    removeItem: () => Effect.void,
  });

  yield* Layer.build(
    layerReporter.pipe(
      Layer.provide(MobileStorage.layer),
      Layer.provide(Layer.succeed(MobileSecureStorage.MobileSecureStorage, secureStorage)),
      Layer.provide(Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, registry)),
    ),
  );
  // It starts in the background, once the launch is quiet.
  yield* Effect.promise(() => vi.waitFor(() => expect(appState.listener).toBeDefined()));
});

describe("mobile background activity", () => {
  it.effect("retains VCS demand only while the mobile subscription is active", () =>
    Effect.gen(function* () {
      const environmentId = EnvironmentId.make("mobile-environment");
      const releasePassive = yield* observeMobileBackgroundActivitySubscription({
        environmentId,
        method: WS_METHODS.subscribeVcsStatus,
        input: { cwd: "/workspace", includeRemote: false },
      });
      expect(retainedMobileBackgroundScopes(environmentId)).toEqual([]);
      const release = yield* observeMobileBackgroundActivitySubscription({
        environmentId,
        method: WS_METHODS.subscribeVcsStatus,
        input: { cwd: "/workspace" },
      });

      expect(retainedMobileBackgroundScopes(environmentId)).toEqual([
        { type: "vcs-status", cwd: "/workspace" },
      ]);

      yield* releasePassive;
      expect(retainedMobileBackgroundScopes(environmentId)).toEqual([
        { type: "vcs-status", cwd: "/workspace" },
      ]);

      yield* release;
      expect(retainedMobileBackgroundScopes(environmentId)).toEqual([]);
    }),
  );

  it.effect("keeps delimiter-containing environment and scope values distinct", () =>
    Effect.gen(function* () {
      const firstEnvironmentId = EnvironmentId.make("a");
      const secondEnvironmentId = EnvironmentId.make("a:vcs-status:b");
      const releaseFirst = yield* observeMobileBackgroundActivitySubscription({
        environmentId: firstEnvironmentId,
        method: WS_METHODS.subscribeVcsStatus,
        input: { cwd: "b:vcs-status:c" },
      });
      const releaseSecond = yield* observeMobileBackgroundActivitySubscription({
        environmentId: secondEnvironmentId,
        method: WS_METHODS.subscribeVcsStatus,
        input: { cwd: "c" },
      });

      expect(retainedMobileBackgroundScopes(firstEnvironmentId)).toEqual([
        { type: "vcs-status", cwd: "b:vcs-status:c" },
      ]);
      expect(retainedMobileBackgroundScopes(secondEnvironmentId)).toEqual([
        { type: "vcs-status", cwd: "c" },
      ]);

      yield* Effect.all([releaseFirst, releaseSecond]);
    }),
  );

  it.effect("returns a release handle when a retained-scope listener throws", () =>
    Effect.gen(function* () {
      const environmentId = EnvironmentId.make("throwing-listener-environment");
      const removeListener = onRetainedMobileBackgroundScopesChange(() => {
        throw new Error("listener failed");
      });

      const release = yield* observeMobileBackgroundActivitySubscription({
        environmentId,
        method: WS_METHODS.subscribeVcsStatus,
        input: { cwd: "/workspace" },
      });
      expect(retainedMobileBackgroundScopes(environmentId)).toEqual([
        { type: "vcs-status", cwd: "/workspace" },
      ]);

      yield* release;
      expect(retainedMobileBackgroundScopes(environmentId)).toEqual([]);
      removeListener();
    }),
  );

  it.effect("ignores inactive and skips periodic reports while backgrounded", () =>
    Effect.gen(function* () {
      setup();
      const entries = yield* SubscriptionRef.make(
        new Map([[EnvironmentId.make("environment-reporter-test"), { enabled: true }]]),
      );
      const connection = yield* SubscriptionRef.make({ phase: "connected", generation: 1 });
      let calls = 0;
      const registry = EnvironmentRegistry.EnvironmentRegistry.of({
        entries,
        state: () => SubscriptionRef.get(connection),
        stateChanges: () => SubscriptionRef.changes(connection),
        run: () => {
          calls += 1;
          return Effect.void;
        },
      } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"]);
      yield* startReporter(registry);
      yield* TestClock.adjust("1 second");
      expect(calls).toBe(1);

      changeAppState("background");
      yield* TestClock.adjust("1 second");
      expect(calls).toBe(2);

      yield* TestClock.adjust("60 seconds");
      expect(calls).toBe(2);

      changeAppState("active");
      yield* TestClock.adjust("1 second");
      expect(calls).toBe(3);

      yield* TestClock.adjust("75 seconds");
      expect(calls).toBe(4);

      changeAppState("inactive");
      yield* TestClock.adjust("75 seconds");
      expect(calls).toBe(5);
      expect(reports.at(-1)).toMatchObject({
        appState: "inactive",
        visible: true,
        focused: true,
        recentlyInteracted: true,
      });

      changeAppState("active");
      yield* TestClock.adjust("1 second");
      expect(calls).toBe(5);

      changeAppState("background");
      yield* TestClock.adjust("1 second");
      expect(calls).toBe(6);
      expect(reports.at(-1)).toMatchObject({ appState: "background", visible: false });

      changeAppState("unknown");
      yield* TestClock.adjust("30 seconds");
      expect(calls).toBe(6);

      yield* SubscriptionRef.set(connection, { phase: "backoff", generation: 1 });
      changeAppState("active");
      yield* TestClock.adjust("75 seconds");
      expect(calls).toBe(6);
      yield* SubscriptionRef.set(connection, { phase: "connected", generation: 2 });
      yield* TestClock.adjust("1 second");
      expect(calls).toBe(7);
    }),
  );
  it.effect(
    "renews independently and retries a missed lease only on the same foreground session",
    () =>
      Effect.gen(function* () {
        setup();
        const host = EnvironmentId.make("slow");
        const other = EnvironmentId.make("healthy");
        const hosts = [
          host,
          other,
          ...Array.from({ length: 48 }, (_, i) => EnvironmentId.make("idle-" + i)),
        ];
        const connection = yield* SubscriptionRef.make({ phase: "connected", generation: 1 });
        let stall = false;
        const registry = EnvironmentRegistry.EnvironmentRegistry.of({
          entries: yield* SubscriptionRef.make(new Map(hosts.map((id) => [id, { enabled: true }]))),
          state: () => SubscriptionRef.get(connection),
          stateChanges: () => SubscriptionRef.changes(connection),
          run: (id: EnvironmentId) => (id === host && stall ? Effect.never : Effect.void),
        } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"]);
        yield* startReporter(registry);
        yield* TestClock.adjust("1 second");
        expect(reports).toHaveLength(hosts.length);
        expect(reports[0]?.ttlMs).toBe(120_000);
        reports.length = 0;
        yield* TestClock.adjust("5 minutes");
        expect(reports).toHaveLength(4 * hosts.length);
        reports.length = 0;
        stall = true;
        yield* TestClock.adjust("75 seconds");
        expect(reports).toHaveLength(hosts.length);
        const release = yield* observeMobileBackgroundActivitySubscription({
          environmentId: other,
          method: WS_METHODS.subscribeVcsStatus,
          input: { cwd: "/workspace" },
        });
        yield* TestClock.adjust("1 second");
        expect(reports.at(-1)).toMatchObject({
          environmentId: other,
          scopes: [{ type: "provider-status" }, { type: "vcs-status" }],
        });
        expect(reports).toHaveLength(hosts.length + 1);
        yield* TestClock.adjust("17 seconds");
        expect(reports.at(-1)?.environmentId).toBe(host);
        yield* TestClock.adjust("25 seconds");
        expect(reports).toHaveLength(hosts.length + 2);
        yield* release;
        yield* TestClock.adjust("32 seconds");
        changeAppState("background");
        yield* TestClock.adjust("20 seconds");
        expect(
          reports.filter((entry) => entry.environmentId === host).map((entry) => entry.visible),
        ).toEqual([true, true, true, false]);
      }),
  );
  it.effect("reconciles a reconnect during a catalog update without renewing unchanged hosts", () =>
    Effect.gen(function* () {
      setup();
      const host = EnvironmentId.make("host");
      const other = EnvironmentId.make("other");
      const entries = yield* SubscriptionRef.make(
        new Map([
          [host, { enabled: true }],
          [other, { enabled: true }],
        ]),
      );
      const observed = yield* Queue.unbounded<number>();
      let generation = 1;
      const current = (id: EnvironmentId) => ({
        phase: "connected",
        generation: id === host ? generation : 1,
      });
      yield* startReporter(
        EnvironmentRegistry.EnvironmentRegistry.of({
          entries,
          state: (id: EnvironmentId) => Effect.succeed(current(id)),
          stateChanges: (id: EnvironmentId) =>
            Stream.make(current(id)).pipe(
              Stream.tap((state) => Queue.offer(observed, state.generation)),
            ),
          run: () => Effect.void,
        } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"]),
      );
      yield* TestClock.adjust("1 second");
      expect(reports).toHaveLength(2);
      reports.length = 0;
      generation++;
      yield* SubscriptionRef.update(entries, (saved) =>
        new Map(saved).set(EnvironmentId.make("disabled"), { enabled: false }),
      );
      yield* Queue.take(observed).pipe(Effect.repeat({ until: (value) => value === 2 }));
      yield* TestClock.adjust("1 second");
      expect(reports.map((report) => report.environmentId)).toEqual([host]);
    }),
  );

  // The test clock never advances on its own, like Android's JS timers in the background.
  it.effect("tells hosts about backgrounding without waiting on a timer", () =>
    Effect.gen(function* () {
      setup();
      const sent = yield* Queue.unbounded<ClientActivityReportInput>();
      const registry = EnvironmentRegistry.EnvironmentRegistry.of({
        entries: yield* SubscriptionRef.make(
          new Map([[EnvironmentId.make("environment-reporter-test"), { enabled: true }]]),
        ),
        state: () => Effect.succeed({ phase: "connected", generation: 1 }),
        stateChanges: () => Stream.empty,
        // The mocked request records its input as the report builds the call it passes here.
        run: () => Queue.offer(sent, reports.at(-1)!),
      } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"]);
      yield* startReporter(registry);

      changeAppState("background");
      expect(yield* Queue.take(sent)).toMatchObject({
        appState: "background",
        visible: false,
        focused: false,
      });
    }),
  );
});
