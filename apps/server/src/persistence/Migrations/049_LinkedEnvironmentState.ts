import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    UPDATE peer_environment_links SET last_error = NULL
    WHERE last_error LIKE '% did not answer%'
      OR last_error LIKE 'Transport error (%'
      OR last_error LIKE 'Transport: %'
      OR last_error LIKE 'Operation timed out after %'
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_threads_delegated_from_idx
    ON orchestration_v2_projection_threads(thread_id)
    WHERE CASE WHEN json_valid(payload_json) THEN json_type(payload_json, '$.delegatedFrom') END = 'object'
  `;
});
