import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE orchestration_v2_projection_context_transfers
    SET status = 'superseded', payload_json = json_set(payload_json, '$.status', 'superseded')
    WHERE type = 'merge_back' AND status = 'pending'
  `;
  yield* sql`
    UPDATE orchestration_v2_projection_context_handoffs
    SET status = 'superseded', payload_json = json_set(payload_json, '$.status', 'superseded')
    WHERE strategy = 'fork_delta_summary' AND status IN ('pending', 'ready')
  `;
  yield* sql`DROP INDEX IF EXISTS orchestration_v2_projection_context_transfers_pending_merge_back_idx`;
});
