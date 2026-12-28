import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import type { DesktopUpdateState } from "@supaterm/contracts/ipc";
import type { DesktopUpdateStatusReport } from "@supaterm/contracts/resourceTelemetry";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as DesktopTelemetryReceiver from "../resourceTelemetry/DesktopTelemetryReceiver.ts";
import * as DesktopAppUpdate from "./DesktopAppUpdate.ts";
import * as DesktopUpdateMarker from "./DesktopUpdateMarker.ts";

function makeState(overrides: Partial<DesktopUpdateState> = {}): DesktopUpdateState {
  return {
    enabled: true,
    status: "idle",
    channel: "latest",
    currentVersion: "1.2.3",
    hostArch: "arm64",
    appArch: "arm64",
    runningUnderArm64Translation: false,
    availableVersion: null,
    downloadedVersion: null,
    releaseNotes: [],
    downloadPercent: null,
    checkedAt: null,
    message: null,
    errorContext: null,
    canRetry: false,
    omittedReleaseCount: 0,
    ...overrides,
  };
}

function report(
  requestId: string,
  state: DesktopUpdateState,
  terminal?: {
    readonly outcome: DesktopUpdateStatusReport["outcome"];
    readonly reason?: string;
    readonly preparedRequestId?: string;
  },
): DesktopUpdateStatusReport {
  return {
    version: 1,
    type: "desktopUpdateStatus",
    requestId,
    ...(terminal?.outcome === undefined ? {} : { outcome: terminal.outcome }),
    ...(terminal?.reason === undefined ? {} : { reason: terminal.reason }),
    ...(terminal?.preparedRequestId === undefined
      ? {}
      : { preparedRequestId: terminal.preparedRequestId }),
    state,
  };
}

interface HarnessOptions {
  readonly mode?: "web" | "desktop";
  readonly controlFd?: number | undefined;
  readonly reports?: (requestId: string) => readonly DesktopUpdateStatusReport[];
  readonly keepOpen?: boolean;
  readonly deliver?: Effect.Effect<void>;
  readonly cancel?: Effect.Effect<void>;
  readonly runner?: ProcessRunner.ProcessRunner["Service"];
}

const makeHarness = Effect.fn("test.make_desktop_app_update_harness")(function* (
  options: HarnessOptions = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const baseDir = yield* fs.makeTempDirectoryScoped({
    prefix: "supaterm-desktop-app-update-test-",
  });
  let currentRequestId = "not-requested";
  const baseConfig = yield* ServerConfig.ServerConfig.pipe(
    Effect.provide(ServerConfig.layerTest(process.cwd(), baseDir)),
  );
  const config: ServerConfig.ServerConfig["Service"] = {
    ...baseConfig,
    ...(options.runner
      ? {
          port: 47813,
          desktopBootstrapToken: "test",
          desktopAppUpdate: true,
          resourceMonitorPath: "/test/helper",
        }
      : {}),
    mode: options.mode ?? "desktop",
    ...("controlFd" in options
      ? { desktopTelemetryControlFd: options.controlFd }
      : { desktopTelemetryControlFd: 5 }),
  };
  const reportsForRun = options.reports ?? (() => []);
  const changes = Stream.unwrap(
    Effect.sync(() => {
      const emitted = Stream.fromIterable(reportsForRun(currentRequestId));
      return options.keepOpen ? Stream.concat(emitted, Stream.never) : emitted;
    }),
  );

  const service = yield* DesktopAppUpdate.make().pipe(
    Effect.provide(
      Layer.mergeAll(
        DesktopTelemetryReceiver.layerTest({
          requestDesktopUpdate: (requestId) =>
            Effect.sync(() => {
              currentRequestId = requestId;
            }).pipe(Effect.andThen(options.deliver ?? Effect.void)),
          cancelDesktopUpdate: () => options.cancel ?? Effect.void,
          desktopUpdates: Effect.succeed({
            latest: Option.none<DesktopUpdateStatusReport>(),
            changes,
          }),
        }),
        ServerConfig.layer(config),
        DesktopUpdateMarker.layer,
        options.runner
          ? Layer.succeed(ProcessRunner.ProcessRunner, options.runner)
          : ProcessRunner.layer,
      ),
    ),
  );
  return { service };
});

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("desktop app update", (it) => {
  it.effect("collapses state reports into progress stages and succeeds on installing", () =>
    Effect.gen(function* () {
      const { service } = yield* makeHarness({
        reports: (requestId) => [
          {
            ...report(requestId, makeState({ status: "downloaded", downloadedVersion: "1.2.3" })),
            received: true,
          },
          report(requestId, makeState({ status: "checking" })),
          report(requestId, makeState({ status: "available", availableVersion: "1.2.4" })),
          report(requestId, makeState({ status: "downloading", downloadPercent: 40 })),
          report("other-run", makeState({ status: "error", message: "unrelated" })),
          report(requestId, makeState({ status: "downloaded", downloadedVersion: "1.2.4" }), {
            outcome: "ready-to-install",
          }),
        ],
      });
      const stages: string[] = [];
      const result = yield* service.run((stage) => Effect.sync(() => void stages.push(stage)));
      expect(result).toEqual({
        targetVersion: "1.2.4",
        method: "desktop-app",
        desktopUpdateToken: expect.any(String),
      });
      expect(stages).toEqual(["downloading", "installing"]);

      const retry = yield* service.run(() => Effect.void);
      expect(retry.targetVersion).toBe("1.2.4");
      expect(retry.desktopUpdateToken).not.toBe(result.desktopUpdateToken);
    }),
  );

  it.effect("returns already-current without a restart token and retains real failures", () =>
    Effect.gen(function* () {
      const upToDate = yield* makeHarness({
        reports: (requestId) => [
          report(requestId, makeState({ status: "up-to-date" }), { outcome: "up-to-date" }),
        ],
      });
      expect(yield* upToDate.service.run(() => Effect.void)).toEqual({
        targetVersion: "1.2.3",
        method: "desktop-app",
        upToDate: true,
      });
      expect(yield* upToDate.service.run(() => Effect.void)).toEqual({
        targetVersion: "1.2.3",
        method: "desktop-app",
        upToDate: true,
      });

      const failed = yield* makeHarness({
        reports: (requestId) => [
          report(requestId, makeState({ status: "error", message: "feed unreachable" }), {
            outcome: "failed",
            reason: "feed unreachable",
          }),
        ],
      });
      expect((yield* failed.service.run(() => Effect.void).pipe(Effect.flip)).reason).toBe(
        "feed unreachable",
      );
    }),
  );

  it.effect("replays a retained commit failure for the preparation token", () =>
    Effect.gen(function* () {
      const { service } = yield* makeHarness({
        reports: (requestId) => [
          report(requestId, makeState({ status: "downloaded", downloadedVersion: "1.2.4" }), {
            outcome: "ready-to-install",
          }),
          report(
            requestId,
            makeState({
              status: "downloaded",
              downloadedVersion: "1.2.4",
              errorContext: "install",
              message: "installer refused",
            }),
            { outcome: "failed", reason: "installer refused" },
          ),
        ],
      });
      const prepared = yield* service.run(() => Effect.void);

      expect(
        (yield* service.commit(prepared.desktopUpdateToken ?? "missing").pipe(Effect.flip)).reason,
      ).toBe("installer refused");
    }),
  );

  it.effect("fails when the desktop stops reporting before a terminal outcome", () =>
    Effect.gen(function* () {
      const { service } = yield* makeHarness({
        reports: (requestId) => [report(requestId, makeState({ status: "checking" }))],
      });
      expect((yield* service.run(() => Effect.void).pipe(Effect.flip)).reason).toBe(
        "The desktop app stopped reporting its update.",
      );
    }),
  );

  it.effect("restarts a suspended desktop only once and only with a fresh recovery token", () =>
    Effect.gen(function* () {
      let restarts = 0;
      const runner = ProcessRunner.ProcessRunner.of({
        run: ({ args, env }) =>
          Effect.sync(() => {
            if (args[0] === "--restart-suspended-desktop") {
              expect(env?.SUPATERM_PORT).toBe("47813");
            }
            const refused = args[0] === "--restart-suspended-desktop" && ++restarts === 1;
            return {
              code: ChildProcessSpawner.ExitCode(refused ? 1 : 0),
              stdout: "suspended\n",
              stderr: "",
              timedOut: false,
              stdoutTruncated: false,
              stderrTruncated: false,
              stdoutInvalidUtf8: false,
              stderrInvalidUtf8: false,
            };
          }),
      });
      const { service } = yield* makeHarness({ runner }).pipe(
        Effect.provideService(HostProcess.Platform, "darwin"),
      );
      const prepare = service.run(() => Effect.void, { targetVersion: "1.2.4" }, true);
      const expired = yield* prepare;
      yield* TestClock.adjust("2 minutes");
      yield* service.commit(expired.desktopRestartToken!).pipe(Effect.flip);
      expect(restarts).toBe(0);
      const refused = yield* prepare;
      yield* service.commit(refused.desktopRestartToken!).pipe(Effect.flip);
      const current = yield* prepare;
      expect(current.desktopUpdateToken).toBeUndefined();
      expect(restarts).toBe(1);
      const accepted = yield* Deferred.make<void>();
      const token = current.desktopRestartToken!;
      expect((yield* prepare.pipe(Effect.flip)).reason).toContain("already in progress");
      const commit = yield* service
        .commit(token, () => Deferred.succeed(accepted, undefined).pipe(Effect.asVoid))
        .pipe(Effect.forkChild);
      yield* Deferred.await(accepted);
      expect((yield* prepare.pipe(Effect.flip)).reason).toContain("already in progress");
      yield* service.commit(token).pipe(Effect.flip);
      expect(restarts).toBe(2);
      yield* Fiber.interrupt(commit);
    }),
  );

  it.effect("fails within a minute when the desktop never acknowledges the request", () =>
    Effect.gen(function* () {
      const { service } = yield* makeHarness({
        reports: () => [report("another-request", makeState({ status: "downloading" }))],
        keepOpen: true,
      });
      const run = yield* Effect.forkChild(service.run(() => Effect.void).pipe(Effect.flip), {
        startImmediately: true,
      });
      yield* TestClock.adjust(Duration.minutes(1));
      expect((yield* Fiber.join(run)).reason).toBe(
        "The Supaterm desktop app on this machine is not responding. Restart it, then try again.",
      );
    }),
  );

  it.effect("fails within a minute when neither the request nor its cancel can be written", () =>
    Effect.gen(function* () {
      const { service } = yield* makeHarness({ deliver: Effect.never, cancel: Effect.never });
      const run = yield* Effect.forkChild(service.run(() => Effect.void).pipe(Effect.flip), {
        startImmediately: true,
      });
      yield* TestClock.adjust(Duration.minutes(1));
      yield* TestClock.adjust(Duration.seconds(5));
      expect((yield* Fiber.join(run)).reason).toBe(
        "The Supaterm desktop app on this machine is not responding. Restart it, then try again.",
      );
    }),
  );

  it.effect("keeps waiting after the desktop acknowledges the request", () =>
    Effect.gen(function* () {
      const { service } = yield* makeHarness({
        reports: (requestId) => [report(requestId, makeState())],
        keepOpen: true,
      });
      const run = yield* Effect.forkChild(
        service.run(() => Effect.void),
        {
          startImmediately: true,
        },
      );
      yield* TestClock.adjust(Duration.minutes(2));
      expect(run.pollUnsafe()).toBeUndefined();
      yield* Fiber.interrupt(run);
    }),
  );

  it.effect("allows only one desktop update at a time", () =>
    Effect.gen(function* () {
      const { service } = yield* makeHarness({ reports: () => [], keepOpen: true });
      const first = yield* Effect.forkChild(
        service.run(() => Effect.void),
        {
          startImmediately: true,
        },
      );
      expect((yield* service.run(() => Effect.void).pipe(Effect.flip)).reason).toBe(
        "A desktop app update is already in progress.",
      );
      yield* Fiber.interrupt(first);

      const retry = yield* Effect.forkChild(
        service.run(() => Effect.void),
        {
          startImmediately: true,
        },
      );
      yield* Effect.yieldNow;
      expect((yield* service.run(() => Effect.void).pipe(Effect.flip)).reason).toBe(
        "A desktop app update is already in progress.",
      );
      yield* Fiber.interrupt(retry);
    }),
  );
});
