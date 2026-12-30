// oxlint-disable effecttsgo/node-builtin-import -- real processes stand in for servers and CLIs.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, expect, it } from "@effect/vitest";
import * as PosixProcessTree from "@supaterm/provider-acp/server/posixProcessTree";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import * as MacWorkerRecovery from "./macWorkerRecovery.ts";
import * as ProcessLauncher from "./ProcessLauncher.ts";
import * as ProviderProcesses from "./providerProcesses.ts";

// Real child processes stand in for servers and CLIs; only PIDs captured at spawn are signalled.
const ownedProcess = Effect.gen(function* () {
  const ready = yield* Deferred.make<void>();
  const exited = yield* Deferred.make<void>();
  const child = yield* Effect.acquireRelease(
    Effect.sync(() => {
      const child = NodeChildProcess.spawn(
        process.execPath,
        ["-e", 'process.stdin.resume(); process.send("ready");'],
        { stdio: ["pipe", "ignore", "ignore", "ipc"] },
      );
      child.once("message", () => Deferred.doneUnsafe(ready, Effect.void));
      child.once("error", (error) => Deferred.doneUnsafe(ready, Effect.die(error)));
      child.once("exit", () => Deferred.doneUnsafe(exited, Effect.void));
      return child;
    }),
    (child) =>
      Effect.sync(() => child.kill("SIGKILL")).pipe(Effect.andThen(Deferred.await(exited))),
  );
  yield* Deferred.await(ready);
  const pid = child.pid;
  assert(pid !== undefined);
  const controller = PosixProcessTree.makePosixProcessTreeController("linux");
  const identity = controller.identity(pid);
  assert(identity !== undefined);
  const boot = NodeFS.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
  return {
    pid,
    startTime: `${boot}:${identity.startTime}`,
    pgid: 0,
    running: () => {
      const observed = controller.identity(pid);
      return observed !== undefined && !PosixProcessTree.posixProcessIsZombie(observed);
    },
    stop: Effect.sync(() => child.kill("SIGKILL")).pipe(Effect.andThen(Deferred.await(exited))),
  };
});

describe.runIf(HostProcess.Platform.defaultValue() === "linux")("ProviderProcesses", () => {
  it.live("reaps only recorded CLIs of dead servers before startup completes", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const directory = NodePath.join(config.stateDir, "provider-processes");
      NodeFS.mkdirSync(directory, { recursive: true });
      type Identity = { readonly pid: number; readonly startTime: string };
      const record = (owner: Identity, processes: ReadonlyArray<Identity>) => {
        const instanceId = NodeCrypto.randomUUID();
        const recordPath = NodePath.join(directory, `${instanceId}.json`);
        NodeFS.writeFileSync(
          recordPath,
          JSON.stringify({
            version: 1,
            instanceId,
            hostname: NodeOS.hostname(),
            stateDir: config.stateDir,
            owner: { pid: owner.pid, startTime: owner.startTime },
            processes: processes.map(({ pid, startTime }) => ({ pid, startTime, pgid: 0 })),
          }),
        );
        return recordPath;
      };
      const pid1 = PosixProcessTree.makePosixProcessTreeController("linux").identity(1);
      assert(pid1 !== undefined);
      const boot = NodeFS.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
      const deadPid1 = { pid: 1, startTime: `${boot}:never` };
      const livePid1Path = record({ pid: 1, startTime: `${boot}:${pid1.startTime}` }, []);
      const deadPid1Path = record(deadPid1, []);
      const rejectedPid1Path = record(deadPid1, [deadPid1]);
      const pid1Only = yield* Effect.scoped(Layer.build(ProviderProcesses.layer));
      expect({
        hasOtherLiveOwner: Context.get(pid1Only, ProviderProcesses.ProviderProcesses)
          .hasOtherLiveOwner,
        livePid1Exists: NodeFS.existsSync(livePid1Path),
        deadPid1Exists: NodeFS.existsSync(deadPid1Path),
        rejectedPid1Exists: NodeFS.existsSync(rejectedPid1Path),
      }).toEqual({
        hasOtherLiveOwner: true,
        livePid1Exists: true,
        deadPid1Exists: false,
        rejectedPid1Exists: true,
      });
      const reused = (identity: Identity) => ({
        ...identity,
        startTime: identity.startTime.replace(/:\d+$/, ":1"),
      });
      const deadOwner = yield* ownedProcess;
      const liveOwner = yield* ownedProcess;
      const reusedOwner = yield* ownedProcess;
      const liveProvider = yield* ownedProcess;
      const reusedProvider = yield* ownedProcess;
      const orphan = yield* ownedProcess;
      const orphanOfReusedOwner = yield* ownedProcess;
      const unrecorded = yield* ownedProcess;
      record(liveOwner, [liveProvider]);
      record(deadOwner, [reused(reusedProvider)]);
      record(deadOwner, [orphan]);
      record(reused(reusedOwner), [orphanOfReusedOwner]);
      yield* deadOwner.stop;

      const context = yield* Layer.build(ProviderProcesses.layer);
      expect(Context.get(context, ProviderProcesses.ProviderProcesses).hasOtherLiveOwner).toBe(
        true,
      );

      expect({
        orphan: orphan.running(),
        orphanOfReusedOwner: orphanOfReusedOwner.running(),
        liveProvider: liveProvider.running(),
        reusedProvider: reusedProvider.running(),
        reusedOwner: reusedOwner.running(),
        unrecorded: unrecorded.running(),
      }).toEqual({
        orphan: false,
        orphanOfReusedOwner: false,
        liveProvider: true,
        reusedProvider: true,
        reusedOwner: true,
        unrecorded: true,
      });
    }).pipe(
      Effect.scoped,
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.provide(
        ServerConfig.layerTest(process.cwd(), { prefix: "supaterm-restart-ownership-" }).pipe(
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
    ),
  );

  it.live("sees a live server whose record has the hostname from before a rename", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const directory = NodePath.join(config.stateDir, "provider-processes");
      NodeFS.mkdirSync(directory, { recursive: true });
      const { pid, startTime } = yield* ownedProcess;
      const instanceId = NodeCrypto.randomUUID();
      NodeFS.writeFileSync(
        NodePath.join(directory, `${instanceId}.json`),
        JSON.stringify({
          version: 1,
          instanceId,
          hostname: `${NodeOS.hostname()}-before-rename`,
          stateDir: config.stateDir,
          owner: { pid, startTime },
          processes: [],
        }),
      );

      const context = yield* Layer.build(ProviderProcesses.layer);
      expect(Context.get(context, ProviderProcesses.ProviderProcesses).hasOtherLiveOwner).toBe(
        true,
      );
    }).pipe(
      Effect.scoped,
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.provide(
        ServerConfig.layerTest(process.cwd(), { prefix: "supaterm-renamed-host-" }).pipe(
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
    ),
  );

  it.live("registers providers spawned through the server's ProcessLauncher", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const directory = NodePath.join(config.stateDir, "provider-processes");
      const recordedPids = () =>
        NodeFS.readdirSync(directory)
          .filter((file) => file.endsWith(".json"))
          .flatMap(
            (file) =>
              (
                JSON.parse(NodeFS.readFileSync(NodePath.join(directory, file), "utf8")) as {
                  readonly processes: ReadonlyArray<{ readonly pid: number }>;
                }
              ).processes,
          )
          .map((entry) => entry.pid);

      const context = yield* Layer.build(ProviderProcesses.layer);
      const register = Context.get(context, ProviderProcesses.ProviderProcesses).register;
      assert(register !== undefined);

      const hosted = yield* spawner.spawn(
        ChildProcess.make(process.execPath, ["-e", "process.stdin.resume()"], {
          stdin: { stream: "pipe", endOnDone: false },
        }),
      );
      const launcherPid = yield* (yield* ProcessLauncher.ProcessLauncher).currentPid;
      expect(
        PosixProcessTree.makePosixProcessTreeController("linux").identity(hosted.pid)?.ppid,
      ).toBe(launcherPid);

      const forget = register(hosted.pid);
      expect(recordedPids()).toContain(hosted.pid);
      forget();
      expect(recordedPids()).not.toContain(hosted.pid);
      expect(() => register(process.pid)).toThrow("Cannot identify spawned provider");
    }).pipe(
      Effect.scoped,
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.provide(
        ServerConfig.layerTest(process.cwd(), { prefix: "supaterm-register-launcher-" }).pipe(
          Layer.provideMerge(ProcessLauncher.layerServer),
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
    ),
  );
});

describe.runIf(HostProcess.Platform.defaultValue() === "darwin")("macOS worker recovery", () => {
  it.live("stops an unmarked worker through the recovery helper after the owner crashes", () =>
    Effect.gen(function* () {
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const cli = `
        const worker = require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)"], {
          detached:true, env:{}, stdio:["ignore","inherit","ignore"]
        });
        worker.unref();
        process.send(worker.pid);
        process.on("disconnect",()=>process.exit(0));
      `;
      const script = `
        import {spawn} from "node:child_process";
        import {once} from "node:events";
        import * as Effect from "effect/Effect";
        import {makeWithRecovery} from "./macAgentWorkers.ts";
        const watch=await Effect.runPromise(makeWithRecovery(process.argv[1]));
        const cli=spawn(process.execPath,["-e",${JSON.stringify(cli)}],{stdio:["ignore","inherit","inherit","ipc"]});
        const [pid]=await once(cli,"message");
        watch.claude(cli.pid,crypto.randomUUID()).refresh();
        process.send(pid);
      `;
      const owner = NodeChildProcess.spawn(
        process.execPath,
        ["--input-type=module", "-e", script, stateDir],
        {
          cwd: new URL(".", import.meta.url),
          stdio: ["ignore", "pipe", "inherit", "ipc"],
        },
      );
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          owner.kill("SIGKILL");
        }),
      );
      const closed = new Promise<void>((resolve) => owner.once("close", () => resolve()));
      const ready = new Promise<unknown>((resolve, reject) => {
        owner.once("message", resolve);
        owner.once("error", reject);
      });
      owner.stdout?.resume();
      const pid = yield* Effect.promise(() => Promise.race([ready, closed]));
      assert(typeof pid === "number");
      assert.isTrue(process.kill(pid, 0));
      owner.kill("SIGKILL");
      yield* Effect.promise(() => closed);
      assert.throws(() => process.kill(pid, 0), /ESRCH/);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        ServerConfig.layerTest(process.cwd(), { prefix: "supaterm-mac-crash-" }).pipe(
          Layer.provide(NodeServices.layer),
        ),
      ),
    ),
  );
  it.live(
    "requires a dead owner, matching boot and birth, and the owner snapshot or live marker",
    () =>
      Effect.gen(function* () {
        const { stateDir } = yield* ServerConfig.ServerConfig;
        const directory = NodePath.join(stateDir, "mac-agent-workers");
        NodeFS.mkdirSync(directory, { recursive: true });
        const marker = "SUPATERM_CODEX_CLI=" + NodeCrypto.randomUUID();
        const owner = { pid: 201, birth: 1000 };
        const eligible = { pid: 202, birth: 2000 };
        const unmarked = { pid: 203, birth: 2000 };
        const reused = { pid: 204, birth: 2000 };
        const unknown = { pid: 205, birth: 2000 };
        const record = (boot: string, pid: number, workers: readonly (typeof eligible)[]) => {
          const file = NodePath.join(directory, NodeCrypto.randomUUID() + ".json");
          NodeFS.writeFileSync(
            file,
            JSON.stringify({
              version: 1,
              boot,
              owner: { ...owner, pid },
              launches: [{ marker, workers }],
            }),
            { mode: 0o600 },
          );
          return file;
        };
        const live = record("current", owner.pid, [eligible]);
        const reboot = record("earlier", 206, [eligible]);
        const pending = record("current", 206, [eligible, reused, unmarked, unknown]);
        const interrupted = pending + ".pending";
        const corrupt = NodePath.join(directory, NodeCrypto.randomUUID() + ".json");
        for (const file of [interrupted, corrupt]) {
          NodeFS.writeFileSync(file, "{", { mode: 0o600 });
          NodeFS.utimesSync(file, 1, 1);
        }
        const signalled: number[] = [];
        const recovery: Parameters<typeof MacWorkerRecovery.recover>[0] = {
          boot: "current",
          owner,
          state: ({ pid, birth }) =>
            pid === unknown.pid
              ? "unknown"
              : pid === 206 || (pid === reused.pid && birth === reused.birth)
                ? "gone"
                : "live",
          marked: (pid, value) => pid !== unmarked.pid && value === marker,
          drain: (workers) =>
            Effect.sync(() => {
              signalled.push(...workers.map((worker) => worker.pid));
            }),
        };
        yield* MacWorkerRecovery.make(recovery, stateDir);
        assert.deepEqual(signalled, [eligible.pid]);
        assert.isTrue(NodeFS.existsSync(live));
        assert.isTrue(NodeFS.existsSync(pending));
        assert.isFalse(NodeFS.existsSync(reboot));
        assert.isFalse(NodeFS.existsSync(interrupted));
        assert.isFalse(NodeFS.existsSync(corrupt));
        const published = NodeCrypto.createHash("sha256")
          .update(NodeFS.readFileSync(pending))
          .digest("hex");
        signalled.length = 0;
        yield* MacWorkerRecovery.recover(recovery, pending, published);
        assert.deepEqual(signalled, [eligible.pid, unmarked.pid]);
        NodeFS.appendFileSync(pending, "\n");
        signalled.length = 0;
        yield* MacWorkerRecovery.recover(recovery, pending, published);
        assert.deepEqual(signalled, [eligible.pid]);
      }).pipe(
        Effect.provide(
          ServerConfig.layerTest(process.cwd(), { prefix: "supaterm-mac-recovery-" }).pipe(
            Layer.provide(NodeServices.layer),
          ),
        ),
      ),
  );
});
