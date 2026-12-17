import * as NodeSqliteClient from "@supaterm/shared/nodeSqliteClient";
import * as SqlError from "effect/sql/SqlError";
import * as Migrator from "effect/sql/Migrator";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as DatabaseMigrationProgress from "./DatabaseMigrationProgress.ts";
import {
  DATABASE_MIGRATIONS_FINISHED_MESSAGE,
  DATABASE_MIGRATIONS_STARTED_MESSAGE,
  formatDatabaseMigrationProgress,
} from "@supaterm/shared/databaseMigrationLog";

import Migration0001 from "./Migrations/001_Baseline.ts";
import Migration0002 from "./Migrations/002_ThreadMessageSearch.ts";
import Migration0003 from "./Migrations/003_ActiveTurnItemIndexes.ts";
import Migration0004 from "./Migrations/004_ExcludeAttachmentPlaceholdersFromSearch.ts";
import Migration0005 from "./Migrations/005_SubagentDeliveryState.ts";
import Migration0006 from "./Migrations/006_ProjectionProjectsPinArchive.ts";
import Migration0007 from "./Migrations/007_DropOrchestrationEventCorrelationIndex.ts";
import Migration0008 from "./Migrations/008_DelegatedRecoveryIndexes.ts";
import Migration0009 from "./Migrations/009_ScheduledTaskThreadMode.ts";
import Migration0010 from "./Migrations/010_ProjectionMessageSearchText.ts";
import Migration0011 from "./Migrations/011_TurnItemConversationIndex.ts";
import Migration0012 from "./Migrations/012_CommandReadIndexes.ts";
import Migration0013 from "./Migrations/013_LastExecutedRunIndex.ts";
import Migration0014 from "./Migrations/014_TurnItemCounts.ts";
import Migration0015 from "./Migrations/015_QueuedTurnInputIndex.ts";
import Migration0016 from "./Migrations/016_ProjectionProjectsCustomTitle.ts";
import Migration0017 from "./Migrations/017_TurnItemTypeStatusIndex.ts";
import Migration0018 from "./Migrations/018_ShellThreadReadIndexes.ts";
import Migration0019 from "./Migrations/019_ProviderTurnAttemptIndex.ts";
import Migration0020 from "./Migrations/020_TurnItemMessageOrdinalIndex.ts";
import Migration0021 from "./Migrations/021_TurnItemInlineWorkOutput.ts";
import Migration0022 from "./Migrations/022_RepairStaleTitleRegeneration.ts";
import Migration0023 from "./Migrations/023_PeerLinks.ts";
import Migration0024 from "./Migrations/024_PeerLinkCutoff.ts";
import Migration0025 from "./Migrations/025_ActiveShellIndexIndexes.ts";
import Migration0026 from "./Migrations/026_BackgroundRecoveryIndexes.ts";
import Migration0027 from "./Migrations/027_TurnStartReadIndexes.ts";
import Migration0028 from "./Migrations/028_DelegatedTaskReadIndexes.ts";
import Migration0029 from "./Migrations/029_ThreadItemCounts.ts";
import Migration0030 from "./Migrations/030_WorktreePathKeyIndex.ts";
import Migration0031 from "./Migrations/031_DeferredSlashCommandIndex.ts";
import Migration0032 from "./Migrations/032_SupersededRunAttemptIndex.ts";
import Migration0033 from "./Migrations/033_ProjectionProjectsTrackedFolders.ts";
import Migration0034 from "./Migrations/034_TaskFolders.ts";
import Migration0035 from "./Migrations/035_IssueTrackers.ts";
import Migration0036 from "./Migrations/036_RemoteTaskIndexJsonGuard.ts";
import Migration0037 from "./Migrations/037_LayoutCommandApprovals.ts";
import Migration0038 from "./Migrations/038_LinkedEnvironmentState.ts";
import Migration0039 from "./Migrations/039_PullRequestThreadIndex.ts";
import Migration0040 from "./Migrations/040_ScheduledTaskPendingOutcome.ts";
import Migration0041 from "./Migrations/041_ForkHistoryMembership.ts";
import Migration0042 from "./Migrations/042_ScheduledRunPromptIndex.ts";
import Migration0043 from "./Migrations/043_RunRestartContinuationIndex.ts";
import Migration0044 from "./Migrations/044_PendingDoneScripts.ts";
import Migration0045 from "./Migrations/045_CleanMessageSearchIndex.ts";
import Migration0046 from "./Migrations/046_DropCommandReceiptSequenceIndex.ts";
import Migration0047 from "./Migrations/047_StripStoredToolOutputImageBytes.ts";
import Migration0048 from "./Migrations/048_RefreshLinkLabelSearchText.ts";
import Migration0049 from "./Migrations/049_ScheduledTaskGateScript.ts";
import Migration0050 from "./Migrations/050_DropUnusedNodeAndTurnItemIndexes.ts";
import Migration0137 from "./Migrations/137_EffectClaimIndex.ts";
import Migration0138 from "./Migrations/138_ActiveShellIndexDelegatedFrom.ts";
import Migration0139 from "./Migrations/139_TurnItemFoldPlanningIndexes.ts";
import Migration0140 from "./Migrations/140_LimitRecoveryWakeIndex.ts";
import Migration0141 from "./Migrations/141_PendingHandoffIndex.ts";
import Migration0142 from "./Migrations/142_ThreadWorktreeLookupIndex.ts";
import Migration0143 from "./Migrations/143_IssueThreadIndex.ts";
import Migration0144 from "./Migrations/144_ScheduledTaskSendMode.ts";
import Migration0145 from "./Migrations/145_SubagentResultTransferIndex.ts";
import Migration0146 from "./Migrations/146_EffectOutboxPruneIndex.ts";
import Migration0147 from "./Migrations/147_WorkflowStepThreadIndex.ts";
import Migration0148 from "./Migrations/148_HomeWidgets.ts";
import Migration0149 from "./Migrations/149_HomeWidgetInlineWorkOutput.ts";

/**
 * Entries from 137 on carry upstream's id and name, and upstream skips keep an
 * empty entry. Fork-only schema goes in ensureUnrecordedSchema. Never
 * edit, renumber, or remove a shipped entry: the migrator skips every id up to
 * the highest one a database recorded.
 */
const migrationEntries = [
  [1, "Baseline", Migration0001],
  [2, "ThreadMessageSearch", Migration0002],
  [3, "ActiveTurnItemIndexes", Migration0003],
  [4, "ExcludeAttachmentPlaceholdersFromSearch", Migration0004],
  [5, "SubagentDeliveryState", Migration0005],
  [6, "ProjectionProjectsPinArchive", Migration0006],
  [7, "DropOrchestrationEventCorrelationIndex", Migration0007],
  [8, "DelegatedRecoveryIndexes", Migration0008],
  [9, "ScheduledTaskThreadMode", Migration0009],
  [10, "ProjectionMessageSearchText", Migration0010],
  [11, "TurnItemConversationIndex", Migration0011],
  [12, "CommandReadIndexes", Migration0012],
  [13, "LastExecutedRunIndex", Migration0013],
  [14, "TurnItemCounts", Migration0014],
  [15, "QueuedTurnInputIndex", Migration0015],
  [16, "ProjectionProjectsCustomTitle", Migration0016],
  [17, "TurnItemTypeStatusIndex", Migration0017],
  [18, "ShellThreadReadIndexes", Migration0018],
  [19, "ProviderTurnAttemptIndex", Migration0019],
  [20, "TurnItemMessageOrdinalIndex", Migration0020],
  [21, "TurnItemInlineWorkOutput", Migration0021],
  [22, "RepairStaleTitleRegeneration", Migration0022],
  [23, "PeerLinks", Migration0023],
  [24, "PeerLinkCutoff", Migration0024],
  [25, "ActiveShellIndexIndexes", Migration0025],
  [26, "BackgroundRecoveryIndexes", Migration0026],
  [27, "TurnStartReadIndexes", Migration0027],
  [28, "DelegatedTaskReadIndexes", Migration0028],
  [29, "ThreadItemCounts", Migration0029],
  [30, "WorktreePathKeyIndex", Migration0030],
  [31, "DeferredSlashCommandIndex", Migration0031],
  [32, "SupersededRunAttemptIndex", Migration0032],
  [33, "ProjectionProjectsTrackedFolders", Migration0033],
  [34, "TaskFolders", Migration0034],
  [35, "IssueTrackers", Migration0035],
  [36, "RemoteTaskIndexJsonGuard", Migration0036],
  [37, "LayoutCommandApprovals", Migration0037],
  [38, "LinkedEnvironmentState", Migration0038],
  [39, "PullRequestThreadIndex", Migration0039],
  [40, "ScheduledTaskPendingOutcome", Migration0040],
  [41, "ForkHistoryMembership", Migration0041],
  [42, "ScheduledRunPromptIndex", Migration0042],
  [43, "RunRestartContinuationIndex", Migration0043],
  [44, "PendingDoneScripts", Migration0044],
  [45, "CleanMessageSearchIndex", Migration0045],
  [46, "DropCommandReceiptSequenceIndex", Migration0046],
  [47, "StripStoredToolOutputImageBytes", Migration0047],
  [48, "RefreshLinkLabelSearchText", Migration0048],
  [49, "ScheduledTaskGateScript", Migration0049],
  [50, "DropUnusedNodeAndTurnItemIndexes", Migration0050],
  [137, "EffectClaimIndex", Migration0137],
  [138, "ActiveShellIndexDelegatedFrom", Migration0138],
  [139, "TurnItemFoldPlanningIndexes", Migration0139],
  [140, "LimitRecoveryWakeIndex", Migration0140],
  [141, "PendingHandoffIndex", Migration0141],
  [142, "ThreadWorktreeLookupIndex", Migration0142],
  [143, "IssueThreadIndex", Migration0143],
  [144, "ScheduledTaskSendMode", Migration0144],
  [145, "SubagentResultTransferIndex", Migration0145],
  [146, "EffectOutboxPruneIndex", Migration0146],
  [147, "WorkflowStepThreadIndex", Migration0147],
  [148, "HomeWidgets", Migration0148],
  [149, "HomeWidgetInlineWorkOutput", Migration0149],
] as const;

export const migrationManifest = migrationEntries.map(([id, name]) => [id, name] as const);

// Each of these scans or rewrites every turn item, event, or message. Startup screens warn
// before these, so tag new ones.
const LONG_MIGRATION_IDS: ReadonlySet<number> = new Set([
  2, 3, 10, 11, 14, 15, 17, 20, 21, 23, 26, 45, 47, 48, 139,
]);

const loaderThrough = (lastId: number) =>
  Migrator.fromRecord(
    Object.fromEntries(
      migrationEntries.flatMap(([id, name, migration]) =>
        id <= lastId ? [[`${id}_${name}`, migration] as const] : [],
      ),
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
    return yield* new Migrator.MigrationError({ kind: "BadState", message: result.reason });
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

/**
 * Fork-only schema, kept out of the ledger so migration ids stay aligned with
 * upstream. Every statement must be safe to rerun on each startup.
 */
export const ensureUnrecordedSchema = Effect.fn("ensureUnrecordedSchema")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS home_widgets (
      widget_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      elements_json TEXT NOT NULL,
      thread_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_provider_turns_codex_native_id_idx
    ON orchestration_v2_projection_provider_turns (
      json_extract(payload_json, '$.nativeTurnRef.nativeId')
    )
    WHERE json_extract(payload_json, '$.nativeTurnRef.driver') = 'codex'
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_turn_items_failed_error_idx
    ON orchestration_v2_projection_turn_items(
      thread_id, run_id, node_id, updated_at DESC, ordinal DESC, turn_item_id DESC
    )
    WHERE type = 'error' AND status = 'failed'
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_turn_items_run_interrupt_idx
    ON orchestration_v2_projection_turn_items(thread_id, run_id)
    WHERE type = 'run_interrupt_request'
  `;
  const indexesEvents =
    (yield* sql`
      SELECT 1 FROM sqlite_master
      WHERE type = 'index' AND name = 'idx_orchestration_events_sequence_aggregate'
    `).length === 0 && (yield* sql`SELECT 1 FROM orchestration_events LIMIT 1`).length > 0;
  // The first build reads every event once. The desktop extends its readiness wait only between
  // the migration start and finish lines, so a large history must not build silently.
  if (indexesEvents) {
    yield* Effect.log(DATABASE_MIGRATIONS_STARTED_MESSAGE);
    yield* Effect.log("Indexing orchestration events for shell resume; this runs once");
  }
  // Shell resume groups a sequence range by aggregate. Covering it, without a predicate on
  // the columns stored after the payload, keeps both the query and the first build off
  // payload overflow pages.
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_orchestration_events_sequence_aggregate
    ON orchestration_events(sequence, aggregate_kind, stream_id)
  `;
  if (indexesEvents) yield* Effect.log(DATABASE_MIGRATIONS_FINISHED_MESSAGE);
});

const run = Migrator.make({});

/**
 * Run all pending migrations, then create the schema kept out of the ledger.
 *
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
    for (const [index, [id, name]] of pending.entries()) {
      const step = {
        current: index + 1,
        total: pending.length,
        ...(LONG_MIGRATION_IDS.has(id) ? { long: true } : {}),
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
      executedMigrations.push(...(yield* run({ loader: loaderThrough(id) })));
    }
  }).pipe(
    Effect.ensuring(Option.isSome(progress) ? Ref.set(progress.value.current, null) : Effect.void),
  );
  const migrations = executedMigrations.map(([id, name]) => `${id}_${name}`);
  yield* migrations.length === 0
    ? Effect.logDebug("Database schema is current")
    : Effect.log(DATABASE_MIGRATIONS_FINISHED_MESSAGE).pipe(Effect.annotateLogs({ migrations }));
  yield* ensureUnrecordedSchema();
  return executedMigrations;
});
