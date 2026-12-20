import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export const installWorkflows = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS workflow_runs (
      run_id TEXT PRIMARY KEY,
      workflow TEXT NOT NULL,
      version INTEGER NOT NULL,
      engine_tag TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL,
      detail TEXT,
      result_json TEXT,
      pauses INTEGER NOT NULL DEFAULT 0,
      started_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      ended_at TEXT,
      input_json TEXT,
      parent_run_id TEXT,
      parent_wait TEXT,
      held INTEGER NOT NULL DEFAULT 0,
      engine_pruned_at TEXT,
      tags_json TEXT NOT NULL DEFAULT '[]',
      subject_kind TEXT,
      subject_key TEXT,
      subject_url TEXT,
      subject_json TEXT
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS workflow_steps (
      run_id TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      status TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      detail TEXT,
      thread_id TEXT,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      environment_id TEXT,
      result_json TEXT,
      said TEXT,
      turn_id TEXT,
      PRIMARY KEY (run_id, name)
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS workflow_waits (
      run_id TEXT NOT NULL,
      name TEXT NOT NULL,
      workflow TEXT NOT NULL,
      token TEXT NOT NULL,
      key TEXT,
      schema_json TEXT NOT NULL,
      request_json TEXT,
      deadline TEXT,
      opened_at TEXT NOT NULL,
      signalled_at TEXT,
      watch_json TEXT,
      woke_json TEXT,
      PRIMARY KEY (run_id, name)
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS workflow_mail (
      signal_id TEXT PRIMARY KEY,
      address TEXT NOT NULL,
      value_json TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      sender_json TEXT
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS workflow_marks (
      run_id TEXT NOT NULL,
      name TEXT NOT NULL,
      count INTEGER NOT NULL,
      PRIMARY KEY (run_id, name)
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS workflow_signals (
      signal_id TEXT PRIMARY KEY,
      kept_until TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS workflow_triggers (
      trigger_id TEXT PRIMARY KEY,
      next_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS workflow_hooks (
      hook_id TEXT PRIMARY KEY,
      token TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS workflow_store (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS workflow_run_references (
      run_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      key TEXT NOT NULL,
      address_json TEXT NOT NULL,
      title TEXT NOT NULL,
      url TEXT,
      state TEXT,
      steps_json TEXT NOT NULL,
      origin TEXT NOT NULL,
      noted_at TEXT NOT NULL,
      PRIMARY KEY (run_id, kind, key)
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS workflow_pool_places (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      pool TEXT NOT NULL,
      size INTEGER NOT NULL,
      run_id TEXT NOT NULL,
      name TEXT NOT NULL,
      state TEXT NOT NULL,
      UNIQUE (run_id, name)
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS workflow_opened_run_receipts (
      workflow TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      PRIMARY KEY (workflow, idempotency_key)
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS workflow_run_result_previews (
      run_id TEXT PRIMARY KEY NOT NULL REFERENCES workflow_runs(run_id) ON DELETE CASCADE,
      preview_json TEXT NOT NULL
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE UNIQUE INDEX IF NOT EXISTS workflow_runs_key ON workflow_runs (workflow, idempotency_key)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS workflow_runs_unpruned ON workflow_runs (ended_at)
    WHERE ended_at IS NOT NULL AND engine_pruned_at IS NULL
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS workflow_waits_key ON workflow_waits (workflow, key)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS workflow_mail_address ON workflow_mail (address)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS workflow_runs_skipped
    ON workflow_runs (workflow, started_at)
    WHERE status = 'skipped' AND parent_run_id IS NULL
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS workflow_runs_status_started ON workflow_runs (status, started_at)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS workflow_runs_listed ON workflow_runs (started_at)
    WHERE NOT (status = 'skipped' AND parent_run_id IS NULL)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS workflow_runs_unfinished ON workflow_runs (workflow, version)
    WHERE ended_at IS NULL
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS workflow_pool_places_pool ON workflow_pool_places (pool, state, seq)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS workflow_runs_subject ON workflow_runs (subject_key)
    WHERE subject_key IS NOT NULL
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS workflow_runs_subject_url ON workflow_runs (subject_url)
    WHERE subject_url IS NOT NULL
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS workflow_runs_status_tags
    ON workflow_runs (status, started_at, tags_json)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS workflow_run_references_key ON workflow_run_references (key)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS workflow_run_references_url ON workflow_run_references (url)
    WHERE url IS NOT NULL
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS workflow_steps_thread
    ON workflow_steps (run_id, started_at)
    WHERE thread_id IS NOT NULL
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS workflow_runs_workflow_started
    ON workflow_runs (workflow, started_at)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS workflow_mail_expires_at
    ON workflow_mail (expires_at)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS workflow_signals_kept_until
    ON workflow_signals (kept_until)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS workflow_steps_running
    ON workflow_steps (run_id, started_at)
    WHERE status = 'running'
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS workflow_runs_parent_wait
    ON workflow_runs (parent_run_id, parent_wait)
  `;
});
