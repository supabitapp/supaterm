import { CommandId, EventId, ProjectId, ThreadId } from "@supaterm/contracts/baseSchemas";
import {
  linkOriginIsFenced,
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2LinkOrigin,
} from "@supaterm/contracts/orchestrationV2";
import {
  threadMoveMessageId,
  type OrchestratorMcpThreadImportInput,
  type OrchestratorMcpThreadImportResult,
} from "@supaterm/contracts/orchestratorMcp";
import type { RuntimeMode } from "@supaterm/contracts/providerPolicy";
import * as KeyedLock from "@supaterm/shared/KeyedLock";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { DispatchModeLimit } from "./DispatchModeLimit.ts";
import * as EventSink from "./EventSink.ts";
import * as ImportedHistory from "./importedHistory.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";

const IMPORT_EVENT_PREFIX = "thread-import:v1";

export class ThreadImportWriteError extends Schema.TaggedError<ThreadImportWriteError>()(
  "ThreadImportWriteError",
  { threadId: ThreadId, cause: Schema.Defect() },
) {
  override get message(): string {
    return "The thread could not be imported.";
  }
}

export class ThreadImportProjectMismatchError extends Schema.TaggedError<ThreadImportProjectMismatchError>()(
  "ThreadImportProjectMismatchError",
  { threadId: ThreadId, existingProjectId: ProjectId },
) {
  override get message(): string {
    return `This handoff was already imported into another project (${this.existingProjectId}).`;
  }
}

export class ThreadImportOtherLinkError extends Schema.TaggedError<ThreadImportOtherLinkError>()(
  "ThreadImportOtherLinkError",
  { threadId: ThreadId },
) {
  override get message(): string {
    return "This handoff was already imported over another link.";
  }
}

export type ThreadImportError =
  | ThreadImportWriteError
  | ThreadImportOtherLinkError
  | ThreadImportProjectMismatchError;

export interface ImportedWorkspace {
  readonly worktreePath: string;
  readonly branch: string | null;
  readonly undo: Effect.Effect<void>;
  /** Spends resources (such as a pending upload) only after the thread is durably written. */
  readonly commit?: Effect.Effect<void>;
}

export class ThreadImportService extends Context.Service<
  ThreadImportService,
  {
    readonly importThread: <E = never>(
      input: OrchestratorMcpThreadImportInput & {
        readonly projectId: ProjectId;
        readonly runtimeMode: RuntimeMode;
        readonly linkOrigin: OrchestrationV2LinkOrigin | undefined;
        /** Prepares the thread's checkout, only when this import creates the thread. */
        readonly workspace?: (threadId: ThreadId) => Effect.Effect<ImportedWorkspace, E>;
      },
    ) => Effect.Effect<OrchestratorMcpThreadImportResult, ThreadImportError | E>;
  }
>()("supaterm/orchestration-v2/ThreadImportService") {}

/** The thread an import of `source` creates here, the same on every retry. */
export const importedThreadId = (
  crypto: Digest.Digest["Service"],
  source: OrchestratorMcpThreadImportInput["source"],
) =>
  crypto
    .digest(
      Digest.sha256,
      new TextEncoder().encode(`${source.environmentId}\n${source.threadId}\n${source.handoffId}`),
    )
    .pipe(
      Effect.map((digest) => ThreadId.make(`thread:import:${Hex.encode(digest).slice(0, 32)}`)),
      Effect.orDie,
    );

const make = Effect.gen(function* () {
  const sink = yield* EventSink.EventSinkV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const crypto = yield* Digest.Digest;
  const imports = yield* KeyedLock.make<ThreadId>();

  const historyEvents = (
    threadId: ThreadId,
    messages: OrchestratorMcpThreadImportInput["messages"],
  ): ReadonlyArray<OrchestrationV2DomainEvent> =>
    messages.flatMap((message, index) =>
      ImportedHistory.importedMessageEvents({
        prefix: IMPORT_EVENT_PREFIX,
        threadId,
        index,
        message,
      }),
    );

  const importThread: ThreadImportService["Service"]["importThread"] = Effect.fn(
    "ThreadImportService.importThread",
  )(function* (input) {
    const threadId = yield* importedThreadId(crypto, input.source);
    const fenced = input.linkOrigin !== undefined && linkOriginIsFenced(input.linkOrigin);
    const messageId = threadMoveMessageId(threadId);
    const linkedSender = {
      environmentId: input.source.environmentId,
      threadId: input.source.threadId,
      title: input.title,
    };
    const created = yield* imports.withLock(
      threadId,
      Effect.gen(function* () {
        const existing = yield* threads
          .getThreadShell(threadId)
          .pipe(Effect.mapError((cause) => new ThreadImportWriteError({ threadId, cause })));
        let landed = existing;
        let workspace: ImportedWorkspace | undefined;
        if (existing === null) {
          workspace = input.workspace === undefined ? undefined : yield* input.workspace(threadId);
          const now = yield* DateTime.now;
          const thread: OrchestrationV2AppThread = {
            createdBy: "agent",
            creationSource: "mcp",
            id: threadId,
            projectId: input.projectId,
            title: input.title,
            ...(input.group ? { group: input.group } : {}),
            providerInstanceId: input.modelSelection.instanceId,
            modelSelection: input.modelSelection,
            runtimeMode: input.runtimeMode,
            branch: workspace === undefined ? (input.branch ?? null) : workspace.branch,
            worktreePath:
              workspace === undefined ? (input.worktreePath ?? null) : workspace.worktreePath,
            linkedPullRequest: null,
            branchPullRequest: null,
            activeProviderThreadId: null,
            historyOrigin: "v1_import",
            ...(workspace && input.subagentBranches?.length
              ? { movedSubagentBranches: input.subagentBranches.map(({ branch }) => branch) }
              : {}),
            ...(input.linkOrigin === undefined ? {} : { linkOrigin: input.linkOrigin }),
            lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
            forkedFrom: null,
            createdAt: now,
            updatedAt: now,
            archivedAt: null,
            doneOverride: null,
            doneAt: null,
            reopenedAt: null,
            snoozedUntil: null,
            snoozedAt: null,
            pinnedAt: input.pin?.pinnedAt ?? null,
            pinOrderKey: input.pin?.orderKey ?? null,
            activeOrderKey: null,
            lastVisitedAt: null,
            deletedAt: null,
          };
          const events: Array<OrchestrationV2DomainEvent> = [
            {
              id: EventId.make(`${IMPORT_EVENT_PREFIX}:thread:${threadId}:created`),
              type: "thread.created",
              threadId,
              providerInstanceId: input.modelSelection.instanceId,
              occurredAt: now,
              payload: thread,
            },
            ...historyEvents(threadId, input.messages),
          ];
          if (fenced && input.continuationPrompt !== undefined) {
            events.push({
              id: EventId.make(`${IMPORT_EVENT_PREFIX}:message:${messageId}`),
              type: "message.updated",
              threadId,
              occurredAt: now,
              payload: {
                id: messageId,
                threadId,
                runId: null,
                nodeId: null,
                role: "user",
                createdBy: "agent",
                creationSource: "mcp",
                linkedSender,
                text: input.continuationPrompt,
                attachments: [],
                streaming: false,
                createdAt: now,
                updatedAt: now,
              },
            });
          }
          landed = yield* sink.write({ events }).pipe(
            Effect.as(null),
            Effect.catchCause((cause) =>
              threads.getThreadShell(threadId).pipe(
                Effect.orElseSucceed(() => null),
                Effect.filterOrElse(
                  (raced): raced is NonNullable<typeof raced> => raced !== null,
                  () => Effect.failCause(cause),
                ),
              ),
            ),
            Effect.tapError(() => workspace?.undo ?? Effect.void),
            Effect.onInterrupt(() =>
              threads.getThreadShell(threadId).pipe(
                Effect.flatMap((written) =>
                  written === null
                    ? (workspace?.undo ?? Effect.void)
                    : (workspace?.commit ?? Effect.void),
                ),
                Effect.ignore,
              ),
            ),
            Effect.mapError((cause) => new ThreadImportWriteError({ threadId, cause })),
          );
        }
        if (landed !== null) {
          if (landed.projectId !== input.projectId) {
            return yield* new ThreadImportProjectMismatchError({
              threadId,
              existingProjectId: landed.projectId,
            });
          }
          if (landed.linkOrigin?.sessionId !== input.linkOrigin?.sessionId) {
            return yield* new ThreadImportOtherLinkError({ threadId });
          }
        }
        if (workspace?.commit !== undefined) {
          yield* workspace.commit;
        }
        return landed === null;
      }),
    );
    if (input.continuationPrompt === undefined)
      return { threadId, projectId: input.projectId, created, runId: null };
    if (!fenced) {
      yield* threads
        .dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`command:thread-import:${threadId}:continue`),
          threadId,
          messageId,
          linkedSender,
          text: input.continuationPrompt,
          attachments: [],
          modelSelection: input.modelSelection,
          dispatchMode: { type: "start_immediately" },
          createdBy: "agent",
          creationSource: "mcp",
        })
        .pipe(
          Effect.provideService(DispatchModeLimit, { runtimeMode: input.runtimeMode }),
          Effect.catch((cause) =>
            Effect.logWarning("thread-import.continuation-failed", { threadId, cause }),
          ),
        );
    }
    const runId = yield* threads
      .getThreadRecords(threadId, ["messages"], { messageIds: [messageId] })
      .pipe(
        Effect.map((records) => records.messages[0]?.runId ?? null),
        Effect.orElseSucceed(() => null),
      );
    return { threadId, projectId: input.projectId, created, runId };
  });

  return ThreadImportService.of({ importThread });
});

export const layer = Layer.effect(ThreadImportService, make);
