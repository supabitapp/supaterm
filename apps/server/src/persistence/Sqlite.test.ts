import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, expect, it } from "@effect/vitest";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as NodeSqliteClient from "@supaterm/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerOwnership from "../serverOwnership.ts";
import { BUILD_MIGRATION_HEAD, migrationManifest, runMigrations } from "./Migrations.ts";
import Migration0001 from "./Migrations/001_Baseline.ts";
import Migration0002 from "./Migrations/002_ThreadMessageSearch.ts";
import Migration0003 from "./Migrations/003_ActiveTurnItemIndexes.ts";
import Migration0004 from "./Migrations/004_ExcludeAttachmentPlaceholdersFromSearch.ts";
import Migration0005 from "./Migrations/005_SubagentDeliveryState.ts";
import Migration0006 from "./Migrations/006_ProjectionProjectsPinArchive.ts";
import Migration0007 from "./Migrations/007_DropOrchestrationEventCorrelationIndex.ts";
import Migration0008 from "./Migrations/008_DelegatedRecoveryIndexes.ts";
import Migration0009 from "./Migrations/009_ScheduledTaskThreadMode.ts";
import Migration0010 from "./Migrations/010_ProjectionMessageSearchText.ts";
import { planModeRetirementPending } from "./retirePlanMode.ts";
import * as SqlitePersistence from "./Sqlite.ts";

const makeRecordingSqliteClientLayer = () => {
  const opened: Array<NodeSqliteClient.SqliteClientConfig> = [];
  const layer = Layer.succeed(SqlitePersistence.SqliteClientLayer, (config) => {
    opened.push(config);
    return NodeSqliteClient.layer(config);
  });
  return { opened, layer };
};

it.effect("upgrades an existing database on a read-write worker connection", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const tempDir = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-sqlite-upgrade-" });
    const dbPath = path.join(tempDir, "state.sqlite");
    const recorded = makeRecordingSqliteClientLayer();

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`PRAGMA journal_mode = WAL;`;
      yield* Migrator.make({})({
        loader: Migrator.fromRecord({
          "1_Baseline": Migration0001,
          "2_ThreadMessageSearch": Migration0002,
          "3_ActiveTurnItemIndexes": Migration0003,
          "4_ExcludeAttachmentPlaceholdersFromSearch": Migration0004,
          "5_SubagentDeliveryState": Migration0005,
          "6_ProjectionProjectsPinArchive": Migration0006,
          "7_DropOrchestrationEventCorrelationIndex": Migration0007,
          "8_DelegatedRecoveryIndexes": Migration0008,
          "9_ScheduledTaskThreadMode": Migration0009,
          "10_ProjectionMessageSearchText": Migration0010,
        }),
      });
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql<{ readonly migration_id: number; readonly name: string }>`
        SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id
      `;
      assert.deepStrictEqual(
        rows.map((row) => [row.migration_id, row.name] as const),
        migrationManifest,
      );
      assert.deepStrictEqual(
        yield* sql`
          SELECT name FROM sqlite_schema WHERE type = 'index' AND name IN (
            'orchestration_v2_projection_nodes_parent_idx',
            'orchestration_v2_projection_nodes_provider_turn_idx',
            'orchestration_v2_projection_turn_items_provider_turn_idx'
          )
        `,
        [],
      );
    }).pipe(
      Effect.provide(
        SqlitePersistence.layerFromPath(dbPath).pipe(
          Layer.provide(Layer.merge(NodeServices.layer, recorded.layer)),
        ),
      ),
    );
    expect(recorded.opened).toContainEqual(
      expect.objectContaining({
        filename: dbPath,
        readerWorker: true,
        writerWorker: true,
      }),
    );
    expect(
      recorded.opened.some(
        (config) => config.filename === dbPath && config.writerWorker === true && !config.readonly,
      ),
    ).toBe(true);
  }).pipe(Effect.provide(NodeServices.layer)),
);

const ownSupatermHome = Effect.fn(function* () {
  const { serverRuntimeStatePath } = yield* ServerConfig.ServerConfig;
  // An empty home, so no boot service installed on this machine is read.
  const home = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  yield* ServerOwnership.acquireServerOwnership(serverRuntimeStatePath).pipe(
    Effect.provide(ProcessRunner.layer),
    Effect.provideService(HostProcess.HomeDirectory, home),
    Effect.provideService(HostProcess.Environment, {}),
  );
});

const migrateTo = (toMigrationInclusive?: number) =>
  Effect.gen(function* () {
    const { dbPath } = yield* ServerConfig.ServerConfig;
    yield* Effect.gen(function* () {
      yield* runMigrations();
      if (toMigrationInclusive === undefined) return;
      // The ledger alone decides what is pending, so forgetting later ids leaves them to run.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DELETE FROM effect_sql_migrations WHERE migration_id > ${toMigrationInclusive}`;
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
  });

const latestRecordedMigrationId = Effect.gen(function* () {
  const { dbPath } = yield* ServerConfig.ServerConfig;
  const rows = yield* Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql<{ readonly id: number }>`
      SELECT MAX(migration_id) AS id FROM effect_sql_migrations
    `;
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
  return rows[0]?.id;
});

const layerSupatermHome = ServerConfig.layerTest(process.cwd(), { prefix: "supaterm-sqlite-cli-" });

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("layerCliConfig", (it) => {
  it.effect("does not migrate a Supaterm home a running server owns", () =>
    Effect.gen(function* () {
      const recorded = BUILD_MIGRATION_HEAD - 1;
      const { dbPath } = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      yield* migrateTo(recorded);
      const before = yield* fs.readFile(dbPath);
      yield* ownSupatermHome();

      const opened = yield* Effect.void.pipe(
        Effect.provide(SqlitePersistence.layerCliConfig),
        Effect.result,
      );

      assert.deepEqual(yield* fs.readFile(dbPath), before);
      assert.equal(yield* latestRecordedMigrationId, recorded);
      assert.equal(opened._tag, "Failure");
      if (opened._tag === "Failure") {
        assert.instanceOf(opened.failure, SqlitePersistence.ServerOwnsDatabaseError);
      }
    }).pipe(Effect.scoped, Effect.provide(layerSupatermHome)),
  );

  it.effect("does not retire plan mode in a Supaterm home a running server owns", () =>
    Effect.gen(function* () {
      const { dbPath } = yield* ServerConfig.ServerConfig;
      const onDatabase = Effect.provide(NodeSqliteClient.layer({ filename: dbPath }));
      yield* migrateTo();
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`ALTER TABLE orchestration_v2_projection_threads DROP COLUMN interaction_mode`;
        yield* sql`ALTER TABLE orchestration_v2_projection_threads ADD COLUMN interaction_mode TEXT`;
      }).pipe(onDatabase);
      yield* ownSupatermHome();

      const opened = yield* Effect.void.pipe(
        Effect.provide(SqlitePersistence.layerCliConfig),
        Effect.result,
      );

      assert.isTrue(yield* planModeRetirementPending.pipe(onDatabase));
      assert.equal(opened._tag, "Failure");
      if (opened._tag === "Failure") {
        assert.instanceOf(opened.failure, SqlitePersistence.ServerOwnsDatabaseError);
      }
    }).pipe(Effect.scoped, Effect.provide(layerSupatermHome)),
  );

  it.effect("rejects a newer schema before changing the journal mode or clearing statistics", () =>
    Effect.gen(function* () {
      const { dbPath } = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      yield* migrateTo();
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO effect_sql_migrations (migration_id, name)
          VALUES (${BUILD_MIGRATION_HEAD + 1}, 'FutureLayout')`;
        yield* sql`ANALYZE`;
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));

      const before = yield* fs.readFile(dbPath);
      const failure = yield* Effect.void.pipe(
        Effect.provide(SqlitePersistence.layerCliConfig),
        Effect.flip,
      );
      assert.include(failure.message, "FutureLayout");
      assert.deepEqual(yield* fs.readFile(dbPath), before);
    }).pipe(Effect.provide(layerSupatermHome)),
  );

  it.effect("refuses a migration committed only in the WAL without checkpointing it", () =>
    Effect.gen(function* () {
      const { dbPath } = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      yield* migrateTo();
      const { main, wal } = yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`PRAGMA journal_mode = WAL`;
        const main = yield* fs.readFile(dbPath);
        yield* sql`INSERT INTO effect_sql_migrations (migration_id, name)
          VALUES (${BUILD_MIGRATION_HEAD + 1}, 'FutureInWal')`;
        return { main, wal: yield* fs.readFile(`${dbPath}-wal`) };
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
      yield* fs.writeFile(dbPath, main);
      yield* fs.writeFile(`${dbPath}-wal`, wal);

      const recorded = makeRecordingSqliteClientLayer();
      const failure = yield* Effect.void.pipe(
        Effect.provide(SqlitePersistence.layerCliConfig.pipe(Layer.provide(recorded.layer))),
        Effect.flip,
      );
      assert.include(failure.message, "FutureInWal");
      expect(recorded.opened).toContainEqual(
        expect.objectContaining({ filename: dbPath, readonly: true }),
      );
      expect(recorded.opened.some((config) => !config.readonly)).toBe(false);
      assert.deepEqual(yield* fs.readFile(dbPath), main);
      assert.deepEqual(yield* fs.readFile(`${dbPath}-wal`), wal);
    }).pipe(Effect.provide(layerSupatermHome)),
  );

  it.effect("leaves plan and index repairs to the owner when the schema is current", () =>
    Effect.gen(function* () {
      const { dbPath } = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      yield* migrateTo();
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`PRAGMA journal_mode = WAL`;
        yield* sql`DROP INDEX idx_orchestration_events_sequence_aggregate`;
        yield* sql`INSERT INTO orchestration_v2_projection_plans
          (plan_id, thread_id, node_id, kind, status, payload_json)
          VALUES ('plan', 'thread', 'node', 'proposed_plan', 'active', '{}')`;
        yield* sql`ANALYZE effect_sql_migrations`;
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
      yield* ownSupatermHome();

      const before = yield* fs.readFile(dbPath);
      yield* Effect.void.pipe(Effect.provide(SqlitePersistence.layerCliConfig));
      assert.deepEqual(yield* fs.readFile(dbPath), before);

      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        assert.isEmpty(yield* sql`SELECT 1 FROM orchestration_v2_projection_plans`);
        assert.lengthOf(
          yield* sql`SELECT 1 FROM sqlite_schema
          WHERE name = 'idx_orchestration_events_sequence_aggregate'`,
          1,
        );
        assert.isEmpty(yield* sql`SELECT 1 FROM sqlite_stat1`);
      }).pipe(Effect.provide(SqlitePersistence.layerConfig));
    }).pipe(Effect.scoped, Effect.provide(layerSupatermHome)),
  );
});
