// oxlint-disable-next-line effecttsgo/node-builtin-import -- a sync probe decides which real-shell suites run.
import * as NodeChildProcess from "node:child_process";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, expect, it } from "@effect/vitest";
import { ProjectId } from "@supaterm/contracts/baseSchemas";
import type { TerminalEvent } from "@supaterm/contracts/terminal";
import * as PtyAdapter from "@supaterm/shared/PtyAdapter";
import { SpawnExecutableResolution } from "@supaterm/shared/shell";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as IdAllocator from "@supaterm/provider-core/server/IdAllocator";
import * as ServerConfig from "../config.ts";
import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import * as EffectOutbox from "../orchestration-v2/EffectOutbox.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as EventStore from "../orchestration-v2/EventStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ThreadViewers from "../orchestration-v2/ThreadViewers.ts";
import * as TurnItemPositionStore from "../orchestration-v2/TurnItemPositionStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import * as LayoutCommandApprovalWrites from "../workspace/LayoutCommandApprovalWrites.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as ProjectEnrichmentService from "./ProjectEnrichmentService.ts";
import * as ProjectFaviconResolver from "./ProjectFaviconResolver.ts";
import * as ProjectService from "./ProjectService.ts";
import * as ProjectSetupScriptRunner from "./ProjectSetupScriptRunner.ts";
import * as RepositoryIdentityResolver from "./RepositoryIdentityResolver.ts";
import * as SupatermProjectFileLoader from "./SupatermProjectFileLoader.ts";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const threadId = "thread-1";
const terminalId = "setup-setup";

class FakePtyProcess implements PtyAdapter.PtyProcess {
  readonly pid: number;
  private readonly dataListeners = new Set<(data: string) => void>();
  private readonly exitListeners = new Set<(event: PtyAdapter.PtyExitEvent) => void>();
  killed = false;

  constructor(pid: number) {
    this.pid = pid;
  }

  write(): void {}

  resize(): void {}

  kill(): void {
    if (this.killed) return;
    this.killed = true;
    this.emitExit({ exitCode: 0, signal: 0 });
  }

  onData(callback: (data: string) => void): () => void {
    this.dataListeners.add(callback);
    return () => {
      this.dataListeners.delete(callback);
    };
  }

  onExit(callback: (event: PtyAdapter.PtyExitEvent) => void): () => void {
    this.exitListeners.add(callback);
    return () => {
      this.exitListeners.delete(callback);
    };
  }

  emitData(data: string): void {
    for (const listener of this.dataListeners) {
      listener(data);
    }
  }

  emitExit(event: PtyAdapter.PtyExitEvent): void {
    for (const listener of this.exitListeners) {
      listener(event);
    }
  }
}

const makeHarness = Effect.fn(function* (options: {
  readonly canStart?: Effect.Effect<boolean>;
  readonly previousSession?: boolean;
  /** `supaterm.json` in the project's checkout and in the thread's worktree, with nothing saved. */
  readonly files?: { readonly checkout: string; readonly worktree: string };
  readonly trigger?: "setup" | "done";
}) {
  const layerNode = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
  const nodeContext = yield* Layer.build(layerNode);
  const fs = Context.get(nodeContext, FileSystem.FileSystem);
  const path = Context.get(nodeContext, Path.Path);
  const tempRoot = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-setup-runner-" });
  const logsDir = path.join(tempRoot, "logs");
  const projectRoot = path.join(tempRoot, "repo");
  const worktreePath = path.join(projectRoot, ".supaterm", "worktrees", "feature");
  yield* fs.makeDirectory(worktreePath, { recursive: true });
  if (options.files !== undefined) {
    const { checkout, worktree } = options.files;
    yield* fs.writeFileString(path.join(projectRoot, "supaterm.json"), checkout);
    yield* fs.writeFileString(path.join(worktreePath, "supaterm.json"), worktree);
  }

  const listeners = new Set<(event: TerminalEvent) => Effect.Effect<void>>();
  const spawned: PtyAdapter.PtySpawnInput[] = [];
  const processes: FakePtyProcess[] = [];
  let nextPid = 9000;
  const outputLines = yield* Queue.unbounded<string>();
  const ptyAdapter: PtyAdapter.PtyAdapter["Service"] = {
    spawn: (input) =>
      Effect.sync(() => {
        spawned.push(input);
        const proc = new FakePtyProcess(nextPid++);
        processes.push(proc);
        return proc;
      }),
  };

  const realManager = yield* TerminalManager.makeWithOptions({
    logsDir,
    ptyAdapter,
    shellResolver: () => "/usr/bin/fish",
    subprocessInspector: () =>
      Effect.succeed({ hasRunningSubprocess: false, childCommand: null, processIds: [] }),
    foregroundProcessGroup: (pid) => Effect.succeed(pid),
    canonicalInput: () => Effect.succeed(false),
    processKillGraceMs: 1,
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.succeedContext(nodeContext),
        ProcessRunner.layer.pipe(Layer.provide(Layer.succeedContext(nodeContext))),
        Layer.succeed(SpawnExecutableResolution, (command) => command),
      ),
    ),
  );

  const waitForTerminalEvent = <A extends TerminalEvent>(
    predicate: (event: TerminalEvent) => event is A,
    trigger: Effect.Effect<void>,
  ) =>
    Effect.gen(function* () {
      const seen = yield* Deferred.make<A>();
      const unsubscribe = yield* realManager.subscribe((terminalEvent) =>
        predicate(terminalEvent)
          ? Deferred.succeed(seen, terminalEvent).pipe(Effect.asVoid)
          : Effect.void,
      );
      return yield* trigger.pipe(
        Effect.andThen(Deferred.await(seen)),
        Effect.ensuring(Effect.sync(unsubscribe)),
      );
    });

  if (options.previousSession) {
    yield* realManager.open({ threadId, terminalId, cwd: worktreePath });
  }

  const terminals = Layer.succeed(
    TerminalManager.TerminalManager,
    TerminalManager.TerminalManager.of({
      ...realManager,
      subscribe: (listener) =>
        realManager.subscribe(listener).pipe(
          Effect.map((unsubscribe) => {
            listeners.add(listener);
            return () => {
              listeners.delete(listener);
              unsubscribe();
            };
          }),
        ),
    }),
  );

  const layerDatabase = SqlitePersistence.layerMemory;
  const layerSettings = ServerSettings.layerTest();
  const layerWorkspacePaths = WorkspacePaths.layer.pipe(Layer.provide(NodeServices.layer));
  const layerConfig = ServerConfig.layerTest(projectRoot, {
    prefix: "supaterm-setup-runner-config-",
  }).pipe(Layer.provide(layerNode));
  const layerProjectionStore = ProjectionStore.layer.pipe(
    Layer.provide(NodeCrypto.layerDigest),
    Layer.provide(layerDatabase),
  );
  const layerEventSink = EventSink.layerFromStores.pipe(
    Layer.provide(
      Layer.mergeAll(
        EventStore.layer,
        ProjectStore.layer,
        CommandReceiptStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest)),
        EffectOutbox.layer,
        TurnItemPositionStore.layer,
        layerProjectionStore,
        ThreadViewers.layer,
      ).pipe(Layer.provide(layerDatabase)),
    ),
  );
  const layerProjectService = ProjectService.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        ProjectStore.layer,
        layerProjectionStore,
        layerEventSink,
        IdAllocator.layer,
        layerConfig,
        layerSettings,
        ProjectEnrichmentService.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(RepositoryIdentityResolver.RepositoryIdentityResolver, {
                resolve: () => Effect.succeed(null),
              }),
              ProjectFaviconResolver.layer.pipe(
                Layer.provide(
                  Layer.mergeAll(
                    layerWorkspacePaths,
                    SupatermProjectFileLoader.layer.pipe(Layer.provide(NodeServices.layer)),
                    NodeServices.layer,
                  ),
                ),
              ),
            ),
          ),
        ),
      ).pipe(
        Layer.provideMerge(layerDatabase),
        Layer.provideMerge(layerWorkspacePaths),
        Layer.provideMerge(layerNode),
      ),
    ),
  );
  const context = yield* Layer.build(
    Layer.merge(ProjectSetupScriptRunner.layer, LayoutCommandApprovalWrites.layer).pipe(
      Layer.provide(
        Layer.mergeAll(
          layerDatabase,
          terminals,
          layerProjectService,
          layerProjectionStore,
          layerSettings,
          layerNode,
        ),
      ),
    ),
  );
  const runner = Context.get(context, ProjectSetupScriptRunner.ProjectSetupScriptRunner);
  const approvals = Context.get(context, LayoutCommandApprovalWrites.LayoutCommandApprovalWrites);
  const approve = (kind: "setup" | "done", command: string) =>
    approvals.set({ projectId: ProjectId.make("project-1"), approvals: [{ kind, command }] });
  const start = runner.runForThread({
    threadId,
    worktreePath,
    ...(options.canStart ? { canStart: options.canStart } : {}),
    ...(options.trigger ? { trigger: options.trigger } : {}),
    observeCompletion: { onOutputLine: (line) => Queue.offer(outputLines, line) },
    project: {
      id: ProjectId.make("project-1"),
      workspaceRoot: projectRoot,
      scripts: options.files
        ? []
        : [
            {
              id: "setup",
              name: "Setup",
              command: "vp i\r\nvp run build",
              icon: "configure",
              runOnWorktreeCreate: true,
            },
          ],
    },
  });
  const emitOutput = (data: string) =>
    Effect.suspend(() => {
      const proc = processes.at(-1);
      if (!proc || proc.killed) return Effect.void;
      return waitForTerminalEvent(
        (terminalEvent): terminalEvent is Extract<TerminalEvent, { type: "output" }> =>
          terminalEvent.type === "output" && terminalEvent.data === data,
        Effect.sync(() => {
          proc.emitData(data);
        }),
      ).pipe(Effect.asVoid);
    });
  const emitExit = (exitCode: number, signal = 0) =>
    Effect.suspend(() => {
      const proc = processes.at(-1)!;
      return waitForTerminalEvent(
        (terminalEvent): terminalEvent is Extract<TerminalEvent, { type: "exited" }> =>
          terminalEvent.type === "exited" && terminalEvent.exitCode === exitCode,
        Effect.sync(() => proc.emitExit({ exitCode, signal })),
      ).pipe(Effect.asVoid);
    });
  return {
    start,
    approve,
    listeners,
    outputLines,
    emitOutput,
    emitExit,
    manager: realManager,
    spawned,
    processes,
  };
});

const setup = Effect.fn(function* (options: { readonly previousSession?: boolean } = {}) {
  const harness = yield* makeHarness(options);
  const result = yield* harness.start;
  const completion = result.status === "started" ? result.completion : undefined;
  if (!completion) return yield* Effect.die("setup did not start an observed run");
  return { ...harness, result, completion };
});

describe("ProjectSetupScriptRunner", () => {
  it.effect.each(["setup", "done"] as const)(
    "runs the %s action from the checkout's supaterm.json only as a person approved it",
    (trigger) =>
      Effect.gen(function* () {
        const file = (command: string) =>
          encodeJson({
            scripts: [{ name: "Declared", command, runOnWorktreeCreate: true, runOnDone: true }],
          });
        const { approve, start, spawned } = yield* makeHarness({
          trigger,
          files: { checkout: file("echo reviewed"), worktree: file("echo from-the-branch") },
        });
        const other = trigger === "setup" ? "done" : "setup";
        for (const approval of [
          Effect.void,
          approve(trigger, "echo from-the-branch"),
          approve(other, "echo reviewed"),
        ]) {
          yield* approval;
          expect(yield* start).toEqual({ status: "needs-approval" });
        }
        expect(spawned).toEqual([]);

        yield* approve(trigger, "echo reviewed");
        expect(yield* start).toMatchObject({ scriptCommand: "echo reviewed" });
        expect(spawned).toMatchObject([{ args: ["-c", "echo reviewed"] }]);
      }),
  );

  it.effect("runs setup as its terminal's process, whatever the user's shell is", () =>
    Effect.gen(function* () {
      const { completion, emitOutput, emitExit, manager, outputLines, processes, spawned } =
        yield* setup({ previousSession: true });
      expect(processes[0]?.killed).toBe(true);
      expect(spawned.at(-1)).toMatchObject({ shell: "bash", args: ["-c", "vp i\nvp run build"] });

      // Nothing runs below the script's own process, which must not make its terminal look idle.
      expect(yield* manager.hasActiveSubprocess({ threadId })).toBe(true);
      yield* manager.closeIdle({ threadId });
      expect(processes[1]?.killed).toBe(false);

      yield* emitOutput("\x1b[32mresolved\x1b[0m\r\ninstalled");
      yield* emitExit(0);
      expect(yield* completion).toMatchObject({ exitCode: 0 });
      expect(yield* Queue.takeAll(outputLines)).toEqual(["resolved", "installed"]);
      expect(yield* manager.listMetadata).toEqual([]);
    }),
  );

  it.effect.each([
    { ends: "fails", exitCode: 7, signal: 0, reported: 7 },
    { ends: "is killed", exitCode: 0, signal: 9, reported: 137 },
  ])("keeps the terminal of a script that $ends", ({ exitCode, signal, reported }) =>
    Effect.gen(function* () {
      const { completion, emitExit, manager } = yield* setup();
      yield* emitExit(exitCode, signal);
      expect(yield* completion).toMatchObject({ exitCode: reported });
      expect(yield* manager.listMetadata).toMatchObject([{ terminalId, status: "exited" }]);
    }),
  );

  it.effect("starts nothing once the script is no longer permitted", () =>
    Effect.gen(function* () {
      const { start, spawned, listeners } = yield* makeHarness({ canStart: Effect.succeed(false) });
      expect(yield* start).toEqual({ status: "refused" });
      expect(spawned).toEqual([]);
      expect(listeners.size).toBe(0);
    }),
  );

  it.effect("stops a running script when its wait is cancelled", () =>
    Effect.gen(function* () {
      const { completion, listeners, processes } = yield* setup();
      const fiber = yield* completion.pipe(Effect.forkChild({ startImmediately: true }));
      yield* Fiber.interrupt(fiber);
      expect(processes[0]?.killed).toBe(true);
      expect(listeners.size).toBe(0);
    }),
  );

  it.effect("does not close a failed replacement when an earlier run completes", () =>
    Effect.gen(function* () {
      const { completion, emitExit, manager, processes, start } = yield* setup();
      yield* emitExit(0);
      yield* start;
      expect(processes).toHaveLength(2);
      yield* emitExit(1);
      expect(yield* completion).toMatchObject({ exitCode: 0 });
      expect(yield* manager.listMetadata).toMatchObject([{ terminalId, exitCode: 1 }]);
    }),
  );
});

const pwshAvailable =
  NodeChildProcess.spawnSync("pwsh", ["-NoProfile", "-Command", "exit 0"]).status === 0;

const runPowerShell = (command: string) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make("pwsh", TerminalManager.powerShellCommandArgs(command)),
    );
    const [stdout, exitCode] = yield* Effect.all(
      [handle.stdout.pipe(Stream.decodeText(), Stream.mkString), handle.exitCode],
      { concurrency: "unbounded" },
    );
    return { exitCode: Number(exitCode), lines: stdout.split(/\r?\n/).filter(Boolean) };
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

describe.skipIf(!pwshAvailable)("PowerShell setup completion", () => {
  it.live.each([
    { name: "a failed cmdlet", command: "Get-Item ./.supaterm-missing-path", exitCode: 1 },
    { name: "a missing command", command: "supaterm-missing-command", exitCode: 1 },
    { name: "a throw", command: "Write-Output started\r\nthrow 'boom'", exitCode: 1 },
    { name: "a syntax error", command: "if (", exitCode: 1 },
    { name: "a native exit code", command: "pwsh -NoProfile -Command 'exit 7'", exitCode: 7 },
    {
      name: "a failed cmdlet after a native success",
      command: "pwsh -NoProfile -Command 'exit 0'\r\nGet-Item ./.supaterm-missing-path",
      exitCode: 1,
    },
    {
      name: "a successful statement after a native failure",
      command: "pwsh -NoProfile -Command 'exit 3'\r\nWrite-Output ok",
      exitCode: 3,
    },
    {
      name: "a failed cmdlet in a named block",
      command: "end {\r\n  Get-Item ./.supaterm-missing-path\r\n}",
      exitCode: 1,
    },
    { name: "a script of named blocks", command: "end {\r\n  Write-Output ok\r\n}", exitCode: 0 },
  ])("reports $exitCode for $name", ({ command, exitCode }) =>
    runPowerShell(command).pipe(Effect.map((result) => assert.equal(result.exitCode, exitCode))),
  );

  it.live("runs a multiline script with literal apostrophes", () =>
    runPowerShell(
      ['Write-Output "it\'s ready"', "Write-Output 'it\u2019\u2019s $literal'"].join("\r\n"),
    ).pipe(
      Effect.map((result) =>
        assert.deepEqual(result, { exitCode: 0, lines: ["it's ready", "it\u2019s $literal"] }),
      ),
    ),
  );
});
