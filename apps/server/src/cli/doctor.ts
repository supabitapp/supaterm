import { DATABASE_COMPACTION_RECOMMENDED_BYTES } from "@supaterm/contracts/settings";
import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as Prompt from "effect/cli/Prompt";

import * as BootService from "../service/bootService.ts";
import * as ServerConfig from "../config.ts";
import * as DatabaseMaintenance from "../persistence/DatabaseMaintenance.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerOwnership from "../serverOwnership.ts";
import { isProcessAlive, readPersistedServerRuntimeState } from "../serverRuntimeState.ts";
import { readServerSettingsFileReport } from "../serverSettings.ts";
import { projectLocationFlags, resolveCliAuthConfig } from "./config.ts";
import * as CliService from "./service.ts";

const formatBytes = DatabaseMaintenance.formatDatabaseBytes;

const formatElapsed = (nanos: bigint) => {
  const seconds = Number(nanos / 1_000_000_000n);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

const COMPACT_STEP_LABELS: Record<DatabaseMaintenance.DatabaseCompactStep, string> = {
  "prune-events": "Removing history older than a day",
  vacuum: "Rewriting the database file",
  "rebuild-search": "Rebuilding the search index",
  checkpoint: "Flushing the write-ahead log",
};

// Holding the server lock refuses a server launched mid-repair, such as one started over SSH.
// Lock only: acquireServerOwnership would also refuse the older service doctor just stopped.
const lockServerHome = Effect.fn("runDoctor.lockServerHome")(function* (paths: {
  readonly dbPath: string;
  readonly serverRuntimeStatePath: string;
}) {
  yield* ServerOwnership.holdServerOwnershipLock(paths.serverRuntimeStatePath).pipe(
    Effect.catchTags({
      ServerAlreadyRunningError: Effect.fn("runDoctor.nameServerHolder")(function* (cause) {
        const owner = yield* readPersistedServerRuntimeState(paths.serverRuntimeStatePath).pipe(
          Effect.map(Option.filter((state) => isProcessAlive(state.pid))),
          Effect.orElseSucceed(() => Option.none()),
        );
        return yield* new DatabaseMaintenance.DatabaseInUseError({
          path: paths.dbPath,
          cause,
          ...(Option.isSome(owner) && {
            pid: owner.value.pid,
            serviceManaged: owner.value.serviceManaged === true,
          }),
        });
      }),
    }),
  );
});

// A closed terminal or dropped SSH session sends SIGHUP, which kills the process without finalizers.
// Interrupt as SIGTERM does instead, so the stopped service starts again.
const interruptOnHangup = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const onSighup = () => void process.emit("SIGTERM");
      process.on("SIGHUP", onSighup);
      return onSighup;
    }),
    () => effect,
    (onSighup) => Effect.sync(() => process.removeListener("SIGHUP", onSighup)),
  );

// The server only logs this and runs on defaults, which hides every custom provider.
const reportSettingsFile = Effect.fn("runDoctor.reportSettingsFile")(function* () {
  const report = yield* readServerSettingsFileReport;
  if (Option.isNone(report)) return;
  if (report.value._tag === "Unreadable") {
    yield* Console.log(
      `Cannot read settings file (${report.value.reason}): ${report.value.settingsPath}`,
    );
    return;
  }
  if (report.value._tag === "Rejected") {
    yield* Console.log(
      `Settings file rejected: ${report.value.settingsPath}\n  Supaterm is using default settings and cannot save changes until this file is fixed:\n  ${report.value.reason.replaceAll("\n", "\n  ")}`,
    );
    return;
  }
  yield* Console.log(
    `Settings file skipped invalid provider instance keys: ${report.value.settingsPath}\n  Supaterm loaded the other settings and skipped:\n  ${report.value.skippedProviderInstanceIds.join("\n  ")}`,
  );
});

export const runDoctor = Effect.fn("runDoctor")(function* (
  paths: { readonly dbPath: string; readonly serverRuntimeStatePath: string },
  options: { readonly fix: boolean; readonly dryRun: boolean; readonly interactive?: boolean },
) {
  const databasePath = paths.dbPath;
  const maintenance = yield* DatabaseMaintenance.DatabaseMaintenance;
  const status = yield* maintenance.inspect(databasePath);
  yield* Console.log(
    `Database: ${formatBytes(status.databaseBytes)}, ${formatBytes(status.reclaimableBytes)} reclaimable.`,
  );
  const incrementalVacuumEnabled = status.autoVacuum === 2;
  const incomplete = status.reclaimFailure !== undefined;
  if (!incomplete && incrementalVacuumEnabled && status.reclaimableBytes === 0) {
    yield* Console.log("Nothing to repair.");
    return;
  }
  const recommended =
    incomplete ||
    !incrementalVacuumEnabled ||
    status.reclaimableBytes >= DATABASE_COMPACTION_RECOMMENDED_BYTES;
  const repairs = [
    {
      id: "database" as const,
      title: "Reclaim database space",
      description: `${
        incomplete
          ? "Completes the interrupted repair and rebuilds message search."
          : incrementalVacuumEnabled
            ? "Returns unused space to disk."
            : "Returns unused space to disk and turns on automatic shrinking."
      }\n  Rewrites the whole ${formatBytes(status.databaseBytes)} database, which can take more than an hour on a large database or slow disk.`,
      recommended,
    },
  ];
  for (const repair of repairs) {
    yield* Console.log(
      `\n${repair.title}${repair.recommended ? " (recommended)" : ""}\n  ${repair.description}\n  Pauses the background service, if installed, while it runs and may need temporary disk space.`,
    );
  }
  if (options.dryRun) {
    yield* Console.log("\nDry run: nothing changed.");
    return;
  }
  const interactive = options.interactive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);
  if (!options.fix && !interactive) {
    yield* Console.log(
      "\nRun in a terminal to choose repairs, or pass --fix for the recommended ones.",
    );
    return;
  }
  const selected = options.fix
    ? repairs.flatMap((repair) => (repair.recommended ? [repair.id] : []))
    : yield* Prompt.run(
        Prompt.MultiSelect({
          message: "Choose repairs to run",
          choices: repairs.map((repair) => ({
            title: repair.title + (repair.recommended ? " (recommended)" : ""),
            value: repair.id,
            selected: repair.recommended,
          })),
        }),
      ).pipe(Effect.catchTags({ QuitError: () => Effect.succeed([]) }));
  if (selected.length === 0) {
    yield* Console.log(
      options.fix
        ? "No recommended repairs; nothing changed."
        : "No repairs selected; nothing changed.",
    );
    return;
  }
  // Check free space before pausing the background service or pruning the event store.
  yield* DatabaseMaintenance.checkReclaimSpace(
    databasePath,
    Math.max(0, status.databaseBytes - status.reclaimableBytes),
  );
  const service = yield* BootService.BootService;
  yield* Console.log("\nReclaiming database space. Each step is shown as it starts.");
  const startedAt = yield* Clock.monotonicTimeNanos;
  const reportStep = (step: DatabaseMaintenance.DatabaseCompactStep) =>
    Clock.monotonicTimeNanos.pipe(
      Effect.flatMap((now) =>
        Console.log(`  [${formatElapsed(now - startedAt)}] ${COMPACT_STEP_LABELS[step]}`),
      ),
    );
  // Report inside the pause: a repair that succeeded is worth knowing about
  // even when starting the service again fails afterwards.
  yield* service
    .withStopped(
      lockServerHome(paths).pipe(
        Effect.andThen(
          maintenance.compact(
            databasePath,
            { _tag: "Doctor", file: status.file, autoVacuum: status.autoVacuum },
            reportStep,
          ),
        ),
        Effect.tap((result) =>
          Clock.monotonicTimeNanos.pipe(
            Effect.flatMap((now) =>
              Console.log(
                `Done in ${formatElapsed(now - startedAt)}: ${formatBytes(result.beforeBytes)} -> ${formatBytes(result.afterBytes)}, ${result.deletedEventCount.toLocaleString("en-US")} ${result.deletedEventCount === 1 ? "event" : "events"} older than a day removed.`,
              ),
            ),
          ),
        ),
        Effect.scoped,
      ),
    )
    .pipe(interruptOnHangup);
});

export const doctorCommand = Command.make("doctor", {
  ...projectLocationFlags,
  fix: Flag.Boolean("fix").pipe(
    Flag.withDescription("Make the repairs without asking."),
    Flag.withDefault(false),
  ),
  dryRun: Flag.Boolean("dry-run").pipe(
    Flag.withDescription("Show the repairs without making them, even with --fix."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription(
    "Check Supaterm's data and repair it. Restarts the background service if needed.",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const logLevel = yield* GlobalFlag.LogLevel;
      const config = yield* resolveCliAuthConfig(flags, logLevel, {
        prepareDirectories: !flags.dryRun,
      });
      yield* reportSettingsFile().pipe(
        Effect.provide(ManagedPolicy.layer.pipe(Layer.provideMerge(ServerConfig.layer(config)))),
      );
      yield* runDoctor(config, { fix: flags.fix, dryRun: flags.dryRun }).pipe(
        Effect.provide(Layer.merge(DatabaseMaintenance.layer, CliService.layer(config))),
      );
    }),
  ),
);
