import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE fleet_memberships (
      fleet_id TEXT PRIMARY KEY,
      enrollment_id TEXT NOT NULL,
      store_id TEXT NOT NULL,
      joined_at TEXT NOT NULL,
      left_at TEXT,
      departure_delivered_at TEXT
    )
  `;
  yield* sql`
    CREATE UNIQUE INDEX fleet_memberships_current ON fleet_memberships ((1)) WHERE left_at IS NULL
  `;
  yield* sql`
    CREATE TABLE fleet_items (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      fleet_id TEXT NOT NULL,
      item_id TEXT NOT NULL,
      type TEXT NOT NULL,
      enrollment_id TEXT NOT NULL,
      body TEXT NOT NULL,
      signature TEXT NOT NULL,
      UNIQUE (fleet_id, item_id)
    )
  `;
  yield* sql`
    CREATE UNIQUE INDEX fleet_items_profile ON fleet_items (fleet_id, enrollment_id)
    WHERE type = 'profile'
  `;
  yield* sql`
    CREATE TABLE fleet_waiting_items (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      fleet_id TEXT NOT NULL,
      item_id TEXT NOT NULL,
      body TEXT NOT NULL,
      signature TEXT NOT NULL,
      UNIQUE (fleet_id, item_id, signature)
    )
  `;
  yield* sql`
    CREATE TABLE fleet_redemptions (
      pairing_link_id TEXT PRIMARY KEY,
      enrollment_id TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE fleet_access_denials (
      enrollment_id TEXT PRIMARY KEY,
      denied_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE fleet_peer_grants (
      environment_id TEXT PRIMARY KEY,
      enrollment_id TEXT NOT NULL,
      secret_name TEXT NOT NULL,
      label TEXT NOT NULL,
      urls_json TEXT NOT NULL,
      access TEXT NOT NULL,
      linked_at TEXT NOT NULL,
      automatic_thread_moves INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      last_reached_at TEXT,
      last_error TEXT,
      iroh_relay_urls_json TEXT
    )
  `;
  yield* sql`ALTER TABLE auth_sessions ADD COLUMN fleet_enrollment_id TEXT`;
  yield* sql`
    CREATE INDEX auth_sessions_fleet ON auth_sessions (fleet_enrollment_id)
    WHERE fleet_enrollment_id IS NOT NULL AND revoked_at IS NULL
  `;
});
