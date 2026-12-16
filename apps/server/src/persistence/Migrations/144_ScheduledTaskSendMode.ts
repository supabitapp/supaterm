import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Earlier Supaterm builds added these columns outside the migration ledger.
  const columns = new Set(
    (yield* sql<{ readonly name: string }>`PRAGMA table_info(scheduled_tasks)`).map(
      (column) => column.name,
    ),
  );
  if (!columns.has("send_mode")) {
    yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN send_mode TEXT NOT NULL DEFAULT 'queue'`;
  }
  if (!columns.has("last_run_queued")) {
    yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN last_run_queued INTEGER NOT NULL DEFAULT 0`;
  }
});
