import { updatingTroubleshootingUrl } from "@supaterm/contracts/server";
import * as HostProcess from "@supaterm/shared/HostProcess";
import { windowsPowerShellPath } from "@supaterm/shared/windowsSystem";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import packageJson from "../../package.json" with { type: "json" };
import { recordedMigrations } from "../persistence/databaseMigrationHead.ts";
import {
  BUILD_MIGRATION_HEAD,
  checkMigrationHistory,
  LATEST_DEADLINE_BREAKING_MIGRATION_ID,
} from "../persistence/Migrations.ts";
import * as ProcessRunner from "../processRunner.ts";
import { serviceLauncherDir } from "../serviceLauncher.ts";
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
  parseServiceState,
  SERVICE_LAUNCHER_CONTEXT_ENV,
  SERVICE_LAUNCHER_PROTOCOL,
  SERVICE_STATE_FILE,
  serviceUnitBaseDirOf,
  serviceUnitProgramOf,
  type ServiceUpdateRecord,
  type SupportedLauncherProtocol,
} from "./serviceProtocol.ts";

// A staged runtime's cold start can take over a minute on a loaded, swapping host.
const PREFLIGHT_TIMEOUT = Duration.minutes(3);
const FIRST_LAUNCHER_WITH_LONG_TRIAL_DEADLINE = "26.10.2-nightly.20261016.229";
// The first nightly whose rollback both snapshots the WAL and restores under a lock.
const FIRST_LAUNCHER_WITH_SAFE_ROLLBACK = "26.12.2-nightly.20261220.424";
// Previews share the nightlies' date and run number, but sort after every nightly.
const atOrAfter = (version: string, boundary: string) =>
  isExactServiceVersion(version) &&
  compareExactServiceVersions(version.replace("-preview.", "-nightly."), boundary) >= 0;
const rollsBackSafely = (version: string) => atOrAfter(version, FIRST_LAUNCHER_WITH_SAFE_ROLLBACK);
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
      /** Checking again gives the same answer until the service restarts. Clients stop offering the
          release, so it is false when a probe or read failed or the answer can change. Undefined
          from releases that predate it. */
      readonly untilRestart: boolean | undefined;
    };

interface ServicePreflightTrial {
  readonly updateCommand: string;
  /** Restarts the service of that Supaterm home. */
  readonly restartCommand?: string | undefined;
  /** The launcher process that would run the trial: null when it cannot be identified, undefined
      when no server asked, as for a local update from a shell with a server's context. */
  readonly runningLauncherVersion?: string | null | undefined;
  /** The launcher a service restart would start, when the service runs this Supaterm home. */
  readonly nextLauncherVersion?: string | undefined;
  readonly launcherVersion?: string | undefined;
  readonly lastUpdate?: ServiceUpdateRecord | undefined;
  readonly liveBytes?: number | undefined;
  readonly cacheBytes: number;
}

const LARGE_DATABASE_BYTES = 32 * 1024 ** 3;

export function runServicePreflight(input: {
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
      untilRestart: true,
    };
  }

  if (input.databasePath === undefined) return { status: "ready", version, launcherProtocol };
  const { trial } = input;
  const running = trial?.runningLauncherVersion;
  if (
    trial !== undefined &&
    running !== undefined &&
    (running === null || !rollsBackSafely(running))
  ) {
    // A launcher probe that timed out can succeed on the next try.
    const untilRestart = running !== null;
    const moreInfo = `More info: ${updatingTroubleshootingUrl("update-refused-old-service-launcher")}`;
    // A committed remote update already repointed the service; only its old launcher still runs.
    // The command comes first because web cuts long errors short.
    if (trial.restartCommand && rollsBackSafely(trial.nextLauncherVersion ?? "")) {
      return {
        status: "blocked",
        version,
        reason: `Run \`${trial.restartCommand}\` on the server, then update again. The service still runs an old launcher; nothing was changed. ${moreInfo}`,
        untilRestart,
      };
    }
    return {
      status: "blocked",
      version,
      reason: [
        running === null
          ? "Could not verify that the running service launcher can update safely."
          : `The running supaterm@${running} service launcher cannot update safely.`,
        "Update manually on the server; nothing was changed.",
        moreInfo,
      ].join(" "),
      untilRestart,
    };
  }
  const recorded = recordedMigrations(input.databasePath);
  if (recorded.status === "unreadable") {
    return {
      status: "blocked",
      version,
      reason: `Could not read this database to confirm supaterm@${version} supports it.`,
      untilRestart: false,
    };
  }
  if (recorded.status === "blocked") {
    return { ...recorded, version, untilRestart: false };
  }
  const { reason, latest = 0 } = checkMigrationHistory(recorded.rows);
  if (reason) return { status: "blocked", version, reason, untilRestart: true };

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
      untilRestart: true,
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
      untilRestart: true,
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
      untilRestart: false,
    };
  }

  return { status: "ready", version, launcherProtocol };
}

/** The version of the launcher process whose server runs this command: undefined when the caller is
    not a server, as for a local `supaterm update`, and null when it is one whose launcher cannot be told.
    A committed update repoints the unit while the old launcher keeps running. */
export const runningLauncherVersion = Effect.gen(function* () {
  const env = yield* HostProcess.Environment;
  const platform = yield* HostProcess.Platform;
  const fs = yield* FileSystem.FileSystem;
  const versionOf = (program: string | undefined) =>
    program?.match(/[\\/]versions[\\/]([^\\/]+)[\\/]supaterm(?:\.exe)?(?: \(deleted\))?$/i)?.[1] ??
    null;
  const parentPid = process.ppid;
  if (platform === "linux") {
    // Linux servers can spawn preflight through their long-lived process launcher.
    let pid = String(parentPid);
    for (let fromServer = false; ; fromServer = true) {
      const command = (yield* fs.readFileString(`/proc/${pid}/cmdline`)).split("\0")[1];
      if (command === "__service-launcher") {
        return versionOf(yield* fs.readLink(`/proc/${pid}/exe`));
      }
      if (command !== "__process-launcher" && command !== "serve") {
        return fromServer ? null : undefined;
      }
      const status = yield* fs.readFileString(`/proc/${pid}/status`);
      const parent = /^PPid:\s*(\d+)$/m.exec(status)?.[1];
      if (!parent) return null;
      pid = parent;
    }
  }
  const runner = yield* ProcessRunner.make();
  if (platform === "win32") {
    const result = yield* runner.run({
      command: windowsPowerShellPath(env),
      args: [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `$s = Get-CimInstance Win32_Process -Filter 'ProcessId=${parentPid}'; if ($s.CommandLine -match '\\sserve\\s*$') { $p = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $s.ParentProcessId); if ($p.CommandLine -match '\\s\\W?__service-launcher\\b') { $p.ExecutablePath } } elseif ($s.CommandLine) { 'other' }`,
      ],
      // A cold PowerShell start on a busy machine takes several seconds.
      timeout: Duration.seconds(20),
    });
    const program = result.stdout.trim();
    return program === "other" ? undefined : versionOf(program);
  }
  const ps = (...args: ReadonlyArray<string>) =>
    runner
      .run({ command: "/bin/ps", args, timeout: Duration.seconds(5) })
      .pipe(Effect.map(({ stdout }) => stdout.trim()));
  const caller = yield* ps("-ww", "-o", "command=", "-p", String(parentPid));
  if (caller === "") return null;
  if (!caller.endsWith(" serve")) return undefined;
  const pid = yield* ps("-o", "ppid=", "-p", String(parentPid));
  if (!/^\d+$/.test(pid)) return null;
  const command = yield* ps("-ww", "-o", "command=", "-p", pid);
  const launchedAs = /^(.*?) __service-launcher(?: |$)/.exec(command)?.[1];
  if (launchedAs === undefined) return null;

  // The path it was started by can be a link, so ask which files the process maps.
  const images = yield* runner.run({
    command: "/usr/sbin/lsof",
    args: ["-a", "-p", pid, "-d", "txt", "-Fin"],
    timeout: Duration.seconds(5),
  });
  const image = images.stdout
    .split(/^f/m)
    .map((file) => ({ ino: /^i(\d+)$/m.exec(file)?.[1], name: /^n(.*)$/m.exec(file)?.[1] }))
    .find(({ name }) => name && /\/runtime\/(?:versions\/[^/]+|launcher)\/supaterm$/.test(name));
  const program = image?.name ?? launchedAs;
  if (!program.endsWith("/runtime/launcher/supaterm")) return versionOf(program);

  const probe = yield* runner.run({
    command: program,
    args: ["--version"],
    env: { FORCE_COLOR: "0" },
    timeout: Duration.seconds(5),
  });
  const { ino } = yield* fs.stat(program);
  if (probe.code === 0 && Option.isSome(ino) && image?.ino === String(ino.value)) {
    return probe.stdout.trim().replace(/^supaterm v/, "");
  }
  // An update replaced the file under the running launcher, as every remote update does. Its own
  // PATH normally names the runtime it was installed from, and remote updates only move forward.
  // That can be too new after a downgrade without a restart, or for a launcher started by hand,
  // but refusing here would also refuse the next remote update of a normal service.
  const launched = yield* ps("-E", "-ww", "-o", "command=", "-p", pid);
  const path = / PATH=(.*?)(?= [A-Za-z_][A-Za-z0-9_]*=|$)/.exec(launched)?.[1]?.split(":") ?? [];
  const versions = yield* fs.realPath(program.replace(/launcher\/supaterm$/, "versions"));
  const installed = new Set<string>();
  for (const directory of path) {
    const [, parent, version] = /^(.*\/versions)\/([^/]+)\/?$/.exec(directory) ?? [];
    if (parent === undefined || version === undefined) continue;
    // The home can be reached through a link, and the runtime itself may be pruned.
    const real = yield* fs.realPath(parent).pipe(Effect.orElseSucceed(() => parent));
    if (real === versions) installed.add(version);
  }
  const [oldest = ""] = installed.size === 1 ? installed : [];
  return oldest === "" ? null : oldest;
}).pipe(
  Effect.orElseSucceed(() => null),
  Effect.map((version) =>
    typeof version === "string" && !isExactServiceVersion(version) ? null : version,
  ),
  Effect.withSpan("cloud.service_preflight.running_launcher_version"),
);

const installedLauncher = Effect.fn("service.installedLauncher")(function* (baseDir?: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const unitPath = yield* bootServiceUnitPath();
  if (unitPath === undefined) return undefined;
  const unit = yield* fs.readFile(unitPath).pipe(
    Effect.map(decodeServiceUnit),
    Effect.orElseSucceed(() => ""),
  );
  const unitBaseDir = serviceUnitBaseDirOf(unit);
  if (baseDir !== undefined && unitBaseDir !== undefined) {
    const canonical = (value: string) =>
      fs.realPath(value).pipe(Effect.orElseSucceed(() => path.resolve(value)));
    if ((yield* canonical(unitBaseDir)) !== (yield* canonical(baseDir))) return undefined;
  }
  const program =
    baseDir === undefined || unitBaseDir !== undefined ? serviceUnitProgramOf(unit) : undefined;
  return { program, unitBaseDir };
});

const fixedLauncherVersion = Effect.fn("service.fixedLauncherVersion")(function* (
  directory: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return yield* fs.readFileString(path.join(directory, ".install-complete")).pipe(
    Effect.map((version) => version.trim()),
    Effect.orElseSucceed(() => undefined),
  );
});

export const installedLauncherVersion = Effect.fn(
  "cloud.service_preflight.installed_launcher_version",
)(function* (baseDir?: string) {
  const program = (yield* installedLauncher(baseDir))?.program;
  if (program === undefined) return undefined;
  const path = yield* Path.Path;
  const directory = path.dirname(program);
  if (path.basename(directory) !== "launcher") return path.basename(directory);
  return yield* fixedLauncherVersion(directory);
});

const FIRST_NEW_MAC_SIGNATURE = "27.1.8-nightly.20261229.471";
const usesNewMacSignature = (version: string) => atOrAfter(version, FIRST_NEW_MAC_SIGNATURE);
const MAC_SIGNATURE_MARKER = ".mac-signing-change";

// parseServiceState normalizes protocol 3 to 4. The old host installer wrote just these two fields.
const decodeLegacySelection = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ protocol: Schema.Literal(3), activeVersion: Schema.String }),
  ),
  { onExcessProperty: "error" },
);

const macServiceUpgradeEvidence = Effect.fn("service.macServiceUpgradeEvidence")(function* (
  baseDir: string,
) {
  const launcher = yield* installedLauncher(baseDir);
  if (!launcher) return undefined;
  const legacy = launcher.program?.match(/\/runtime\/versions\/([^/]+)\/supaterm$/)?.[1];
  if (legacy && isExactServiceVersion(legacy) && !usesNewMacSignature(legacy)) return legacy;
  const fixed = yield* fixedLauncherVersion(serviceLauncherDir(baseDir));
  if (fixed && isExactServiceVersion(fixed) && !usesNewMacSignature(fixed)) return fixed;
  // Uninstall removes the launcher but leaves service state. A committed update alone can be stale.
  if (!launcher.program && !fixed) return undefined;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const contents = yield* fs
    .readFileString(path.join(baseDir, "runtime", SERVICE_STATE_FILE))
    .pipe(Effect.orElseSucceed(() => undefined));
  if (contents === undefined) return undefined;
  if (
    legacy &&
    usesNewMacSignature(legacy) &&
    launcher.program === `${launcher.unitBaseDir}/runtime/versions/${legacy}/supaterm` &&
    fixed === undefined &&
    Option.getOrUndefined(decodeLegacySelection(contents))?.activeVersion === legacy &&
    !(yield* fs.exists(path.join(serviceLauncherDir(baseDir), "supaterm")))
  )
    return "protocol-3";
  const update = parseServiceState(contents)?.update;
  return update?.status === "committed" &&
    !usesNewMacSignature(update.fromVersion) &&
    usesNewMacSignature(update.targetVersion)
    ? update.fromVersion
    : undefined;
});

export const macServiceSigningChanged = Effect.fn("service.macServiceSigningChanged")(
  function* (baseDir: string, version: string, mode: "read" | "record" = "read") {
    if ((yield* HostProcess.Platform) !== "darwin" || !usesNewMacSignature(version)) return false;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = serviceLauncherDir(baseDir);
    const marker = path.join(directory, MAC_SIGNATURE_MARKER);
    if (yield* fs.exists(marker)) return true;
    const evidence = yield* macServiceUpgradeEvidence(baseDir);
    if (!evidence) return false;
    if (mode === "record") {
      yield* fs
        .makeDirectory(directory, { recursive: true })
        .pipe(Effect.andThen(fs.writeFileString(marker, evidence, { flag: "wx" })), Effect.ignore);
    }
    return true;
  },
  Effect.orElseSucceed(() => false),
);

export const preflightServiceUpgrade = Effect.fn("service.preflightServiceUpgrade")(function* (
  input: Parameters<typeof runServicePreflight>[0],
) {
  const result = runServicePreflight(input);
  if (result.status === "ready" && input.databasePath !== undefined) {
    // Installation can replace both the unit and the last committed update before first launch.
    const path = yield* Path.Path;
    yield* macServiceSigningChanged(
      path.dirname(path.dirname(input.databasePath)),
      result.version,
      "record",
    );
  }
  return result;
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
    return {
      status: "blocked",
      version: record.version,
      reason: record.reason,
      untilRestart: typeof record.untilRestart === "boolean" ? record.untilRestart : undefined,
    };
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
        untilRestart: preflight.untilRestart,
      });
    }
  },
);
