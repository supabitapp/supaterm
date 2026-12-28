import { ProjectId } from "@supaterm/contracts/baseSchemas";
import { OrchestratorMcpFailure } from "@supaterm/contracts/orchestratorMcp";
import { ProjectTrackedFolders } from "@supaterm/contracts/project";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Console from "effect/Console";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as References from "effect/References";
import * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";
import * as GlobalFlag from "effect/cli/GlobalFlag";

import * as ServerConfig from "../config.ts";
import { mcpToolSession, type McpToolSession } from "../mcp/AcpMcpStdioBridge.ts";
import { expandHomePath } from "../os-jank.ts";
import * as ProcessRunner from "../processRunner.ts";
import { readLiveServerRuntimeState } from "../serverRuntimeState.ts";
import { unsetInheritedRepositoryEnv } from "../vcs/VcsProcess.ts";
import {
  CliServerVersionMismatchError,
  requireMatchingServerVersion,
  resolveCliAuthConfig,
  resolveCliWorktreeHome,
} from "./config.ts";
import { failServerNotRunning } from "./serverNotRunning.ts";

export class CliServerUnreachableError extends Schema.TaggedError<CliServerUnreachableError>()(
  "CliServerUnreachableError",
  { origin: Schema.String, cause: Schema.Defect() },
) {
  override readonly [Runtime.errorReported] = false;
  override get message(): string {
    const reason = this.cause instanceof Error ? ` ${this.cause.message}` : "";
    return `Could not reach the Supaterm server at ${this.origin}.${reason}`;
  }
}

export class CliToolFailedError extends Schema.TaggedError<CliToolFailedError>()(
  "CliToolFailedError",
  { tool: Schema.String, detail: Schema.String },
) {
  override readonly [Runtime.errorReported] = false;
  override get message(): string {
    return this.detail;
  }
}

export class CliProjectNotFoundError extends Schema.TaggedError<CliProjectNotFoundError>()(
  "CliProjectNotFoundError",
  { identifier: Schema.String },
) {
  override readonly [Runtime.errorReported] = false;
  override get message(): string {
    return `No Supaterm project matches '${this.identifier}'. Pass a project id or a path inside a project.`;
  }
}

export class CliProjectAmbiguousError extends Schema.TaggedError<CliProjectAmbiguousError>()(
  "CliProjectAmbiguousError",
  { identifier: Schema.String, projects: Schema.Array(Schema.String) },
) {
  override readonly [Runtime.errorReported] = false;
  override get message(): string {
    return `'${this.identifier}' is in a git worktree shared by several projects: ${this.projects.join(", ")}. Pass a project id instead.`;
  }
}

export const ServerToolsErrors = [
  CliServerVersionMismatchError,
  CliServerUnreachableError,
  CliToolFailedError,
  CliProjectNotFoundError,
  CliProjectAmbiguousError,
] as const;

/**
 * These errors are expected outcomes for a script, so they print as one line
 * on stderr instead of the runtime's logged stack trace.
 */
export const reportExpectedErrors =
  (isExpected: (error: unknown) => error is { readonly message: string }) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.tapError((error) => (isExpected(error) ? Console.error(error.message) : Effect.void)),
    );

const decodeFailureText = Schema.decodeUnknownOption(Schema.fromJsonString(OrchestratorMcpFailure));

const ToolResult = Schema.Struct({
  isError: Schema.optional(Schema.Boolean),
  structuredContent: Schema.optional(Schema.Unknown),
  content: Schema.optional(
    Schema.Array(Schema.Struct({ type: Schema.String, text: Schema.optional(Schema.String) })),
  ),
});

const decodeToolResult = Schema.decodeUnknownEffect(ToolResult);

const toolFailureDetail = (result: typeof ToolResult.Type) => {
  const text = result.content?.find((part) => part.text !== undefined)?.text ?? "";
  return Option.match(decodeFailureText(text), {
    onNone: () => text || "The tool call failed.",
    onSome: (failure) => failure.message,
  });
};

const makeServerTools = (session: McpToolSession, origin: string) => {
  const unexpected = (tool: string) =>
    new CliToolFailedError({
      tool,
      detail: `The server sent an unexpected ${tool} result. Update the supaterm CLI to match the server.`,
    });
  return {
    origin,
    call: Effect.fn("cli.serverTools.callTool")(function* <S extends Schema.Decoder<unknown>>(
      tool: string,
      args: Readonly<Record<string, unknown>>,
      schema: S,
    ): Effect.fn.Return<S["Type"], CliServerUnreachableError | CliToolFailedError> {
      const raw = yield* session
        .call(tool, args)
        .pipe(Effect.mapError((cause) => new CliServerUnreachableError({ origin, cause })));
      const result = yield* decodeToolResult(raw).pipe(Effect.mapError(() => unexpected(tool)));
      if (result.isError === true) {
        return yield* new CliToolFailedError({ tool, detail: toolFailureDetail(result) });
      }
      return yield* Schema.decodeUnknownEffect(schema)(result.structuredContent).pipe(
        Effect.mapError(() => unexpected(tool)),
      );
    }),
  };
};
export type ServerTools = ReturnType<typeof makeServerTools>;

export const ServerToolSessionConnector = Context.Reference<typeof mcpToolSession>(
  "@supaterm/server/cli/serverTools/ServerToolSessionConnector",
  { defaultValue: () => mcpToolSession },
);

/**
 * Signs in as a short-lived MCP client of the running server, the same way an
 * outside agent does, and revokes that session when the command ends.
 */
export const withServerTools = Effect.fn("cli.serverTools.withServerTools")(function* <A, E, R>(
  flags: { readonly baseDir: Option.Option<string>; readonly json?: boolean },
  client: { readonly label: string; readonly name: string },
  run: (tools: ServerTools) => Effect.Effect<A, E, R>,
) {
  const logLevel = yield* GlobalFlag.LogLevel;
  const worktreeHome = yield* resolveCliWorktreeHome(flags.baseDir);
  const quietLogs = flags.json === true;
  const config = yield* resolveCliAuthConfig(
    { baseDir: worktreeHome === undefined ? flags.baseDir : Option.some(worktreeHome) },
    logLevel,
    { quietLogs },
  );
  const minimumLogLevel = quietLogs ? "Error" : config.logLevel;
  // Checked before the auth layer opens the database, so a home with no server
  // is left untouched.
  const runtimeState = yield* readLiveServerRuntimeState(config.serverRuntimeStatePath);
  if (Option.isNone(runtimeState)) {
    return yield* failServerNotRunning({
      baseDir: config.baseDir,
      explicitBaseDir: flags.baseDir,
      inLinkedWorktree: worktreeHome !== undefined,
    });
  }
  yield* requireMatchingServerVersion(runtimeState.value);
  const EnvironmentAuth = yield* Effect.promise(() => import("../auth/EnvironmentAuth.ts"));
  const origin = runtimeState.value.origin;
  return yield* Effect.gen(function* () {
    const environmentAuth = yield* EnvironmentAuth.EnvironmentAuth;
    const issued = yield* Effect.acquireRelease(
      environmentAuth.issueMcpClientSession({
        label: client.label,
        // The CLI runs as the machine's owner. A server from this build starts
        // new threads at the project's default mode, never at this ceiling.
        access: "full-access",
        peerLink: false,
        client: { deviceType: "bot" },
      }),
      (session) =>
        environmentAuth.revokeSession(session.sessionId).pipe(Effect.ignore({ log: true })),
    );
    const connectSession = yield* ServerToolSessionConnector;
    const session = yield* connectSession({
      endpoint: new URL("/mcp", origin).href,
      authorization: `Bearer ${issued.token}`,
      clientName: client.name,
    }).pipe(Effect.mapError((cause) => new CliServerUnreachableError({ origin, cause })));
    return yield* run(makeServerTools(session, origin));
  }).pipe(
    Effect.scoped,
    Effect.provideService(References.MinimumLogLevel, minimumLogLevel),
    Effect.provide(
      EnvironmentAuth.layerRuntime.pipe(
        Layer.provide(ServerConfig.layer(config)),
        Layer.provide(Layer.succeed(References.MinimumLogLevel, minimumLogLevel)),
      ),
    ),
  );
});

const ProjectListResult = Schema.Struct({
  projects: Schema.Array(
    Schema.Struct({
      id: ProjectId,
      title: Schema.String,
      workspaceRoot: Schema.String,
      trackedFolders: Schema.optional(ProjectTrackedFolders),
    }),
  ),
  nextCursor: Schema.NullOr(Schema.Int),
});

const listAllProjects = Effect.fn("cli.serverTools.listAllProjects")(function* (
  tools: ServerTools,
) {
  const projects: Array<(typeof ProjectListResult.Type)["projects"][number]> = [];
  let cursor: number | null = 0;
  while (cursor !== null) {
    const page: typeof ProjectListResult.Type = yield* tools.call(
      "supaterm_project_list",
      { cursor, limit: 100 },
      ProjectListResult,
    );
    projects.push(...page.projects);
    cursor = page.nextCursor;
  }
  return projects;
});

/** The checkouts of the git repository at `directory`, or none outside a repository. */
const listGitCheckouts = Effect.fn("cli.serverTools.listGitCheckouts")(function* (
  directory: string,
) {
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const env = unsetInheritedRepositoryEnv(process.env, yield* HostProcess.Platform);
  const list = (args: ReadonlyArray<string>) =>
    processRunner
      .run({
        command: "git",
        args: ["worktree", "list", "--porcelain", ...args],
        cwd: directory,
        env,
      })
      .pipe(
        Effect.option,
        Effect.map((result) =>
          Option.isSome(result) && result.value.code === 0 ? result.value.stdout : undefined,
        ),
      );
  // Pre-2.36 Git rejects worktree list -z; normalize its line output to NUL records.
  const stdout = (yield* list(["-z"])) ?? (yield* list([]))?.replaceAll("\n", "\0") ?? "";
  return stdout.split("\0\0").flatMap((record) => {
    const [first = "", ...attributes] = record.split("\0");
    const prunable = attributes.some((attribute) => attribute.startsWith("prunable"));
    return first.startsWith("worktree ") && !attributes.includes("bare") && !prunable
      ? [first.slice("worktree ".length)]
      : [];
  });
});

/**
 * A project id, or a path inside a project's folder (deepest project wins).
 * A path inside a git worktree resolves as the same path in the repository's
 * other checkouts.
 */
export const resolveProject = Effect.fn("cli.serverTools.resolveProject")(function* (
  tools: ServerTools,
  identifier: string,
) {
  const projects = yield* listAllProjects(tools);
  const byId = projects.find((project) => project.id === identifier);
  if (byId !== undefined) return byId;

  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  // Stored roots keep the path the project was added with, which may pass
  // through a symlink (macOS /tmp), so both sides compare as real paths.
  const realPath = (value: string) =>
    fileSystem.realPath(value).pipe(Effect.orElseSucceed(() => value));
  const requestedPath = path.resolve(
    yield* HostProcess.WorkingDirectory,
    yield* expandHomePath(identifier),
  );
  const resolveExisting = (value: string) =>
    fileSystem.realPath(value).pipe(
      Effect.catchReason("PlatformError", "NotFound", () => Effect.undefined),
      Effect.orElseSucceed(() => value),
    );
  const resolvedTarget = yield* resolveExisting(requestedPath);
  const target = resolvedTarget ?? requestedPath;
  const trimmedId = identifier.trim();
  if (resolvedTarget === undefined && trimmedId !== identifier) {
    const project = projects.find((project) => project.id === trimmedId);
    if (project !== undefined) return project;
  }
  const roots = yield* Effect.forEach(projects, (project) =>
    Effect.map(resolveExisting(project.workspaceRoot), (resolved) => ({
      project,
      root: resolved ?? project.workspaceRoot,
      absent: resolved === undefined,
    })),
  );
  const contains = (root: string, candidate: string) => {
    const relative = path.relative(root, candidate);
    return (
      relative === "" ||
      (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
    );
  };
  const containingRoots = (candidate: string, originalPath?: string) => {
    // Projects can register the same directory through separate symlinks.
    const matchingPathLength = (root: string) =>
      originalPath !== undefined && contains(root, originalPath) ? root.length : 0;
    return roots
      .filter(({ root }) => contains(root, candidate))
      .toSorted(
        (left, right) =>
          right.root.length - left.root.length ||
          matchingPathLength(right.project.workspaceRoot) -
            matchingPathLength(left.project.workspaceRoot),
      );
  };

  const projectNotFound = () => new CliProjectNotFoundError({ identifier });
  const selectProject = Effect.fnUntraced(function* (matches: typeof roots) {
    const [first, second] = matches;
    if (first === undefined) return yield* projectNotFound();
    // A Windows registration can keep different casing from the path returned by realPath.
    const sameRoot = (value: string) => path.relative(first.root, value) === "";
    if (!second || !sameRoot(second.root) || contains(first.project.workspaceRoot, requestedPath)) {
      return first.project;
    }
    // An unregistered symlink can lead into a folder registered under several names.
    // Prefer the physical path if registered, never the first alias in list order.
    const tied = matches.filter(({ root }) => sameRoot(root));
    const physical = tied.find(({ project }) => sameRoot(project.workspaceRoot));
    if (physical) return physical.project;
    return yield* new CliProjectAmbiguousError({
      identifier,
      projects: tied.map(({ project }) => `${project.title} (${project.id})`),
    });
  });
  const containing = containingRoots(target, requestedPath);
  if (resolvedTarget !== undefined && containing.length > 0) {
    return yield* selectProject(containing);
  }
  const containingMatch = containing[0];
  // A bare word that names nothing is a mistyped project id, not a file still to be created.
  const namesPath =
    path.isAbsolute(identifier) ||
    identifier.startsWith(".") ||
    identifier.startsWith("~") ||
    identifier.includes("/") ||
    identifier.includes(path.sep);
  if (resolvedTarget === undefined && !namesPath) {
    return yield* new CliProjectNotFoundError({ identifier: trimmedId });
  }
  const statIfExists = (value: string) =>
    fileSystem.stat(value).pipe(
      Effect.catchReason("PlatformError", "NotFound", () => Effect.undefined),
      Effect.mapError(projectNotFound),
    );
  // Git needs an existing cwd, so a path that doesn't exist yet resolves
  // through its nearest existing ancestor.
  let existing = target;
  let info = yield* statIfExists(existing);
  while (info === undefined) {
    const parent = path.dirname(existing);
    if (parent === existing) return yield* projectNotFound();
    existing = parent;
    info = yield* statIfExists(existing);
  }
  let gitDirectory = info.type === "File" ? path.dirname(target) : target;
  let checkoutTarget = target;
  if (resolvedTarget === undefined || existing !== target) {
    if (existing !== target && info.type !== "Directory") return yield* projectNotFound();
    gitDirectory = yield* realPath(existing);
    checkoutTarget = path.join(gitDirectory, path.relative(existing, target));
    if (info.type === "File") gitDirectory = path.dirname(gitDirectory);
    const canonical = containingRoots(checkoutTarget, requestedPath);
    if (canonical[0] !== undefined) {
      // A registration whose own root is absent only matches by spelling; keep it unless the
      // canonical match is closer.
      const depth = (root: string, candidate: string) => {
        const relative = path.relative(root, candidate);
        return relative === "" ? 0 : relative.split(path.sep).length;
      };
      return containingMatch?.absent &&
        depth(containingMatch.root, target) <= depth(canonical[0].root, checkoutTarget)
        ? containingMatch.project
        : yield* selectProject(canonical);
    }
  }
  if (containingMatch?.absent) return containingMatch.project;
  const resolveTrackedFolder = Effect.fnUntraced(function* (linkedTargets: readonly string[] = []) {
    const tracked = yield* Effect.forEach(projects, (project) =>
      Effect.gen(function* () {
        const trackedRoots = yield* Effect.forEach(
          (project.trackedFolders ?? []).filter((folder) => folder.discovered !== true),
          (folder) => realPath(folder.path),
        );
        return { project, trackedRoots };
      }),
    );
    const matches = new Map<ProjectId, (typeof projects)[number]>();
    for (const candidate of [checkoutTarget, ...linkedTargets]) {
      let deepest = 0;
      const closest = [];
      for (const { project, trackedRoots } of tracked) {
        for (const root of trackedRoots) {
          if (root.length < deepest || !contains(root, candidate)) continue;
          if (root.length > deepest) closest.length = 0;
          deepest = root.length;
          closest.push(project);
        }
      }
      for (const project of closest) matches.set(project.id, project);
      if (candidate === checkoutTarget && matches.size > 0) break;
    }
    const [match, ...others] = matches.values();
    if (match === undefined) return yield* projectNotFound();
    if (others.length > 0) {
      return yield* new CliProjectAmbiguousError({
        identifier,
        projects: [match, ...others].map((project) => `${project.title} (${project.id})`),
      });
    }
    return match;
  });
  const listed = yield* listGitCheckouts(gitDirectory).pipe(
    Effect.flatMap((paths) => Effect.forEach(paths, realPath)),
    Effect.provide(ProcessRunner.layer),
  );
  const ownCheckout = listed
    .filter((checkout) => contains(checkout, checkoutTarget))
    .toSorted((left, right) => right.length - left.length)[0];
  if (ownCheckout === undefined) return yield* resolveTrackedFolder();
  const relative = path.relative(ownCheckout, checkoutTarget);
  const matches = new Map<ProjectId, (typeof projects)[number]>();
  const linkedTargets = listed
    .filter((checkout) => checkout !== ownCheckout)
    .map((checkout) => path.join(checkout, relative));
  for (const candidate of linkedTargets) {
    const checkoutMatches = containingRoots(candidate);
    const deepestLength = checkoutMatches[0]?.root.length;
    for (const { project, root } of checkoutMatches) {
      if (root.length !== deepestLength) break;
      matches.set(project.id, project);
    }
  }
  const [match, ...others] = matches.values();
  if (match === undefined) return yield* resolveTrackedFolder(linkedTargets);
  if (others.length > 0) {
    return yield* new CliProjectAmbiguousError({
      identifier,
      projects: [match, ...others].map((project) => `${project.title} (${project.id})`),
    });
  }
  return match;
});
