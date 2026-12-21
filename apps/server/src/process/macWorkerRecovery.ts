// oxlint-disable effecttsgo/node-builtin-import -- ownership must be published before the synchronous spawn and stop callbacks return.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { cliMarkerEnv } from "@supaterm/shared/AgentScope";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const ProcessIdentity = Schema.Struct({
  pid: Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 2147483647 })),
  birth: Schema.Int.check(Schema.isGreaterThan(0)),
});
type Identity = typeof ProcessIdentity.Type;
const OwnershipRecord = Schema.Struct({
  version: Schema.Literal(1),
  boot: Schema.String,
  owner: ProcessIdentity,
  launches: Schema.Array(
    Schema.Struct({
      marker: Schema.String.check(
        Schema.isPattern(new RegExp(`^(${Object.values(cliMarkerEnv).join("|")})=[0-9a-f-]{36}$`)),
      ),
      workers: Schema.Array(ProcessIdentity),
    }),
  ),
});
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(OwnershipRecord));

interface Recovery {
  readonly boot: string;
  readonly owner: Identity;
  readonly state: (worker: Identity) => "live" | "gone" | "unknown";
  readonly marked: (pid: number, marker: string) => boolean;
  readonly drain: (workers: readonly Identity[]) => Effect.Effect<void>;
}

const fingerprint = (data: string) => NodeCrypto.createHash("sha256").update(data).digest("hex");

function pruneStale(file: string, before: number) {
  try {
    const stat = NodeFS.lstatSync(file);
    if (stat.isFile() && stat.uid === process.getuid?.() && stat.mtimeMs < before) remove(file);
  } catch {}
}

function read(file: string, published?: string) {
  let fd: number | undefined;
  try {
    fd = NodeFS.openSync(
      file,
      NodeFS.constants.O_RDONLY | NodeFS.constants.O_NOFOLLOW | NodeFS.constants.O_NONBLOCK,
    );
    const stat = NodeFS.fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.uid !== process.getuid?.() ||
      (stat.mode & 0o077) !== 0 ||
      stat.size > 4 * 1024 * 1024
    )
      return;
    const data = NodeFS.readFileSync(fd, "utf8");
    return {
      record: decode(data),
      fromOwner: published !== undefined && fingerprint(data) === published,
    };
  } catch {
    return;
  } finally {
    if (fd !== undefined) NodeFS.closeSync(fd);
  }
}

const remove = (file: string) => {
  try {
    NodeFS.unlinkSync(file);
  } catch {}
};

export const recover = Effect.fn("MacWorkerRecovery.recover")(function* (
  recovery: Recovery,
  file: string,
  published?: string,
) {
  if (
    NodePath.basename(NodePath.dirname(file)) !== "mac-agent-workers" ||
    !/^[0-9a-f-]{36}\.json$/.test(NodePath.basename(file))
  )
    return;
  const snapshot = read(file, published);
  if (!snapshot) return pruneStale(file, (yield* Clock.currentTimeMillis) - 86400000);
  if (!recovery.boot) return;
  const { record, fromOwner } = snapshot;
  if (record.boot !== recovery.boot) return remove(file);
  if (fromOwner) {
    for (let attempt = 0; attempt < 10 && recovery.state(record.owner) !== "gone"; attempt++) {
      yield* Effect.sleep("50 millis");
    }
  }
  if (recovery.state(record.owner) !== "gone") return;
  const eligible: Identity[] = [];
  for (const { marker, workers } of record.launches) {
    for (const worker of workers) {
      if (worker.pid === process.pid || worker.birth < record.owner.birth) continue;
      if (recovery.state(worker) === "live" && (fromOwner || recovery.marked(worker.pid, marker)))
        eligible.push(worker);
    }
  }
  yield* recovery.drain(eligible);
  if (
    record.launches.every(({ workers }) =>
      workers.every((worker) => recovery.state(worker) === "gone"),
    )
  )
    remove(file);
});

function entries(directory: string) {
  try {
    NodeFS.mkdirSync(directory, { recursive: true, mode: 0o700 });
    return NodeFS.readdirSync(directory);
  } catch {
    return undefined;
  }
}

export const make = Effect.fn("MacWorkerRecovery.make")(function* (
  recovery: Recovery,
  stateDir: string,
) {
  const directory = NodePath.join(stateDir, "mac-agent-workers");
  const file = NodePath.join(directory, NodeCrypto.randomUUID() + ".json");
  const executable = yield* HostProcess.ExecutablePath;
  const entry = (yield* HostProcess.IsExecutable)
    ? []
    : [
        NodeURL.fileURLToPath(
          new URL(import.meta.url.endsWith(".ts") ? "../bin.ts" : "./bin.mjs", import.meta.url),
        ),
      ];
  const environment = yield* HostProcess.Environment;
  const records = new Map<string, readonly Identity[]>();
  let watcher: NodeChildProcess.ChildProcess | undefined;
  const arm = (digest: string) => {
    if (watcher) {
      watcher.stdin?.write(digest + "\n");
      return;
    }
    const child = NodeChildProcess.spawn(
      "/bin/sh",
      [
        "-c",
        'last=$1; shift; while read -r line; do [ "$line" = done ] && exit 0; last=$line; done; exec "$@" "$last"',
        "supaterm-worker-recovery",
        digest,
        executable,
        ...entry,
        "__recover-agent-workers",
        file,
      ],
      {
        stdio: ["pipe", "ignore", "ignore"],
        detached: true,
        env: {
          ...environment,
          ELECTRON_RUN_AS_NODE: "1",
          NODE_OPTIONS: undefined,
          WATCH_REPORT_DEPENDENCIES: undefined,
        },
      },
    );
    watcher = child;
    child.unref();
    const clear = () => {
      if (watcher === child) watcher = undefined;
    };
    child.once("error", clear);
    child.once("exit", clear);
    child.stdin?.on("error", clear);
  };
  const files = entries(directory);
  if (!files) yield* Effect.logWarning("Could not open the macOS worker recovery directory");
  for (const entry of files ?? []) {
    if (!/^[0-9a-f-]{36}\.json(?:\.pending)?$/.test(entry)) continue;
    const path = NodePath.join(directory, entry);
    if (entry.endsWith(".pending")) pruneStale(path, (yield* Clock.currentTimeMillis) - 86400000);
    else yield* recover(recovery, path);
  }
  let previous = "";
  return (marker: string, workers: readonly Identity[]) => {
    if (!workers.length && !records.has(marker)) return;
    if (workers.length) records.set(marker, workers);
    else records.delete(marker);
    if (!records.size) {
      remove(file);
      watcher?.stdin?.end("done\n");
      watcher = undefined;
      previous = "";
      return;
    }
    try {
      const data = JSON.stringify({
        version: 1,
        boot: recovery.boot,
        owner: recovery.owner,
        launches: Array.from(records, ([marker, workers]) => ({ marker, workers })),
      } satisfies typeof OwnershipRecord.Type);
      if (previous === data && watcher) return;
      const temporary = file + ".pending";
      NodeFS.writeFileSync(temporary, data, { mode: 0o600, flag: "wx" });
      NodeFS.renameSync(temporary, file);
      arm(fingerprint(data));
      previous = data;
    } catch {
      remove(file + ".pending");
    }
  };
});
