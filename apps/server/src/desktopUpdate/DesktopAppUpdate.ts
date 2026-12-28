import { DESKTOP_UPDATE_IN_PROGRESS_MARKER_FILE } from "@supaterm/contracts/desktopBootstrap";
import type { DesktopUpdateState } from "@supaterm/contracts/ipc";
import type { DesktopUpdateStatusReport } from "@supaterm/contracts/resourceTelemetry";
import {
  ServerSelfUpdateError,
  type ServerSelfUpdateProgressStage,
  type ServerSelfUpdateResult,
} from "@supaterm/contracts/server";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as DesktopTelemetryReceiver from "../resourceTelemetry/DesktopTelemetryReceiver.ts";
import * as DesktopUpdateMarker from "./DesktopUpdateMarker.ts";

const DESKTOP_UPDATE_TIMEOUT = Duration.minutes(20);
const DESKTOP_ACKNOWLEDGE_TIMEOUT = Duration.minutes(1);
const DESKTOP_INSTALL_TIMEOUT = Duration.minutes(2);
const DESKTOP_CANCEL_TIMEOUT = Duration.seconds(5);

function desktopUpdateProgressStage(
  state: DesktopUpdateState,
): ServerSelfUpdateProgressStage | null {
  switch (state.status) {
    case "checking":
    case "available":
    case "downloading":
      return "downloading";
    case "downloaded":
      return "installing";
    default:
      return null;
  }
}

export class DesktopAppUpdate extends Context.Service<
  DesktopAppUpdate,
  {
    readonly available: boolean;
    readonly run: (
      reportProgress: (
        stage: ServerSelfUpdateProgressStage,
      ) => Effect.Effect<void, ServerSelfUpdateError>,
      target?: DesktopTelemetryReceiver.DesktopUpdateTarget,
      allowDesktopRestart?: boolean,
    ) => Effect.Effect<ServerSelfUpdateResult, ServerSelfUpdateError>;
    /** Success stops the server; returns only on installation failure or timeout. */
    readonly commit: (
      requestId: string,
      onHandoffAccepted?: () => Effect.Effect<void>,
    ) => Effect.Effect<never, ServerSelfUpdateError>;
  }
>()("supaterm/desktopUpdate/DesktopAppUpdate") {}

export const make = Effect.fn("desktopUpdate.desktopAppUpdate.make")(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const random = yield* SecureRandom.SecureRandom;
  const receiver = yield* DesktopTelemetryReceiver.DesktopTelemetryReceiver;
  const preparation = yield* Ref.make<"idle" | "busy" | { token: string; expiresAt: number }>(
    "idle",
  );
  const platform = yield* HostProcess.Platform;
  const runner = yield* ProcessRunner.ProcessRunner;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const marker = yield* DesktopUpdateMarker.DesktopUpdateMarker;
  const runtimeDir = path.join(config.baseDir, "runtime");
  const markerPath = path.join(runtimeDir, DESKTOP_UPDATE_IN_PROGRESS_MARKER_FILE);
  const helper =
    platform === "darwin" && config.desktopBootstrapToken && config.desktopAppUpdate
      ? config.resourceMonitorPath
      : undefined;

  const available = config.mode === "desktop" && config.desktopTelemetryControlFd !== undefined;
  const failWith = (reason: string, cause?: unknown) =>
    cause === undefined
      ? new ServerSelfUpdateError({ reason })
      : new ServerSelfUpdateError({ reason, cause });

  const consumeReports = Effect.fn("DesktopAppUpdate.consumeReports")(function* (
    requestId: string,
    reports: Stream.Stream<DesktopUpdateStatusReport>,
    reportProgress: (
      stage: ServerSelfUpdateProgressStage,
    ) => Effect.Effect<void, ServerSelfUpdateError>,
  ) {
    const lastStage = yield* Ref.make<ServerSelfUpdateProgressStage | null>(null);
    const emitStage = (
      stage: ServerSelfUpdateProgressStage | null,
    ): Effect.Effect<void, ServerSelfUpdateError> =>
      stage === null
        ? Effect.void
        : Ref.get(lastStage).pipe(
            Effect.flatMap((previous) =>
              previous === stage
                ? Effect.void
                : Ref.set(lastStage, stage).pipe(Effect.andThen(reportProgress(stage))),
            ),
          );

    const terminal = yield* reports.pipe(
      Stream.mapEffect(
        (report): Effect.Effect<Option.Option<DesktopUpdateStatusReport>, ServerSelfUpdateError> =>
          report.outcome === undefined
            ? emitStage(report.received ? null : desktopUpdateProgressStage(report.state)).pipe(
                Effect.as(Option.none<DesktopUpdateStatusReport>()),
              )
            : Effect.succeedSome(report),
      ),
      Stream.filterMap(
        Option.match({
          onNone: () => Result.failVoid,
          onSome: Result.succeed,
        }),
      ),
      Stream.runHead,
    );
    if (Option.isNone(terminal)) {
      return yield* failWith("The desktop app stopped reporting its update.");
    }

    const report = terminal.value;
    if (report.outcome === "ready-to-install") {
      yield* emitStage("installing");
      const targetVersion =
        report.state.downloadedVersion ??
        report.state.availableVersion ??
        report.state.currentVersion;
      yield* Effect.logInfo("Desktop app update prepared for install.", {
        targetVersion,
      });
      yield* Ref.set(preparation, "idle");
      return {
        targetVersion,
        method: "desktop-app" as const,
        desktopUpdateToken: report.preparedRequestId ?? requestId,
      };
    }
    if (report.outcome === "up-to-date") {
      yield* Ref.set(preparation, "idle");
      return {
        targetVersion: report.state.currentVersion,
        method: "desktop-app" as const,
        upToDate: true,
      };
    }
    const reason = report.reason ?? report.state.message ?? "The desktop app update failed.";
    const mismatch = report.state.trackMismatch;
    if (mismatch !== undefined && reason === report.state.message) {
      return yield* new ServerSelfUpdateError({
        reason,
        trackMismatch: {
          buildChannel: mismatch.buildChannel,
          savedChannel: report.state.channel,
        },
      });
    }
    return yield* failWith(reason);
  });

  const run: DesktopAppUpdate["Service"]["run"] = Effect.fn("desktopUpdate.desktopAppUpdate.run")(
    function* (reportProgress, target, allowDesktopRestart) {
      if (!available) {
        return yield* failWith(
          "This server was not started by the Supaterm desktop app, so it cannot drive a desktop update.",
        );
      }
      const startedAt = yield* Clock.currentTimeMillis;
      const acquired = yield* Ref.modify(preparation, (state) =>
        state === "idle" || (state !== "busy" && state.expiresAt <= startedAt)
          ? ([true, "busy"] as const)
          : ([false, state] as const),
      );
      if (!acquired) {
        return yield* failWith("A desktop app update is already in progress.");
      }

      return yield* Effect.scoped(
        Effect.gen(function* () {
          const requestId = yield* random
            .uuidV4()
            .pipe(
              Effect.mapError((error) =>
                failWith("Could not generate a desktop update request id.", error),
              ),
            );
          if (allowDesktopRestart && target && helper) {
            const suspended = yield* runner
              .run({
                command: helper,
                args: ["--check-suspended-desktop"],
                timeout: "5 seconds",
              })
              .pipe(
                Effect.map((result) => result.code === 0 && result.stdout.trim() === "suspended"),
                Effect.orElseSucceed(() => false),
              );
            if (suspended && Option.isNone(yield* marker.remainingWait(markerPath))) {
              const now = yield* Clock.currentTimeMillis;
              const token = `restart-${requestId}`;
              yield* Ref.set(preparation, {
                token,
                expiresAt: now + Duration.toMillis(DESKTOP_ACKNOWLEDGE_TIMEOUT),
              });
              return {
                method: "desktop-app" as const,
                targetVersion: target.targetVersion,
                desktopRestartToken: token,
              };
            }
          }
          // Subscribe before requesting to catch fast reports.
          const { changes } = yield* receiver.desktopUpdates;
          const acknowledged = yield* Deferred.make<void>();
          const reports = changes.pipe(
            Stream.filter((report) => report.requestId === requestId),
            Stream.tap(() => Deferred.succeed(acknowledged, undefined)),
          );
          const unresponsive = Deferred.await(acknowledged).pipe(
            Effect.timeout(DESKTOP_ACKNOWLEDGE_TIMEOUT),
            Effect.catchTags({
              TimeoutError: () =>
                failWith(
                  "The Supaterm desktop app on this machine is not responding. Restart it, then try again.",
                ),
            }),
            Effect.andThen(Effect.never),
          );
          return yield* Effect.raceFirst(
            receiver.requestDesktopUpdate(requestId, target).pipe(
              Effect.mapError((error) =>
                failWith("Could not reach the Supaterm desktop app on this machine.", error),
              ),
              Effect.andThen(consumeReports(requestId, reports, reportProgress)),
              Effect.onInterrupt(() =>
                receiver
                  .cancelDesktopUpdate(requestId)
                  .pipe(Effect.timeout(DESKTOP_CANCEL_TIMEOUT), Effect.ignore),
              ),
            ),
            unresponsive,
          );
        }),
      ).pipe(
        Effect.timeout(DESKTOP_UPDATE_TIMEOUT),
        Effect.catchTags({
          TimeoutError: () => failWith("The desktop app did not finish the update in time."),
        }),
        Effect.onError(() => Ref.set(preparation, "idle")),
      );
    },
  );

  const commit: DesktopAppUpdate["Service"]["commit"] = Effect.fn(
    "desktopUpdate.desktopAppUpdate.commit",
  )(function* (requestId, onHandoffAccepted = () => Effect.void) {
    if (!available) {
      return yield* failWith("This server cannot commit a desktop app update.");
    }
    if (requestId.startsWith("restart-")) {
      if (!helper || Option.isSome(yield* marker.remainingWait(markerPath))) {
        return yield* failWith("This desktop update is no longer prepared.");
      }
      const now = yield* Clock.currentTimeMillis;
      const claimed = yield* Ref.modify(preparation, (state) =>
        typeof state === "object" && state.token === requestId && state.expiresAt > now
          ? ([true, "busy"] as const)
          : ([false, state] as const),
      );
      if (!claimed) {
        return yield* failWith("This desktop update is no longer prepared.");
      }
      return yield* Effect.uninterruptible(
        Effect.gen(function* () {
          const releaseMarker = yield* fs.makeDirectory(runtimeDir, { recursive: true }).pipe(
            Effect.andThen(DesktopUpdateMarker.publish(markerPath)),
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.mapError((cause) =>
              failWith("Could not prepare the desktop app restart.", cause),
            ),
          );
          yield* Effect.logInfo("Restarting the desktop app suspended by macOS before updating.");
          yield* runner
            .run({
              command: helper,
              args: ["--restart-suspended-desktop"],
              env: { SUPATERM_PORT: String(config.port), SUPATERM_HOME: config.baseDir },
              timeout: "10 seconds",
            })
            .pipe(
              Effect.mapError((cause) =>
                failWith("Could not restart the suspended desktop app.", cause),
              ),
              Effect.filterOrFail(
                (result) => result.code === 0,
                () =>
                  failWith(
                    "Could not restart the suspended desktop app. Check memory pressure on this machine and try again.",
                  ),
              ),
              Effect.onError(() => releaseMarker),
            );
          yield* onHandoffAccepted();
        }),
      ).pipe(
        Effect.andThen(Effect.sleep(DESKTOP_INSTALL_TIMEOUT)),
        Effect.andThen(failWith("The desktop app did not restart in time.")),
        Effect.ensuring(Ref.set(preparation, "idle")),
      );
    }
    const terminal = yield* Effect.scoped(
      Effect.gen(function* () {
        const { latest, changes } = yield* receiver.desktopUpdates;
        const reports = Option.match(latest, {
          onNone: () => changes,
          onSome: (report) => Stream.concat(Stream.make(report), changes),
        });
        yield* Effect.uninterruptible(
          receiver.commitDesktopUpdate(requestId).pipe(
            Effect.mapError((error) =>
              failWith("Could not reach the Supaterm desktop app.", error),
            ),
            Effect.tap(() => onHandoffAccepted()),
          ),
        );
        return yield* reports.pipe(
          Stream.filter((report) => report.requestId === requestId && report.outcome === "failed"),
          Stream.runHead,
          Effect.timeout(DESKTOP_INSTALL_TIMEOUT),
          Effect.catchTags({
            TimeoutError: () =>
              failWith("The desktop app did not report an install result in time."),
          }),
        );
      }),
    );
    if (Option.isNone(terminal)) {
      return yield* failWith("The desktop app stopped reporting the install.");
    }
    return yield* failWith(
      terminal.value.reason ??
        terminal.value.state.message ??
        "The desktop app failed to install the update.",
    );
  });

  return DesktopAppUpdate.of({ available, run, commit });
});

export const layer = Layer.effect(DesktopAppUpdate, make()).pipe(
  Layer.provide(ProcessRunner.layer),
  Layer.provide(DesktopUpdateMarker.layer),
);
