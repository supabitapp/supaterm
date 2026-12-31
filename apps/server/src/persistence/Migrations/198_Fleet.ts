import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE fleet_changes (
      change_id TEXT PRIMARY KEY,
      fleet_id TEXT NOT NULL,
      change_json TEXT NOT NULL
    )
  `;
  // What this host handed a member, so removing the member ends it everywhere it was granted.
  yield* sql`
    CREATE TABLE fleet_grants (
      session_id TEXT PRIMARY KEY,
      member_key TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX fleet_grants_member ON fleet_grants (member_key)`;
  // Links this host made to other Fleet computers, which leaving or a removal undoes.
  yield* sql`
    CREATE TABLE fleet_links (
      environment_id TEXT PRIMARY KEY,
      member_key TEXT NOT NULL
    )
  `;
});
