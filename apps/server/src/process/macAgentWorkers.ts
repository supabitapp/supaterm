import { loadMacProcessAuditToken, macProcessFfi } from "@supaterm/shared/MacProcessAuditToken";
import { cliMarkerEnv, type CodexWorkers } from "@supaterm/shared/AgentScope";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as MacWorkerRecovery from "./macWorkerRecovery.ts";

interface Identity {
  readonly pid: number;
  readonly birth: number;
}

interface Worker extends Identity {
  readonly threadId?: string | undefined;
  readonly itemId?: string | undefined;
}

const isApplication = (executable: string) =>
  /\.app\/Contents\/(?!Developer\/)/i.test(executable) &&
  !/\.framework\/Versions\/[^/]+\/Resources\/Python\.app\/Contents\/MacOS\/Python$/i.test(
    executable,
  );
const LAUNCHD = 1;
const SZOMB = 5;
const PROC_PIDTBSDINFO = 3;
const PROC_BSDINFO_SIZE = 136;
const CTL_KERN = 1;
const KERN_PROCARGS2 = 49;

async function openNative() {
  const audit = await loadMacProcessAuditToken();
  const { load, open, DataType: D } = macProcessFfi();
  const library = "supaterm-mac-workers";
  open({ library, path: "/usr/lib/libSystem.B.dylib" });
  const bootId = Buffer.alloc(64);
  const bootSize = Buffer.alloc(8);
  bootSize.writeBigUInt64LE(BigInt(bootId.length));
  const boot =
    load({
      library,
      funcName: "sysctlbyname",
      retType: D.I32,
      paramsType: [D.String, D.U8Array, D.U8Array, D.BigInt, D.BigInt],
      paramsValue: ["kern.bootsessionuuid", bootId, bootSize, 0n, 0n],
    }) === 0
      ? bootId.toString("utf8", 0, 36)
      : "";
  const info = Buffer.alloc(PROC_BSDINFO_SIZE);
  const identity = (pid: number) => {
    const bytes = load({
      library,
      funcName: "proc_pidinfo",
      retType: D.I32,
      paramsType: [D.I32, D.I32, D.BigInt, D.U8Array, D.I32],
      paramsValue: [pid, PROC_PIDTBSDINFO, 1n, info, info.length],
    });
    if (bytes !== info.length || info.readUInt32LE(12) !== pid) return undefined;
    return {
      pid,
      zombie: info.readUInt32LE(4) === SZOMB,
      parent: info.readUInt32LE(16),
      birth: Number(info.readBigUInt64LE(120)) * 1_000_000 + Number(info.readBigUInt64LE(128)),
    };
  };
  const childPids = Buffer.alloc(64 * 1024);
  const children = (pid: number) => {
    const count = load({
      library,
      funcName: "proc_listchildpids",
      retType: D.I32,
      paramsType: [D.I32, D.U8Array, D.I32],
      paramsValue: [pid, childPids, childPids.length],
    });
    return Array.from({ length: Math.min(count, childPids.length / 4) }, (_, i) =>
      childPids.readUInt32LE(i * 4),
    );
  };
  const mib = Buffer.alloc(12);
  mib.writeInt32LE(CTL_KERN);
  mib.writeInt32LE(KERN_PROCARGS2, 4);
  const size = Buffer.alloc(8);
  const args = Buffer.alloc(256 * 1024);
  const thread = Buffer.from("CODEX_THREAD_ID=");
  const item = Buffer.from("CODEX_TOOL_CALL_ID=");
  const command = (pid: number, marker?: string) => {
    mib.writeInt32LE(pid, 8);
    size.writeBigUInt64LE(BigInt(args.length));
    const result = load({
      library,
      funcName: "sysctl",
      retType: D.I32,
      paramsType: [D.U8Array, D.U32, D.U8Array, D.U8Array, D.BigInt, D.BigInt],
      paramsValue: [mib, 3, args, size, 0n, 0n],
    });
    if (result !== 0) {
      args.fill(0);
      return;
    }
    const data = args.subarray(0, Number(size.readBigUInt64LE()));
    try {
      if (data.length < 5) return;
      let offset = data.indexOf(0, 4);
      if (offset < 0) return;
      while (data[offset] === 0) offset++;
      for (let n = data.readInt32LE(); n > 0; n--) {
        offset = data.indexOf(0, offset) + 1;
        if (!offset) return;
      }
      const expected = marker && Buffer.from(marker);
      let threadId: string | undefined;
      let itemId: string | undefined;
      let marked = false;
      while (offset < data.length && data[offset] !== 0) {
        const end = data.indexOf(0, offset);
        if (end < 0) break;
        const value = data.subarray(offset, end);
        if (expected && value.equals(expected)) marked = true;
        if (value.subarray(0, thread.length).equals(thread))
          threadId = value.toString("utf8", thread.length);
        if (value.subarray(0, item.length).equals(item))
          itemId = value.toString("utf8", item.length);
        offset = end + 1;
      }
      return { threadId, itemId, marked };
    } finally {
      data.fill(0);
    }
  };
  const state = (worker: Identity) => {
    const current = identity(worker.pid);
    if (current) return !current.zombie && current.birth === worker.birth ? "live" : "gone";
    try {
      process.kill(worker.pid, 0);
    } catch (e) {
      if (e instanceof Error && "code" in e && e.code === "ESRCH") return "gone";
    }
    return "unknown";
  };
  const signal = (worker: Identity, name: "SIGTERM" | "SIGKILL") => {
    const token = audit.read(worker.pid);
    if (!token || state(worker) !== "live") return;
    try {
      audit.signal(token, name);
    } catch {}
  };
  return {
    boot,
    identity,
    children,
    command,
    state,
    signal,
    executable: audit.executable,
  };
}

type Native = Awaited<ReturnType<typeof openNative>>;

function withDescendants(native: Native, workers: readonly Identity[]) {
  const found = new Map(workers.map((worker) => [worker.pid, worker]));
  for (const parent of found.values()) {
    if (native.state(parent) !== "live") continue;
    for (const pid of native.children(parent.pid)) {
      if (found.has(pid)) continue;
      const row = native.identity(pid);
      if (
        row?.parent === parent.pid &&
        row.birth >= parent.birth &&
        native.state(parent) === "live"
      )
        found.set(pid, { pid, birth: row.birth });
    }
  }
  return [...found.values()];
}

const drain = Effect.fn("MacAgentWorkers.drain")(function* (
  native: Native,
  targets: readonly Identity[],
) {
  const survivors = (workers: readonly Identity[]) =>
    withDescendants(native, workers).filter((worker) => native.state(worker) !== "gone");
  let remaining = survivors(targets);
  for (const signal of ["SIGTERM", "SIGKILL"] as const) {
    if (!remaining.length) break;
    for (const worker of remaining) native.signal(worker, signal);
    for (let i = 0; i < 20 && remaining.length; i++) {
      yield* Effect.sleep("50 millis");
      remaining = survivors(remaining);
    }
  }
  if (remaining.length)
    yield* Effect.logWarning("Agent workers still present after cleanup", {
      count: remaining.length,
    });
});

function watch(
  native: Native,
  pid: number,
  marker: string,
  identify: (pid: number, parent?: Worker) => Pick<Worker, "threadId" | "itemId"> | undefined,
  publish?: (workers: readonly Identity[]) => void,
) {
  const root = native.identity(pid);
  if (root?.parent !== process.pid) return;
  const tracked = new Map<number, Worker>();
  let changed = false;
  const save = () => {
    if (!changed) return;
    publish?.(Array.from(tracked.values(), ({ pid, birth }) => ({ pid, birth })));
    changed = false;
  };
  const remember = (worker: Worker) => {
    tracked.set(worker.pid, worker);
    changed = true;
  };
  const forget = (worker: Worker) => {
    tracked.delete(worker.pid);
    changed = true;
  };
  const isApp = (pid: number) => isApplication(native.executable(pid) ?? "");
  const refresh = () => {
    const pending: Worker[] = [root];
    const apps: Worker[] = [];
    for (const worker of tracked.values()) {
      if (native.state(worker) === "gone" || isApp(worker.pid)) forget(worker);
      else pending.push(worker);
    }
    for (const parent of pending) {
      if (native.state(parent) !== "live") continue;
      for (const child of native.children(parent.pid)) {
        if (tracked.has(child)) continue;
        const row = native.identity(child);
        if (row?.parent !== parent.pid || row.birth < parent.birth) continue;
        const owner = identify(child, parent);
        if (native.state(parent) !== "live" || native.state(row) !== "live") continue;
        const worker: Worker = { pid: child, birth: row.birth, ...owner };
        // An app can outlive its launcher and belong to the user, so it is never recorded.
        if (isApp(child)) {
          if (owner) apps.push(worker);
          continue;
        }
        pending.push(worker);
        if (owner) remember(worker);
      }
    }
    save();
    return apps;
  };
  let attached: readonly Identity[] = [];
  const capture = (owned: (worker: Worker) => boolean) => {
    for (const child of native.children(LAUNCHD)) {
      if (tracked.has(child)) continue;
      const row = native.identity(child);
      if (row?.parent !== LAUNCHD || row.birth < root.birth || isApp(child)) continue;
      const owner = native.command(child, marker)?.marked && identify(child);
      if (owner && native.state(row) === "live")
        remember({ pid: child, birth: row.birth, ...owner });
    }
    const apps = refresh();
    const targets = withDescendants(native, [
      ...attached,
      ...[...tracked.values(), ...apps].filter(owned),
    ]);
    return drain(native, targets).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          for (const worker of tracked.values())
            if (native.state(worker) === "gone") forget(worker);
          save();
        }),
      ),
    );
  };
  return {
    refresh,
    capture,
    adopt(child: number) {
      const row = native.identity(child);
      if (row?.parent !== process.pid) return;
      remember({ pid: child, birth: row.birth });
      save();
    },
    prepareClose() {
      const apps = refresh();
      attached = withDescendants(native, [...tracked.values(), ...apps]);
    },
    close: Effect.suspend(() => capture(() => true)),
  };
}

function watchCodex(
  native: Native,
  pid: number,
  marker: string,
  publish?: (workers: readonly Identity[]) => void,
): CodexWorkers | undefined {
  const monitor = watch(
    native,
    pid,
    marker,
    (child, parent) => {
      const command = native.command(child);
      const owner = command?.threadId && command.itemId ? command : parent;
      return owner?.threadId ? { threadId: owner.threadId, itemId: owner.itemId } : undefined;
    },
    publish,
  );
  return (
    monitor && {
      ...monitor,
      capture: (threadId, itemIds) =>
        monitor.capture(
          (worker) =>
            worker.threadId === threadId &&
            (itemIds === undefined || (worker.itemId !== undefined && itemIds.has(worker.itemId))),
        ),
    }
  );
}

const nativeBinding = Effect.gen(function* () {
  if ((yield* HostProcess.Platform) !== "darwin") return;
  return yield* Effect.tryPromise({
    try: openNative,
    catch: () => "macOS worker tracking unavailable" as const,
  }).pipe(Effect.catch((error) => Effect.logWarning(error).pipe(Effect.as(undefined))));
});

function recoveryFor(native: Native) {
  const owner = native.identity(process.pid);
  if (!owner || !native.boot) return;
  return {
    boot: native.boot,
    owner: { pid: owner.pid, birth: owner.birth },
    state: native.state,
    marked: (pid: number, marker: string) => native.command(pid, marker)?.marked === true,
    drain: (workers: readonly Identity[]) => drain(native, workers),
  };
}

export const recover = Effect.fn("MacAgentWorkers.recover")(function* (
  file: string,
  published?: string,
) {
  const native = yield* nativeBinding;
  const recovery = native && recoveryFor(native);
  if (recovery) yield* MacWorkerRecovery.recover(recovery, file, published);
});

export const makeWithRecovery = Effect.fn("MacAgentWorkers.makeWithRecovery")(function* (
  stateDir?: string,
) {
  const native = yield* nativeBinding;
  const recovery = native && recoveryFor(native);
  const publish =
    recovery && stateDir ? yield* MacWorkerRecovery.make(recovery, stateDir) : undefined;
  const publisher = (marker: string) =>
    publish ? (workers: readonly Identity[]) => publish(marker, workers) : undefined;
  return {
    codex: (pid: number, launchId: string) => {
      const marker = `${cliMarkerEnv.codex}=${launchId}`;
      return native && watchCodex(native, pid, marker, publisher(marker));
    },
    claude: (pid: number, launchId: string) => {
      const marker = `${cliMarkerEnv.claude}=${launchId}`;
      return native && watch(native, pid, marker, () => ({}), publisher(marker));
    },
  };
});

export const make = makeWithRecovery();
