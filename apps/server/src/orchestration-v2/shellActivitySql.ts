import { IDLE_COMPACTION_TEXT } from "@supaterm/contracts/orchestrationV2";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

export function shellActivitySql(sql: SqlClient.SqlClient) {
  const trimWhitespace = sql`char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195,
      8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279)`;
  // A message's text trimmed of JavaScript trim whitespace.
  const trimmedMessageText = (alias: string) =>
    sql`trim(json_extract(${sql.literal(`${alias}.payload_json`)}, '$.text'), ${trimWhitespace})`;
  const isIdleCompactionMessage = (alias: string) => {
    const payload = sql.literal(`${alias}.payload_json`);
    return sql`(
        ${sql.literal(`${alias}.role`)} = 'user'
        AND lower(${trimmedMessageText(alias)}) = ${IDLE_COMPACTION_TEXT}
        AND coalesce(json_array_length(${payload}, '$.attachments'), 0) = 0
        AND (
          json_extract(${payload}, '$.idleCompaction') IS NOT NULL
          OR (
            json_extract(${payload}, '$.createdBy') = 'agent'
            AND json_extract(${payload}, '$.creationSource') = 'server'
          )
        )
      )`;
  };
  // One malformed payload aborts the whole statement, so every run a list or sweep reads goes
  // through here: a damaged run loses its details, not the list. SQLite flattens the subquery.
  const readableRunPayload = (alias: string) => {
    const payload = sql.literal(`${alias}.payload_json`);
    return sql`CASE WHEN json_valid(${payload}) THEN ${payload} END`;
  };
  const readableRuns = sql`(
      SELECT stored.rowid AS rowid, stored.run_id, stored.thread_id, stored.ordinal, stored.status,
        stored.requested_at, stored.completed_at, ${readableRunPayload("stored")} AS payload_json
      FROM orchestration_v2_projection_runs stored
    )`;
  const isSilentShellRun = (alias: string) => {
    const run = sql.literal(alias);
    return sql`(
        ${run}.status <> 'failed'
        AND EXISTS (
          SELECT 1 FROM orchestration_v2_projection_messages prompt
          WHERE prompt.message_id = json_extract(${readableRunPayload(alias)}, '$.userMessageId')
            AND ${isIdleCompactionMessage("prompt")}
        ) AND NOT EXISTS (
          SELECT 1 FROM orchestration_v2_projection_turn_items compaction
          WHERE compaction.thread_id = ${run}.thread_id AND compaction.run_id = ${run}.run_id
            AND compaction.type = 'compaction'
            AND compaction.status = 'failed'
        )
      )`;
  };
  // The newest run not held or outlived before it started, matching latestUnheldRun.
  const presentedShellRunId = (threadId: Statement.Fragment) => sql`(
      SELECT candidate.run_id
      FROM orchestration_v2_projection_runs candidate
      WHERE candidate.thread_id = ${threadId}
        AND NOT (
          candidate.status = 'queued'
          AND json_extract(${readableRunPayload("candidate")}, '$.queueHeld') IS 1
        )
        AND NOT (
          candidate.status = 'cancelled'
          AND json_extract(${readableRunPayload("candidate")}, '$.startedAt') IS NULL
          AND candidate.completed_at IS NOT NULL
          -- A scalar subquery keeps ORDER BY, so the walk starts at the nearest earlier run,
          -- which usually settles it; EXISTS would scan from the oldest.
          AND (
            SELECT 1 FROM orchestration_v2_projection_runs earlier
            WHERE earlier.thread_id = candidate.thread_id
              AND earlier.ordinal < candidate.ordinal
              AND earlier.status <> 'queued'
              AND NOT ${isSilentShellRun("earlier")}
              AND (
                earlier.completed_at IS NULL
                OR julianday(earlier.completed_at) >= julianday(candidate.completed_at)
              )
            ORDER BY earlier.ordinal DESC
            LIMIT 1
          ) IS NOT NULL
        )
        AND NOT ${isSilentShellRun("candidate")}
      ORDER BY candidate.ordinal DESC, candidate.run_id DESC
      LIMIT 1
    )`;

  const latestUserMessage = (authored: boolean) => sql`(
      SELECT message.updated_at
      FROM orchestration_v2_projection_messages message
      WHERE message.thread_id = t.thread_id
        AND message.role = 'user'
        ${
          authored
            ? sql`AND json_valid(message.payload_json)
                  AND json_extract(message.payload_json, '$.createdBy') = 'user'
                  AND json_extract(message.payload_json, '$.scheduledTaskId') IS NULL`
            : sql``
        }
        AND NOT ${isIdleCompactionMessage("message")}
      ORDER BY message.updated_at DESC, message.message_id DESC
      LIMIT 1
    )`;
  const latestUserMessageAt = latestUserMessage(false);
  const latestUserAuthoredMessageAt = latestUserMessage(true);
  return {
    trimWhitespace,
    readableRunPayload,
    readableRuns,
    trimmedMessageText,
    isIdleCompactionMessage,
    isSilentShellRun,
    presentedShellRunId,
    latestUserMessageAt,
    latestUserAuthoredMessageAt,
  };
}
