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

/**
 * Add a schema change as a new entry with the next id. Never edit, renumber, or
 * remove a shipped entry: the migrator skips every id up to the highest one a
 * database recorded.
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
] as const;

export const migrationManifest = migrationEntries.map(([id, name]) => [id, name] as const);

// Each of these scans or rewrites every turn item, event, or message. Startup screens warn
// before these, so tag new ones.
const LONG_MIGRATION_IDS: ReadonlySet<number> = new Set([
  2, 3, 10, 11, 14, 15, 17, 20, 21, 23, 26, 45, 47, 48,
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
 * Additive schema that older builds tolerate. It stays out of the migration
 * ledger because earlier releases refuse to open a database that recorded a
 * migration they do not know.
 */
export const ensureUnrecordedSchema = Effect.fn("ensureUnrecordedSchema")(function* () {
  const sql = yield* SqlClient.SqlClient;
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
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_threads_limit_recovery_idx
    ON orchestration_v2_projection_threads(
      json_extract(payload_json, '$.limitRecovery.resetAt'),
      json_extract(payload_json, '$.snoozedUntil')
    )
    WHERE deleted_at IS NULL
      AND CASE WHEN json_valid(payload_json)
        THEN json_extract(payload_json, '$.limitRecovery.autoResume') END = 1
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_effect_outbox_claim_order_idx
    ON orchestration_v2_effect_outbox(status, available_at, created_at, effect_id)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_threads_pending_handoff_idx
    ON orchestration_v2_projection_threads(updated_at, thread_id)
    WHERE deleted_at IS NULL AND archived_at IS NULL
      AND (CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.handoff.state') END)
        IN ('pending', 'departing')
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_threads_worktree_lookup_idx
    ON orchestration_v2_projection_threads(
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.worktreePath') END,
      project_id,
      thread_id,
      archived_at
    )
    WHERE deleted_at IS NULL
      AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.worktreePath') END IS NOT NULL
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_threads_issues_idx
    ON orchestration_v2_projection_threads(updated_at DESC, thread_id ASC)
    WHERE deleted_at IS NULL
      AND (CASE WHEN json_valid(payload_json) THEN json_type(payload_json, '$.issues[0]') END) IS NOT NULL
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_context_transfers_subagent_result_idx
    ON orchestration_v2_projection_context_transfers(source_thread_id, target_thread_id)
    WHERE type = 'subagent_result'
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_effect_outbox_prune_settled_idx
    ON orchestration_v2_effect_outbox(status, completed_at)
    WHERE status IN ('succeeded', 'cancelled')
  `;
  const scheduledTaskColumns = sql<{ readonly name: string }>`
    SELECT name FROM pragma_table_info('scheduled_tasks')
  `.pipe(Effect.map((rows) => new Set(rows.map((row) => row.name))));
  // Another process opening the same database can add the column between the check and the ALTER.
  const addScheduledTaskColumn = Effect.fn("ensureUnrecordedSchema.addScheduledTaskColumn")(
    function* (name: string, alter: Effect.Effect<unknown, SqlError.SqlError>) {
      if ((yield* scheduledTaskColumns).has(name)) return;
      yield* alter.pipe(
        Effect.catch((error) =>
          scheduledTaskColumns.pipe(
            Effect.flatMap((columns) => (columns.has(name) ? Effect.void : Effect.fail(error))),
          ),
        ),
      );
    },
  );
  yield* addScheduledTaskColumn(
    "send_mode",
    sql`ALTER TABLE scheduled_tasks ADD COLUMN send_mode TEXT NOT NULL DEFAULT 'queue'`,
  );
  yield* addScheduledTaskColumn(
    "last_run_queued",
    sql`ALTER TABLE scheduled_tasks ADD COLUMN last_run_queued INTEGER NOT NULL DEFAULT 0`,
  );
  const indexes = new Set(
    (yield* sql<{ readonly name: string }>`
      SELECT name FROM sqlite_master WHERE type = 'index'
    `).map((row) => row.name),
  );
  const tracksInlineWorkOutput =
    (yield* sql`
      SELECT 1 FROM pragma_table_info('orchestration_v2_projection_turn_items')
      WHERE name = 'inline_work_output'
    `).length > 0;
  const indexesTurnItems =
    tracksInlineWorkOutput &&
    (!indexes.has("orchestration_v2_projection_turn_items_window_ordinal_idx") ||
      !indexes.has("orchestration_v2_projection_turn_items_fold_run_idx")) &&
    (yield* sql`SELECT 1 FROM orchestration_v2_projection_turn_items LIMIT 1`).length > 0;
  const indexesEvents =
    !indexes.has("idx_orchestration_events_sequence_aggregate") &&
    (yield* sql`SELECT 1 FROM orchestration_events LIMIT 1`).length > 0;
  // These builds read every row once. The desktop extends its readiness wait only between the
  // migration start and finish lines, so a large history must not build silently.
  const reportsIndexing = indexesTurnItems || indexesEvents;
  if (reportsIndexing) yield* Effect.log(DATABASE_MIGRATIONS_STARTED_MESSAGE);
  if (tracksInlineWorkOutput) {
    if (indexesTurnItems) {
      yield* Effect.log("Indexing thread history for faster thread opens; this runs once");
    }
    // A thread open scans its window by ordinal and plans folds from every item of its runs. The
    // inline flag is never negative: the predicate keeps every row, and only a read that names it
    // can use these indexes. ProjectionStore must spell the predicates and expressions the same way.
    yield* sql`
      CREATE INDEX IF NOT EXISTS orchestration_v2_projection_turn_items_window_ordinal_idx
      ON orchestration_v2_projection_turn_items(
        thread_id, ordinal, turn_item_id, run_id, type, status, node_id, inline_work_output
      )
      WHERE inline_work_output >= 0
    `;
    yield* sql`
      CREATE INDEX IF NOT EXISTS orchestration_v2_projection_turn_items_fold_run_idx
      ON orchestration_v2_projection_turn_items(
        run_id, ordinal, turn_item_id, thread_id, type, status, node_id, parent_item_id,
        inline_work_output,
        CASE WHEN type = 'dynamic_tool' AND json_valid(payload_json) THEN json_extract(payload_json, '$.toolName') END,
        CASE WHEN type = 'command_execution' AND json_valid(payload_json) THEN json_extract(payload_json, '$.input') = 'Preparing workspace' END
      )
      WHERE inline_work_output >= 0
    `;
  }
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_nodes_root_idx
    ON orchestration_v2_projection_nodes(node_id, root_node_id)
    WHERE root_node_id IS NOT NULL
  `;
  // Shell resume groups a sequence range by aggregate. Covering it, without a predicate on
  // the columns stored after the payload, keeps both the query and the first build off
  // payload overflow pages. The first build still reads every event once.
  if (indexesEvents) {
    yield* Effect.log("Indexing orchestration events for shell resume; this runs once");
  }
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_orchestration_events_sequence_aggregate
    ON orchestration_events(sequence, aggregate_kind, stream_id)
  `;
  if (reportsIndexing) yield* Effect.log(DATABASE_MIGRATIONS_FINISHED_MESSAGE);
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
