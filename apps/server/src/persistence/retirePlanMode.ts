import {
  DATABASE_MIGRATIONS_FINISHED_MESSAGE,
  DATABASE_MIGRATIONS_STARTED_MESSAGE,
} from "@supaterm/shared/databaseMigrationLog";
import * as Effect from "effect/Effect";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";

import { readableSearchText } from "../orchestration-v2/messageSearchIndex.ts";
import { ORCHESTRATION_V2_PROJECTION_SCHEMA_VERSION } from "../orchestration-v2/ProjectionStore.ts";
import { EVENT_LOG_PRUNED_THROUGH } from "./OrchestrationEventStore.ts";

const PAGE_SIZE = 200;

const interactionModeColumn = Effect.fnUntraced(function* (table: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly dflt_value: string | null }>`
    SELECT dflt_value FROM pragma_table_info(${table}) WHERE name = 'interaction_mode'
  `;
  return rows[0];
});

/** The thread column is rebuilt last, in the same transaction, so it marks a database not yet retired. */
export const planModeRetirementPending = interactionModeColumn(
  "orchestration_v2_projection_threads",
).pipe(Effect.map((column) => column?.dflt_value == null));

// Older builds, which a downgrade can start on this database, still write and read the column.
const keepInteractionModeForOlderBuilds = Effect.fnUntraced(function* (table: string) {
  const sql = yield* SqlClient.SqlClient;
  const column = yield* interactionModeColumn(table);
  if (column?.dflt_value != null) return;
  if (column !== undefined) yield* sql.unsafe(`ALTER TABLE ${table} DROP COLUMN interaction_mode`);
  yield* sql.unsafe(
    `ALTER TABLE ${table} ADD COLUMN interaction_mode TEXT NOT NULL DEFAULT 'default'`,
  );
});

const keepProposedPlansAsMessages = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const threadIds = new Set<string>();
  let afterRowid = 0;
  while (true) {
    const rows = yield* sql<{
      readonly rowid: number;
      readonly turn_item_id: string;
      readonly thread_id: string;
      readonly run_id: string | null;
      readonly node_id: string | null;
      readonly created_at: string;
      readonly updated_at: string;
      readonly markdown: string;
    }>`
      SELECT rowid, turn_item_id, thread_id, run_id, node_id, updated_at,
        COALESCE(json_extract(payload_json, '$.startedAt'), updated_at) AS created_at,
        json_extract(payload_json, '$.markdown') AS markdown
      FROM orchestration_v2_projection_turn_items
      WHERE rowid > ${afterRowid}
        AND type = 'proposed_plan'
        AND json_valid(payload_json)
        AND json_type(payload_json, '$.markdown') = 'text'
      ORDER BY rowid
      LIMIT ${PAGE_SIZE}
    `;
    for (const row of rows) {
      threadIds.add(row.thread_id);
      // Older clients cited a plan by its item id.
      const messageId = row.turn_item_id;
      const saved = yield* sql`
        INSERT INTO orchestration_v2_projection_messages AS message (
          message_id, thread_id, run_id, node_id, role, streaming, created_at, updated_at,
          payload_json, search_text
        ) VALUES (
          ${messageId}, ${row.thread_id}, ${row.run_id}, ${row.node_id}, 'assistant', 0,
          ${row.created_at}, ${row.updated_at},
          json_object(
            'createdBy', 'agent',
            'creationSource', 'provider',
            'id', ${messageId},
            'threadId', ${row.thread_id},
            'runId', ${row.run_id},
            'nodeId', ${row.node_id},
            'role', 'assistant',
            'text', ${row.markdown},
            'attachments', json('[]'),
            'streaming', json('false'),
            'createdAt', ${row.created_at},
            'updatedAt', ${row.updated_at}
          ),
          ${readableSearchText(row.markdown)}
        )
        ON CONFLICT(message_id) DO UPDATE SET
          payload_json = json_set(message.payload_json, '$.text', ${row.markdown}, '$.updatedAt', excluded.updated_at),
          search_text = excluded.search_text,
          updated_at = excluded.updated_at
        WHERE message.thread_id = excluded.thread_id
          AND message.run_id IS excluded.run_id
          AND message.node_id IS excluded.node_id
          AND message.role = 'assistant'
          AND message.streaming = 0
          AND json_extract(message.payload_json, '$.createdBy') = 'agent'
          AND json_extract(message.payload_json, '$.creationSource') = 'provider'
          AND NOT EXISTS (
            SELECT 1 FROM orchestration_v2_projection_turn_items
            WHERE thread_id = message.thread_id
              AND type IN ('user_message', 'assistant_message') AND json_valid(payload_json)
              AND json_extract(payload_json, '$.messageId') = message.message_id
          )
        RETURNING message_id
      `;
      if (saved.length === 0) {
        return yield* new Migrator.MigrationError({
          kind: "BadState",
          message: `Cannot convert proposed plan ${messageId} because its ID belongs to another message.`,
        });
      }
      yield* sql`
        UPDATE orchestration_v2_projection_turn_items
        SET type = 'assistant_message',
          payload_json = json_set(
            json_remove(payload_json, '$.planId', '$.markdown'),
            '$.type', 'assistant_message',
            '$.messageId', ${messageId},
            '$.text', ${row.markdown},
            '$.streaming', json('false')
          )
        WHERE rowid = ${row.rowid}
      `;
    }
    if (rows.length < PAGE_SIZE) break;
    afterRowid = rows.at(-1)!.rowid;
  }
  return threadIds;
});

/**
 * A client resumes a thread from its cursor, which would never deliver the converted items. A new
 * head behind the replay boundary sends each converted thread's clients a fresh snapshot instead.
 */
const resyncThreads = Effect.fnUntraced(function* (threadIds: ReadonlySet<string>) {
  if (threadIds.size === 0) return;
  const sql = yield* SqlClient.SqlClient;
  for (const threadId of threadIds) {
    yield* sql`
      INSERT INTO orchestration_events (
        event_id, aggregate_kind, stream_id, stream_version, event_type, occurred_at, actor_kind,
        payload_json, metadata_json, application_event_version
      )
      SELECT
        'event:retire-plan-mode:' || lower(hex(randomblob(16))), 'thread', thread.thread_id,
        COALESCE((
          SELECT MAX(stream_version) + 1 FROM orchestration_events
          WHERE aggregate_kind = 'thread' AND stream_id = thread.thread_id
        ), 0),
        'thread.interaction-mode-updated', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'server',
        thread.payload_json, '{}', 2
      FROM orchestration_v2_projection_threads AS thread
      WHERE thread.thread_id = ${threadId}
    `;
  }
  yield* sql`
    INSERT INTO orchestration_v2_projection_metadata (
      projection_name, schema_version, last_sequence, updated_at
    )
    VALUES (
      ${EVENT_LOG_PRUNED_THROUGH}, ${ORCHESTRATION_V2_PROJECTION_SCHEMA_VERSION},
      (SELECT MAX(sequence) FROM orchestration_events), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    )
    ON CONFLICT(projection_name) DO UPDATE SET
      last_sequence = MAX(last_sequence, excluded.last_sequence),
      updated_at = excluded.updated_at
  `;
});

const isProposedPlanEvent = (sql: SqlClient.SqlClient) => sql`
  application_event_version = 2
    AND aggregate_kind = 'thread'
    AND event_type IN ('plan.updated', 'turn-item.updated')
    AND instr(payload_json, 'proposed_plan') > 0
    AND json_valid(payload_json)
    AND json_extract(
      payload_json,
      CASE event_type WHEN 'plan.updated' THEN '$.kind' ELSE '$.type' END
    ) = 'proposed_plan'
`;

/**
 * Each proposed plan stays in its thread as an assistant message. Stored events are rewritten,
 * not deleted, so stream heads and replay cursors stay put; a plan update becomes the retired
 * no-op thread event.
 */
export const retireProposedPlans = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const convertedThreadIds = yield* keepProposedPlansAsMessages;
  yield* sql`DELETE FROM orchestration_v2_projection_turn_items WHERE type = 'proposed_plan'`;
  yield* sql`DELETE FROM orchestration_v2_projection_plans WHERE kind = 'proposed_plan'`;
  yield* sql`
    UPDATE orchestration_events
    SET payload_json = json_set(
      json_remove(payload_json, '$.planId', '$.markdown'),
      '$.type', 'assistant_message',
      '$.messageId', json_extract(payload_json, '$.id'),
      '$.text', COALESCE(json_extract(payload_json, '$.markdown'), ''),
      '$.streaming', json('false')
    )
    WHERE event_type = 'turn-item.updated' AND ${isProposedPlanEvent(sql)}
  `;
  yield* sql`
    UPDATE orchestration_events
    SET event_type = 'thread.interaction-mode-updated',
      payload_json = (
        SELECT thread.payload_json FROM orchestration_v2_projection_threads AS thread
        WHERE thread.thread_id = orchestration_events.stream_id
      )
    WHERE event_type = 'plan.updated'
      AND ${isProposedPlanEvent(sql)}
      AND stream_id IN (SELECT thread_id FROM orchestration_v2_projection_threads)
  `;
  yield* sql`DELETE FROM orchestration_events WHERE ${isProposedPlanEvent(sql)}`;
  yield* resyncThreads(convertedThreadIds);
});

/** Plan mode is gone. Also reruns when a downgraded build stored proposed plans again. */
export const retirePlanMode = Effect.fn("retirePlanMode")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const pending = yield* planModeRetirementPending;
  if (
    !pending &&
    (yield* sql`SELECT 1 FROM orchestration_v2_projection_plans WHERE kind = 'proposed_plan' LIMIT 1`)
      .length === 0
  ) {
    return;
  }
  // The desktop extends its readiness wait only between the migration start and finish lines.
  const announced = (yield* sql`SELECT 1 FROM orchestration_events LIMIT 1`).length > 0;
  if (announced) {
    yield* Effect.log(DATABASE_MIGRATIONS_STARTED_MESSAGE);
    yield* Effect.log("Retiring plan mode");
  }
  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* retireProposedPlans;
      yield* keepInteractionModeForOlderBuilds("scheduled_tasks");
      yield* keepInteractionModeForOlderBuilds("orchestration_v2_projection_threads");
    }),
  );
  if (announced) yield* Effect.log(DATABASE_MIGRATIONS_FINISHED_MESSAGE);
});
