import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { retireProposedPlans } from "../retirePlanMode.ts";

export const completeLegacyUpgrade = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* retireProposedPlans;
  yield* sql`ALTER TABLE scheduled_tasks DROP COLUMN interaction_mode`;
  yield* sql`ALTER TABLE orchestration_v2_projection_threads DROP COLUMN interaction_mode`;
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
    CREATE INDEX IF NOT EXISTS idx_orchestration_events_sequence_aggregate
    ON orchestration_events(sequence, aggregate_kind, stream_id)
  `;
});
