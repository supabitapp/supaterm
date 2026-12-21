import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import packageJson from "../../package.json" with { type: "json" };
import { recordedMigrations } from "../persistence/databaseMigrationHead.ts";
import {
  BUILD_MIGRATION_HEAD,
  checkMigrationHistory,
  LATEST_DEADLINE_BREAKING_MIGRATION_ID,
} from "../persistence/Migrations.ts";
import type * as ProcessRunner from "../processRunner.ts";
import { bootServiceUnitPath } from "./bootService.ts";
import {
  pinnedRuntimeCommand,
  PinnedRuntimeInstallError,
  type PinnedRuntimePaths,
  PinnedRuntimePreflightBlockedError,
} from "./pinnedRuntime.ts";
import {
  compareExactServiceVersions,
  decodeServiceUnit,
  isExactServiceVersion,
  isSupportedLauncherProtocol,
  SERVICE_LAUNCHER_CONTEXT_ENV,
  SERVICE_LAUNCHER_PROTOCOL,
  serviceUnitProgramOf,
  type ServiceUpdateRecord,
  type SupportedLauncherProtocol,
} from "./serviceProtocol.ts";

// A staged runtime's cold start can take over a minute on a loaded, swapping host.
const PREFLIGHT_TIMEOUT = Duration.minutes(3);
const FIRST_LAUNCHER_WITH_LONG_TRIAL_DEADLINE = "26.10.2-nightly.20261016.229";
const decodePreflightJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

export type ServicePreflightResult =
  | {
      readonly status: "ready";
      readonly version: string;
      /** The launcher protocol the server named; it accepts no other in reply. */
      readonly launcherProtocol: SupportedLauncherProtocol;
    }
  | {
      readonly status: "blocked";
      readonly version: string;
      readonly reason: string;
    };

interface ServicePreflightTrial {
  readonly updateCommand: string;
  readonly launcherVersion?: string | undefined;
  readonly lastUpdate?: ServiceUpdateRecord | undefined;
  readonly liveBytes?: number | undefined;
  readonly cacheBytes: number;
}

const LARGE_DATABASE_BYTES = 32 * 1024 ** 3;

export function runServicePreflight(input: {
  /** Absent when an older server runs this build's preflight; it then skips the database check. */
  readonly databasePath?: string | undefined;
  readonly launcherProtocol: number;
  readonly trial?: ServicePreflightTrial | undefined;
  readonly version?: string;
}): ServicePreflightResult {
  const version = input.version ?? packageJson.version;
  const { launcherProtocol } = input;
  if (!isSupportedLauncherProtocol(launcherProtocol)) {
    return {
      status: "blocked",
      version,
      // A stale `supaterm` earlier on PATH (an old npm/nvm global) makes `supaterm service install`
      // reinstall itself and report success, so name the exact install and the path check.
      reason: [
        `The installed service launcher speaks protocol ${launcherProtocol}, but supaterm@${version} requires protocol ${SERVICE_LAUNCHER_PROTOCOL}.`,
        `On the server machine, install this exact CLI: \`curl -fsSL https://supaterm.com/install.sh | SUPATERM_VERSION=${version} sh\`.`,
        `Check that \`supaterm --version\` prints ${version} and that \`which -a supaterm\` lists no older supaterm (such as an npm or nvm install) first, then run \`~/.local/bin/supaterm service install\` (the installer's default path).`,
        "Updating the desktop app does not update this CLI.",
      ].join(" "),
    };
  }

  if (input.databasePath === undefined) return { status: "ready", version, launcherProtocol };
  const recorded = recordedMigrations(input.databasePath);
  if (recorded.status === "unreadable") {
    return {
      status: "blocked",
      version,
      reason: `Could not read this database to confirm supaterm@${version} supports it.`,
    };
  }
  if (recorded.status === "blocked") return { ...recorded, version };
  const { reason, latest = 0 } = checkMigrationHistory(recorded.rows);
  if (reason) return { status: "blocked", version, reason };

  const { trial } = input;
  if (trial === undefined || latest >= BUILD_MIGRATION_HEAD) {
    return { status: "ready", version, launcherProtocol };
  }
  const { launcherVersion, lastUpdate, liveBytes } = trial;
  const runLocally = [
    "Nothing was stopped or changed.",
    `On the server machine, in a terminal outside Supaterm, stop the service, copy ${input.databasePath} and any -wal and -shm files beside it (this way makes no backup), then run \`${trial.updateCommand}\`.`,
    "It has no time limit, and the server is down until the upgrade ends.",
    "It also starts a current launcher, which waits while the database upgrades, so later updates can run from the app.",
  ];
  if (
    launcherProtocol === 3 &&
    launcherVersion !== undefined &&
    isExactServiceVersion(launcherVersion) &&
    compareExactServiceVersions(launcherVersion, FIRST_LAUNCHER_WITH_LONG_TRIAL_DEADLINE) < 0
  ) {
    return {
      status: "blocked",
      version,
      reason: [
        `The background service still runs the service launcher from supaterm@${launcherVersion}, which rolls an update back if it is not ready within 2 minutes.`,
        `supaterm@${version} has database migrations to run, and they can take longer than that.`,
        ...runLocally,
      ].join(" "),
    };
  }
  if (lastUpdate?.status === "rolled-back" && lastUpdate.reason === "prepared-timeout") {
    return {
      status: "blocked",
      version,
      reason: [
        "The last update from the app was rolled back because the server was not ready in time.",
        `The background service's launcher does not confirm that it waits for a long database upgrade, so supaterm@${version} could be rolled back the same way.`,
        ...runLocally,
      ].join(" "),
    };
  }
  if (
    latest < LATEST_DEADLINE_BREAKING_MIGRATION_ID &&
    liveBytes !== undefined &&
    liveBytes > LARGE_DATABASE_BYTES &&
    liveBytes > trial.cacheBytes
  ) {
    return {
      status: "blocked",
      version,
      reason: [
        `Upgrading this ${Math.round(liveBytes / 1024 ** 3)} GiB database to supaterm@${version} is likely to take more than 30 minutes.`,
        "The background service's launcher does not confirm that it waits that long, so the update could be rolled back.",
        ...runLocally,
      ].join(" "),
    };
  }

  return { status: "ready", version, launcherProtocol };
}

export const installedLauncherVersion = Effect.fn(
  "cloud.service_preflight.installed_launcher_version",
)(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const unitPath = yield* bootServiceUnitPath();
  if (unitPath === undefined) return undefined;
  const program = yield* fs.readFile(unitPath).pipe(
    Effect.map((bytes) => serviceUnitProgramOf(decodeServiceUnit(bytes))),
    Effect.orElseSucceed(() => undefined),
  );
  return program === undefined ? undefined : path.basename(path.dirname(program));
});

function decodeServicePreflightResult(
  value: unknown,
  launcherProtocol: SupportedLauncherProtocol,
): ServicePreflightResult | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (
    record.status === "ready" &&
    record.launcherProtocol === launcherProtocol &&
    typeof record.version === "string"
  ) {
    return { status: "ready", version: record.version, launcherProtocol };
  }
  if (
    record.status === "blocked" &&
    typeof record.version === "string" &&
    typeof record.reason === "string"
  ) {
    return { status: "blocked", version: record.version, reason: record.reason };
  }
  return undefined;
}

/** Asks a staged runtime whether it can run on this database under this launcher protocol. */
export const runStagedServicePreflight = Effect.fn("cloud.service_preflight.run_staged")(
  function* (input: {
    readonly runner: ProcessRunner.ProcessRunner["Service"];
    readonly runtime: PinnedRuntimePaths;
    readonly targetVersion: string;
    readonly databasePath: string;
    readonly launcherProtocol?: SupportedLauncherProtocol;
  }) {
    const launcherProtocol =
      input.launcherProtocol ??
      (compareExactServiceVersions(input.targetVersion, packageJson.version) < 0
        ? 3
        : SERVICE_LAUNCHER_PROTOCOL);
    const step = "running the staged service preflight";
    const command = pinnedRuntimeCommand(input.runtime);
    const result = yield* input.runner
      .run({
        command: command.command,
        ...(input.launcherProtocol === undefined
          ? { env: { [SERVICE_LAUNCHER_CONTEXT_ENV]: "" } }
          : {}),
        args: [
          ...command.args,
          "__service-preflight",
          "--database-path",
          input.databasePath,
          "--launcher-protocol",
          String(launcherProtocol),
        ],
        timeout: PREFLIGHT_TIMEOUT,
      })
      .pipe(Effect.mapError((cause) => new PinnedRuntimeInstallError({ step, cause })));
    if (result.code !== 0) {
      return yield* new PinnedRuntimeInstallError({
        step,
        exitCode: Number(result.code),
        stdoutLength: result.stdout.length,
        stderrLength: result.stderr.length,
      });
    }
    const parsed = yield* decodePreflightJson(result.stdout.trim()).pipe(
      Effect.mapError(
        (cause) =>
          new PinnedRuntimeInstallError({ step: "decoding the staged service preflight", cause }),
      ),
    );
    const preflight = decodeServicePreflightResult(parsed, launcherProtocol);
    if (preflight === undefined || preflight.version !== input.targetVersion) {
      return yield* new PinnedRuntimeInstallError({
        step: "verifying the staged service preflight",
      });
    }
    if (preflight.status === "blocked") {
      return yield* new PinnedRuntimePreflightBlockedError({
        version: input.targetVersion,
        reason: preflight.reason,
      });
    }
  },
);
