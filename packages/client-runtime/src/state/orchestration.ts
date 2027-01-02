import type { EnvironmentId, RunId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { OrchestrationGetTurnDiffResult } from "@supaterm/contracts/checkpointDiff";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2CommandOutputFrame,
  type OrchestrationV2PromptSuggestion,
  type OrchestrationV2Run,
  type OrchestrationV2RunStatus,
  type OrchestrationV2ThreadLinkMetadata,
  type OrchestrationV2GetCaptainDeletionInput,
  type OrchestrationV2GetTurnItemInput,
} from "@supaterm/contracts/orchestrationV2";
import { latestExecutedRun } from "@supaterm/shared/orchestrationV2ThreadError";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Request from "effect/Request";
import * as RequestResolver from "effect/RequestResolver";
import * as Stream from "effect/Stream";
import * as Struct from "effect/Struct";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type * as HttpClient from "effect/http/HttpClient";
import * as Atom from "effect/reactivity/Atom";

import {
  applyCommandOutputFrame,
  EMPTY_COMMAND_OUTPUT,
  type CommandOutputView,
} from "./commandOutput.ts";

import {
  createEnvironmentQueryAtomFamily,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
  createEnvironmentCommand,
  type QueryAnswerHandler,
} from "./runtime.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import { yieldToHostTimer } from "../platform/hostYield.ts";
import {
  currentSession,
  EnvironmentRpcUnavailableError,
  request,
  requestInSession,
} from "../rpc/client.ts";
import type { RpcSession } from "../rpc/session.ts";
import type { EnvironmentShellState } from "./shell.ts";
import { fetchEnvironmentThreadTranscript } from "./threadTranscriptHttp.ts";
import { msg } from "gt-i18n";
import { translatableMessage } from "../errors/translatable.ts";

// `scan` emits its seed first; skipping it keeps the view "loading" until the first frame.
const commandOutputViews = <E, R>(frames: Stream.Stream<OrchestrationV2CommandOutputFrame, E, R>) =>
  frames.pipe(
    Stream.scan(() => EMPTY_COMMAND_OUTPUT, applyCommandOutputFrame),
    Stream.filter((view) => view !== EMPTY_COMMAND_OUTPUT),
  );

const loadThreadLinkMetadata = Effect.fn("orchestration.loadThreadLinkMetadata")(function* (
  session: RpcSession,
  threadIds: ReadonlyArray<ThreadId>,
) {
  const config = yield* session.initialConfig;
  if (config.threadLinkMetadata === true) {
    return yield* requestInSession(session, ORCHESTRATION_V2_WS_METHODS.getThreadLinkMetadata, {
      threadIds,
    });
  }
  const titles = yield* requestInSession(session, ORCHESTRATION_V2_WS_METHODS.getThreadTitles, {
    threadIds,
  });
  return Object.fromEntries(
    Object.entries(titles).map(([id, title]) => [
      id,
      { title, projectId: null } satisfies OrchestrationV2ThreadLinkMetadata,
    ]),
  );
});

class ThreadLinkRequest extends Request.Class<
  {
    threadIds: ReadonlyArray<ThreadId>;
    session: RpcSession;
    supervisor: EnvironmentSupervisor.EnvironmentSupervisor["Service"];
  },
  Effect.Success<ReturnType<typeof loadThreadLinkMetadata>>,
  Effect.Error<ReturnType<typeof loadThreadLinkMetadata>>
> {}

// Each thread link and each row that names a thread looks up its own thread. Lookups made in one
// render share a request, so their answers arrive together: a phone parses a message with many
// links again once instead of once per link.
const threadLinkResolver = RequestResolver.makeWith<ThreadLinkRequest>({
  batchKey: ({ request }) => request.session,
  // A reconnect starts the lookups over several microtasks. A timer waits for all of them.
  delay: yieldToHostTimer,
  collectWhile: () => true,
  runAll: Effect.fnUntraced(function* (entries) {
    const { session, supervisor } = entries[0].request;
    const threadIds = [...new Set(entries.flatMap(({ request }) => request.threadIds))];
    const metadata = yield* loadThreadLinkMetadata(session, threadIds).pipe(
      Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    );
    for (const entry of entries) {
      entry.completeUnsafe(Exit.succeed(Struct.pick(metadata, entry.request.threadIds)));
    }
  }),
});

const lookUpThreads = Effect.fn("orchestration.lookUpThreads")(function* (input: {
  readonly threadIds: ReadonlyArray<ThreadId>;
}) {
  const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
  const session = yield* currentSession();
  return yield* Effect.request(
    new ThreadLinkRequest({ ...input, session, supervisor }),
    threadLinkResolver,
  );
});

export function createOrchestrationEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | HttpClient.HttpClient | R, E>,
  options: {
    /** Re-checks `threadTitles` when one of their threads leaves the shell, and the archive on any removal. */
    readonly shellState?: (
      environmentId: EnvironmentId,
    ) => Atom.Atom<Pick<EnvironmentShellState, "removedAt">>;
    /** Runs on each turn-range and full-thread diff the server answers. */
    readonly onCheckpointDiffAnswer?: QueryAnswerHandler<
      { readonly ignoreWhitespace?: boolean },
      OrchestrationGetTurnDiffResult
    >;
  } = {},
) {
  const onCheckpointDiffAnswer =
    options.onCheckpointDiffAnswer === undefined
      ? {}
      : { onAnswer: options.onCheckpointDiffAnswer };
  const shellState = options.shellState;
  const liveTurnItem = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:orchestration:turn-item",
    tag: ORCHESTRATION_V2_WS_METHODS.getTurnItem,
    staleTimeMs: 60_000,
    idleTtlMs: 60_000,
  });
  // A settled item's revision is its updatedAt, so the answer for it never goes stale.
  const settledTurnItem = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:orchestration:turn-item",
    tag: ORCHESTRATION_V2_WS_METHODS.getTurnItem,
    staleTimeMs: Number.POSITIVE_INFINITY,
    idleTtlMs: 5 * 60_000,
  });
  const refreshThreadLookup = ({
    environmentId,
    input,
  }: {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly threadIds: ReadonlyArray<ThreadId> };
  }) => {
    if (shellState === undefined) return undefined;
    const state = shellState(environmentId);
    return Atom.make((get) => {
      const { removedAt } = get(state);
      return Math.max(-1, ...input.threadIds.map((threadId) => removedAt.get(threadId) ?? -1));
    });
  };
  return {
    threadTitles: createEnvironmentQueryAtomFamily(runtime, {
      label: "environment-data:orchestration:thread-titles",
      // Timeline rows ask one by one and unmount as they scroll away; coming back must not ask again.
      staleTimeMs: 60_000,
      idleTtlMs: 60_000,
      // Deleting a thread the shell already left out keeps these ids, so the query would not rerun.
      // A removal can also be an archive, so it only prompts a re-check.
      refreshTrigger: refreshThreadLookup,
      execute: (input: { readonly threadIds: ReadonlyArray<ThreadId> }) =>
        Effect.map(
          lookUpThreads(input),
          Record.map(({ title }) => title),
        ),
    }),
    threadLinkMetadata: createEnvironmentQueryAtomFamily(runtime, {
      label: "environment-data:orchestration:thread-link-metadata",
      staleTimeMs: 0,
      idleTtlMs: 0,
      refreshTrigger: refreshThreadLookup,
      execute: lookUpThreads,
    }),
    // Read for a delete confirmation, which must not wait for a machine that does not answer.
    captainDeletion: createEnvironmentCommand(runtime, {
      label: "environment-data:orchestration:captain-deletion",
      execute: Effect.fn("orchestration.captainDeletion")(function* (
        input: OrchestrationV2GetCaptainDeletionInput,
      ) {
        const session = yield* currentSession();
        const config = yield* session.initialConfig;
        if (config.captainDeletion !== true) return { captains: 0, threads: 0 };
        return yield* requestInSession(
          session,
          ORCHESTRATION_V2_WS_METHODS.getCaptainDeletion,
          input,
        );
      }, Effect.timeout("5 seconds")),
    }),
    threadTranscript: createEnvironmentCommand(runtime, {
      label: "environment-data:orchestration:thread-transcript",
      execute: Effect.fn("orchestration.execute")(function* (input: {
        readonly threadId: ThreadId;
      }) {
        const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
        const prepared = yield* SubscriptionRef.get(supervisor.prepared);
        if (Option.isNone(prepared)) {
          return yield* new EnvironmentRpcUnavailableError({
            environmentId: supervisor.target.environmentId,
            ...translatableMessage(msg("The source environment is not connected.")),
          });
        }
        return yield* fetchEnvironmentThreadTranscript({
          prepared: prepared.value,
          threadId: input.threadId,
        });
      }),
    }),
    v2: {
      dispatchCommand: createEnvironmentRpcCommand(runtime, {
        label: "environment-data:orchestration-v2:dispatch-command",
        tag: ORCHESTRATION_V2_WS_METHODS.dispatchCommand,
      }),
      shell: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
        label: "environment-data:orchestration-v2:shell",
        tag: ORCHESTRATION_V2_WS_METHODS.subscribeShell,
      }),
      thread: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
        label: "environment-data:orchestration-v2:thread",
        tag: ORCHESTRATION_V2_WS_METHODS.subscribeThread,
        idleTtlMs: 0,
      }),
      // One expanded command row's output. A running command's subscription ends
      // as soon as its row closes, so hidden rows receive nothing; a finished
      // command's final output stays cached so reopening it does not refetch.
      commandOutput: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
        label: "environment-data:orchestration-v2:command-output",
        tag: ORCHESTRATION_V2_WS_METHODS.subscribeCommandOutput,
        idleTtlMs: 0,
        completeWhen: (view: CommandOutputView) => !view.running,
        completedTtlMs: 5 * 60_000,
        transform: commandOutputViews,
      }),
      // One pending background command's output, while its details are open.
      backgroundTaskOutput: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
        label: "environment-data:orchestration-v2:background-task-output",
        tag: ORCHESTRATION_V2_WS_METHODS.subscribeBackgroundTaskOutput,
        idleTtlMs: 0,
        transform: commandOutputViews,
      }),
      // The open thread's predicted next prompt, while its composer is mounted.
      promptSuggestion: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
        label: "environment-data:orchestration-v2:prompt-suggestion",
        tag: ORCHESTRATION_V2_WS_METHODS.subscribePromptSuggestion,
        idleTtlMs: 0,
      }),
    },
    turnDiff: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:orchestration:turn-diff",
      tag: ORCHESTRATION_V2_WS_METHODS.getTurnDiff,
      ...onCheckpointDiffAnswer,
    }),
    workflowScript: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:orchestration:workflow-script",
      tag: ORCHESTRATION_V2_WS_METHODS.getWorkflowScript,
      staleTimeMs: 300_000,
      idleTtlMs: 300_000,
    }),
    // Mounted only while a subagent inspector is open; running children change between opens.
    nativeChildWork: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:orchestration:native-child-work",
      tag: ORCHESTRATION_V2_WS_METHODS.getNativeChildWork,
      staleTimeMs: 0,
      idleTtlMs: 0,
    }),
    stopWorkflow: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:orchestration:stop-workflow",
      tag: ORCHESTRATION_V2_WS_METHODS.stopWorkflow,
    }),
    forceStopThread: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:orchestration:force-stop-thread",
      tag: ORCHESTRATION_V2_WS_METHODS.forceStopThread,
    }),
    turnItem: (target: {
      readonly environmentId: EnvironmentId;
      readonly input: OrchestrationV2GetTurnItemInput;
    }) =>
      target.input.revision === undefined || target.input.revision === "live"
        ? liveTurnItem(target)
        : settledTurnItem(target),
    fullThreadDiff: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:orchestration:full-thread-diff",
      tag: ORCHESTRATION_V2_WS_METHODS.getFullThreadDiff,
      ...onCheckpointDiffAnswer,
    }),
    threadFind: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:orchestration:thread-find",
      tag: ORCHESTRATION_V2_WS_METHODS.searchThread,
      staleTimeMs: 0,
      idleTtlMs: 0,
    }),
    threadFindProgressive: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:orchestration:thread-find-progressive",
      tag: ORCHESTRATION_V2_WS_METHODS.searchThreadStream,
      completeWhen: (result) => result.complete !== false,
      idleTtlMs: 0,
    }),
    threadSearch: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:orchestration:thread-search",
      tag: ORCHESTRATION_V2_WS_METHODS.searchThreads,
      staleTimeMs: 0,
      idleTtlMs: 0,
    }),
    archivedShellSnapshot: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:orchestration:archived-shell-snapshot",
      tag: ORCHESTRATION_V2_WS_METHODS.getArchivedShellSnapshot,
      execute: (input) =>
        request(ORCHESTRATION_V2_WS_METHODS.getArchivedShellSnapshot, {
          compactShell: true,
          compactIds: true,
          ...input,
        }),
      // The shell reports archiving a thread, and deleting or changing an archived one, as a removal,
      // and replaces `removedAt` on each one.
      refreshTrigger: ({ environmentId }) => {
        if (shellState === undefined) return undefined;
        const state = shellState(environmentId);
        return Atom.make((get) => get(state).removedAt);
      },
    }),
    threadFamily: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:orchestration:thread-family-for-delete",
      tag: ORCHESTRATION_V2_WS_METHODS.getThreadFamily,
      execute: (input) =>
        request(ORCHESTRATION_V2_WS_METHODS.getThreadFamily, {
          compactShell: true,
          compactIds: true,
          ...input,
        }),
      staleTimeMs: 0,
      idleTtlMs: 0,
    }),
    // Read right before deleting a worktree, so never served from cache.
    worktreeThreadIds: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:orchestration:worktree-thread-ids",
      tag: ORCHESTRATION_V2_WS_METHODS.getWorktreeThreadIds,
      staleTimeMs: 0,
      idleTtlMs: 0,
    }),
  };
}

type SuggestionLatestRun = {
  readonly runId: RunId;
  readonly status: OrchestrationV2RunStatus;
  readonly startedAt?: string | null;
};

/**
 * The suggestion while the run that produced it is the thread's latest completed run. Steer leaves
 * a never-started cancelled run and Edit from here leaves rolled-back runs as latest; both skip to
 * the last kept run that ran. Detail can lag the shell, so that skip waits until `runs` include
 * the skipped run.
 */
export function offeredPromptSuggestion(input: {
  readonly suggestion: OrchestrationV2PromptSuggestion | undefined;
  readonly latestRun: SuggestionLatestRun | null | undefined;
  readonly runs?: ReadonlyArray<OrchestrationV2Run>;
}): NonNullable<OrchestrationV2PromptSuggestion> | null {
  const { suggestion, latestRun, runs = [] } = input;
  if (!suggestion || !latestRun) return null;
  return answeredRunId(latestRun, runs) === suggestion.runId ? suggestion : null;
}

function answeredRunId(
  latestRun: SuggestionLatestRun,
  runs: ReadonlyArray<OrchestrationV2Run>,
): RunId | null {
  if (latestRun.status === "completed") return latestRun.runId;
  const rolledBack =
    latestRun.status === "rolled_back" &&
    runs.some((run) => run.id === latestRun.runId && run.status === "rolled_back");
  const steered =
    latestRun.status === "cancelled" &&
    latestRun.startedAt === null &&
    runs.some(
      (run) => run.id === latestRun.runId && run.status === "cancelled" && run.startedAt === null,
    );
  if (!steered && !rolledBack) return null;
  const executed = latestExecutedRun(
    rolledBack ? runs.filter((run) => run.status !== "rolled_back") : runs,
  );
  return executed?.status === "completed" ? executed.id : null;
}
