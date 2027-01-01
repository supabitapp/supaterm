import type { ProviderInstanceEnvironment } from "@supaterm/contracts/providerInstance";
import type { ClaudeSettings } from "@supaterm/contracts/settings";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import {
  mergeProviderInstanceEnvironment,
  withVendorCliInstallPath,
} from "@supaterm/provider-core/server/instanceEnvironment";
import { expandHomePath } from "@supaterm/provider-core/server/pathExpansion";
import * as HostProcess from "@supaterm/shared/HostProcess";
import { fromLenientJson } from "@supaterm/shared/schemaJson";

import { parseGitfileTarget } from "../../project/worktreeContainer.ts";
import { readClaudeSettingsEnv } from "./ClaudeSkills.ts";

export const resolveClaudeHomePath = Effect.fn("resolveClaudeHomePath")(function* (
  config: Pick<ClaudeSettings, "homePath">,
  environment?: NodeJS.ProcessEnv,
  cwd?: string,
): Effect.fn.Return<string, never, Path.Path> {
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const homePath = config.homePath.trim();
  if (homePath.length > 0) {
    return path.resolve(expandHomePath(homePath, home));
  }
  // The spawned CLI receives this env var verbatim (env vars are never
  // shell-expanded), so a literal `~` stays literal, and a relative value is
  // resolved against the subprocess's cwd.
  const inherited = environment?.CLAUDE_CONFIG_DIR?.trim() ?? "";
  if (inherited.length > 0) {
    return cwd ? path.resolve(cwd, inherited) : path.resolve(inherited);
  }
  return path.resolve(path.join(home, ".claude"));
});

// `--resume` finds a transcript under any project directory, not only the one
// for the current cwd, so any copy means the session already exists.
export const hasClaudeTranscript = Effect.fn("hasClaudeTranscript")(function* (input: {
  readonly config: Pick<ClaudeSettings, "homePath">;
  readonly environment: NodeJS.ProcessEnv;
  readonly cwd: string | null;
  readonly sessionId: string;
}): Effect.fn.Return<boolean, never, FileSystem.FileSystem | Path.Path> {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const projectsDir = path.join(
    yield* resolveClaudeHomePath(input.config, input.environment, input.cwd ?? undefined),
    "projects",
  );
  const projects = yield* fileSystem
    .readDirectory(projectsDir)
    .pipe(Effect.orElseSucceed(() => []));
  const transcript = yield* Stream.fromIterable(projects).pipe(
    Stream.mapEffect(
      (project) =>
        fileSystem
          .exists(path.join(projectsDir, project, `${input.sessionId}.jsonl`))
          // Stray files beside the project directories fail with ENOTDIR.
          .pipe(Effect.orElseSucceed(() => false)),
      { concurrency: 16, unordered: true },
    ),
    Stream.filter((exists) => exists),
    Stream.runHead,
  );
  return Option.isSome(transcript);
});

export const resolveClaudePluginCachePath = Effect.fn("resolveClaudePluginCachePath")(function* (
  config: Pick<ClaudeSettings, "pluginCachePath">,
  environment?: NodeJS.ProcessEnv,
  cwd?: string,
) {
  const configured = config.pluginCachePath?.trim();
  const directory = configured || environment?.CLAUDE_CODE_PLUGIN_CACHE_DIR;
  if (!directory) return undefined;
  const path = yield* Path.Path;
  const expanded = expandHomePath(directory, yield* HostProcess.HomeDirectory);
  return configured || !cwd ? path.resolve(expanded) : path.resolve(cwd, expanded);
});

export const makeClaudeEnvironment = Effect.fn("makeClaudeEnvironment")(function* (
  config: Pick<ClaudeSettings, "homePath" | "pluginCachePath">,
  baseEnv: NodeJS.ProcessEnv = process.env,
): Effect.fn.Return<NodeJS.ProcessEnv, never, Path.Path> {
  const homePath = config.homePath.trim();
  const pluginCachePath = yield* resolveClaudePluginCachePath(config);
  if (!homePath && !pluginCachePath) return baseEnv;
  const environment = { ...baseEnv };
  if (homePath) {
    // Changing HOME hides macOS Keychain credentials; use CLAUDE_CONFIG_DIR to keep login access.
    environment.CLAUDE_CONFIG_DIR = yield* resolveClaudeHomePath(config);
  }
  if (pluginCachePath) environment.CLAUDE_CODE_PLUGIN_CACHE_DIR = pluginCachePath;
  return environment;
});

// A Claude Code session that launched Supaterm exports these. A claude spawned with them acts as part of
// that session: its session id, messaging socket and token, and effort.
const CLAUDE_HOST_SESSION_VARIABLES = [
  "CLAUDECODE",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_HOST_SESSION_ID",
  "CLAUDE_CODE_CHILD_SESSION",
  "CLAUDE_CODE_SESSION_ATTENDED",
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CLAUDE_CODE_MESSAGING_TOKEN",
  "CLAUDE_CODE_EXECPATH",
  "CLAUDE_CODE_DESKTOP_APP_VERSION",
  "CLAUDE_EFFORT",
  "CLAUDE_PID",
  "CLAUDE_AGENT_SDK_VERSION",
];

/**
 * Base env for the Claude processes Supaterm runs, before `makeClaudeEnvironment`.
 * Claude Code reads its entrypoint from the process env, not its settings `env`, so Supaterm applies that override itself.
 */
export const mergeClaudeProcessEnvironment = Effect.fn("mergeClaudeProcessEnvironment")(function* (
  config: Pick<ClaudeSettings, "homePath" | "enabled">,
  instanceEnvironment: ProviderInstanceEnvironment | undefined,
  hostEnvironment: NodeJS.ProcessEnv,
) {
  const baseEnvironment: NodeJS.ProcessEnv = {
    ...hostEnvironment,
    CLAUDE_CODE_ENTRYPOINT: "supaterm",
    // Undocumented. Without it Claude Code does not declare MCP Apps support to MCP servers, and
    // servers that check for it leave out their app-only tools.
    CLAUDE_CODE_MCP_APPS_HOST: "1",
  };
  for (const name of CLAUDE_HOST_SESSION_VARIABLES) delete baseEnvironment[name];
  const environment = yield* withVendorCliInstallPath(
    yield* mergeProviderInstanceEnvironment(instanceEnvironment, baseEnvironment),
  );
  // A turned-off Claude never runs, so its settings stay unread.
  if (!config.enabled) return environment;
  const settingsEntrypoint = (yield* readClaudeSettingsEnv(config, undefined, environment))
    .CLAUDE_CODE_ENTRYPOINT;
  return settingsEntrypoint
    ? { ...environment, CLAUDE_CODE_ENTRYPOINT: settingsEntrypoint }
    : environment;
});

/** managed-mcp.json excludes other MCP config and forbids --strict-mcp-config; omit the flag when present. */
export const hasClaudeManagedMcpConfig = Effect.fn("hasClaudeManagedMcpConfig")(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const platform = yield* HostProcess.Platform;
  const managedMcpConfigPath =
    platform === "darwin"
      ? "/Library/Application Support/ClaudeCode/managed-mcp.json"
      : platform === "win32"
        ? "C:\\Program Files\\ClaudeCode\\managed-mcp.json"
        : "/etc/claude-code/managed-mcp.json";
  return yield* fileSystem.exists(managedMcpConfigPath).pipe(Effect.orElseSucceed(() => false));
});

// A worktree's .git file points at <main>/.git/worktrees/<name>, whose commondir leads back to
// <main>/.git. A bare repository has no main checkout, so its worktree keeps its own file.
// Untraced because claudeLocalSettingsDirectory already owns the span.
const mainCheckoutRoot = Effect.fnUntraced(function* (checkout: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return yield* fileSystem.readFileString(path.join(checkout, ".git")).pipe(
    Effect.flatMap((pointer) => {
      const gitDir = parseGitfileTarget(pointer);
      if (gitDir === undefined) return Effect.succeed(checkout);
      const worktreeGitDir = path.resolve(checkout, gitDir);
      return fileSystem.readFileString(path.join(worktreeGitDir, "commondir")).pipe(
        Effect.map((commonDir) => {
          const common = path.resolve(worktreeGitDir, commonDir.trim());
          return path.basename(common) === ".git" ? path.dirname(common) : checkout;
        }),
      );
    }),
    Effect.orElseSucceed(() => checkout),
  );
});

// Claude Code keeps .claude/settings.local.json at the repository root, or in cwd outside a
// repository, on Windows, or when the root is home or its ownership cannot be verified.
export const claudeLocalSettingsDirectory = Effect.fn("claudeLocalSettingsDirectory")(function* (
  cwd: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if ((yield* HostProcess.Platform) === "win32") return cwd;
  for (let directory = cwd; ; directory = path.dirname(directory)) {
    const isCheckout = yield* fileSystem
      .exists(path.join(directory, ".git"))
      .pipe(Effect.orElseSucceed(() => false));
    if (isCheckout) {
      const root = yield* mainCheckoutRoot(directory);
      const uid = yield* HostProcess.UserId;
      if (root === cwd || root === (yield* HostProcess.HomeDirectory) || uid === undefined)
        return cwd;
      // Claude checks the directory itself and the two entries within it. Only .claude is optional.
      const local = path.join(root, ".claude");
      for (const entry of [root, path.join(root, ".git"), local]) {
        const stat = entry === root ? fileSystem.stat(entry) : fileSystem.lstat(entry);
        const owned = yield* stat.pipe(
          Effect.match({
            onFailure: (error) => entry === local && error.reason._tag === "NotFound",
            onSuccess: (info) => Option.contains(info.uid, uid),
          }),
        );
        if (!owned) return cwd;
      }
      return root;
    }
    if (path.dirname(directory) === directory) return cwd;
  }
});

export const decodeClaudeEnvSettings = Schema.decodeUnknownOption(
  fromLenientJson(
    Schema.StructWithRest(
      Schema.Struct({ env: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)) }),
      [Schema.Record(Schema.String, Schema.Unknown)],
    ),
  ),
);

// Highest precedence first, including the main checkout's local settings for linked worktrees.
export const claudeProjectSettingsPaths = Effect.fn("claudeProjectSettingsPaths")(function* (
  cwd: string | null,
  fileSystem: FileSystem.FileSystem,
  path: Path.Path,
  sources?: readonly string[],
) {
  if (cwd === null) return [];
  const project =
    sources === undefined || sources.includes("project")
      ? [path.join(cwd, ".claude", "settings.json")]
      : [];
  if (sources !== undefined && !sources.includes("local")) return project;
  const local = yield* claudeLocalSettingsDirectory(cwd).pipe(
    Effect.provideService(FileSystem.FileSystem, fileSystem),
    Effect.provideService(Path.Path, path),
  );
  return [
    path.join(local, ".claude", "settings.local.json"),
    ...(local === cwd ? [] : [path.join(cwd, ".claude", "settings.local.json")]),
    ...project,
  ];
});

// Only identify the credential. Project env must never be applied to machine-wide probes.
export const readClaudeProjectOAuthToken = Effect.fn("readClaudeProjectOAuthToken")(function* (
  cwd: string | null,
  fileSystem: FileSystem.FileSystem,
  path: Path.Path,
  sources: readonly string[],
) {
  for (const file of yield* claudeProjectSettingsPaths(cwd, fileSystem, path, sources)) {
    const raw = yield* fileSystem.readFileString(file).pipe(Effect.orElseSucceed(() => undefined));
    if (raw === undefined) continue;
    const settings = decodeClaudeEnvSettings(raw);
    const token =
      settings._tag === "Some" ? settings.value.env?.CLAUDE_CODE_OAUTH_TOKEN : undefined;
    if (typeof token === "string") return token;
  }
  return undefined;
});

// Only keys use the real path: the spawn keeps the literal path, which names the Keychain login.
const canonicalClaudeHomePath = Effect.fn("canonicalClaudeHomePath")(function* (
  config: Pick<ClaudeSettings, "homePath">,
  environment?: NodeJS.ProcessEnv,
): Effect.fn.Return<string, never, Path.Path | FileSystem.FileSystem> {
  const fileSystem = yield* FileSystem.FileSystem;
  const resolvedHomePath = yield* resolveClaudeHomePath(config, environment);
  return yield* fileSystem
    .realPath(resolvedHomePath)
    .pipe(Effect.orElseSucceed(() => resolvedHomePath));
});

/** Names the login, which lives in the home. Signing in or out stops every session under this key. */
export const makeClaudeCredentialKey = Effect.fn("makeClaudeCredentialKey")(function* (
  config: Pick<ClaudeSettings, "homePath">,
  environment?: NodeJS.ProcessEnv,
): Effect.fn.Return<string, never, Path.Path | FileSystem.FileSystem> {
  return `claude:home:${yield* canonicalClaudeHomePath(config, environment)}`;
});

export const makeClaudeContinuationGroupKey = Effect.fn("makeClaudeContinuationGroupKey")(
  function* (
    config: Pick<ClaudeSettings, "homePath">,
    environment?: NodeJS.ProcessEnv,
  ): Effect.fn.Return<string, never, Path.Path | FileSystem.FileSystem> {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    // Resuming needs only the session files, so instances whose homes or `projects` folders are linked
    // to one place can resume each other's sessions even when each keeps its own login.
    const sessionsPath = yield* fileSystem
      .realPath(path.join(yield* resolveClaudeHomePath(config, environment), "projects"))
      .pipe(
        // A new home has no `projects` folder until its first session.
        Effect.catch(() =>
          canonicalClaudeHomePath(config, environment).pipe(
            Effect.map((home) => path.join(home, "projects")),
          ),
        ),
      );
    return `claude:sessions:${sessionsPath}`;
  },
);

export const makeClaudeCapabilitiesCacheKey = Effect.fn("makeClaudeCapabilitiesCacheKey")(
  function* (
    config: Pick<ClaudeSettings, "binaryPath" | "homePath">,
    cwd?: string,
    environment?: NodeJS.ProcessEnv,
  ): Effect.fn.Return<string, never, Path.Path> {
    const resolvedHomePath = yield* resolveClaudeHomePath(config, environment);
    return `${config.binaryPath}\0${resolvedHomePath}\0${cwd ?? ""}`;
  },
);
