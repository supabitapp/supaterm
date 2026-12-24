/** Stops a dev server no client has connected to for a while, so forgotten worktrees give their memory back. */

import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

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

/** Whether anything holds a connection to a port the dev server's process group listens on. */
const clientConnected = Effect.fn("DevRunner.clientConnected")(function* (groupId: number) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const child = yield* spawner.spawn(
    ChildProcess.make("lsof", ["-nP", "-a", "-g", String(groupId), "-iTCP", "-FnT", "-Ts"], {
      stdout: "pipe",
      stderr: "ignore",
    }),
  );
  const [output, exitCode] = yield* Effect.all(
    [Stream.mkString(Stream.decodeText(child.stdout)), child.exitCode],
    { concurrency: "unbounded" },
  );
  if (exitCode !== 0) return true;
  const listening = new Set<string>();
  const established = new Set<string>();
  let port = "";
  // Each socket is an `n<local>[-><remote>]` line followed by its `TST=<state>` line.
  for (const line of output.split("\n")) {
    if (line.startsWith("n")) port = portOf(line.slice(1).replace(/->.*/u, ""));
    else if (line === "TST=LISTEN") listening.add(port);
    else if (line === "TST=ESTABLISHED") established.add(port);
  }
  return [...established].some((each) => listening.has(each));
}, Effect.scoped);

/**
 * Checks every minute whether a browser, tunnel or iroh relay client holds a connection to the
 * dev server, and fails once none has for `idleMinutes`. An lsof error counts as connected.
 */
export const enforceDevIdleStop = Effect.fn("DevRunner.enforceDevIdleStop")(function* (
  groupId: number,
  idleMinutes: number,
) {
  if ((yield* HostProcess.Platform) === "win32" || idleMinutes <= 0) return yield* Effect.never;
  let idleSince = yield* Clock.currentTimeMillis;
  while (true) {
    yield* Effect.sleep("1 minute");
    const connected = yield* clientConnected(groupId).pipe(
      Effect.catch(() =>
        Effect.logWarning("[dev-runner] lsof could not run, so the idle stop is off.").pipe(
          Effect.andThen(Effect.never),
        ),
      ),
    );
    const now = yield* Clock.currentTimeMillis;
    if (connected) idleSince = now;
    else if (now - idleSince >= idleMinutes * 60_000) {
      return yield* new DevRunnerIdleStopError({ idleMinutes });
    }
  }
});
