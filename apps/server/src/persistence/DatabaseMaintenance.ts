import {
  compactSteps,
  DATABASE_MIGRATION_PROGRESS_MESSAGE,
  DATABASE_RECLAIM_FINISHED_MESSAGE,
} from "@supaterm/shared/databaseMigrationLog";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as NodeSqliteClient from "@supaterm/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect has no free-space query.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as SqlClient from "effect/sql/SqlClient";
import { isSqlError } from "effect/sql/SqlError";

import * as ProjectionMaintenance from "../orchestration-v2/ProjectionMaintenance.ts";
import { rebuildMessageSearch } from "../orchestration-v2/messageSearchIndex.ts";
import * as DatabaseMigrationProgress from "./DatabaseMigrationProgress.ts";
import * as Sqlite from "./Sqlite.ts";

export class DatabaseMissingError extends Schema.TaggedError<DatabaseMissingError>()(
  "DatabaseMissingError",
  { path: Schema.String },
) {
  override get message() {
    return "No existing Supaterm database was found in this data directory.";
  }
}

export class DatabaseInUseError extends Schema.TaggedError<DatabaseInUseError>()(
  "DatabaseInUseError",
  {
    path: Schema.String,
    cause: Schema.Defect(),
    pid: Schema.optional(Schema.Int),
    serviceManaged: Schema.optional(Schema.Boolean),
  },
) {
  override get message() {
    if (this.pid !== undefined) {
      return `Stop Supaterm server process ${this.pid}${this.serviceManaged ? "" : ", which the background service did not start,"} before compacting the database.`;
    }
    return "Stop the Supaterm server and desktop app before compacting the database.";
  }
}

export class DatabaseInspectError extends Schema.TaggedError<DatabaseInspectError>()(
  "DatabaseInspectError",
  { path: Schema.String, cause: Schema.Defect() },
) {
  override get message() {
    return "Could not read the database. Check that this user can open it.";
  }
}

export class DatabaseCompactError extends Schema.TaggedError<DatabaseCompactError>()(
  "DatabaseCompactError",
  { path: Schema.String, cause: Schema.Defect() },
) {
  override get message() {
    return "Database compaction failed. Check that no other process has the database open and enough disk space is available.";
  }
}

// Pick the unit after rounding, so a size just under 1 GiB reads "1.00 GiB", not "1024.0 MiB".
export const formatDatabaseBytes = (bytes: number) => {
  const mebibytes = (bytes / 1024 ** 2).toFixed(1);
  const kibibytes = Math.ceil(bytes / 1024);
  return Number(mebibytes) >= 1024
    ? `${(bytes / 1024 ** 3).toFixed(2)} GiB`
    : kibibytes >= 1024
      ? `${mebibytes} MiB`
      : `${kibibytes} KiB`;
};

export class DiskSpaceCheckError extends Schema.TaggedError<DiskSpaceCheckError>()(
  "DiskSpaceCheckError",
  { path: Schema.String, cause: Schema.Defect() },
) {
  override get message() {
    return "Could not check free disk space.";
  }
}

export class DatabaseInsufficientSpaceError extends Schema.TaggedError<DatabaseInsufficientSpaceError>()(
  "DatabaseInsufficientSpaceError",
  {
    path: Schema.String,
    directory: Schema.String,
    neededBytes: Schema.Number,
    freeBytes: Schema.Number,
  },
) {
  override get message() {
    return `Reclaiming needs ${formatDatabaseBytes(this.neededBytes)} of free disk space in ${this.directory}. ${formatDatabaseBytes(this.freeBytes)} is free.`;
  }
}

export type DatabaseCompactStep = (typeof compactSteps)[number];

/** Offline inspection and repair of a Supaterm state database, for `supaterm doctor`. */
export class DatabaseMaintenance extends Context.Service<
  DatabaseMaintenance,
  {
    readonly inspect: (databasePath: string) => Effect.Effect<
      {
        readonly databaseBytes: number;
        readonly reclaimableBytes: number;
        readonly autoVacuum: number | undefined;
        readonly reclaimFailure?: string | undefined;
      },
      DatabaseMissingError | DatabaseInspectError
    >;
    /**
     * Prunes history, then VACUUMs into incremental auto_vacuum. Refuses while a server has it open.
     * Calls `onStep` as each step starts; VACUUM time grows with the whole database size.
     */
    readonly compact: (
      databasePath: string,
      onStep?: (step: DatabaseCompactStep) => Effect.Effect<void>,
    ) => Effect.Effect<
      {
        readonly beforeBytes: number;
        readonly afterBytes: number;
        readonly deletedEventCount: number;
      },
      DatabaseMissingError | DatabaseInUseError | DatabaseCompactError
    >;
  }
>()("supaterm/persistence/DatabaseMaintenance") {}

const isDomainError = Schema.is(Schema.Union([DatabaseMissingError, DatabaseInUseError]));

const readStorage = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const pages = yield* sql<{ readonly page_count: number }>`PRAGMA page_count`;
  const free = yield* sql<{ readonly freelist_count: number }>`PRAGMA freelist_count`;
  const size = yield* sql<{ readonly page_size: number }>`PRAGMA page_size`;
  const mode = yield* sql<{ readonly auto_vacuum: number }>`PRAGMA auto_vacuum`;
  const pageSize = size[0]?.page_size ?? 0;
  return {
    databaseBytes: (pages[0]?.page_count ?? 0) * pageSize,
    reclaimableBytes: (free[0]?.freelist_count ?? 0) * pageSize,
    autoVacuum: mode[0]?.auto_vacuum,
  };
});

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const locate = Effect.fn("DatabaseMaintenance.locate")(function* (databasePath: string) {
    if (!(yield* fs.exists(databasePath))) {
      return yield* new DatabaseMissingError({ path: databasePath });
    }
  });

  const inspect = Effect.fn("DatabaseMaintenance.inspect")(
    function* (databasePath: string) {
      yield* locate(databasePath);
      const storage = yield* readStorage.pipe(
        Effect.provide(NodeSqliteClient.layer({ filename: databasePath, readonly: true })),
      );
      const { failure } = reclaimFiles(path, databasePath);
      const reclaimFailure = yield* fs.readFileString(failure).pipe(Effect.option);
      return { ...storage, reclaimFailure: Option.getOrUndefined(reclaimFailure) };
    },
    (effect, databasePath) =>
      effect.pipe(
        Effect.mapError((cause) =>
          isDomainError(cause) ? cause : new DatabaseInspectError({ path: databasePath, cause }),
        ),
      ),
  );

  const compact = Effect.fn("DatabaseMaintenance.compact")(
    function* (
      databasePath: string,
      onStep: (step: DatabaseCompactStep) => Effect.Effect<void> = () => Effect.void,
    ) {
      yield* locate(databasePath);
      const beforeBytes = Number((yield* fs.stat(databasePath)).size);
      const result = yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        // Hold an exclusive lock through compaction and VACUUM. In WAL mode this
        // is refused while any other connection has the file open, even an idle
        // one, which is how a running server or desktop app is detected.
        yield* sql`PRAGMA busy_timeout = 0`;
        // VACUUM and the truncating checkpoint sync through checkpoints, which
        // need F_FULLFSYNC on macOS to reach the disk.
        yield* sql`PRAGMA checkpoint_fullfsync = ON`;
        yield* sql`PRAGMA locking_mode = EXCLUSIVE`;
        yield* sql`BEGIN EXCLUSIVE`.pipe(
          Effect.mapError((cause) =>
            isSqlError(cause) && cause.reason._tag === "LockTimeoutError"
              ? new DatabaseInUseError({ path: databasePath, cause })
              : cause,
          ),
        );
        yield* sql`COMMIT`;
        const maintenance = yield* ProjectionMaintenance.ProjectionMaintenanceV2;
        yield* onStep("prune-events");
        const summary = yield* maintenance.pruneEventStore();
        yield* onStep("vacuum");
        // VACUUM rebuilds the file, which is the only way to switch an existing
        // database to incremental auto_vacuum; the server reclaims online after.
        yield* sql`PRAGMA auto_vacuum = INCREMENTAL`;
        // VACUUM can renumber the rowids used by search. Finish rebuilding the index before honoring shutdown.
        yield* Effect.gen(function* () {
          yield* sql`VACUUM`;
          yield* onStep("rebuild-search");
          yield* rebuildMessageSearch(sql);
        }).pipe(Effect.uninterruptible);
        yield* onStep("checkpoint");
        yield* sql`PRAGMA wal_checkpoint(TRUNCATE)`;
        return summary;
      }).pipe(
        Effect.provide(
          ProjectionMaintenance.layer.pipe(
            Layer.provideMerge(
              NodeSqliteClient.layer({
                filename: databasePath,
                writerWorker: true,
                checkpointWorker: false,
              }),
            ),
          ),
        ),
      );
      const afterBytes = Number((yield* fs.stat(databasePath)).size);
      yield* fs.remove(reclaimFiles(path, databasePath).failure, { force: true });
      return {
        beforeBytes,
        afterBytes,
        deletedEventCount: result.deletedEventCount,
      };
    },
    (effect, databasePath) =>
      effect.pipe(
        Effect.mapError((cause) =>
          isDomainError(cause) ? cause : new DatabaseCompactError({ path: databasePath, cause }),
        ),
      ),
  );

  return DatabaseMaintenance.of({ inspect, compact });
});

export const layer = Layer.effect(DatabaseMaintenance, make);

export const reclaimFiles = (path: Path.Path, databasePath: string) => ({
  request: path.join(path.dirname(databasePath), "reclaim-requested"),
  failure: path.join(path.dirname(databasePath), "reclaim-failed"),
});

const interruptedCleanup = "Automatic database cleanup did not finish.";

export const runStartupReclaim = Effect.fn("DatabaseMaintenance.runStartupReclaim")(
  function* (databasePath: string) {
    const fs = yield* FileSystem.FileSystem;
    const maintenance = yield* DatabaseMaintenance;
    const status = yield* maintenance
      .inspect(databasePath)
      .pipe(Effect.catchTags({ DatabaseMissingError: () => Effect.succeed(null) }));
    if (!status || status.databaseBytes === 0) return;
    const resumeSearch = status.autoVacuum === 2 && status.reclaimFailure === interruptedCleanup;
    if (!resumeSearch) {
      if (status.autoVacuum !== 0 || status.reclaimFailure !== undefined) return;
      const shortfall = yield* reclaimSpaceShortfall(
        databasePath,
        status.databaseBytes - status.reclaimableBytes,
      );
      if (shortfall) {
        return yield* Effect.logWarning(
          "Not enough free space for automatic database cleanup",
          shortfall,
        );
      }
      // Pruning and search need the current schema. Release the normal database workers before taking the exclusive lock.
      yield* Effect.void.pipe(Effect.provide(Sqlite.layerFromPath(databasePath)));
    }

    const { failure } = reclaimFiles(yield* Path.Path, databasePath);
    const progress = yield* DatabaseMigrationProgress.DatabaseMigrationProgress;
    const reclaimStartedAt = yield* Clock.currentTimeMillis;
    const report = Effect.fn("DatabaseMaintenance.reportReclaim")(function* (
      step: DatabaseCompactStep,
    ) {
      const current = compactSteps.indexOf(step) + 1;
      const total = compactSteps.length;
      yield* Ref.set(progress.current, { current, total, reclaimStartedAt });
      yield* Effect.log(
        `${DATABASE_MIGRATION_PROGRESS_MESSAGE} (${current} of ${total}) reclaim=${reclaimStartedAt} ${step}`,
      );
    });
    const finish = Ref.set(progress.current, null).pipe(
      Effect.andThen(Effect.log(DATABASE_RECLAIM_FINISHED_MESSAGE)),
    );
    if (resumeSearch) {
      // VACUUM committed before the index did. Try the index once, then leave any failure to doctor.
      yield* fs.writeFileString(failure, "Rebuilding message search did not finish.");
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* report("rebuild-search");
        yield* rebuildMessageSearch(sql);
      }).pipe(Effect.provide(Sqlite.layerFromPath(databasePath)), Effect.ensuring(finish));
      return yield* fs.remove(failure, { force: true });
    }

    yield* fs.writeFileString(failure, interruptedCleanup);
    yield* maintenance.compact(databasePath, report).pipe(
      Effect.catchTags({
        DatabaseInUseError: () => fs.remove(failure, { force: true }),
      }),
      Effect.ensuring(finish),
    );
  },
  Effect.catch((error) => Effect.logWarning("Automatic database cleanup skipped", { error })),
);

/** Runs a repair that Settings requested. The server calls this on exit, once its database is closed. */
export const runRequestedReclaim = Effect.fn("DatabaseMaintenance.runRequestedReclaim")(
  function* (databasePath: string) {
    const fs = yield* FileSystem.FileSystem;
    const files = reclaimFiles(yield* Path.Path, databasePath);
    if (!(yield* fs.exists(files.request))) return;
    // One attempt per request, so a repair killed midway (it rolls back) cannot delay later exits.
    yield* fs.remove(files.request, { force: true });
    yield* Effect.logInfo("Reclaiming database space before the restart. This can take minutes.");
    const maintenance = yield* DatabaseMaintenance;
    yield* maintenance.compact(databasePath).pipe(
      // Worker threads and agent processes can hold the file for a moment after the server stops.
      Effect.retry({
        times: 10,
        while: (error) => error._tag === "DatabaseInUseError",
        schedule: Schedule.spaced("1 second"),
      }),
      Effect.matchEffect({
        onSuccess: (result) => Effect.logInfo("Reclaimed database space", result),
        onFailure: (error) =>
          fs
            .writeFileString(
              files.failure,
              error._tag === "DatabaseInUseError"
                ? "Another program kept the database open. Close other Supaterm apps and supaterm commands on this machine, then try again."
                : error.message,
            )
            .pipe(
              Effect.andThen(Effect.logWarning("Database space reclamation failed", { error })),
            ),
      }),
    );
  },
  Effect.catchCause((cause) => Effect.logWarning("Database space reclamation failed", { cause })),
);

// SQLite's search order for its temporary files (unixTempFileDir in os_unix.c).
const sqliteTempDirectory = Effect.gen(function* () {
  if ((yield* HostProcess.Platform) === "win32") return NodeOS.tmpdir();
  const fs = yield* FileSystem.FileSystem;
  const env = yield* HostProcess.Environment;
  for (const directory of [env.SQLITE_TMPDIR, env.TMPDIR, "/var/tmp", "/usr/tmp", "/tmp"]) {
    if (directory === undefined || directory === "") continue;
    const info = yield* fs.stat(directory).pipe(Effect.option);
    if (Option.isNone(info) || info.value.type !== "Directory") continue;
    // SQLite skips directories it cannot write to and search: osAccess(zDir, 03).
    const usable = yield* Effect.tryPromise({
      try: () => NodeFSP.access(directory, NodeFSP.constants.W_OK | NodeFSP.constants.X_OK),
      catch: (cause) => new DiskSpaceCheckError({ path: directory, cause }),
    }).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
    if (usable) return directory;
  }
  return ".";
});

const freeBytes = (directory: string) =>
  Effect.tryPromise({
    try: () => NodeFSP.statfs(directory),
    catch: (cause) => new DiskSpaceCheckError({ path: directory, cause }),
  }).pipe(Effect.map((stats) => stats.bavail * stats.bsize));

/**
 * VACUUM copies the live pages to a temporary file, then writes them again to the WAL.
 * Returns the free space the repair needs when either file system has less, else null.
 */
export const reclaimSpaceShortfall = Effect.fn("DatabaseMaintenance.reclaimSpaceShortfall")(
  function* (databasePath: string, liveBytes: number) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    // SQLite keeps the VACUUM copy and WAL beside the resolved file, not beside a symlink to it.
    const resolvedPath = yield* fs
      .realPath(databasePath)
      .pipe(Effect.orElseSucceed(() => databasePath));
    const databaseDirectory = path.dirname(resolvedPath);
    const tempDirectory = yield* sqliteTempDirectory;
    const copyBytes = Math.ceil(liveBytes * 1.1);
    const [databaseFree, tempFree, databaseDevice, tempDevice] = yield* Effect.all([
      freeBytes(databaseDirectory),
      freeBytes(tempDirectory),
      fs.stat(databaseDirectory).pipe(Effect.map((info) => info.dev)),
      fs.stat(tempDirectory).pipe(Effect.map((info) => info.dev)),
    ]);
    if (databaseDevice === tempDevice) {
      return databaseFree < 2 * copyBytes
        ? { neededBytes: 2 * copyBytes, freeBytes: databaseFree, directory: databaseDirectory }
        : null;
    }
    if (databaseFree < copyBytes) {
      return { neededBytes: copyBytes, freeBytes: databaseFree, directory: databaseDirectory };
    }
    return tempFree < copyBytes
      ? { neededBytes: copyBytes, freeBytes: tempFree, directory: tempDirectory }
      : null;
  },
);
