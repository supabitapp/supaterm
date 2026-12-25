import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type { ServerInstallation } from "@supaterm/contracts/environment";
import * as HostProcess from "@supaterm/shared/HostProcess";
import { resolveCommandPath } from "@supaterm/shared/shell";
import { resolveSelfInvocation } from "@supaterm/shared/nodeRuntime";

import packageJson from "../../package.json" with { type: "json" };
import {
  findPosixLauncher,
  readPosixLauncherTarget,
  resolveLauncherPath,
} from "../service/pinnedRuntime.ts";

const PINNED_RUNTIME_ENTRY = /^(.*)\/runtime\/versions\/[^/]+\/supaterm$/;
const MAX_SYMLINK_HOPS = 40;

/** Follows a chain of links to the one that points into a runtime/versions dir, like the kernel would. */
export const followLauncherSymlinks = Effect.fn("invocation.followLauncherSymlinks")(function* (
  launchedAs: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  let current = launchedAs;
  for (let hop = 0; hop < MAX_SYMLINK_HOPS; hop++) {
    const link = yield* fs.readLink(current).pipe(Effect.option);
    if (Option.isNone(link)) return undefined;
    // A relative target resolves from the link's real directory, not the spelling that reached it.
    const realDir = yield* fs.realPath(path.dirname(current)).pipe(Effect.option);
    if (Option.isNone(realDir)) return undefined;
    const target = path.resolve(realDir.value, link.value);
    if (PINNED_RUNTIME_ENTRY.test(target)) {
      return { launcher: path.join(realDir.value, path.basename(current)), target };
    }
    current = target;
  }
  return undefined;
});

/** A launcher script execs the runtime itself, so look for the script that runs it. */
const findLauncherScript = Effect.fn("invocation.findLauncherScript")(function* (
  launchedAs: string,
  versionsDir: string,
) {
  const launcher = yield* findPosixLauncher({ launchedAs, versionsDir });
  // None for a runtime started directly, as SSH launches do, or through a copy.
  if (launcher === undefined) return undefined;
  const target = yield* readPosixLauncherTarget(launcher);
  return target === undefined ? undefined : { launcher, target };
});

export type CliRunner = "npx" | "pnpm dlx" | "bunx";

/** Detection is best-effort; callers must fail closed to a plain `supaterm` command. */
export function detectCliRunner(entryPath: string): CliRunner | null {
  const path = entryPath.replaceAll("\\", "/");
  if (path.includes("/_npx/")) {
    return "npx";
  }
  if (
    path.includes("/pnpm/dlx/") ||
    path.includes("/.pnpm/dlx/") ||
    path.includes("/pnpm-cache/dlx/")
  ) {
    return "pnpm dlx";
  }
  if (path.includes("/.bun/install/cache/") || path.includes("/bunx-")) {
    return "bunx";
  }
  return null;
}

const InstallManifest = Schema.Struct({
  name: Schema.String,
  version: Schema.String,
  bin: Schema.optionalKey(Schema.Struct({ supaterm: Schema.String })),
});
const decodeInstallManifest = Schema.decodeUnknownEffect(Schema.fromJsonString(InstallManifest));

/**
 * The npm launcher or source entry script this CLI started through, else its own path. Spawned
 * processes inherit `SUPATERM_NPM_LAUNCHER_PATH`, so a launcher counts only at this exact
 * version: a different `supaterm` run from an agent's shell must not claim to be the npm install.
 */
export const resolveEntryPath = Effect.gen(function* () {
  const npmLauncher = (yield* HostProcess.Environment).SUPATERM_NPM_LAUNCHER_PATH?.trim();
  if (npmLauncher) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const manifest = yield* fs
      .readFileString(path.join(path.dirname(npmLauncher), "../package.json"))
      .pipe(Effect.flatMap(decodeInstallManifest), Effect.option);
    if (
      Option.isSome(manifest) &&
      manifest.value.name === "supaterm" &&
      manifest.value.version === packageJson.version
    ) {
      return npmLauncher;
    }
  }
  if (yield* HostProcess.IsExecutable) return yield* HostProcess.ExecutablePath;
  return (yield* HostProcess.Arguments)[1] ?? "";
});

export const resolveServerInstallation = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const entry = yield* fs.realPath(yield* resolveEntryPath);
  const runtime = PINNED_RUNTIME_ENTRY.exec(entry);
  if (runtime) {
    const launchedAs = yield* resolveLauncherPath;
    if (launchedAs === undefined) return null;
    const isLink = yield* fs.readLink(launchedAs).pipe(Effect.isSuccess);
    const found = isLink
      ? yield* followLauncherSymlinks(launchedAs)
      : yield* findLauncherScript(launchedAs, path.join(runtime[1] || "/", "runtime/versions"));
    if (found === undefined) return null;
    const { launcher, target } = found;
    // Keep the home as the launcher spells it; `supaterm update` only repoints launchers into that spelling.
    const linked = PINNED_RUNTIME_ENTRY.exec(target);
    if (!linked || (yield* fs.realPath(linked[1] || "/")) !== (runtime[1] || "/")) return null;
    return {
      kind: "supaterm-launcher",
      launcher,
      baseDir: linked[1] || "/",
    } satisfies ServerInstallation;
  }
  const match = /^(.*)\/lib\/node_modules\/supaterm\/bin\/supaterm\.mjs$/.exec(entry);
  if (!match) {
    const runner = detectCliRunner(entry);
    return runner === null
      ? null
      : ({ kind: runner === "pnpm dlx" ? "pnpm-dlx" : runner } satisfies ServerInstallation);
  }
  if (platform === "win32") return null;
  const prefix = match[1] || "/";
  if (
    prefix.includes("/node_modules/") ||
    /\/(?:Cellar|Caskroom)\//i.test(prefix) ||
    /\/mise\/installs\/(?!node\/)[^/]+\//.test(prefix)
  )
    return null;

  const packageRoot = path.join(prefix, "lib/node_modules/supaterm");
  const manifest = yield* fs
    .readFileString(path.join(packageRoot, "package.json"))
    .pipe(Effect.flatMap(decodeInstallManifest));
  if (manifest.name !== "supaterm" || !manifest.bin) return null;
  const bin = yield* fs.realPath(path.join(packageRoot, manifest.bin.supaterm));
  const globalBin = yield* fs.realPath(path.join(prefix, "bin/supaterm"));
  if (globalBin !== bin || bin !== entry) return null;
  return { kind: "npm-global", prefix } satisfies ServerInstallation;
}).pipe(Effect.orElseSucceed(() => null));

/**
 * The literal spec the user typed (e.g. `supaterm@nightly`) is resolved away before
 * our process starts, so re-derive it from the running version: nightly builds
 * re-suggest the nightly channel, anything else suggests the bare package.
 */
function suggestedPackageSpec(version: string): string {
  const channel = /^[^-+]+-(nightly|preview)\./.exec(version)?.[1];
  return channel === undefined ? "supaterm" : `supaterm@${channel}`;
}

/**
 * Render a `supaterm <subcommand>` suggestion that matches how this process was
 * launched, so copy/pasting it actually works: `npx supaterm triage` suggests
 * `npx supaterm serve`, a global install suggests `supaterm serve`, and a nightly build
 * keeps the `@nightly` tag.
 */
function formatCliCommand(input: {
  readonly subcommand: string;
  readonly entryPath: string;
  readonly version: string;
}): string {
  const runner = detectCliRunner(input.entryPath);
  if (runner === null) {
    return `supaterm ${input.subcommand}`;
  }
  return `${runner} ${suggestedPackageSpec(input.version)} ${input.subcommand}`;
}

export const resolveCliCommand = (subcommand: string) =>
  Effect.map(resolveEntryPath, (entryPath) =>
    formatCliCommand({ subcommand, entryPath, version: packageJson.version }),
  );

const shellWord = (value: string) =>
  /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replaceAll("'", `'"'"'`)}'`;

/**
 * Quotes `value` for PowerShell, the default Windows terminal. Always quoted,
 * so a path reads the same whether or not it holds a space. Inside double
 * quotes `"` and its typographic forms (which also end the string) double,
 * and `$` and the backtick are escaped so nothing expands.
 */
const powershellWord = (value: string) =>
  `"${value
    .replaceAll("`", "``")
    .replaceAll("$", "`$")
    .replace(/["\u201C\u201D\u201E]/g, "$&$&")}"`;

/** Quotes a word for the host's shell: POSIX, or PowerShell on Windows. */
export const hostShellWord = (platform: NodeJS.Platform, value: string) =>
  platform === "win32" ? powershellWord(value) : shellWord(value);

const electronRunAsNodePrefix = (platform: NodeJS.Platform) =>
  platform === "win32" ? "$env:ELECTRON_RUN_AS_NODE=1; " : "env ELECTRON_RUN_AS_NODE=1 ";

/**
 * The words a person can type to run this install when `supaterm` is not on
 * PATH: the desktop app's `supaterm` shim, a standalone binary, or this
 * process's runtime and entrypoint, which an Electron runtime only runs as
 * Node with `ELECTRON_RUN_AS_NODE=1`.
 */
const resolveInstallLauncher = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const environment = yield* HostProcess.Environment;
  const shim = environment.SUPATERM_CLI_SHIM_PATH?.trim();
  if (shim && (yield* fs.exists(shim).pipe(Effect.orElseSucceed(() => false)))) {
    return Option.some({ words: [shim], runAsNode: false });
  }
  const invocation = yield* resolveSelfInvocation();
  if (invocation.entrypoint === undefined) {
    return Option.some({ words: [invocation.command], runAsNode: false });
  }
  if (!(yield* fs.exists(invocation.entrypoint).pipe(Effect.orElseSucceed(() => false)))) {
    return Option.none();
  }
  return Option.some({
    words: [invocation.command, invocation.entrypoint],
    runAsNode: environment.ELECTRON_RUN_AS_NODE === "1",
  });
});

/**
 * `supaterm <subcommand> <args>` for a person to run on this host, via this install's
 * `supaterm` on PATH, the package runner this process came from, or this install's launcher
 * path. `args` are quoted for the host's shell: POSIX, or PowerShell on Windows.
 */
export const resolveHostCliCommand = Effect.fn("invocation.resolveHostCliCommand")(function* (
  subcommand: string,
  args: ReadonlyArray<string> = [],
  systemPathOnly = false,
) {
  const platform = yield* HostProcess.Platform;
  const withArgs = (prefix: string) =>
    [prefix, ...args.map((arg) => hostShellWord(platform, arg))].join(" ");
  const command = yield* resolveCliCommand(subcommand);
  if (command !== `supaterm ${subcommand}`) return { command: withArgs(command), launcher: false };
  const onPath = yield* resolveCommandPath("supaterm");
  if (onPath !== null) {
    const path = yield* Path.Path;
    const shim = (yield* HostProcess.Environment).SUPATERM_CLI_SHIM_PATH?.trim();
    const fs = yield* FileSystem.FileSystem;
    const real = (file: string) => fs.realPath(file).pipe(Effect.orElseSucceed(() => null));
    // Windows `supaterm.cmd` shims are text files that never realpath to the executable they run.
    const own = shim
      ? yield* real(shim)
      : platform !== "win32" && (yield* HostProcess.IsExecutable)
        ? yield* resolveEntryPath.pipe(
            Effect.flatMap((entry) =>
              real(entry).pipe(Effect.map((resolved) => resolved ?? entry)),
            ),
          )
        : null;
    const realOnPath = own === null ? null : yield* real(onPath);
    const launcherTarget =
      own === null || realOnPath === null || realOnPath === own || platform === "win32"
        ? undefined
        : yield* readPosixLauncherTarget(realOnPath);
    const matchesLauncher =
      launcherTarget !== undefined &&
      path.isAbsolute(launcherTarget) &&
      (yield* real(launcherTarget)) === own;
    if (own === null || realOnPath === own || matchesLauncher) {
      const searchPath = (yield* HostProcess.Environment).PATH ?? "";
      // With an empty or relative PATH entry, plain `supaterm` depends on the directory it runs from.
      const cwdDependent =
        platform !== "win32" &&
        searchPath.length > 0 &&
        searchPath.split(":").some((entry) => !path.isAbsolute(entry));
      const outsideSystemPath =
        systemPathOnly && !ROOT_PATH_DIRECTORIES.includes(path.dirname(onPath));
      if (!cwdDependent && !outsideSystemPath)
        return { command: withArgs(command), launcher: false };
      const quoted = hostShellWord(platform, path.resolve(onPath));
      return { command: withArgs(`${quoted} ${subcommand}`), launcher: false };
    }
  }
  const launcher = yield* resolveInstallLauncher;
  if (Option.isNone(launcher)) return { command: withArgs(command), launcher: false };
  const quoted = launcher.value.words.map((word) => hostShellWord(platform, word)).join(" ");
  // PowerShell runs a quoted path only through the call operator.
  const call = platform === "win32" ? `& ${quoted}` : quoted;
  const runAsNode = launcher.value.runAsNode ? electronRunAsNodePrefix(platform) : "";
  return { command: withArgs(`${runAsNode}${call} ${subcommand}`), launcher: true };
});

/** A hint's command, run against the caller's `--base-dir` when one was given. */
export const resolveHostCliHint = (
  subcommand: string,
  baseDir: Option.Option<string>,
  args: ReadonlyArray<string> = [],
) =>
  resolveHostCliCommand(subcommand, [
    ...Option.match(baseDir, { onNone: () => [], onSome: (dir) => ["--base-dir", dir] }),
    ...args,
  ]).pipe(Effect.map(({ command }) => command));

export const resolveRootCliCommand = Effect.fn("invocation.resolveRootCliCommand")(function* (
  subcommand: string,
  args: ReadonlyArray<string> = [],
) {
  const executablePath = yield* HostProcess.ExecutablePath;
  const systemNode = ROOT_PATH_DIRECTORIES.some((directory) =>
    executablePath.startsWith(`${directory}/`),
  );
  const { command, launcher } = yield* resolveHostCliCommand(subcommand, args, systemNode);
  return launcher || systemNode ? `sudo ${command}` : `sudo env "PATH=$PATH" ${command}`;
});

const ROOT_PATH_DIRECTORIES = [
  "/usr/local/sbin",
  "/usr/local/bin",
  "/usr/sbin",
  "/usr/bin",
  "/sbin",
  "/bin",
];
