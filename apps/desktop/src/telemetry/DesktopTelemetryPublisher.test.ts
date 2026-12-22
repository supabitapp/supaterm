import { assert, describe, it } from "@effect/vitest";
import * as Context from "effect/Context";
import type { HostPowerSnapshot } from "@supaterm/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import type * as Electron from "electron";

import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronPowerMonitor from "../electron/ElectronPowerMonitor.ts";
import * as ElectronShell from "../electron/ElectronShell.ts";
import * as DesktopLowPowerMode from "./DesktopLowPowerMode.ts";
import * as DesktopTelemetryPublisher from "./DesktopTelemetryPublisher.ts";
import * as DesktopShellEnvironment from "../shell/DesktopShellEnvironment.ts";

function layerElectronApp(
  metrics: ReadonlyArray<Electron.ProcessMetric>,
  onMetricsRead: () => void = () => undefined,
) {
  return Layer.succeed(ElectronApp.ElectronApp, {
    metadata: Effect.die("unexpected metadata read"),
    name: Effect.succeed("Supaterm"),
    systemLocale: Effect.succeed("en-US"),
    preferredSystemLanguages: Effect.succeed(["en-US"]),
    environmentMachineIcons: Effect.succeed({}),
    whenReady: Effect.void,
    requestSingleInstanceLock: () => Effect.succeed(true),
    quit: Effect.void,
    exit: () => Effect.void,
    relaunch: () => Effect.void,
    setPath: () => Effect.void,
    setName: () => Effect.void,
    setAboutPanelOptions: () => Effect.void,
    setAppUserModelId: () => Effect.void,
    getAppMetrics: Effect.sync(() => {
      onMetricsRead();
      return metrics;
    }),
    setAsDefaultProtocolClient: () => Effect.succeed(true),
    setDesktopName: () => Effect.void,
    setDockIcon: () => Effect.void,
    appendCommandLineSwitch: () => Effect.void,
    removeCommandLineSwitch: () => Effect.void,
    onBeforeQuitForUpdate: () => Effect.void,
    on: () => Effect.void,
  } satisfies ElectronApp.ElectronApp["Service"]);
}

describe("DesktopTelemetryPublisher", () => {
  it.effect("reports low power mode, slows live diagnostics, and samples while a probe hangs", () =>
    Effect.gen(function* () {
      const listeners = new Map<string, () => void>();
      let read: DesktopLowPowerMode.DesktopLowPowerMode["Service"]["read"] = Effect.succeed("true");
      const layer = DesktopTelemetryPublisher.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            layerElectronApp([]),
            Layer.succeed(DesktopLowPowerMode.DesktopLowPowerMode, {
              read: Effect.suspend(() => read),
            }),
            Layer.mock(ElectronShell.ElectronShell, {}),
            Layer.mock(DesktopShellEnvironment.DesktopShellEnvironment, { updates: Stream.empty }),
            Layer.mock(ElectronPowerMonitor.ElectronPowerMonitor, {
              isOnBatteryPower: Effect.succeed(false),
              getSystemIdleTime: Effect.succeed(0),
              getSystemIdleState: () => Effect.succeed("active"),
              getCurrentThermalState: Effect.succeed("nominal" as const),
              onSimpleEvent: (name, listener) => Effect.sync(() => listeners.set(name, listener)),
              onThermalStateChange: () => Effect.void,
              onSpeedLimitChange: () => Effect.void,
            }),
          ),
        ),
      );
      const publisher = Context.get(
        yield* Layer.build(layer),
        DesktopTelemetryPublisher.DesktopTelemetryPublisher,
      );
      const latest = publisher.latest.pipe(Effect.map(Option.getOrThrow));
      const snapshots = yield* Stream.toPull(publisher.changes);
      const awaitPower = Effect.fnUntraced(function* (
        matches: (power: HostPowerSnapshot) => boolean,
      ) {
        while (true) {
          const match = (yield* snapshots).findLast((snapshot) => matches(snapshot.power));
          if (match) return match;
        }
      });
      yield* publisher.handleControlForSource("live", {
        version: 1,
        type: "setDiagnosticsDemand",
        enabled: true,
      });
      const constrained = yield* awaitPower((power) => power.lowPowerMode === "true");
      yield* TestClock.adjust("14 seconds");
      assert.equal((yield* latest).sequence, constrained.sequence);

      read = Effect.succeed("false");
      listeners.get("on-ac")?.();
      const normal = yield* awaitPower((power) => power.lowPowerMode === "false");
      yield* TestClock.adjust("3 seconds");
      assert.equal((yield* latest).sequence, normal.sequence + 3);

      read = Effect.never;
      yield* TestClock.adjust("30 seconds");
      listeners.get("suspend")?.();
      yield* awaitPower((power) => power.suspended);
    }),
  );

  it.effect(
    "forwards shell discovery while a telemetry sample is pending and stops on scope close",
    () =>
      Effect.gen(function* () {
        const pollStarted = yield* Deferred.make<void>();
        const blockPoll = yield* Deferred.make<void>();
        const layerPower = Layer.succeed(
          ElectronPowerMonitor.ElectronPowerMonitor,
          ElectronPowerMonitor.ElectronPowerMonitor.of({
            isOnBatteryPower: Effect.succeed(false),
            getSystemIdleTime: Deferred.succeed(pollStarted, undefined).pipe(
              Effect.andThen(Deferred.await(blockPoll)),
              Effect.as(0),
            ),
            getSystemIdleState: () => Effect.succeed("active"),
            getCurrentThermalState: Effect.succeed("nominal"),
            onSimpleEvent: () => Effect.void,
            onThermalStateChange: () => Effect.void,
            onSpeedLimitChange: () => Effect.void,
          }),
        );
        const layer = DesktopTelemetryPublisher.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              layerElectronApp([]),
              layerPower,
              Layer.mock(DesktopLowPowerMode.DesktopLowPowerMode, {
                read: Effect.succeed("unknown" as const),
              }),
              Layer.mock(ElectronShell.ElectronShell, {}),
              Layer.succeed(DesktopShellEnvironment.DesktopShellEnvironment, {
                installIntoProcess: Effect.succeed(true),
                awaitDiscovery: Effect.succeed(true),
                awaitUserShellDiscovery: Effect.succeed(true),
                updates: Stream.make({
                  version: 1,
                  type: "shellEnvironment",
                  discovered: true,
                  platform: "darwin",
                  environment: { PATH: "/discovered/bin" },
                }),
              }),
            ),
          ),
        );
        const scope = yield* Scope.make();

        const context = yield* Layer.buildWithScope(layer, scope);
        const publisher = Context.get(context, DesktopTelemetryPublisher.DesktopTelemetryPublisher);
        const update = yield* publisher.encoded.pipe(
          Stream.filter((bytes) => new TextDecoder().decode(bytes).includes("shellEnvironment")),
          Stream.runHead,
        );
        assert.isTrue(Option.isSome(update));
        if (Option.isSome(update))
          assert.include(new TextDecoder().decode(update.value), "/discovered/bin");
        yield* Deferred.await(pollStarted);

        const closeFiber = yield* Scope.close(scope, Exit.void).pipe(Effect.forkDetach);
        yield* Effect.yieldNow;
        yield* Effect.yieldNow;

        assert.isDefined(closeFiber.pollUnsafe());
      }),
  );
});
