import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { DatabaseMigrationProgress as Progress } from "@supaterm/contracts";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as NodeSqliteClient from "@supaterm/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";

import * as DatabaseMaintenance from "./DatabaseMaintenance.ts";
import * as DatabaseMigrationProgress from "./DatabaseMigrationProgress.ts";
import * as Sqlite from "./Sqlite.ts";

it.layer(DatabaseMaintenance.layer.pipe(Layer.provideMerge(NodeServices.layer)))(
  "DatabaseMaintenance",
  (it) => {
    it.effect(
      "upgrades a legacy database once, deferring a busy database until the next start",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const home = yield* fs.makeTempDirectoryScoped();
          const dbPath = path.join(home, "statev2.sqlite");
          const maintenance = yield* DatabaseMaintenance.DatabaseMaintenance;
          const progress = yield* Ref.make<Progress | null>(null);
          const startup = DatabaseMaintenance.runStartupReclaim(dbPath).pipe(
            Effect.provideService(DatabaseMigrationProgress.DatabaseMigrationProgress, {
              current: progress,
            }),
          );
          yield* startup;
          assert.isFalse(yield* fs.exists(dbPath));
          yield* Effect.void.pipe(Effect.provide(Sqlite.layerFromPath(dbPath)));
          const legacy = Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            yield* sql`PRAGMA auto_vacuum = NONE`;
            yield* sql`VACUUM`;
          }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
          yield* legacy;
          const steps: number[] = [];
          const record: Statement.Transformer = (statement) =>
            Effect.gen(function* () {
              const step = (yield* Ref.get(progress))?.current;
              if (step !== undefined && steps.at(-1) !== step) steps.push(step);
              return statement;
            });
          const start = startup.pipe(Effect.provideService(Statement.CurrentTransformer, record));
          yield* start;
          assert.deepEqual(steps, [1, 2, 3, 4]);
          assert.isNull(yield* Ref.get(progress));
          assert.equal((yield* maintenance.inspect(dbPath)).autoVacuum, 2);
          yield* start;
          assert.deepEqual(steps, [1, 2, 3, 4]);
          yield* legacy;
          yield* Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            yield* sql`SELECT * FROM sqlite_schema`;
            yield* start;
          }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
          assert.equal((yield* maintenance.inspect(dbPath)).autoVacuum, 0);
          yield* start;
          assert.equal((yield* maintenance.inspect(dbPath)).autoVacuum, 2);
          yield* legacy;
          yield* fs.writeFileString(
            DatabaseMaintenance.reclaimFiles(path, dbPath).failure,
            "interrupted",
          );
          yield* start;
          assert.equal((yield* maintenance.inspect(dbPath)).autoVacuum, 0);
          assert.isNull(yield* Ref.get(progress));
        }),
    );

    it.effect("runs a repair requested from Settings once and keeps its failure for Settings", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const baseDir = yield* fs.makeTempDirectoryScoped({
          prefix: "supaterm-requested-reclaim-",
        });
        const dbPath = path.join(baseDir, "userdata", "statev2.sqlite");
        const files = DatabaseMaintenance.reclaimFiles(path, dbPath);
        // Opening the database migrates it.
        yield* Effect.void.pipe(Effect.provide(Sqlite.layerFromPath(dbPath)));
        const autoVacuum = Effect.flatMap(
          SqlClient.SqlClient,
          (sql) => sql<{ readonly auto_vacuum: number }>`PRAGMA auto_vacuum`,
        ).pipe(
          Effect.map((rows) => rows[0]?.auto_vacuum),
          Effect.provide(NodeSqliteClient.layer({ filename: dbPath, readonly: true })),
        );
        yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`PRAGMA auto_vacuum = NONE`;
          yield* sql`VACUUM`;
          yield* sql`CREATE TABLE retained_data (value TEXT)`;
          yield* sql`INSERT INTO retained_data VALUES ('keep')`;
        }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));

        // Every server exit runs this; without a request it must leave the database alone.
        yield* DatabaseMaintenance.runRequestedReclaim(dbPath);
        assert.equal(yield* autoVacuum, 0);

        yield* fs.writeFileString(files.request, "");
        yield* fs.writeFileString(files.failure, "an earlier failure");
        yield* DatabaseMaintenance.runRequestedReclaim(dbPath);
        assert.isFalse(yield* fs.exists(files.request));
        assert.isFalse(yield* fs.exists(files.failure));
        assert.equal(yield* autoVacuum, 2);
        yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          assert.deepEqual(yield* sql`SELECT value FROM retained_data`, [{ value: "keep" }]);
        }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath, readonly: true })));

        const brokenPath = path.join(baseDir, "broken", "statev2.sqlite");
        const broken = DatabaseMaintenance.reclaimFiles(path, brokenPath);
        yield* fs.makeDirectory(path.dirname(brokenPath));
        yield* fs.writeFileString(brokenPath, "not a database");
        yield* fs.writeFileString(broken.request, "");
        yield* DatabaseMaintenance.runRequestedReclaim(brokenPath);
        assert.isFalse(
          yield* fs.exists(broken.request),
          "a failed repair must not rerun on every exit",
        );
        assert.equal(
          yield* fs.readFileString(broken.failure),
          new DatabaseMaintenance.DatabaseCompactError({ path: brokenPath, cause: null }).message,
        );
      }),
    );

    it.effect("compacts an existing database offline only once its server has stopped", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const maintenance = yield* DatabaseMaintenance.DatabaseMaintenance;
        const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-compact-" });
        const dbPath = path.join(baseDir, "userdata", "statev2.sqlite");
        // A migrated database created before incremental auto_vacuum, with free pages.
        // Opening the database migrates it.
        yield* Effect.void.pipe(Effect.provide(Sqlite.layerFromPath(dbPath)));
        yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`PRAGMA auto_vacuum = NONE`;
          yield* sql`VACUUM`;
          yield* sql`CREATE TABLE retained_data (value TEXT)`;
          yield* sql`INSERT INTO retained_data VALUES ('keep')`;
          yield* sql`CREATE TABLE discarded_data (value BLOB)`;
          yield* sql`INSERT INTO discarded_data VALUES (zeroblob(4194304))`;
          yield* sql`DROP TABLE discarded_data`;
          yield* sql`
            INSERT INTO orchestration_v2_projection_messages (
              message_id, thread_id, run_id, node_id, role, streaming, created_at, updated_at, payload_json
            )
            VALUES (
              'message-1', 'thread-1', NULL, NULL, 'user', 0,
              '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z', '{"text":"needle"}'
            )
          `;
          // An index that drifted from its rows, as a renumbering VACUUM would leave it.
          yield* sql`
            INSERT INTO orchestration_v2_message_search (orchestration_v2_message_search)
            VALUES ('delete-all')
          `;
          yield* sql`PRAGMA wal_checkpoint(TRUNCATE)`;
          yield* sql`WITH RECURSIVE history(n) AS (
            SELECT 1 UNION ALL SELECT n + 1 FROM history WHERE n < 52
          ) INSERT INTO orchestration_events (
            event_id, aggregate_kind, stream_id, stream_version, event_type,
            occurred_at, actor_kind, payload_json, metadata_json, application_event_version
          ) SELECT 'visit-' || n, 'thread', 'thread', n, 'thread.visited',
            '2026-10-17', 'server', '{}', '{}', 2 FROM history`;
          yield* sql`
            UPDATE orchestration_v2_projection_metadata
            SET last_sequence = (SELECT MAX(sequence) FROM orchestration_events)
            WHERE projection_name = 'thread-projections'
          `;
          // A pass two days ago marked the head, so this repair prunes through it.
          yield* sql`
            INSERT INTO orchestration_v2_projection_metadata (
              projection_name, schema_version, last_sequence, updated_at
            ) VALUES (
              'event-log-prune-mark', 2, (SELECT MAX(sequence) FROM orchestration_events),
              '1969-12-30T00:00:00.000Z'
            )
          `;
        }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));

        // A server that merely has the database open, like an idle one, is enough to refuse.
        const sizeBefore = (yield* fs.stat(dbPath)).size;
        const refused = yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`SELECT value FROM retained_data`;
          return yield* maintenance.compact(dbPath).pipe(Effect.flip);
        }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
        assert.equal(refused._tag, "DatabaseInUseError");
        assert.equal((yield* fs.stat(dbPath)).size, sizeBefore);

        const statements: Array<string> = [];
        const record: Statement.Transformer = (statement) =>
          Effect.sync(() => {
            statements.push(statement.compile()[0]);
            return statement;
          });
        const clock = yield* Clock.Clock;
        const pauses: number[] = [];
        let activeNanos = 0n;
        const steps: string[] = [];
        const result = yield* maintenance
          .compact(dbPath, (step) =>
            Effect.sync(() => {
              steps.push(step);
            }),
          )
          .pipe(
            Effect.provideService(Statement.CurrentTransformer, record),
            Effect.provideService(Clock.Clock, {
              ...clock,
              // Exceed the background budget whenever the compactor checks elapsed time.
              monotonicTimeNanos: Effect.sync(() => (activeNanos += 30_000_000n)),
              sleep: (duration) =>
                Effect.sync(() => {
                  pauses.push(Duration.toMillis(duration));
                }),
            }),
          );
        assert.deepEqual(pauses, [], "offline doctor must not throttle compaction");
        assert.deepEqual(steps, ["prune-events", "vacuum", "rebuild-search", "checkpoint"]);
        assert.equal(result.deletedEventCount, 51);
        const fullFsync = statements.indexOf("PRAGMA checkpoint_fullfsync = ON");
        assert.isAtLeast(fullFsync, 0);
        assert.isBelow(fullFsync, statements.indexOf("VACUUM"));
        // The 4 MiB of free pages are returned to the filesystem.
        assert.isBelow(result.afterBytes, result.beforeBytes - 3 * 1024 * 1024);
        const verify = Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          assert.deepEqual(yield* sql`PRAGMA auto_vacuum`, [{ auto_vacuum: 2 }]);
          assert.deepEqual(yield* sql`SELECT value FROM retained_data`, [{ value: "keep" }]);
          assert.deepEqual(
            yield* sql`
              SELECT messages.message_id AS "messageId"
              FROM orchestration_v2_message_search AS search
              INNER JOIN orchestration_v2_projection_messages AS messages
                ON messages.rowid = search.rowid
              WHERE orchestration_v2_message_search MATCH '"needle"'
            `,
            [{ messageId: "message-1" }],
          );
        }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath, readonly: true })));
        yield* verify;
        const clearSearch = Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`INSERT INTO orchestration_v2_message_search (orchestration_v2_message_search) VALUES ('delete-all')`;
        }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
        yield* clearSearch;
        const repair = yield* maintenance
          .compact(dbPath, (step) =>
            step === "rebuild-search"
              ? Effect.withFiber((fiber) => Effect.sync(() => fiber.interruptUnsafe()))
              : Effect.void,
          )
          .pipe(Effect.forkChild);
        yield* Fiber.await(repair);
        yield* verify;

        yield* clearSearch;
        yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`PRAGMA auto_vacuum = NONE`;
          yield* sql`VACUUM`;
        }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
        const startup = DatabaseMaintenance.runStartupReclaim(dbPath).pipe(
          Effect.provide(DatabaseMigrationProgress.layer),
        );
        const failSearch: Statement.Transformer = (statement, sql) =>
          Effect.succeed(
            statement.compile()[0].includes("INSERT INTO orchestration_v2_message_search")
              ? sql`SELECT * FROM missing_search_table`
              : statement,
          );
        yield* startup.pipe(Effect.provideService(Statement.CurrentTransformer, failSearch));
        const { failure } = DatabaseMaintenance.reclaimFiles(path, dbPath);
        assert.equal((yield* maintenance.inspect(dbPath)).autoVacuum, 2);
        const pending = yield* fs.readFileString(failure);
        yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`SELECT * FROM sqlite_schema`;
          yield* startup;
        }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
        assert.equal(yield* fs.readFileString(failure), pending);

        statements.length = 0;
        let markerDuringRetry = "";
        const quitDuringIndex: Statement.Transformer = (statement, _sql, fiber) =>
          Effect.gen(function* () {
            const query = statement.compile()[0];
            statements.push(query);
            if (query.includes("INSERT INTO orchestration_v2_message_search")) {
              markerDuringRetry = yield* fs.readFileString(failure).pipe(Effect.orDie);
              fiber.interruptUnsafe();
            }
            return statement;
          });
        const retry = yield* startup.pipe(
          Effect.provideService(Statement.CurrentTransformer, quitDuringIndex),
          Effect.forkChild,
        );
        assert.isTrue(Exit.hasInterrupts(yield* Fiber.await(retry)));
        yield* verify;
        assert.notInclude(statements, "VACUUM");
        assert.isFalse(yield* fs.exists(failure));

        yield* fs.writeFileString(failure, markerDuringRetry);
        statements.length = 0;
        yield* startup.pipe(Effect.provideService(Statement.CurrentTransformer, record));
        assert.isFalse(
          statements.some((query) => query.includes("INSERT INTO orchestration_v2_message_search")),
        );
        assert.isTrue(yield* fs.exists(failure));
      }),
    );

    it.effect("checks free space where a symlinked database really lives", () =>
      Effect.gen(function* () {
        if ((yield* HostProcess.Platform) === "win32") return;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-space-home-" });
        const data = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-space-data-" });
        yield* fs.writeFileString(path.join(data, "statev2.sqlite"), "");
        const linked = path.join(home, "statev2.sqlite");
        yield* fs.symlink(path.join(data, "statev2.sqlite"), linked);

        const shortfall = yield* DatabaseMaintenance.reclaimSpaceShortfall(linked, 2 ** 52);
        assert.isNotNull(shortfall);
        assert.equal(shortfall?.directory, yield* fs.realPath(data));
      }),
    );
  },
);
