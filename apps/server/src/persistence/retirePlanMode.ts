import {
  DATABASE_MIGRATIONS_FINISHED_MESSAGE,
  DATABASE_MIGRATIONS_STARTED_MESSAGE,
} from "@supaterm/shared/databaseMigrationLog";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { readableSearchText } from "../orchestration-v2/messageSearchIndex.ts";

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
      const messageId = `message:proposed-plan:${row.turn_item_id}`;
      yield* sql`
        INSERT INTO orchestration_v2_projection_messages (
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
      `;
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
});

/** Each proposed plan stays in its thread as an assistant message; plan rows and events no build decodes go. */
export const retireProposedPlans = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* keepProposedPlansAsMessages;
  yield* sql`DELETE FROM orchestration_v2_projection_turn_items WHERE type = 'proposed_plan'`;
  yield* sql`DELETE FROM orchestration_v2_projection_plans WHERE kind = 'proposed_plan'`;
  yield* sql`
    DELETE FROM orchestration_events
    WHERE application_event_version = 2
      AND aggregate_kind = 'thread'
      AND event_type IN ('plan.updated', 'turn-item.updated')
      AND instr(payload_json, 'proposed_plan') > 0
      AND json_valid(payload_json)
      AND json_extract(
        payload_json,
        CASE event_type WHEN 'plan.updated' THEN '$.kind' ELSE '$.type' END
      ) = 'proposed_plan'
  `;
});

/** Plan mode is gone. Runs once per database. */
export const retirePlanMode = Effect.fn("retirePlanMode")(function* () {
  const sql = yield* SqlClient.SqlClient;
  if (!(yield* planModeRetirementPending)) return;
  // The desktop extends its readiness wait only between the migration start and finish lines.
  const announced = (yield* sql`SELECT 1 FROM orchestration_events LIMIT 1`).length > 0;
  if (announced) {
    yield* Effect.log(DATABASE_MIGRATIONS_STARTED_MESSAGE);
    yield* Effect.log("Retiring plan mode; this runs once");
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
