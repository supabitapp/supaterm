import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { vi } from "vite-plus/test";

const openDatabaseAsync = vi.hoisted(() => vi.fn());

vi.mock("expo-sqlite", () => ({ openDatabaseAsync }));

import * as MobileDatabase from "./mobile-database";

describe("offline pull request cache", () => {
  const environmentId =
    "cached-environment" as import("@supaterm/contracts/baseSchemas").EnvironmentId;
  const otherEnvironment =
    "other-environment" as import("@supaterm/contracts/baseSchemas").EnvironmentId;
  type SQLiteValue = string | number | null | Uint8Array;

  interface TestSQLiteDatabase {
    readonly execAsync: (sql: string) => Promise<void>;
    readonly runAsync: (sql: string, ...args: Array<SQLiteValue>) => Promise<unknown>;
    readonly getFirstAsync: <T>(sql: string, ...args: Array<SQLiteValue>) => Promise<T | null>;
    readonly getAllAsync: <T>(
      sql: string,
      ...args: Array<SQLiteValue>
    ) => Promise<ReadonlyArray<T>>;
    readonly withExclusiveTransactionAsync: (
      run: (transaction: TestSQLiteDatabase) => Promise<void>,
    ) => Promise<void>;
    readonly closeAsync: () => Promise<void>;
  }

  async function sqliteDatabase(options?: {
    readonly failMigration?: boolean;
    readonly schemaVersion?: number;
    readonly path?: string;
  }) {
    const { DatabaseSync } = await import("node:sqlite");
    const sqlite = new DatabaseSync(options?.path ?? ":memory:");
    const database: TestSQLiteDatabase = {
      execAsync: async (sql: string) => {
        if (options?.failMigration && sql.includes("CREATE TABLE")) {
          sqlite.exec(sql.slice(0, sql.indexOf(";") + 1));
          throw new Error("migration failed");
        }
        sqlite.exec(sql);
      },
      runAsync: async (sql: string, ...args: Array<SQLiteValue>) =>
        sqlite.prepare(sql).run(...args),
      getFirstAsync: async <T>(sql: string, ...args: Array<SQLiteValue>) =>
        (sqlite.prepare(sql).get(...args) as T | undefined) ?? null,
      getAllAsync: async <T>(sql: string, ...args: Array<SQLiteValue>) =>
        sqlite.prepare(sql).all(...args) as Array<T>,
      withExclusiveTransactionAsync: async (run) => {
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
    if (options?.schemaVersion !== undefined) {
      sqlite.exec(`PRAGMA user_version = ${options.schemaVersion}`);
    }
    openDatabaseAsync.mockResolvedValueOnce(database);
    return sqlite;
  }

  it.effect("creates the schema and records its version on a fresh database", () =>
    Effect.gen(function* () {
      const sqlite = yield* Effect.promise(() => sqliteDatabase());
      yield* MobileDatabase.make;

      expect(sqlite.prepare("PRAGMA user_version").get()).toEqual({
        user_version: MobileDatabase.DATABASE_SCHEMA_VERSION,
      });
      expect(
        sqlite
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'client_cache'")
          .get(),
      ).toEqual({ name: "client_cache" });
    }),
  );

  it.effect("rejects a database created by a newer client", () =>
    Effect.gen(function* () {
      const directory = yield* Effect.acquireRelease(
        Effect.promise(async () => {
          const { mkdtempDisposableSync } = await import("node:fs");
          const { tmpdir } = await import("node:os");
          return mkdtempDisposableSync(`${tmpdir()}/mobile-db-`);
        }),
        (temp) => Effect.sync(() => temp.remove()),
      );
      const sqlite = yield* Effect.promise(() =>
        sqliteDatabase({
          schemaVersion: MobileDatabase.DATABASE_SCHEMA_VERSION + 1,
          path: `${directory.path}/client.db`,
        }),
      );
      const database = yield* MobileDatabase.make;
      const result = yield* Effect.result(database.loadPreferencesJson);

      expect(result).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "MobileDatabaseError", operation: "migrate" },
      });
      expect(sqlite.prepare("PRAGMA journal_mode").get()).toEqual({ journal_mode: "delete" });
      expect(sqlite.prepare("PRAGMA user_version").get()).toEqual({
        user_version: MobileDatabase.DATABASE_SCHEMA_VERSION + 1,
      });
    }),
  );

  it.effect("rolls back a failed migration", () =>
    Effect.gen(function* () {
      const sqlite = yield* Effect.promise(() => sqliteDatabase({ failMigration: true }));
      const database = yield* MobileDatabase.make;
      const result = yield* Effect.result(database.loadPreferencesJson);

      expect(result).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "MobileDatabaseError", operation: "migrate" },
      });
      expect(sqlite.prepare("PRAGMA user_version").get()).toEqual({ user_version: 0 });
      expect(
        sqlite
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'client_cache'")
          .get(),
      ).toBeUndefined();
    }),
  );

  it.effect("restores saved records and clears them with the environment", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => sqliteDatabase());
      const database = yield* MobileDatabase.make;
      yield* database.saveCache(environmentId, "pull-request", "v1:list", 1, '{"entries":[]}');
      yield* database.saveCache(otherEnvironment, "pull-request", "v1:list", 1, "other");
      expect(yield* database.loadCache(environmentId, "pull-request", "v1:list")).toEqual(
        Option.some('{"entries":[]}'),
      );
      yield* database.clearEnvironmentCache(environmentId);
      expect((yield* database.loadCache(environmentId, "pull-request", "v1:list"))._tag).toBe(
        "None",
      );
      expect((yield* database.loadCache(otherEnvironment, "pull-request", "v1:list"))._tag).toBe(
        "Some",
      );
    }),
  );

  it.effect(
    "trims pull-request caches by expiry, count, and UTF-8 bytes without touching other scopes",
    () =>
      Effect.gen(function* () {
        const sqlite = yield* Effect.promise(() => sqliteDatabase());
        const database = yield* MobileDatabase.make;
        const now = 1_700_000_000_000;
        using _now = vi.spyOn(Date, "now").mockReturnValue(now);

        const insert = sqlite.prepare(
          `INSERT INTO client_cache (environment_id, kind, cache_key, schema_version, payload, updated_at)
         VALUES (?, ?, ?, 1, ?, ?)`,
        );
        // 30-day expired entry and other environment / kind entries that must be untouched.
        insert.run(
          environmentId,
          "pull-request",
          "expired",
          "old",
          now - 30 * 24 * 60 * 60_000 - 1,
        );
        insert.run(
          otherEnvironment,
          "pull-request",
          "other-env",
          "x".repeat(1024),
          now - 40 * 24 * 60 * 60_000,
        );
        insert.run(environmentId, "other-kind", "other-kind", "keep", now - 40 * 24 * 60 * 60_000);

        // Fill 8 entries of 4 MiB each using 4-byte UTF-8 emojis (1,048,576 code points = 4 MiB)
        // plus tied timestamps to exercise deterministic `ORDER BY updated_at DESC, cache_key` eviction.
        const fourMibUtf8 = "😀".repeat(1024 * 1024);
        for (let index = 0; index < 8; index += 1) {
          insert.run(environmentId, "pull-request", `patch-${index}`, fourMibUtf8, now - 1_000);
        }

        // Adding a newest entry pushes total over 32 MiB, evicting the expired entry and `patch-7` (highest key on tie).
        yield* database.saveCache(environmentId, "pull-request", "newest", 1, "ok");

        const remaining = (
          sqlite
            .prepare(
              "SELECT cache_key FROM client_cache WHERE environment_id = ? AND kind = 'pull-request' ORDER BY cache_key",
            )
            .all(environmentId) as Array<{ readonly cache_key: string }>
        ).map((row) => row.cache_key);

        expect(remaining).toEqual([
          "newest",
          "patch-0",
          "patch-1",
          "patch-2",
          "patch-3",
          "patch-4",
          "patch-5",
          "patch-6",
        ]);

        // Verify other environment and other kind rows survived intact.
        const untouched = sqlite
          .prepare(
            "SELECT COUNT(*) AS count FROM client_cache WHERE environment_id = ? OR kind = ?",
          )
          .get(otherEnvironment, "other-kind") as { readonly count: number };
        expect(untouched.count).toBe(2);

        // Verify 256-row cap with small entries.
        sqlite.exec(
          `DELETE FROM client_cache WHERE environment_id = '${environmentId}' AND kind = 'pull-request'`,
        );
        for (let index = 0; index < 257; index += 1) {
          insert.run(
            environmentId,
            "pull-request",
            `row-${String(index).padStart(3, "0")}`,
            "x",
            now - 1_000,
          );
        }
        yield* database.saveCache(environmentId, "pull-request", "row-top", 1, "x");
        const countRow = sqlite
          .prepare(
            "SELECT COUNT(*) AS count FROM client_cache WHERE environment_id = ? AND kind = 'pull-request'",
          )
          .get(environmentId) as { readonly count: number };
        expect(countRow.count).toBe(256);
      }),
  );

  it.effect("skips schema migration on reopen once user_version is current", () =>
    Effect.gen(function* () {
      const { DatabaseSync } = yield* Effect.promise(() => import("node:sqlite"));
      const sqlite = new DatabaseSync(":memory:");
      const withExclusiveTransactionAsync = vi.fn(
        async (run: (transaction: unknown) => Promise<void>) => {
          await run(database);
        },
      );
      const database = {
        execAsync: async (sql: string) => {
          sqlite.exec(sql);
        },
        runAsync: async (sql: string, ...args: Array<string | number>) =>
          sqlite.prepare(sql).run(...args),
        getFirstAsync: async (sql: string, ...args: Array<string | number>) =>
          sqlite.prepare(sql).get(...args),
        getAllAsync: async (sql: string, ...args: Array<string | number>) =>
          sqlite.prepare(sql).all(...args),
        withExclusiveTransactionAsync,
        closeAsync: async () => undefined,
      };
      openDatabaseAsync.mockResolvedValueOnce(database).mockResolvedValueOnce(database);

      const first = yield* MobileDatabase.make;
      yield* first.saveCache(environmentId, "shell", "snapshot", 1, '{"ok":true}');
      expect(withExclusiveTransactionAsync).toHaveBeenCalledTimes(1);

      const reopened = yield* MobileDatabase.make;
      expect(withExclusiveTransactionAsync).toHaveBeenCalledTimes(1);
      expect(yield* reopened.loadCache(environmentId, "shell", "snapshot")).toEqual(
        Option.some('{"ok":true}'),
      );
      sqlite.close();
    }),
  );
});
