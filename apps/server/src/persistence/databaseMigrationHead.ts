// oxlint-disable effecttsgo/node-builtin-import -- read synchronously by the preflight subprocess and at startup.
import * as NodeFS from "node:fs";
import * as NodeSqlite from "node:sqlite";

import * as Migrator from "effect/sql/Migrator";

import { BUILD_MIGRATION_HEAD } from "./Migrations.ts";

export function missingDatabaseError(databasePath: string) {
  try {
    if (NodeFS.lstatSync(databasePath, { throwIfNoEntry: false })?.isSymbolicLink()) {
      return new Migrator.MigrationError({
        kind: "Failed",
        message: `The database link at ${databasePath} points to a missing file. Quit Supaterm and preserve the -wal and -shm files beside the target. Restore the matching database or repair the link before restarting.`,
      });
    }
    const wal = NodeFS.statSync(`${databasePath}-wal`, { throwIfNoEntry: false });
    if (!wal || wal.size === 0) return;
  } catch (cause) {
    return new Migrator.MigrationError({
      kind: "Failed",
      cause,
      message: `Could not check the database at ${databasePath} and its write-ahead log. Check access to both files before restarting.`,
    });
  }
  return new Migrator.MigrationError({
    kind: "Failed",
    message: `The database at ${databasePath} is missing. Its write-ahead log may contain committed changes. Quit Supaterm and preserve the -wal and -shm files. Restore the matching database file or a complete backup before restarting.`,
  });
}

type RecordedMigrations =
  | {
      readonly status: "read";
      readonly rows: ReadonlyArray<{ readonly id: number; readonly name: string }>;
    }
  | { readonly status: "blocked"; readonly reason: string }
  | { readonly status: "unreadable" };

export function recordedMigrations(databasePath: string): RecordedMigrations {
  let db: NodeSqlite.DatabaseSync;
  try {
    db = new NodeSqlite.DatabaseSync(databasePath, { readOnly: true });
  } catch {
    if (NodeFS.existsSync(databasePath)) return { status: "unreadable" };
    const missing = missingDatabaseError(databasePath);
    return missing ? { status: "blocked", reason: missing.message } : { status: "read", rows: [] };
  }
  try {
    const hasTable = db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'effect_sql_migrations'",
      )
      .get();
    if (hasTable === undefined) return { status: "read", rows: [] };
    const rows = db
      .prepare("SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id")
      .all()
      .map((row) => ({ id: Number(row.migration_id), name: String(row.name) }));
    return { status: "read", rows };
  } catch {
    return { status: "unreadable" };
  } finally {
    try {
      db.close();
    } catch {
      // A read-only handle has nothing to flush; the result above already stands.
    }
  }
}

/** Highest migration the database holds once this build's startup migrations have run. A newer
 * build may have recorded more than this build knows. Undefined when the database is unreadable. */
export function databaseMigrationHead(databasePath: string): number | undefined {
  const recorded = recordedMigrations(databasePath);
  return recorded.status === "read"
    ? Math.max(BUILD_MIGRATION_HEAD, recorded.rows.at(-1)?.id ?? 0)
    : undefined;
}

export function databaseLiveBytes(databasePath: string): number | undefined {
  try {
    const db = new NodeSqlite.DatabaseSync(databasePath, { readOnly: true });
    try {
      const row = db
        .prepare(
          "SELECT (page_count - freelist_count) * page_size AS bytes FROM pragma_page_count, pragma_freelist_count, pragma_page_size",
        )
        .get();
      return row === undefined ? undefined : Number(row.bytes);
    } finally {
      db.close();
    }
  } catch {
    return undefined;
  }
}
