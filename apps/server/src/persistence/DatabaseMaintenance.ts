import {
  compactSteps,
  DATABASE_MIGRATION_PROGRESS_MESSAGE,
  DATABASE_RECLAIM_FINISHED_MESSAGE,
} from "@supaterm/shared/databaseMigrationLog";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as NodeSqliteClient from "@supaterm/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as CliError from "effect/cli/CliError";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect has no free-space query.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodeURL from "node:url";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";

import { checkMigrations, checkDatabaseFile, isDatabaseBusy } from "./Migrations.ts";
import * as ProjectionMaintenance from "../orchestration-v2/ProjectionMaintenance.ts";
import { rebuildMessageSearch } from "../orchestration-v2/messageSearchIndex.ts";
import { fileSystemBlockSize } from "../fileSystemBlockSize.ts";
import * as ServerOwnership from "../serverOwnership.ts";
import * as DatabaseMigrationProgress from "./DatabaseMigrationProgress.ts";
import * as Sqlite from "./Sqlite.ts";

export class DatabaseMissingError extends Schema.TaggedError<DatabaseMissingError>()(
  "DatabaseMissingError",
  { path: Schema.String },
) {
  override get message() {
    return "No existing Supaterm database was found in this data directory.";
  }

  override get [CliError.userMessage]() {
    return this.message;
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

  override get [CliError.userMessage]() {
    return this.message;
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

class DatabaseRepairChangedError extends Schema.TaggedError<DatabaseRepairChangedError>()(
  "DatabaseRepairChangedError",
  { path: Schema.String },
) {
  override get message() {
    return "The database changed. Check storage and try again.";
  }
}

class DatabaseRepairExpiredError extends Schema.TaggedError<DatabaseRepairExpiredError>()(
  "DatabaseRepairExpiredError",
  { path: Schema.String },
) {
  override get message() {
    return "The repair request expired. Request a new repair in Settings.";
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

  override get [CliError.userMessage]() {
    return this.message;
  }
}

const interruptedCleanup = "Automatic database cleanup did not finish.";

type RepairTarget = {
  readonly file: FileSystem.File.Info;
  readonly autoVacuum: number;
};

type ReclaimRequest = RepairTarget & {
  readonly requestedAt: number;
  readonly restart: Effect.Effect<void>;
};

type CompactTarget = { readonly file: FileSystem.File.Info } & (
  | { readonly _tag: "Doctor"; readonly autoVacuum: number }
  | { readonly _tag: "Startup" }
  | { readonly _tag: "ResumeSearch" }
  | { readonly _tag: "ReclaimOnExit"; readonly autoVacuum: number; readonly requestedAt: number }
);

function expectedAutoVacuum(target: CompactTarget) {
  switch (target._tag) {
    case "Doctor":
    case "ReclaimOnExit":
      return target.autoVacuum;
    case "Startup":
      return 0;
    case "ResumeSearch":
      return 2;
  }
}

export const ReclaimOnExit = Context.Reference<Deferred.Deferred<ReclaimRequest> | null>(
  "supaterm/persistence/DatabaseMaintenance/ReclaimOnExit",
  { defaultValue: () => null },
);

export type DatabaseCompactStep = (typeof compactSteps)[number];

/** Offline inspection and repair of a Supaterm state database, for `supaterm doctor`. */
export class DatabaseMaintenance extends Context.Service<
  DatabaseMaintenance,
  {
    readonly inspect: (databasePath: string) => Effect.Effect<
      RepairTarget & {
        readonly databaseBytes: number;
        readonly reclaimableBytes: number;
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
      target: CompactTarget,
      onStep?: (step: DatabaseCompactStep) => Effect.Effect<void>,
    ) => Effect.Effect<
      {
        readonly beforeBytes: number;
        readonly afterBytes: number;
        readonly deletedEventCount: number;
      },
      | DatabaseMissingError
      | DatabaseInUseError
      | DatabaseRepairChangedError
      | DatabaseRepairExpiredError
      | DiskSpaceCheckError
      | DatabaseInsufficientSpaceError
      | DatabaseCompactError
      | Migrator.MigrationError
    >;
  }
>()("supaterm/persistence/DatabaseMaintenance") {}

const isDomainError = Schema.is(
  Schema.Union([
    DatabaseMissingError,
    DatabaseInUseError,
    DatabaseRepairChangedError,
    DatabaseRepairExpiredError,
    DiskSpaceCheckError,
    DatabaseInsufficientSpaceError,
    Schema.instanceOf(Migrator.MigrationError),
  ]),
);

export const readStorage = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const pages = yield* sql<{ readonly page_count: number }>`PRAGMA page_count`;
  const free = yield* sql<{ readonly freelist_count: number }>`PRAGMA freelist_count`;
  const size = yield* sql<{ readonly page_size: number }>`PRAGMA page_size`;
  const mode = yield* sql<{ readonly auto_vacuum: number }>`PRAGMA auto_vacuum`;
  if (!pages[0] || !free[0] || !size[0] || !mode[0]) {
    return yield* Effect.die(new Error("Missing SQLite storage information"));
  }
  const pageSize = size[0].page_size;
  return {
    databaseBytes: pages[0].page_count * pageSize,
    reclaimableBytes: free[0].freelist_count * pageSize,
    autoVacuum: mode[0].auto_vacuum,
  };
});

const lockError =
  (path: string) =>
  <E>(cause: E) =>
    isDatabaseBusy(cause) ? new DatabaseInUseError({ path, cause }) : cause;

export const sameDatabase = (a: FileSystem.File.Info, b: FileSystem.File.Info) =>
  a.type === "File" &&
  b.type === "File" &&
  a.dev === b.dev &&
  Option.isSome(a.ino) &&
  Equal.equals(a.ino, b.ino) &&
  Equal.equals(a.uid, b.uid);

const OFFLINE_CACHE_MIN_KIB = 64 * 1024;
const OFFLINE_CACHE_MAX_KIB = 512 * 1024;

// Offline repair holds the only connection, so it can trade memory and per-commit syncs for speed.
// temp_store stays on disk: VACUUM builds its whole temp copy there.
const applyOfflinePragmas = Effect.fnUntraced(function* (sql: SqlClient.SqlClient) {
  yield* sql`PRAGMA synchronous = NORMAL`;
  const cacheKiB = Math.min(
    OFFLINE_CACHE_MAX_KIB,
    Math.max(OFFLINE_CACHE_MIN_KIB, Math.floor(NodeOS.totalmem() / 1024 / 8)),
  );
  yield* sql.unsafe(`PRAGMA cache_size = -${cacheKiB}`);
  yield* sql.unsafe(`PRAGMA threads = ${Math.min(8, Math.max(1, NodeOS.availableParallelism()))}`);
});

const lockExclusively = Effect.fn("DatabaseMaintenance.lockExclusively")(function* (
  databasePath: string,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`PRAGMA busy_timeout = 0`;
  yield* sql`PRAGMA checkpoint_fullfsync = ON`;
  yield* sql`PRAGMA main.locking_mode = EXCLUSIVE`;
  yield* sql`BEGIN EXCLUSIVE`.pipe(Effect.mapError(lockError(databasePath)));
  yield* sql`COMMIT`;
  yield* checkMigrations();
});

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const locate = Effect.fn("DatabaseMaintenance.locate")(function* (databasePath: string) {
    if (!(yield* fs.exists(databasePath))) {
      return yield* new DatabaseMissingError({ path: databasePath });
    }
    const resolved = yield* fs.realPath(databasePath);
    return { resolved, file: yield* fs.stat(resolved) };
  });

  const inspect = Effect.fn("DatabaseMaintenance.inspect")(
    function* (databasePath: string) {
      const { resolved, file } = yield* locate(databasePath);
      const storage = yield* readStorage.pipe(
        Effect.provide(NodeSqliteClient.layer({ filename: resolved, readonly: true })),
      );
      const failure = reclaimFailurePath(path, databasePath);
      const reclaimFailure = yield* fs.readFileString(failure).pipe(Effect.option);
      return { ...storage, file, reclaimFailure: Option.getOrUndefined(reclaimFailure) };
    },
    (effect, databasePath) =>
      effect.pipe(
        Effect.mapError((cause) =>
          isDomainError(cause) ? cause : new DatabaseInspectError({ path: databasePath, cause }),
        ),
      ),
  );

  const repairLocked = Effect.fn("DatabaseMaintenance.repairLocked")(function* (
    databasePath: string,
    target: CompactTarget,
    onStep: (step: DatabaseCompactStep) => Effect.Effect<void>,
  ) {
    const sql = yield* SqlClient.SqlClient;
    const failure = reclaimFailurePath(path, databasePath);
    const rebuildSearch = Effect.gen(function* () {
      yield* onStep("rebuild-search");
      yield* rebuildMessageSearch(sql);
      yield* fs.remove(failure, { force: true });
    });
    const checkpoint = Effect.gen(function* () {
      yield* onStep("checkpoint");
      yield* sql`PRAGMA wal_checkpoint(TRUNCATE)`;
    });
    if (target._tag === "ResumeSearch") {
      // Record the one retry after locking, so even a process crash leaves the next start to doctor.
      yield* fs
        .writeFileString(failure, "Rebuilding message search did not finish.")
        .pipe(Effect.andThen(rebuildSearch), Effect.uninterruptible);
      yield* checkpoint;
      return 0;
    }

    const rewrite = Effect.gen(function* () {
      if (target._tag === "Startup") yield* fs.writeFileString(failure, interruptedCleanup);
      const maintenance = yield* ProjectionMaintenance.ProjectionMaintenanceV2;
      yield* applyOfflinePragmas(sql);
      yield* onStep("prune-events");
      const { deletedEventCount } = yield* maintenance.pruneEventStore(Effect.void, {
        offline: true,
      });
      yield* onStep("vacuum");
      yield* sql`PRAGMA auto_vacuum = INCREMENTAL`;
      // VACUUM can renumber the rowids used by search. Finish rebuilding the index before honoring shutdown.
      yield* sql`VACUUM`.pipe(Effect.andThen(rebuildSearch), Effect.uninterruptible);
      // Reclaim pages freed by the FTS5 rebuild. NodeSqliteClient drains only bounded batches.
      while ((yield* sql`PRAGMA incremental_vacuum(4096)`).length > 0) {
        yield* Effect.yieldNow;
      }
      yield* checkpoint;
      return deletedEventCount;
    });
    return yield* target._tag === "ReclaimOnExit" ? Effect.uninterruptible(rewrite) : rewrite;
  });

  const compact = Effect.fn("DatabaseMaintenance.compact")(
    function* (
      databasePath: string,
      target: CompactTarget,
      onStep: (step: DatabaseCompactStep) => Effect.Effect<void> = () => Effect.void,
    ) {
      const { resolved, file } = yield* locate(databasePath);
      if (!sameDatabase(target.file, file)) {
        return yield* new DatabaseRepairChangedError({ path: databasePath });
      }
      yield* checkDatabaseFile(resolved).pipe(Effect.mapError(lockError(databasePath)));
      const filename = `${NodeURL.pathToFileURL(resolved).href}?mode=rw`;
      const deletedEventCount = yield* Effect.gen(function* () {
        yield* lockExclusively(databasePath);
        const storage = yield* readStorage;
        if (storage.autoVacuum !== expectedAutoVacuum(target)) {
          return yield* new DatabaseRepairChangedError({ path: databasePath });
        }
        if (target._tag !== "ResumeSearch") {
          yield* checkReclaimSpace(databasePath, storage.databaseBytes - storage.reclaimableBytes);
        }
        if (!sameDatabase(target.file, yield* fs.stat(databasePath))) {
          return yield* new DatabaseRepairChangedError({ path: databasePath });
        }
        if (target._tag === "ReclaimOnExit") {
          const age = (yield* Clock.currentTimeMillis) - target.requestedAt;
          if (age < 0 || age > Duration.toMillis(Duration.minutes(5))) {
            return yield* new DatabaseRepairExpiredError({ path: databasePath });
          }
        }
        return yield* repairLocked(databasePath, target, onStep);
      }).pipe(
        Effect.provide(
          ProjectionMaintenance.layer.pipe(
            Layer.provideMerge(
              NodeSqliteClient.layer({ filename, writerWorker: true, checkpointWorker: false }),
            ),
          ),
        ),
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
      );
      const afterBytes = Number((yield* fs.stat(databasePath)).size);
      return {
        beforeBytes: Number(file.size),
        afterBytes,
        deletedEventCount,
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

export const reclaimFailurePath = (path: Path.Path, databasePath: string) =>
  path.join(path.dirname(databasePath), "reclaim-failed");

export const runStartupReclaim = Effect.fn("DatabaseMaintenance.runStartupReclaim")(
  function* (databasePath: string) {
    const maintenance = yield* DatabaseMaintenance;
    const status = yield* maintenance
      .inspect(databasePath)
      .pipe(Effect.catchTags({ DatabaseMissingError: () => Effect.succeed(null) }));
    if (!status || status.databaseBytes === 0) return;
    const resumeSearch = status.autoVacuum === 2 && status.reclaimFailure === interruptedCleanup;
    if (!resumeSearch) {
      if (status.autoVacuum !== 0 || status.reclaimFailure !== undefined) return;
      yield* checkReclaimSpace(databasePath, status.databaseBytes - status.reclaimableBytes);
    }

    // Pruning and search need the current schema. Release the normal database workers before taking the exclusive lock.
    yield* Effect.void.pipe(Effect.provide(Sqlite.layerFromPath(databasePath)));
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
    yield* maintenance
      .compact(
        databasePath,
        { _tag: resumeSearch ? "ResumeSearch" : "Startup", file: status.file },
        report,
      )
      .pipe(Effect.ensuring(finish));
  },
  Effect.catch((error) => Effect.logWarning("Automatic database cleanup skipped", { error })),
);

type RepairPaths = { readonly dbPath: string; readonly serverRuntimeStatePath: string };

const runRequestedReclaim = Effect.fn("DatabaseMaintenance.runRequestedReclaim")(
  function* (paths: RepairPaths, request: ReclaimRequest) {
    const fs = yield* FileSystem.FileSystem;
    const failure = reclaimFailurePath(yield* Path.Path, paths.dbPath);
    yield* Effect.logInfo("Reclaiming database space before the restart. This can take minutes.");
    const maintenance = yield* DatabaseMaintenance;
    yield* ServerOwnership.holdServerOwnershipLock(paths.serverRuntimeStatePath).pipe(
      Effect.catchTags({
        ServerAlreadyRunningError: (cause) =>
          Effect.fail(new DatabaseInUseError({ path: paths.dbPath, cause })),
      }),
      Effect.andThen(
        maintenance.compact(paths.dbPath, {
          _tag: "ReclaimOnExit",
          file: request.file,
          autoVacuum: request.autoVacuum,
          requestedAt: request.requestedAt,
        }),
      ),
      Effect.scoped,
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
              failure,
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

// Untraced like runServerCommand. Only a Settings restart can win this race with a request.
export const withReclaimOnExit = Effect.fnUntraced(function* <E, R>(
  paths: RepairPaths,
  server: Effect.Effect<never, E, R>,
) {
  const pending = yield* Deferred.make<ReclaimRequest>();
  const request = yield* Effect.raceFirst(
    server.pipe(Effect.provideService(ReclaimOnExit, pending)),
    Deferred.await(pending).pipe(Effect.tap(() => Effect.sleep("500 millis"))),
  );
  yield* runRequestedReclaim(paths, request).pipe(Effect.provide(layer));
  yield* request.restart;
});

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

const readVolume = Effect.fn("DatabaseMaintenance.readVolume")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const checkError = (cause: unknown) => new DiskSpaceCheckError({ path: directory, cause });
  const { dev } = yield* fs.stat(directory).pipe(Effect.mapError(checkError));
  const stats = yield* Effect.tryPromise({
    try: () => NodeFSP.statfs(directory),
    catch: checkError,
  });
  return { dev, freeBytes: stats.bavail * fileSystemBlockSize(stats) };
});

/**
 * VACUUM copies the live pages to a temporary file, then writes them again to the WAL.
 * Check both volumes before shutdown and under the exclusive lock.
 */
export const checkReclaimSpace = Effect.fn("DatabaseMaintenance.checkReclaimSpace")(function* (
  databasePath: string,
  liveBytes: number,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // SQLite keeps the VACUUM copy and WAL beside the resolved file, not beside a symlink to it.
  const resolvedPath = yield* fs
    .realPath(databasePath)
    .pipe(Effect.mapError((cause) => new DiskSpaceCheckError({ path: databasePath, cause })));
  const databaseDirectory = path.dirname(resolvedPath);
  const tempDirectory = yield* sqliteTempDirectory;
  const copyBytes = Math.ceil(liveBytes * 1.1);
  const database = yield* readVolume(databaseDirectory);
  const temp = yield* readVolume(tempDirectory);
  const neededBytes = database.dev === temp.dev ? 2 * copyBytes : copyBytes;
  if (database.freeBytes < neededBytes) {
    return yield* new DatabaseInsufficientSpaceError({
      path: databasePath,
      directory: databaseDirectory,
      neededBytes,
      freeBytes: database.freeBytes,
    });
  }
  if (database.dev !== temp.dev && temp.freeBytes < copyBytes) {
    return yield* new DatabaseInsufficientSpaceError({
      path: databasePath,
      directory: tempDirectory,
      neededBytes: copyBytes,
      freeBytes: temp.freeBytes,
    });
  }
});
