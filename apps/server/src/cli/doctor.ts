import { DATABASE_COMPACTION_RECOMMENDED_BYTES } from "@supaterm/contracts";
import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { Command, Flag, GlobalFlag, Prompt } from "effect/cli";

import type * as ProjectionMaintenance from "../orchestration-v2/ProjectionMaintenance.ts";
import * as BootService from "../service/bootService.ts";
import * as DatabaseMaintenance from "../persistence/DatabaseMaintenance.ts";
import * as ServerOwnership from "../serverOwnership.ts";
import { isProcessAlive, readPersistedServerRuntimeState } from "../serverRuntimeState.ts";
import { projectLocationFlags, resolveCliAuthConfig } from "./config.ts";
import * as CliService from "./service.ts";

// Pick the unit after rounding, so a size just under 1 GiB reads "1.00 GiB", not "1024.0 MiB".
const formatBytes = (bytes: number) => {
  const mebibytes = (bytes / 1024 ** 2).toFixed(1);
  const kibibytes = Math.ceil(bytes / 1024);
  return Number(mebibytes) >= 1024
    ? `${(bytes / 1024 ** 3).toFixed(2)} GiB`
    : kibibytes >= 1024
      ? `${mebibytes} MiB`
      : `${kibibytes} KiB`;
};

const formatElapsed = (nanos: bigint) => {
  const seconds = Number(nanos / 1_000_000_000n);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

const COMPACT_STEP_LABELS: Record<DatabaseMaintenance.DatabaseCompactStep, string> = {
  "compact-events": "Removing superseded events",
  "prune-events": "Removing history older than a day",
  "back-up": "Backing up the database before its first prune",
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

export const runDoctor = Effect.fn("runDoctor")(function* (
  paths: { readonly dbPath: string; readonly serverRuntimeStatePath: string },
  options: {
    readonly fix: boolean;
    readonly dryRun: boolean;
    readonly pruneEvents?: boolean;
    readonly interactive?: boolean;
  },
) {
  const databasePath = paths.dbPath;
  const maintenance = yield* DatabaseMaintenance.DatabaseMaintenance;
  const status = yield* maintenance.inspect(databasePath);
  yield* Console.log(
    `Database: ${formatBytes(status.databaseBytes)}, ${formatBytes(status.reclaimableBytes)} reclaimable.`,
  );
  const preview =
    options.pruneEvents === true ? yield* maintenance.previewPrune(databasePath) : null;
  // A pass inside the retained day writes nothing, so there is nothing to offer yet.
  const prune = preview?.schedule._tag === "Waiting" ? null : preview;
  if (preview !== null && prune === null) yield* Console.log(describePrune(preview));
  if (status.incrementalVacuumEnabled && status.reclaimableBytes === 0 && prune === null) {
    yield* Console.log("Nothing to repair.");
    return;
  }
  const recommended =
    !status.incrementalVacuumEnabled ||
    status.reclaimableBytes >= DATABASE_COMPACTION_RECOMMENDED_BYTES;
  const repairs = [
    {
      id: "database" as const,
      title: "Reclaim database space",
      description: `${
        status.incrementalVacuumEnabled
          ? "Returns unused space to disk."
          : "Returns unused space to disk and turns on automatic shrinking."
      }\n  Rewrites the whole ${formatBytes(status.databaseBytes)} database, which can take more than an hour on a large database or slow disk.`,
      recommended,
    },
    ...(prune === null
      ? []
      : [
          {
            id: "prune" as const,
            title: "Remove event history older than a day",
            description: `${describePrune(prune)}\n  Conversations are kept. A Supaterm version older than this one cannot use the database afterwards.${prune.prunableEventCount > 0 ? "\n  Also reclaims database space." : ""}`,
            recommended: true,
          },
        ]),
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
  const history = selected.includes("prune") ? ("prune" as const) : ("compact" as const);
  const vacuum = selected.includes("database") ? ("always" as const) : ("when-deleted" as const);
  yield* service.withStopped(
    lockServerHome(paths).pipe(
      Effect.andThen(maintenance.compact(databasePath, { history, vacuum, onStep: reportStep })),
      Effect.tap((result) =>
        Clock.monotonicTimeNanos.pipe(
          Effect.flatMap((now) =>
            Console.log(
              `Done in ${formatElapsed(now - startedAt)}: ${formatBytes(result.beforeBytes)} -> ${formatBytes(result.afterBytes)}, ${describeRemoved(result)}`,
            ),
          ),
        ),
      ),
      Effect.scoped,
    ),
  );
});

const formatCount = (count: number) => count.toLocaleString("en-US");

const describePrune = (prune: {
  readonly schedule: ProjectionMaintenance.EventLogPruneSchedule;
  readonly prunableEventCount: number;
  readonly eventCount: number;
  readonly backup: { readonly path: string; readonly neededBytes: number } | null;
}) => {
  const total = `The event log holds ${formatCount(prune.eventCount)} events.`;
  switch (prune.schedule._tag) {
    case "Unmarked":
      return `${total} The first run only records where history ends; a run a day later removes events older than that.`;
    case "Waiting":
      return `${total} Events from before the last run can be removed after ${DateTime.formatIso(prune.schedule.dueAt)}.`;
    case "Due":
      return `${total} ${formatCount(prune.prunableEventCount)} of them would be removed.${
        prune.backup === null
          ? ""
          : `\n  First backs the database up to ${prune.backup.path}, which needs about ${formatBytes(prune.backup.neededBytes)} free.`
      }`;
  }
};

const describeRemoved = (result: {
  readonly deletedEventCount: number;
  readonly pruneSchedule: ProjectionMaintenance.EventLogPruneSchedule | null;
}) => {
  switch (result.pruneSchedule?._tag) {
    case undefined:
      return `${formatCount(result.deletedEventCount)} superseded ${result.deletedEventCount === 1 ? "event" : "events"} removed.`;
    case "Due":
      return `${formatCount(result.deletedEventCount)} ${result.deletedEventCount === 1 ? "event" : "events"} older than a day removed.`;
    case "Unmarked":
      return "history end recorded. Run doctor --prune-events again in a day to remove what came before it.";
    case "Waiting":
      return `nothing removed yet. Run doctor --prune-events again after ${DateTime.formatIso(result.pruneSchedule.dueAt)}.`;
  }
};

export const doctorCommand = Command.make("doctor", {
  ...projectLocationFlags,
  fix: Flag.Boolean("fix").pipe(
    Flag.withDescription("Apply the recommended repairs without prompting."),
    Flag.withDefault(false),
  ),
  dryRun: Flag.Boolean("dry-run").pipe(
    Flag.withDescription("Show the repairs without changing anything, even with --fix."),
    Flag.withDefault(false),
  ),
  pruneEvents: Flag.Boolean("prune-events").pipe(
    Flag.withDescription(
      "Also remove event history older than a day, after a one-time backup. With --dry-run, shows how many events it would remove.",
    ),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription(
    "Inspect this Supaterm data directory and repair it. Pauses and restarts the background service as needed.",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const logLevel = yield* GlobalFlag.LogLevel;
      const config = yield* resolveCliAuthConfig(flags, logLevel, {
        prepareDirectories: !flags.dryRun,
      });
      yield* runDoctor(config, {
        fix: flags.fix,
        dryRun: flags.dryRun,
        pruneEvents: flags.pruneEvents,
      }).pipe(Effect.provide(Layer.merge(DatabaseMaintenance.layer, CliService.layer(config))));
    }),
  ),
);
