import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Undoes 197 and the writes that flagged image output like it. What stays flagged matches 021.
// The index names the few flagged rows, so other tool output stays unread.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE orchestration_v2_projection_turn_items
    SET inline_work_output = 0
    WHERE rowid IN (
      SELECT rowid FROM orchestration_v2_projection_turn_items
        INDEXED BY orchestration_v2_projection_turn_items_window_ordinal_idx
      WHERE inline_work_output >= 0 AND inline_work_output = 1 AND type = 'dynamic_tool'
    ) AND NOT (
      payload_json LIKE '%htmlRender%' OR payload_json LIKE '%supatermMcpApp%'
      OR payload_json LIKE '%"viewedImagePath"%'
      OR payload_json LIKE '%"toolName":"%delegate_task"%'
      OR payload_json LIKE '%"toolName":"%send_to_user"%'
      OR payload_json LIKE '%sentMessage%'
    )
  `;
});
