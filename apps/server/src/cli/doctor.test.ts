import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as NetService from "@supaterm/shared/Net";
import * as NodeSqliteClient from "@supaterm/shared/nodeSqliteClient";
import { assert, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { Command } from "effect/cli";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as TestConsole from "effect/testing/TestConsole";

import * as BootService from "../service/bootService.ts";
import { doctorCommand, runDoctor } from "./doctor.ts";
import { DatabaseMaintenance } from "../persistence/DatabaseMaintenance.ts";
import * as ProcessRunner from "../processRunner.ts";
import { acquireServerOwnership } from "../serverOwnership.ts";
import { makePersistedServerRuntimeState } from "../serverRuntimeState.ts";

// An empty home, so no boot service unit installed on this machine is read.
const layerHost = Layer.mergeAll(
  ProcessRunner.layer,
  Layer.effect(
    HostProcess.HomeDirectory,
    Effect.gen(function* () {
      return yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    }),
  ),
  Layer.succeed(HostProcess.Environment, {}),
).pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

it.effect("doctor --dry-run leaves the data directory and uploads alone", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-doctor-dry-run-" });
    const stateDir = path.join(baseDir, "userdata");
    const attachmentsDir = path.join(stateDir, "attachments");
    const upload = path.join(attachmentsDir, "upload.part");
    yield* fs.makeDirectory(attachmentsDir, { recursive: true });
    yield* fs.writeFileString(upload, "partial upload");
    yield* fs.utimes(upload, 0, 0);
    yield* TestClock.setTime(2 * 60 * 60 * 1_000);
    yield* SqlClient.SqlClient.pipe(
      Effect.flatMap((sql) => sql`CREATE TABLE fixture (id INTEGER)`),
      Effect.provide(NodeSqliteClient.layer({ filename: path.join(stateDir, "statev2.sqlite") })),
    );

    yield* Command.runWith(doctorCommand, { version: "0.0.0" })([
      "--base-dir",
      baseDir,
      "--fix",
      "--dry-run",
    ]).pipe(
      Effect.provide(
        ConfigProvider.layer(
          ConfigProvider.fromEnv({
            env: {
              SUPATERM_PORT: "3773",
              SUPATERM_TRACE_FILE: path.join(baseDir, "trace", "trace.ndjson"),
            },
          }),
        ),
      ),
    );

    assert.isTrue(yield* fs.exists(upload));
    assert.deepEqual(yield* fs.readDirectory(baseDir), ["userdata"]);
    assert.deepEqual((yield* fs.readDirectory(stateDir)).toSorted(), [
      "attachments",
      "statev2.sqlite",
    ]);
  }).pipe(Effect.provide(Layer.mergeAll(layerHost, NetService.layer))),
);

it.effect(
  "--fix locks the home while the service is paused, names a server that holds it, and --dry-run changes nothing",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const stateDir = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-doctor-" });
      const serverRuntimeStatePath = path.join(stateDir, "server-runtime.json");
      const calls: string[] = [];
      const services =
        yield* Effect.context<Effect.Services<ReturnType<typeof acquireServerOwnership>>>();
      // Stands in for a server launched for the same home, for example over SSH.
      const startServer = Effect.scoped(acquireServerOwnership(serverRuntimeStatePath)).pipe(
        Effect.result,
        Effect.map((result) =>
          calls.push(result._tag === "Success" ? "server started" : result.failure._tag),
        ),
        Effect.provide(services),
      );
      const doctor = (dryRun: boolean) =>
        runDoctor(
          { dbPath: path.join(stateDir, "statev2.sqlite"), serverRuntimeStatePath },
          { fix: true, dryRun, interactive: false },
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.mock(BootService.BootService)({
                withStopped: (operation) =>
                  Effect.sync(() => calls.push("pause")).pipe(
                    Effect.andThen(operation),
                    Effect.ensuring(Effect.sync(() => calls.push("resume"))),
                  ),
              }),
              Layer.mock(DatabaseMaintenance)({
                // An unconverted database: reclaiming space is recommended.
                inspect: () =>
                  Effect.succeed({
                    databaseBytes: 2000,
                    reclaimableBytes: 1000,
                    incrementalVacuumEnabled: false,
                  }),
                compact: () =>
                  startServer.pipe(
                    Effect.map(() => {
                      calls.push("compact");
                      return {
                        beforeBytes: 2000,
                        afterBytes: 1000,
                        deletedEventCount: 1,
                        pruneSchedule: null,
                      };
                    }),
                  ),
              }),
            ),
          ),
        );
      yield* doctor(true);
      assert.deepEqual(calls, []);
      yield* doctor(false);
      yield* startServer;
      assert.deepEqual(calls, [
        "pause",
        "ServerAlreadyRunningError",
        "compact",
        "resume",
        "server started",
      ]);

      calls.length = 0;
      const state = yield* makePersistedServerRuntimeState({
        config: { host: undefined, devUrl: undefined },
        port: 3773,
      });
      const refused = yield* Effect.scoped(
        acquireServerOwnership(serverRuntimeStatePath).pipe(
          Effect.tap((owner) => owner.publish(state)),
          Effect.andThen(doctor(false)),
        ),
      ).pipe(Effect.flip);
      assert.equal(
        refused.message,
        `Stop Supaterm server process ${state.pid}, which the background service did not start, before compacting the database.`,
      );
      assert.deepEqual(calls, ["pause", "resume"]);
    }).pipe(Effect.provide(layerHost)),
);

it.effect("reports sizes just under the next unit in that unit", () =>
  Effect.gen(function* () {
    yield* runDoctor(
      { dbPath: "/test/statev2.sqlite", serverRuntimeStatePath: "/test/server-runtime.json" },
      { fix: false, dryRun: true },
    ).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.mock(BootService.BootService)({}),
          Layer.mock(DatabaseMaintenance)({
            inspect: () =>
              Effect.succeed({
                databaseBytes: 1024 ** 3 - 4096,
                reclaimableBytes: 1024 ** 2 - 512,
                incrementalVacuumEnabled: true,
                legacyDatabaseBytes: null,
                legacyOnlyRecords: null,
              }),
          }),
        ),
      ),
    );
    const [summary] = yield* TestConsole.logLines;
    assert.strictEqual(summary, "Database: 1.00 GiB, 1.0 MiB reclaimable.");
  }).pipe(Effect.provide(Layer.merge(layerHost, TestConsole.layer))),
);

it.effect("warns how long reclaiming can take and reports each step with its elapsed time", () =>
  Effect.gen(function* () {
    const output: string[] = [];
    const steps = [
      ["compact-events", "65 seconds"],
      ["vacuum", "701 seconds"],
      ["rebuild-search", "1 second"],
      ["checkpoint", "1 second"],
    ] as const;
    const stateDir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    const path = yield* Path.Path;
    yield* runDoctor(
      {
        dbPath: path.join(stateDir, "statev2.sqlite"),
        serverRuntimeStatePath: path.join(stateDir, "server-runtime.json"),
      },
      { fix: true, dryRun: false, interactive: false },
    ).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.mock(BootService.BootService)({
            withStopped: (operation) =>
              Effect.sync(() => output.push("<pause>")).pipe(
                Effect.andThen(operation),
                Effect.ensuring(Effect.sync(() => output.push("<resume>"))),
              ),
          }),
          Layer.mock(DatabaseMaintenance)({
            inspect: () =>
              Effect.succeed({
                databaseBytes: 12.8 * 1024 ** 3,
                reclaimableBytes: 0,
                incrementalVacuumEnabled: false,
              }),
            compact: (_databasePath, options) =>
              Effect.gen(function* () {
                for (const [step, duration] of steps) {
                  if (options?.onStep) yield* options.onStep(step);
                  yield* TestClock.adjust(duration);
                }
                return {
                  beforeBytes: 12.8 * 1024 ** 3,
                  afterBytes: 12.8 * 1024 ** 3,
                  deletedEventCount: 1,
                  pruneSchedule: null,
                };
              }),
          }),
        ),
      ),
      Effect.provideService(Console.Console, {
        ...globalThis.console,
        log: (...args: ReadonlyArray<unknown>) => {
          output.push(...args.join(" ").split("\n"));
        },
      }),
    );

    const paused = output.indexOf("<pause>");
    const resumed = output.indexOf("<resume>");
    assert.isAbove(paused, -1, "the repair must run with the service paused");
    const beforePause = output.slice(0, paused).join("\n");
    const description = beforePause.slice(beforePause.indexOf("Reclaim database space"));
    assert.include(description, "12.80 GiB", "the repair must state the database size up front");
    assert.match(description, /hour/, "the repair must warn it can take over an hour");
    const progress = output
      .slice(paused + 1, resumed)
      .flatMap((line) =>
        line.trim() === "" || line.trim().startsWith("Done")
          ? []
          : [/\[(\d+:\d{2})\]/.exec(line)?.[1] ?? `unprefixed: ${line}`],
      );
    assert.deepEqual(
      progress,
      ["0:00", "1:05", "12:46", "12:47"],
      "each compaction step must print one line with the elapsed time as it starts",
    );
    assert.include(output, "Done in 12:48: 12.80 GiB -> 12.80 GiB, 1 superseded event removed.");
  }).pipe(Effect.provide(layerHost)),
);

// Deletion is opt-in: without --prune-events doctor never previews or prunes, and a dry run with
// it reports what would go without touching the database. A prune that removes nothing never
// rewrites the file on its own, and one that cannot run yet is not offered.
const DUE = { _tag: "Due" as const, throughSequence: 1_200 };
const DUE_OUTPUT = [
  "1,100 of them would be removed.",
  "/home/statev2-before-pruning.sqlite",
  "cannot use the database afterwards",
];
it.effect.each([
  {
    case: "compacts without --prune-events",
    pruneEvents: false,
    dryRun: false,
    schedule: DUE,
    reclaimableBytes: 2 * 1024 ** 3,
    expected: ["compact:compact:always"],
    output: ["1,100 superseded events removed."],
  },
  {
    case: "previews a due prune",
    pruneEvents: true,
    dryRun: true,
    schedule: DUE,
    reclaimableBytes: 2 * 1024 ** 3,
    expected: ["preview"],
    output: DUE_OUTPUT,
  },
  {
    case: "prunes and reclaims",
    pruneEvents: true,
    dryRun: false,
    schedule: DUE,
    reclaimableBytes: 2 * 1024 ** 3,
    expected: ["preview", "compact:prune:always"],
    output: [...DUE_OUTPUT, "1,100 events older than a day removed."],
  },
  {
    case: "marks an unmarked log without a rewrite",
    pruneEvents: true,
    dryRun: false,
    schedule: { _tag: "Unmarked" as const },
    reclaimableBytes: 0,
    expected: ["preview", "compact:prune:when-deleted"],
    output: ["The first run only records where history ends", "history end recorded."],
  },
  {
    case: "offers nothing while the mark is under a day old",
    pruneEvents: true,
    dryRun: false,
    schedule: { _tag: "Waiting" as const, dueAt: DateTime.makeUnsafe("2026-11-26T00:00:00.000Z") },
    reclaimableBytes: 0,
    expected: ["preview"],
    output: ["can be removed after 2026-11-26T00:00:00.000Z", "Nothing to repair."],
  },
])(
  "--prune-events: $case",
  ({ pruneEvents, dryRun, schedule, reclaimableBytes, expected, output }) =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const stateDir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const path = yield* Path.Path;
      const deletedEventCount = schedule._tag === "Due" ? 1_100 : 0;
      yield* runDoctor(
        {
          dbPath: path.join(stateDir, "statev2.sqlite"),
          serverRuntimeStatePath: path.join(stateDir, "server-runtime.json"),
        },
        { fix: true, dryRun, pruneEvents, interactive: false },
      ).pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.mock(BootService.BootService)({ withStopped: (operation) => operation }),
            Layer.mock(DatabaseMaintenance)({
              inspect: () =>
                Effect.succeed({
                  databaseBytes: 3 * 1024 ** 3,
                  reclaimableBytes,
                  incrementalVacuumEnabled: true,
                }),
              previewPrune: () =>
                Effect.sync(() => calls.push("preview")).pipe(
                  Effect.as({
                    schedule,
                    prunableEventCount: deletedEventCount,
                    eventCount: 1_300,
                    backup:
                      schedule._tag === "Due"
                        ? {
                            path: "/home/statev2-before-pruning.sqlite",
                            neededBytes: 1024 ** 3,
                            freeBytes: 8 * 1024 ** 3,
                          }
                        : null,
                  }),
                ),
              compact: (_databasePath, options) =>
                Effect.sync(() =>
                  calls.push(
                    `compact:${options?.history ?? "compact"}:${options?.vacuum ?? "always"}`,
                  ),
                ).pipe(
                  Effect.as({
                    beforeBytes: 3 * 1024 ** 3,
                    afterBytes: 1024 ** 3,
                    deletedEventCount,
                    pruneSchedule: pruneEvents ? schedule : null,
                  }),
                ),
            }),
          ),
        ),
      );
      assert.deepEqual(calls, expected);
      const printed = (yield* TestConsole.logLines).join("\n");
      for (const fragment of output) assert.include(printed, fragment);
      if (!pruneEvents) assert.notInclude(printed, "older than a day");
    }).pipe(Effect.provide(Layer.merge(layerHost, TestConsole.layer))),
);
