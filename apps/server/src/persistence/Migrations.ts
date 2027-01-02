import * as HostProcess from "@supaterm/shared/HostProcess";
import * as NodeSqliteClient from "@supaterm/shared/nodeSqliteClient";
import * as SqlError from "effect/sql/SqlError";
import * as Migrator from "effect/sql/Migrator";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Option from "effect/Option";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Ref from "effect/Ref";
import * as CliError from "effect/cli/CliError";
import * as DatabaseMigrationProgress from "./DatabaseMigrationProgress.ts";
import {
  DATABASE_MIGRATIONS_FINISHED_MESSAGE,
  DATABASE_MIGRATIONS_STARTED_MESSAGE,
  formatDatabaseMigrationProgress,
} from "@supaterm/shared/databaseMigrationLog";

/**
 * Append only, under the migration rule in AGENTS.md. The migrator skips every
 * id up to the highest one a database recorded.
 */
const migrationEntries = [
  [1, "Baseline", () => import("./Migrations/001_Baseline.ts")],
  [2, "ThreadMessageSearch", () => import("./Migrations/002_ThreadMessageSearch.ts")],
  [3, "ActiveTurnItemIndexes", () => import("./Migrations/003_ActiveTurnItemIndexes.ts")],
  [
    4,
    "ExcludeAttachmentPlaceholdersFromSearch",
    () => import("./Migrations/004_ExcludeAttachmentPlaceholdersFromSearch.ts"),
  ],
  [5, "SubagentDeliveryState", () => import("./Migrations/005_SubagentDeliveryState.ts")],
  [
    6,
    "ProjectionProjectsPinArchive",
    () => import("./Migrations/006_ProjectionProjectsPinArchive.ts"),
  ],
  [
    7,
    "DropOrchestrationEventCorrelationIndex",
    () => import("./Migrations/007_DropOrchestrationEventCorrelationIndex.ts"),
  ],
  [8, "DelegatedRecoveryIndexes", () => import("./Migrations/008_DelegatedRecoveryIndexes.ts")],
  [9, "ScheduledTaskThreadMode", () => import("./Migrations/009_ScheduledTaskThreadMode.ts")],
  [
    10,
    "ProjectionMessageSearchText",
    () => import("./Migrations/010_ProjectionMessageSearchText.ts"),
  ],
  [11, "TurnItemConversationIndex", () => import("./Migrations/011_TurnItemConversationIndex.ts")],
  [12, "CommandReadIndexes", () => import("./Migrations/012_CommandReadIndexes.ts")],
  [13, "LastExecutedRunIndex", () => import("./Migrations/013_LastExecutedRunIndex.ts")],
  [14, "TurnItemCounts", () => import("./Migrations/014_TurnItemCounts.ts")],
  [15, "QueuedTurnInputIndex", () => import("./Migrations/015_QueuedTurnInputIndex.ts")],
  [
    16,
    "ProjectionProjectsCustomTitle",
    () => import("./Migrations/016_ProjectionProjectsCustomTitle.ts"),
  ],
  [17, "TurnItemTypeStatusIndex", () => import("./Migrations/017_TurnItemTypeStatusIndex.ts")],
  [18, "ShellThreadReadIndexes", () => import("./Migrations/018_ShellThreadReadIndexes.ts")],
  [19, "ProviderTurnAttemptIndex", () => import("./Migrations/019_ProviderTurnAttemptIndex.ts")],
  [
    20,
    "TurnItemMessageOrdinalIndex",
    () => import("./Migrations/020_TurnItemMessageOrdinalIndex.ts"),
  ],
  [21, "TurnItemInlineWorkOutput", () => import("./Migrations/021_TurnItemInlineWorkOutput.ts")],
  [
    22,
    "RepairStaleTitleRegeneration",
    () => import("./Migrations/022_RepairStaleTitleRegeneration.ts"),
  ],
  [23, "PeerLinks", () => import("./Migrations/023_PeerLinks.ts")],
  [24, "PeerLinkCutoff", () => import("./Migrations/024_PeerLinkCutoff.ts")],
  [25, "ActiveShellIndexIndexes", () => import("./Migrations/025_ActiveShellIndexIndexes.ts")],
  [26, "BackgroundRecoveryIndexes", () => import("./Migrations/026_BackgroundRecoveryIndexes.ts")],
  [27, "TurnStartReadIndexes", () => import("./Migrations/027_TurnStartReadIndexes.ts")],
  [28, "DelegatedTaskReadIndexes", () => import("./Migrations/028_DelegatedTaskReadIndexes.ts")],
  [29, "ThreadItemCounts", () => import("./Migrations/029_ThreadItemCounts.ts")],
  [30, "WorktreePathKeyIndex", () => import("./Migrations/030_WorktreePathKeyIndex.ts")],
  [31, "DeferredSlashCommandIndex", () => import("./Migrations/031_DeferredSlashCommandIndex.ts")],
  [32, "SupersededRunAttemptIndex", () => import("./Migrations/032_SupersededRunAttemptIndex.ts")],
  [
    33,
    "ProjectionProjectsTrackedFolders",
    () => import("./Migrations/033_ProjectionProjectsTrackedFolders.ts"),
  ],
  [34, "TaskFolders", () => import("./Migrations/034_TaskFolders.ts")],
  [35, "IssueTrackers", () => import("./Migrations/035_IssueTrackers.ts")],
  [36, "RemoteTaskIndexJsonGuard", () => import("./Migrations/036_RemoteTaskIndexJsonGuard.ts")],
  [37, "LayoutCommandApprovals", () => import("./Migrations/037_LayoutCommandApprovals.ts")],
  [38, "LinkedEnvironmentState", () => import("./Migrations/038_LinkedEnvironmentState.ts")],
  [39, "PullRequestThreadIndex", () => import("./Migrations/039_PullRequestThreadIndex.ts")],
  [
    40,
    "ScheduledTaskPendingOutcome",
    () => import("./Migrations/040_ScheduledTaskPendingOutcome.ts"),
  ],
  [41, "ForkHistoryMembership", () => import("./Migrations/041_ForkHistoryMembership.ts")],
  [42, "ScheduledRunPromptIndex", () => import("./Migrations/042_ScheduledRunPromptIndex.ts")],
  [
    43,
    "RunRestartContinuationIndex",
    () => import("./Migrations/043_RunRestartContinuationIndex.ts"),
  ],
  [44, "PendingDoneScripts", () => import("./Migrations/044_PendingDoneScripts.ts")],
  [45, "CleanMessageSearchIndex", () => import("./Migrations/045_CleanMessageSearchIndex.ts")],
  [
    46,
    "DropCommandReceiptSequenceIndex",
    () => import("./Migrations/046_DropCommandReceiptSequenceIndex.ts"),
  ],
  [
    47,
    "StripStoredToolOutputImageBytes",
    () => import("./Migrations/047_StripStoredToolOutputImageBytes.ts"),
  ],
  [
    48,
    "RefreshLinkLabelSearchText",
    () => import("./Migrations/048_RefreshLinkLabelSearchText.ts"),
  ],
  [49, "ScheduledTaskGateScript", () => import("./Migrations/049_ScheduledTaskGateScript.ts")],
  [
    50,
    "DropUnusedNodeAndTurnItemIndexes",
    () => import("./Migrations/050_DropUnusedNodeAndTurnItemIndexes.ts"),
  ],
  [137, "EffectClaimIndex", () => import("./Migrations/137_EffectClaimIndex.ts")],
  [
    138,
    "ActiveShellIndexDelegatedFrom",
    () => import("./Migrations/138_ActiveShellIndexDelegatedFrom.ts"),
  ],
  [
    139,
    "TurnItemFoldPlanningIndexes",
    () => import("./Migrations/139_TurnItemFoldPlanningIndexes.ts"),
  ],
  [140, "LimitRecoveryWakeIndex", () => import("./Migrations/140_LimitRecoveryWakeIndex.ts")],
  [141, "PendingHandoffIndex", () => import("./Migrations/141_PendingHandoffIndex.ts")],
  [142, "ThreadWorktreeLookupIndex", () => import("./Migrations/142_ThreadWorktreeLookupIndex.ts")],
  [143, "IssueThreadIndex", () => import("./Migrations/143_IssueThreadIndex.ts")],
  [144, "ScheduledTaskSendMode", () => import("./Migrations/144_ScheduledTaskSendMode.ts")],
  [
    145,
    "SubagentResultTransferIndex",
    () => import("./Migrations/145_SubagentResultTransferIndex.ts"),
  ],
  [146, "EffectOutboxPruneIndex", () => import("./Migrations/146_EffectOutboxPruneIndex.ts")],
  [147, "WorkflowStepThreadIndex", () => import("./Migrations/147_WorkflowStepThreadIndex.ts")],
  [148, "HomeWidgets", () => import("./Migrations/148_HomeWidgets.ts")],
  [
    149,
    "HomeWidgetInlineWorkOutput",
    () => import("./Migrations/149_HomeWidgetInlineWorkOutput.ts"),
  ],
  [150, "ActiveThreadGroupIndex", () => import("./Migrations/150_ActiveThreadGroupIndex.ts")],
  [151, "WebhookTaskDueIndex", () => import("./Migrations/151_WebhookTaskDueIndex.ts")],
  [152, "GuestShareLookupIndex", () => import("./Migrations/152_GuestShareLookupIndex.ts")],
  [153, "RunUpdatedEventIndex", () => import("./Migrations/153_RunUpdatedEventIndex.ts")],
  [
    154,
    "WorkflowRunsByWorkflowIndex",
    () => import("./Migrations/154_WorkflowRunsByWorkflowIndex.ts"),
  ],
  [155, "WorkflowExpiryIndexes", () => import("./Migrations/155_WorkflowExpiryIndexes.ts")],
  [156, "WorkflowRunningStepIndex", () => import("./Migrations/156_WorkflowRunningStepIndex.ts")],
  [157, "FreshContextRunIndex", () => import("./Migrations/157_FreshContextRunIndex.ts")],
  [
    158,
    "WorkflowRunsParentWaitIndex",
    () => import("./Migrations/158_WorkflowRunsParentWaitIndex.ts"),
  ],
  [159, "LiveRunForkIndex", () => import("./Migrations/159_LiveRunForkIndex.ts")],
  [
    160,
    "ProjectSettledThreadsIndex",
    () => import("./Migrations/160_ProjectSettledThreadsIndex.ts"),
  ],
  [
    161,
    "TimelineHistoryReadIndexes",
    () => import("./Migrations/161_TimelineHistoryReadIndexes.ts"),
  ],
  [
    162,
    "LegacyCommandReceiptsIndex",
    () => import("./Migrations/162_LegacyCommandReceiptsIndex.ts"),
  ],
  [163, "ThreadMessageCjkSearch", () => import("./Migrations/163_ThreadMessageCjkSearch.ts")],
  [
    164,
    "ProviderThreadNativeIdIndex",
    () => import("./Migrations/164_ProviderThreadNativeIdIndex.ts"),
  ],
  [165, "ProviderTurnUsageIndex", () => import("./Migrations/165_ProviderTurnUsageIndex.ts")],
  [
    166,
    "PendingMergeBackTransferIndex",
    () => import("./Migrations/166_PendingMergeBackTransferIndex.ts"),
  ],
  [167, "RemoteDelegatedTaskIndex", () => import("./Migrations/167_RemoteDelegatedTaskIndex.ts")],
  [168, "TurnPlanningIndexes", () => import("./Migrations/168_TurnPlanningIndexes.ts")],
  [169, "LiveWindowReadIndexes", () => import("./Migrations/169_LiveWindowReadIndexes.ts")],
  [170, "TaskFolderBaseBranch", () => import("./Migrations/170_TaskFolderBaseBranch.ts")],
  [
    171,
    "DeletedThreadWorktreeIndex",
    () => import("./Migrations/171_DeletedThreadWorktreeIndex.ts"),
  ],
  [
    172,
    "PullRequestWatchCandidateIndex",
    () => import("./Migrations/172_PullRequestWatchCandidateIndex.ts"),
  ],
  [173, "PeerLinkIrohRelays", () => import("./Migrations/173_PeerLinkIrohRelays.ts")],
  [174, "DropPeerLinkRelayUrl", () => import("./Migrations/174_DropPeerLinkRelayUrl.ts")],
  [175, "RemoteResultIndex", () => import("./Migrations/175_RemoteResultIndex.ts")],
  [176, "DeletedThreadIndex", () => import("./Migrations/176_DeletedThreadIndex.ts")],
  [177, "RunProviderInstanceIndex", () => import("./Migrations/177_RunProviderInstanceIndex.ts")],
  [178, "WorkflowStepThreadIndexes", () => import("./Migrations/178_WorkflowStepThreadIndexes.ts")],
  [
    179,
    "ProviderAutoUpdateReleases",
    () => import("./Migrations/179_ProviderAutoUpdateReleases.ts"),
  ],
  [180, "ScheduledTaskCreatedFrom", () => import("./Migrations/180_ScheduledTaskCreatedFrom.ts")],
  [181, "ContextHandoffWindowIndex", () => import("./Migrations/181_ContextHandoffWindowIndex.ts")],
  [
    182,
    "ScopedMessageSearchThreadTriggers",
    () => import("./Migrations/182_ScopedMessageSearchThreadTriggers.ts"),
  ],
  [183, "RefreshEscapeSearchText", () => import("./Migrations/183_RefreshEscapeSearchText.ts")],
  [184, "WorkflowStepMessage", () => import("./Migrations/184_WorkflowStepMessage.ts")],
  [
    185,
    "DeletedThreadCleanupClaims",
    () => import("./Migrations/185_DeletedThreadCleanupClaims.ts"),
  ],
  [
    186,
    "LatestAuthoredMessageIndex",
    () => import("./Migrations/186_LatestAuthoredMessageIndex.ts"),
  ],
  [187, "FewerEventIndexWrites", () => import("./Migrations/187_FewerEventIndexWrites.ts")],
  [188, "ResumingMessageIndex", () => import("./Migrations/188_ResumingMessageIndex.ts")],
  [
    189,
    "RunningNativeSubagentIndex",
    () => import("./Migrations/189_RunningNativeSubagentIndex.ts"),
  ],
  [
    190,
    "RefreshMultilineInlineCodeSearchText",
    () => import("./Migrations/190_RefreshMultilineInlineCodeSearchText.ts"),
  ],
  [
    191,
    "SharedSessionSubagentIndexes",
    () => import("./Migrations/191_SharedSessionSubagentIndexes.ts"),
  ],
  [192, "LaunchNotices", () => import("./Migrations/192_LaunchNotices.ts")],
  [193, "RetireMergeBack", () => import("./Migrations/193_RetireMergeBack.ts")],
  [194, "AutomaticThreadMoves", () => import("./Migrations/194_AutomaticThreadMoves.ts")],
  [195, "ThreadArtifacts", () => import("./Migrations/195_ThreadArtifacts.ts")],
  [196, "SubagentThreadIndex", () => import("./Migrations/196_SubagentThreadIndex.ts")],
  [197, "InlineToolImages", () => import("./Migrations/197_InlineToolImages.ts")],
  [198, "FoldInlineToolImages", () => import("./Migrations/198_FoldInlineToolImages.ts")],
  [199, "RunInstanceExecutionOrder", () => import("./Migrations/199_RunInstanceExecutionOrder.ts")],
  [200, "FewerTurnItemIndexes", () => import("./Migrations/200_FewerTurnItemIndexes.ts")],
  [201, "Fleet", () => import("./Migrations/201_Fleet.ts")],
] as const;

export const migrationManifest = migrationEntries.map(([id, name]) => [id, name] as const);

// Each of these scans or rewrites every turn item, event, or message. Startup screens warn
// before these, so tag new ones.
const LONG_MIGRATION_IDS: ReadonlySet<number> = new Set([
  2, 3, 10, 11, 14, 15, 17, 20, 21, 23, 26, 45, 47, 48, 139, 153, 161, 163, 165, 168, 183, 186, 187,
  188, 190, 197, 198,
]);

export const LATEST_DEADLINE_BREAKING_MIGRATION_ID = 139;

export const migrationPrefetchBytes = (availableBytes: number) => Math.floor(availableBytes * 0.75);

// SQLite skips overflow pages during index builds, defeating filesystem read-ahead.
// Closing another descriptor here would drop SQLite's POSIX locks. Only a child opens the file.
const migrationPrefetch = Effect.fn("migrationPrefetch")(
  function* () {
    const platform = yield* HostProcess.Platform;
    if (platform !== "darwin" && platform !== "linux") return;
    const spawner = yield* Effect.serviceOption(ChildProcessSpawner.ChildProcessSpawner);
    if (Option.isNone(spawner)) return;
    const sql = yield* SqlClient.SqlClient;
    const [db] = yield* sql<{ file: string; bytes: number }>`
      SELECT file, page_count * page_size AS bytes
      FROM pragma_database_list, pragma_page_count, pragma_page_size
      WHERE name = 'main'
    `;
    const MiB = 1024 * 1024;
    if (!db?.file || db.bytes < 128 * MiB) return;
    const readCommand = (skip: number, count: number) =>
      ChildProcess.make(
        "/bin/dd",
        [`if=${db.file}`, "of=/dev/null", `bs=${MiB}`, `skip=${skip}`, `count=${count}`],
        {
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
          ...(platform === "linux" ? { forceKillAfter: "2 seconds" } : {}),
        },
      );

    if (platform === "darwin") {
      const totalMemory = yield* HostProcess.TotalMemoryBytes;
      yield* spawner.value.spawn(readCommand(0, Math.floor(totalMemory() / 2 / MiB)));
      return;
    }

    // Node accounts for the process's cgroup limit. Leave room for the WAL and other allocations.
    const available = yield* HostProcess.AvailableMemoryBytes;
    const count = Math.min(
      Math.ceil(db.bytes / (4 * MiB)),
      Math.floor(migrationPrefetchBytes(available()) / (4 * MiB)),
    );
    if (count < 1) return;
    // exitCode scopes each child to its read so a failure stops the other readers before migrations run.
    const read = Effect.fn("Migrations.readRange")(function* (skip: number) {
      const code = yield* spawner.value.exitCode(readCommand(skip, count));
      if (code !== 0) return yield* Effect.fail(code);
    });
    return Effect.forEach([0, count, 2 * count, 3 * count], read, {
      concurrency: "unbounded",
      discard: true,
    }).pipe(Effect.ignore);
  },
  Effect.catch(() => Effect.undefined),
);

const loaderThrough = (lastId: number): Migrator.Loader<never> =>
  Effect.succeed(
    migrationEntries.flatMap(([id, name, load]) =>
      id <= lastId ? [[id, name, Effect.promise(load)] as const] : [],
    ),
  );

export const BUILD_MIGRATION_HEAD = Math.max(...migrationManifest.map(([id]) => id));
const manifestNames = new Map<number, string>(migrationManifest);
type MigrationRow = { readonly id: number; readonly name: string };

export function checkMigrationHistory(recorded: ReadonlyArray<MigrationRow>) {
  const unknown = recorded.findLast(({ id }) => !manifestNames.has(id));
  if (unknown) {
    return {
      reason: `This Supaterm build does not support database migration ${unknown.id}_${unknown.name}. Its latest migration is ${BUILD_MIGRATION_HEAD}. Start the build that wrote the database or update to a release that includes this migration.`,
    };
  }
  const latest = recorded.at(-1)?.id ?? 0;
  const names = new Map(recorded.map(({ id, name }) => [id, name]));
  for (const [id, name] of migrationManifest) {
    if (id > latest) break;
    const actual = names.get(id);
    if (actual !== name) {
      return {
        reason: `This database's migration history would skip ${id}_${name} (recorded: ${actual ?? "nothing"}). Start the build that wrote it, or report this migration history so an upgrade path can be added.`,
      };
    }
  }
  return { latest };
}

/**
 * Callers check the tag of Effect's error, so this extends it. The message says which build to
 * start, so the CLI prints it without a stack trace.
 */
class UnsupportedMigrationHistoryError extends Migrator.MigrationError {
  override get [CliError.userMessage]() {
    return this.message;
  }
}

export const checkMigrations = Effect.fn("checkMigrations")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* sql`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'effect_sql_migrations'
  `;
  if (tables.length === 0) return { latest: 0 };
  const recorded = yield* sql<MigrationRow>`
    SELECT migration_id AS id, name FROM effect_sql_migrations ORDER BY migration_id
  `;
  const result = checkMigrationHistory(recorded);
  if (result.reason !== undefined) {
    return yield* new UnsupportedMigrationHistoryError({
      kind: "BadState",
      message: result.reason,
    });
  }
  return result;
});

export const isDatabaseBusy = (cause: unknown) =>
  SqlError.isSqlError(cause) && cause.reason._tag === "LockTimeoutError";

export const checkDatabaseFile = Effect.fn("checkDatabaseFile")(function* (
  filename: string,
  options?: {
    readonly writerWorker?: boolean;
    readonly sqliteClientLayer?: typeof NodeSqliteClient.layer;
  },
) {
  const clientLayer = options?.sqliteClientLayer ?? NodeSqliteClient.layer;
  yield* checkMigrations().pipe(
    Effect.provide(
      clientLayer({
        ...(options?.writerWorker === undefined ? {} : { writerWorker: options.writerWorker }),
        filename,
        readonly: true,
      }),
    ),
  );
});

const run = Migrator.make({});

/**
 * Creates the migrations tracking table (effect_sql_migrations) if it doesn't exist,
 * then runs any migrations with ID greater than the latest recorded migration.
 *
 * Returns array of [id, name] tuples for migrations that were run.
 */
export const runMigrations = Effect.fn("runMigrations")(function* ({
  toMigrationInclusive,
}: { readonly toMigrationInclusive?: number } = {}) {
  const { latest: latestRecordedId } = yield* checkMigrations();
  const progress = yield* Effect.serviceOption(DatabaseMigrationProgress.DatabaseMigrationProgress);
  // The desktop waits past its readiness budget until the finished line follows this one.
  if (latestRecordedId < (toMigrationInclusive ?? BUILD_MIGRATION_HEAD)) {
    yield* Effect.log(DATABASE_MIGRATIONS_STARTED_MESSAGE);
  }
  const pending = migrationEntries.filter(
    ([id]) =>
      id > latestRecordedId && (toMigrationInclusive === undefined || id <= toMigrationInclusive),
  );
  // One transaction per migration: an index build on a large database can take minutes, and a
  // restart then resumes after the last finished migration instead of rolling all of them back.
  const executedMigrations: Array<readonly [id: number, name: string]> = [];
  yield* Effect.gen(function* () {
    const prefetch =
      latestRecordedId > 0 &&
      pending.some(([id]) => id === 139 || id === 149 || id === 153 || id === 187)
        ? yield* migrationPrefetch()
        : undefined;
    for (const [index, [id, name]] of pending.entries()) {
      const step = {
        current: index + 1,
        total: pending.length,
        ...(LONG_MIGRATION_IDS.has(id) || (index === 0 && prefetch) ? { long: true } : {}),
      };
      if (Option.isSome(progress)) {
        yield* Ref.set(progress.value.current, step);
      }
      if (latestRecordedId > 0) {
        yield* Effect.log(formatDatabaseMigrationProgress(step)).pipe(
          Effect.annotateLogs({
            migration: `${id}_${name}`,
            progress: `${index + 1} of ${pending.length}`,
          }),
        );
      }
      if (index === 0 && prefetch) yield* prefetch;
      executedMigrations.push(...(yield* run({ loader: loaderThrough(id) })));
    }
  }).pipe(
    Effect.scoped,
    Effect.ensuring(Option.isSome(progress) ? Ref.set(progress.value.current, null) : Effect.void),
  );
  const migrations = executedMigrations.map(([id, name]) => `${id}_${name}`);
  yield* migrations.length === 0
    ? Effect.logDebug("Database schema is current")
    : Effect.log(DATABASE_MIGRATIONS_FINISHED_MESSAGE).pipe(Effect.annotateLogs({ migrations }));
  return executedMigrations;
});
