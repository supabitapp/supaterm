// oxlint-disable effecttsgo/global-timers -- the SDK handshake is Promise-based and its startup deadline runs before an Effect resource exists
// oxlint-disable-next-line effecttsgo/node-builtin-import -- the type of the SDK's own child, which it spawns through Node.
import type * as NodeChildProcess from "node:child_process";
import * as NodeDiagnosticsChannel from "node:diagnostics_channel";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- FileSystem.realPath is Node's JS realpath; museCanonicalPath needs the native one.
import * as NodeFSP from "node:fs/promises";

import {
  spawnMspConnection,
  type CommandOptions,
  type Connection,
  type ProcessExit,
  type SpawnedMspConnection,
} from "@muse-code/sdk";
import type { RuntimeMode } from "@supaterm/contracts";
import { envTrampoline, supportsEnvChdir } from "@supaterm/shared/envTrampoline";
import * as HostProcess from "@supaterm/shared/HostProcess";
import { SpawnExecutableResolution } from "@supaterm/shared/shell";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

export class MuseSdkError extends Schema.TaggedError<MuseSdkError>()("MuseSdkError", {
  operation: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `Muse SDK ${this.operation} failed.`;
  }
}

export interface MuseSdkHost {
  readonly connection: Pick<
    Connection,
    "mintCommandId" | "onNotification" | "onServerRequest" | "onProtocolError" | "closed"
  > & {
    readonly command: (
      method: string,
      params: Record<string, unknown>,
      options?: CommandOptions,
    ) => Promise<Record<string, unknown>>;
    readonly request: (
      method: string,
      params?: Record<string, unknown>,
    ) => Promise<Record<string, unknown>>;
  };
  readonly initializeResult: Pick<SpawnedMspConnection["initializeResult"], "grantedCapabilities"> &
    Partial<Pick<SpawnedMspConnection["initializeResult"], "museHome">>;
  readonly exited: Promise<ProcessExit>;
  readonly stderrTail?: () => ReadonlyArray<string>;
  readonly close: () => Promise<void>;
}

export interface MuseLaunch {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
}

export interface MuseSdkHostOptions {
  readonly binaryPath: string;
  readonly launchArgs?: ReadonlyArray<string>;
  readonly launch?: MuseLaunch;
  readonly cwd?: string;
  readonly environment?: NodeJS.ProcessEnv;
  readonly runtimeMode?: RuntimeMode;

  readonly readOnly?: boolean;

  readonly sessionLogging?: boolean;
  readonly signal?: AbortSignal;
  readonly startupTimeoutMs?: number;
  readonly onProcessExit?: (exit: ProcessExit) => void;
  readonly onProcessSpawn?: (pid: number) => void;
}

import { makeMuseEnvironment } from "./capabilities.ts";
export { makeMuseEnvironment };

function museVerbatimPath(path: string): string {
  if (path.startsWith("\\\\?\\")) return path;
  return path.startsWith("\\\\") ? `\\\\?\\UNC\\${path.slice(2)}` : `\\\\?\\${path}`;
}

// Native realpath corrects filesystem case as well as resolving symlinks.
export const museCanonicalPath = Effect.fn("museCanonicalPath")(function* (path: string) {
  return yield* Effect.tryPromise({
    try: () => NodeFSP.realpath(path),
    catch: (cause) => new MuseSdkError({ operation: "realpath", cause }),
  }).pipe(Effect.orElseSucceed(() => path));
});

/**
 * On Windows Muse accepts only the verbatim canonical path, so resolve with the
 * native realpath, which unlike FileSystem.realPath fixes case and expands 8.3
 * names. Muse still starts in the plain path: cmd.exe cannot use a verbatim one.
 */
export const museWorkspaceRoot = Effect.fn("museWorkspaceRoot")(function* (path: string) {
  if ((yield* HostProcess.Platform) !== "win32") return yield* museCanonicalPath(path);
  const canonical = yield* Effect.tryPromise({
    try: () => NodeFSP.realpath(path),
    catch: (cause) => new MuseSdkError({ operation: "realpath", cause }),
  }).pipe(
    // A verbatim path takes `/` literally, so an unresolved root needs Windows separators.
    Effect.orElseSucceed(() => path.replaceAll("/", "\\")),
  );
  return museVerbatimPath(canonical);
});

function windowsEnvironmentValue(environment: NodeJS.ProcessEnv, name: string) {
  const key = Object.keys(environment).find(
    (candidate) => candidate.toUpperCase() === name.toUpperCase(),
  );
  return key === undefined ? undefined : environment[key];
}

/**
 * The SDK spawns without a shell, and on Windows Node then neither resolves a
 * bare `muse` with PATHEXT (ENOENT) nor runs a `.cmd` launcher (EINVAL). Resolve
 * the binary like any other command and run a `.cmd` or `.bat` under cmd.exe.
 */
export const museLaunch = Effect.fn("museLaunch")(function* (
  binaryPath: string,
  environment?: NodeJS.ProcessEnv,
): Effect.fn.Return<MuseLaunch> {
  if ((yield* HostProcess.Platform) !== "win32") return { command: binaryPath, args: [] };
  const env = environment ?? (yield* HostProcess.Environment);
  const resolveExecutable = yield* SpawnExecutableResolution;
  const resolved =
    (yield* Effect.promise(async () => resolveExecutable(binaryPath, "win32", env))) ?? binaryPath;
  if (!/\.(?:cmd|bat)$/i.test(resolved)) return { command: resolved, args: [] };
  const systemRoot = windowsEnvironmentValue(env, "SystemRoot");
  return {
    command:
      windowsEnvironmentValue(env, "ComSpec") ??
      (systemRoot ? `${systemRoot}\\System32\\cmd.exe` : "cmd.exe"),
    // /d skips cmd's AutoRun commands, which could write into Muse's stdout. cmd /c drops
    // the quotes from a command that starts with one and holds `&`, `@`, `^` or a
    // parenthesis, so a quoted path follows a bare `@` (echo off), which keeps them.
    args: [
      "/d",
      "/c",
      ...(/\s/.test(resolved) ? ["@", resolved] : [resolved.replace(/[()&<>@^|]/g, "^$&")]),
    ],
  };
});

export function museApprovalMode(runtimeMode: RuntimeMode) {
  return runtimeMode === "full-access" ? "allowAll" : "promptUnmatched";
}

export function musePermissionProfile(runtimeMode: RuntimeMode) {
  if (runtimeMode === "full-access") return ":unrestricted";
  return runtimeMode === "auto" ? ":auto-review" : ":ask-me";
}

export function museServeArgs(
  options: Pick<MuseSdkHostOptions, "readOnly" | "sessionLogging" | "runtimeMode">,
) {
  const args = ["serve"];
  if (options.readOnly) {
    args.push("--disable-shell", "--disable-write");
    if (options.sessionLogging !== true) args.push("--no-session-log");
  } else {
    args.push("--trust-workspace");
    if (options.runtimeMode === "full-access") args.push("--disable-sandbox");
  }
  return args;
}

export function museInitializeParams(readOnly = false) {
  return {
    clientInfo: { name: "supaterm", title: "Supaterm", version: "1" },
    capabilities: { requestedCapabilities: readOnly ? [] : ["sessionMcp"] },
  };
}

// The SDK keeps its host's ChildProcess private and reports its exit only after the handshake.
// Node publishes each one on this channel synchronously as it is constructed, before it has a pid.
function observingProcess<A>(
  { onProcessExit, onProcessSpawn }: Pick<MuseSdkHostOptions, "onProcessExit" | "onProcessSpawn">,
  spawn: () => A,
): A {
  const started: Array<NodeChildProcess.ChildProcess> = [];
  const record = (message: unknown) => {
    if (started.length > 0 || !Predicate.hasProperty(message, "process")) return;
    const child = message.process as NodeChildProcess.ChildProcess;
    started.push(child);
    child.once("exit", (code, signal) => onProcessExit?.({ code, signal }));
  };
  NodeDiagnosticsChannel.subscribe("child_process", record);
  try {
    const spawned = spawn();
    const pid = started[0]?.pid;
    if (pid !== undefined) onProcessSpawn?.(pid);
    return spawned;
  } finally {
    NodeDiagnosticsChannel.unsubscribe("child_process", record);
  }
}

export async function createMuseSdkHost(
  options: MuseSdkHostOptions,
  spawn: typeof spawnMspConnection = spawnMspConnection,
): Promise<MuseSdkHost> {
  options.signal?.throwIfAborted();
  const launch = options.launch ?? { command: options.binaryPath, args: [] };
  const handshake = observingProcess(options, () =>
    spawn({
      command: launch.command,
      args: [...launch.args, ...(options.launchArgs ?? []), ...museServeArgs(options)],
      ...(options.cwd ? { cwd: options.cwd } : {}),

      env: options.environment ?? makeMuseEnvironment(),

      shutdownTimeoutMs: 10_000,
    }),
  );
  let closePromise: Promise<void> | undefined;
  const close = () => {
    options.signal?.removeEventListener("abort", onAbort);
    return (closePromise ??= handshake.close().then(() => undefined));
  };
  let rejectStartup: (reason: unknown) => void = () => {};
  const onAbort = () => {
    rejectStartup(options.signal?.reason ?? new Error("Muse SDK startup aborted."));
    void close().catch(() => {});
  };
  const interrupted = new Promise<never>((_resolve, reject) => {
    rejectStartup = reject;
  });
  options.signal?.addEventListener("abort", onAbort, { once: true });
  if (options.signal?.aborted) onAbort();
  const timer = setTimeout(
    () => rejectStartup(new Error("Muse SDK initialization timed out.")),
    options.startupTimeoutMs ?? 20_000,
  );
  timer.unref();
  try {
    const host = await Promise.race([
      handshake.initialize(museInitializeParams(options.readOnly)),
      interrupted,
    ]);
    if (host.initializeResult.schema?.version !== 1) {
      throw new Error("Muse SDK returned an unsupported protocol envelope version.");
    }

    return {
      connection: host.connection,
      initializeResult: host.initializeResult,
      exited: host.exited,
      stderrTail: () => handshake.child.stderrTail,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export const createMuseSdkHostEffect = Effect.fn("createMuseSdkHostEffect")(function* (
  options: Omit<MuseSdkHostOptions, "signal">,
  createHost: typeof createMuseSdkHost = createMuseSdkHost,
) {
  const native = options.launch ?? (yield* museLaunch(options.binaryPath, options.environment));
  // The Muse SDK hands libuv the cwd and the PATH search, which freeze the server while a
  // mount under either hangs; `env` does both in the child.
  const throughEnv =
    (yield* HostProcess.Platform) === "linux" && (yield* Effect.promise(supportsEnvChdir))
      ? envTrampoline(native.command, native.args, options.cwd)
      : undefined;
  const { cwd: _enteredByEnv, ...withoutCwd } = options;
  const hostOptions =
    throughEnv === undefined
      ? { ...options, launch: native }
      : { ...withoutCwd, launch: throughEnv };
  let startup: Promise<MuseSdkHost> | undefined;
  return yield* Effect.tryPromise({
    try: (signal) => {
      startup = createHost({ ...hostOptions, signal });
      return startup;
    },
    catch: (cause) => new MuseSdkError({ operation: "start", cause }),
  }).pipe(
    Effect.onInterrupt(() =>
      Effect.promise(async () => {
        await startup?.then(
          (host) => host.close(),
          () => {},
        );
      }),
    ),
  );
});
