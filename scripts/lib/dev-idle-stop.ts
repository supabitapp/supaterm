/** Stops a dev server no client has connected to for a while, so forgotten worktrees give their memory back. */

import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { processTreePids } from "./dev-memory-limit.ts";

export const DEFAULT_DEV_IDLE_STOP_MINUTES = 30;

export class DevRunnerIdleStopError extends Schema.TaggedError<DevRunnerIdleStopError>()(
  "DevRunnerIdleStopError",
  { idleMinutes: Schema.Number },
) {
  override get message(): string {
    return `No client connected to the dev server for ${this.idleMinutes} minutes, so it was stopped to free its memory. Start it again, or set --idle-stop-minutes (SUPATERM_DEV_IDLE_STOP_MINUTES; 0 turns this off).`;
  }
}

const portOf = (address: string) => address.slice(address.lastIndexOf(":") + 1);

/** `lsof -F n` prints each socket as `n<local>` or `n<local>-><remote>`. */
const socketNames = (output: string) =>
  output
    .split("\n")
    .filter((line) => line.startsWith("n"))
    .map((line) => line.slice(1));

/** Whether anything holds a connection to a port this process tree listens on. */
const clientConnected = Effect.fn("DevRunner.clientConnected")(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const processes = (yield* spawner.lines(ChildProcess.make("ps", ["-axo", "pid=,ppid="]))).map(
    (line) => {
      const [pid, ppid] = line.trim().split(/\s+/u).map(Number);
      return { pid: pid!, ppid: ppid! };
    },
  );
  const pids = [...processTreePids(process.pid, processes)].join(",");
  const sockets = (state: string) =>
    spawner
      .string(
        ChildProcess.make("lsof", ["-nP", "-a", "-p", pids, "-iTCP", `-sTCP:${state}`, "-Fn"]),
      )
      .pipe(Effect.map(socketNames));
  const listening = new Set((yield* sockets("LISTEN")).map(portOf));
  return (yield* sockets("ESTABLISHED")).some((name) =>
    listening.has(portOf(name.split("->")[0]!)),
  );
});

/**
 * Checks every minute whether a browser, desktop shell, tunnel or relay holds a connection to the
 * dev server, and fails once none has for `idleMinutes`. A failed check counts as connected.
 */
export const enforceDevIdleStop = Effect.fn("DevRunner.enforceDevIdleStop")(function* (
  idleMinutes: number,
) {
  if ((yield* HostProcess.Platform) === "win32" || idleMinutes <= 0) return yield* Effect.never;
  let idleSince = yield* Clock.currentTimeMillis;
  while (true) {
    yield* Effect.sleep("1 minute");
    const connected = yield* clientConnected().pipe(Effect.orElseSucceed(() => true));
    const now = yield* Clock.currentTimeMillis;
    if (connected) idleSince = now;
    else if (now - idleSince >= idleMinutes * 60_000) {
      return yield* new DevRunnerIdleStopError({ idleMinutes });
    }
  }
});
