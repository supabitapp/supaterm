import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE INDEX IF NOT EXISTS thread_artifacts_idx
    ON orchestration_v2_projection_turn_items(thread_id)
    WHERE status = 'completed' AND (
      (type = 'dynamic_tool' AND inline_work_output = 1) OR
      CASE WHEN type = 'assistant_message' THEN instr(payload_json, '](') ELSE 0 END > 0
    )
  `;
});
