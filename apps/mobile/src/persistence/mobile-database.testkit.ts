import type { SQLiteDatabase } from "expo-sqlite";

type SqlValue = string | number | null;

/**
 * An `expo-sqlite` database over Node's SQLite. `queries` collects what it reads. A write whose SQL
 * `hold` returns a promise for runs once that settles, as on a native thread that falls behind.
 * `failMigration` ends the schema's creation after its first statement.
 */
export async function makeSqliteTestDatabase(
  options: {
    readonly queries?: Array<string>;
    readonly hold?: (sql: string) => Promise<unknown> | undefined;
    readonly failMigration?: boolean;
    readonly schemaVersion?: number;
    readonly path?: string;
  } = {},
) {
  const { DatabaseSync } = await import("node:sqlite");
  const sqlite = new DatabaseSync(options.path ?? ":memory:");
  if (options.schemaVersion !== undefined) {
    sqlite.exec(`PRAGMA user_version = ${options.schemaVersion}`);
  }
  const database = {
    execAsync: async (sql: string) => {
      if (options.failMigration && sql.includes("CREATE TABLE")) {
        sqlite.exec(sql.slice(0, sql.indexOf(";") + 1));
        throw new Error("migration failed");
      }
      sqlite.exec(sql);
    },
    runAsync: async (sql: string, ...args: Array<SqlValue>) => {
      await options.hold?.(sql);
      return sqlite.prepare(sql).run(...args);
    },
    getFirstAsync: async (sql: string, ...args: Array<SqlValue>) => {
      options.queries?.push(sql);
      return sqlite.prepare(sql).get(...args);
    },
    getAllAsync: async (sql: string, ...args: Array<SqlValue>) => {
      options.queries?.push(sql);
      return sqlite.prepare(sql).all(...args);
    },
    withExclusiveTransactionAsync: async (run: (transaction: unknown) => Promise<void>) => {
      sqlite.exec("BEGIN EXCLUSIVE");
      try {
        await run(database);
        sqlite.exec("COMMIT");
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
    closeAsync: async () => {
      sqlite.close();
    },
  };
  return {
    sqlite,
    database: database as unknown as SQLiteDatabase,
    /** For `readHomeRowsSync`, which opens the same database itself. */
    openSync: () => ({
      getAllSync: ((sql: string, ...args: Array<SqlValue>) =>
        sqlite.prepare(sql).all(...args)) as never,
      closeAsync: async () => {},
    }),
  };
}
