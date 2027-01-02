import { ProjectId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { linkOriginIsFenced } from "@supaterm/contracts/orchestrationV2";
import type { ProjectScript } from "@supaterm/contracts/project";
import type { ProjectScriptTrigger } from "@supaterm/contracts/workspaceFolders";
import { splitsSurrogatePair } from "@supaterm/shared/assistantCitations";
import {
  automaticScriptTerminalId,
  projectScriptRuntimeEnv,
} from "@supaterm/shared/projectScripts";

// oxlint-disable-next-line effecttsgo/node-builtin-import -- A synchronous digest of one short script.
import * as NodeCrypto from "node:crypto";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import * as ProjectActions from "./ProjectActions.ts";
import * as ProjectService from "./ProjectService.ts";
import { graphemePrefix } from "@supaterm/shared/graphemes";

export interface ProjectSetupScriptRunnerResultNoScript {
  readonly status: "no-script";
}

export interface ProjectSetupScriptRunnerResultStarted {
  readonly status: "started";
  readonly scriptId: string;
  readonly scriptName: string;
  readonly scriptCommand: string;
  readonly terminalId: string;
  readonly cwd: string;
  readonly async: boolean;
  /** The exit code is null when the terminal was closed before the script ended. */
  readonly completion?: Effect.Effect<ProjectSetupScriptCompletion>;
}

export interface ProjectSetupScriptCompletion {
  readonly exitCode: number | null;
  readonly durationMs: number;
}

export interface ProjectSetupScriptOutputLine {
  readonly line: string;
}

/**
 * A thread a link below full access started does not run this project's setup
 * script: the script is the user's own code, and such a link only grants Supaterm's
 * tools (see `mcp/linkOrigin.ts`).
 */
export interface ProjectSetupScriptRunnerResultSkippedForLink {
  readonly status: "skipped-for-link";
}

/** `supaterm.json` declares the script, and a person has not approved its text yet. */
export interface ProjectSetupScriptRunnerResultNeedsApproval {
  readonly status: "needs-approval";
}

/** `canStart` turned the script down right before it would have started. */
export interface ProjectSetupScriptRunnerResultRefused {
  readonly status: "refused";
}

export type ProjectSetupScriptRunnerResult =
  | ProjectSetupScriptRunnerResultNeedsApproval
  | ProjectSetupScriptRunnerResultNoScript
  | ProjectSetupScriptRunnerResultRefused
  | ProjectSetupScriptRunnerResultSkippedForLink
  | ProjectSetupScriptRunnerResultStarted;

export interface ProjectSetupScriptRunnerInput {
  readonly threadId: string;
  readonly projectId?: string;
  readonly projectCwd?: string;
  readonly worktreePath: string;
  readonly trigger?: ProjectScriptTrigger;
  /**
   * Asked once the script's folder is free, right before the script starts. It must not wait for a
   * thread's command lock: a starting turn holds the folder while it waits for that lock.
   */
  readonly canStart?: Effect.Effect<boolean, ProjectSetupScriptRunnerError>;
  readonly project?: {
    readonly id: ProjectId;
    readonly workspaceRoot: string;
    readonly scripts: ReadonlyArray<ProjectScript>;
  };
  readonly observeCompletion?: {
    readonly onOutputLine?: (line: string) => Effect.Effect<void>;
  };
}

export class ProjectSetupScriptOperationError extends Schema.TaggedError<ProjectSetupScriptOperationError>()(
  "ProjectSetupScriptOperationError",
  {
    threadId: Schema.String,
    projectId: Schema.optional(Schema.String),
    projectCwd: Schema.optional(Schema.String),
    worktreePath: Schema.String,
    operation: Schema.Literals([
      "readThread",
      "resolveProject",
      "readSettings",
      "openTerminal",
      "checkThread",
    ]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Project setup script operation '${this.operation}' failed for thread '${this.threadId}' in '${this.worktreePath}'.`;
  }
}

export class ProjectSetupScriptProjectNotFoundError extends Schema.TaggedError<ProjectSetupScriptProjectNotFoundError>()(
  "ProjectSetupScriptProjectNotFoundError",
  {
    threadId: Schema.String,
    projectId: Schema.optional(Schema.String),
    projectCwd: Schema.optional(Schema.String),
    worktreePath: Schema.String,
  },
) {
  override get message(): string {
    return `Project was not found for setup script execution for thread '${this.threadId}' in '${this.worktreePath}'.`;
  }
}

export const ProjectSetupScriptRunnerError = Schema.Union([
  ProjectSetupScriptOperationError,
  ProjectSetupScriptProjectNotFoundError,
]);
export type ProjectSetupScriptRunnerError = typeof ProjectSetupScriptRunnerError.Type;
const isProjectSetupScriptRunnerError = Schema.is(ProjectSetupScriptRunnerError);

export class ProjectSetupScriptRunner extends Context.Service<
  ProjectSetupScriptRunner,
  {
    readonly runForThread: (
      input: ProjectSetupScriptRunnerInput,
    ) => Effect.Effect<ProjectSetupScriptRunnerResult, ProjectSetupScriptRunnerError>;
  }
>()("supaterm/project/ProjectSetupScriptRunner") {}

const OUTPUT_LINE_MAX_LENGTH = 400;
const PARTIAL_LINE_MAX_LENGTH = 4_096;

// ECMA-48: CSI, OSC, then any other escape as intermediates (0x20-0x2F) and one final byte.
// An escape still open at the end continues in the next write, so none of it is text yet.
function stripTerminalControl(text: string): string {
  return text
    .replace(
      /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b(?:\[[0-?]*[ -/]*|\][^\x07\x1b]*\x1b?|[ -/]*)$|\x1b[ -/]*[0-~]/g,
      "",
    )
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
}

/** @public */
export const make = Effect.gen(function* () {
  const projects = yield* ProjectService.ProjectService;
  const threads = yield* ProjectionStore.ProjectionStoreV2;
  const terminalManager = yield* TerminalManager.TerminalManager;
  const projectActions = yield* ProjectActions.ProjectActions;
  const random = yield* SecureRandom.SecureRandom;
  const serviceScope = yield* Effect.scope;

  const observeScript = Effect.fn("ProjectSetupScriptRunner.observeScript")(function* (input: {
    readonly threadId: string;
    readonly terminalId: string;
    readonly onOutputLine: ((line: string) => Effect.Effect<void>) | undefined;
  }) {
    const startedAtMs = yield* Clock.currentTimeMillis;
    const done = yield* Deferred.make<ProjectSetupScriptCompletion>();
    let lineBuffer = "";

    const settle = (exitCode: number | null) =>
      Clock.currentTimeMillis.pipe(
        Effect.flatMap((nowMs) =>
          Deferred.succeed(done, { exitCode, durationMs: nowMs - startedAtMs }),
        ),
        Effect.asVoid,
      );
    const handleLine = (rawLine: string) => {
      const line = stripTerminalControl(rawLine).trimEnd();
      return line.length === 0 || input.onOutputLine === undefined
        ? Effect.void
        : input.onOutputLine(graphemePrefix(line, OUTPUT_LINE_MAX_LENGTH));
    };

    const unsubscribe = yield* terminalManager.subscribe((event) => {
      if (event.threadId !== input.threadId || event.terminalId !== input.terminalId) {
        return Effect.void;
      }
      if (event.type === "output") {
        lineBuffer += event.data;
        // A bare carriage return is how installers redraw a progress line in
        // place; each redraw becomes a short line of its own instead of being
        // glued into one long one.
        const lines = lineBuffer.split(/\r\n|\r|\n/);
        lineBuffer = lines.pop() ?? "";
        // A script that never prints a newline must not grow this forever.
        if (lineBuffer.length > PARTIAL_LINE_MAX_LENGTH) {
          const start = lineBuffer.length - PARTIAL_LINE_MAX_LENGTH;
          lineBuffer = lineBuffer.slice(splitsSurrogatePair(lineBuffer, start) ? start + 1 : start);
        }
        return Effect.forEach(lines, handleLine, { discard: true });
      }
      if (event.type === "exited") {
        // A killed process can report exit code 0 beside its signal.
        const exitCode = event.exitSignal ? 128 + event.exitSignal : event.exitCode;
        return handleLine(lineBuffer).pipe(Effect.andThen(settle(exitCode)));
      }
      return event.type === "closed" ? settle(null) : Effect.void;
    });
    return { completion: Deferred.await(done), unsubscribe };
  });

  const runForThread: ProjectSetupScriptRunner["Service"]["runForThread"] = Effect.fn(
    "ProjectSetupScriptRunner.runForThread",
  )(function* (input) {
    const errorContext = {
      threadId: input.threadId,
      worktreePath: input.worktreePath,
      ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
      ...(input.projectCwd === undefined ? {} : { projectCwd: input.projectCwd }),
    };
    // A thread whose origin cannot be read might be a link's: run nothing.
    const thread = yield* threads.getThreadShell(ThreadId.make(input.threadId)).pipe(
      Effect.mapError(
        (cause) =>
          new ProjectSetupScriptOperationError({
            ...errorContext,
            operation: "readThread",
            cause,
          }),
      ),
    );
    if (thread?.linkOrigin !== undefined && linkOriginIsFenced(thread.linkOrigin))
      return { status: "skipped-for-link" } as const;
    const suppliedProject = input.project;
    const projectById =
      suppliedProject ??
      (input.projectId
        ? yield* projects.getById(ProjectId.make(input.projectId)).pipe(
            Effect.map(Option.getOrUndefined),
            Effect.mapError(
              (cause) =>
                new ProjectSetupScriptOperationError({
                  ...errorContext,
                  operation: "resolveProject",
                  cause,
                }),
            ),
          )
        : null);
    const project =
      suppliedProject ??
      projectById ??
      (input.projectCwd
        ? yield* projects.getByWorkspaceRoot(input.projectCwd).pipe(
            Effect.map(Option.getOrUndefined),
            Effect.mapError(
              (cause) =>
                new ProjectSetupScriptOperationError({
                  ...errorContext,
                  operation: "resolveProject",
                  cause,
                }),
            ),
          )
        : null);

    if (!project) {
      return yield* new ProjectSetupScriptProjectNotFoundError(errorContext);
    }

    const trigger = input.trigger ?? "setup";
    const chosen = yield* projectActions.automatic(project, trigger).pipe(
      Effect.mapError(
        (cause) =>
          new ProjectSetupScriptOperationError({
            ...errorContext,
            operation: "readSettings",
            cause,
          }),
      ),
    );
    if (chosen === null) return { status: "no-script" } as const;
    const { script } = chosen;
    if (!chosen.approved) {
      yield* Effect.logWarning("project script skipped: nobody approved it as written now", {
        ...errorContext,
        trigger,
        scriptName: script.name,
      });
      return { status: "needs-approval" } as const;
    }

    // A thread can be marked done again after it is resumed, while an earlier script still runs.
    const terminalId = automaticScriptTerminalId(
      trigger,
      script.id,
      trigger === "done" ? (yield* random.uuidV4()).slice(0, 8) : undefined,
    );
    // A surviving setup terminal may still hold a deleted worktree directory.
    if (trigger === "setup") {
      yield* terminalManager.close({ threadId: input.threadId, terminalId }).pipe(
        Effect.mapError(
          (cause) =>
            new ProjectSetupScriptOperationError({
              ...errorContext,
              operation: "openTerminal",
              cause,
            }),
        ),
      );
    }
    const cwd = input.worktreePath;
    const observed = yield* observeScript({
      threadId: input.threadId,
      terminalId,
      onOutputLine: input.observeCompletion?.onOutputLine,
    });
    const terminal = yield* terminalManager
      .runCommand(
        {
          threadId: input.threadId,
          terminalId,
          stopOnDone: script.stopOnDone ?? false,
          cwd,
          worktreePath: input.worktreePath,
          env: {
            ...projectScriptRuntimeEnv({
              project: { cwd: project.workspaceRoot },
              worktreePath: input.worktreePath,
            }),
            // Setup can run before a client attaches. Truecolor probes in tools such
            // as Vite+ wait for terminal replies that nobody can send at that point.
            COLORTERM: "",
            NO_COLOR: "1",
            FORCE_COLOR: "0",
          },
        },
        {
          command: script.command,
          ...(input.canStart === undefined ? {} : { canStart: input.canStart }),
        },
      )
      .pipe(
        Effect.mapError((cause) =>
          isProjectSetupScriptRunnerError(cause)
            ? cause
            : new ProjectSetupScriptOperationError({
                ...errorContext,
                operation: "openTerminal",
                cause,
              }),
        ),
        Effect.onError(() => Effect.sync(observed.unsubscribe)),
      );
    if (terminal === null) {
      observed.unsubscribe();
      return { status: "refused" } as const;
    }
    if (terminal.status === "error") {
      observed.unsubscribe();
      return yield* new ProjectSetupScriptOperationError({
        ...errorContext,
        operation: "openTerminal",
        cause: terminal.error,
      });
    }

    // A later run reuses a setup terminal's id, so only this run's own process counts.
    const close = terminalManager
      .close({ threadId: input.threadId, terminalId, expectedPid: terminal.pid })
      .pipe(
        Effect.catch((error) =>
          Effect.logWarning("failed to close project script terminal", {
            ...errorContext,
            terminalId,
            error: error.message,
          }),
        ),
      );
    const completion = observed.completion.pipe(
      Effect.onInterrupt(() => close),
      Effect.ensuring(Effect.sync(observed.unsubscribe)),
      // A failed script's terminal stays, so its output can be read.
      Effect.tap(({ exitCode }) => (exitCode === 0 ? close : Effect.void)),
    );
    if (input.observeCompletion === undefined) yield* Effect.forkIn(completion, serviceScope);

    return {
      status: "started",
      scriptId: script.id,
      scriptName: script.name,
      scriptCommand: script.command,
      terminalId,
      cwd,
      async: script.async !== false,
      ...(input.observeCompletion === undefined ? {} : { completion }),
    } as const;
  });

  return ProjectSetupScriptRunner.of({ runForThread });
});

export const layer = Layer.effect(ProjectSetupScriptRunner, make).pipe(
  Layer.provideMerge(ProjectActions.layer),
);
