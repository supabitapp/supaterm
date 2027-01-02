import { type MessageId, ProjectId, RunId, type ThreadId } from "@supaterm/contracts/baseSchemas";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadShell,
} from "@supaterm/contracts/orchestrationV2";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { RuntimeMode } from "@supaterm/contracts/providerPolicy";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";

const EPOCH = DateTime.makeUnsafe("2026-01-01T00:00:00.000Z");

export const liveThreadShell = (
  id: ThreadId,
  modes: {
    readonly runtimeMode?: RuntimeMode;
    readonly activeRunId?: RunId | null;
    readonly sideChatOf?: ThreadId;
  } = {},
): OrchestrationV2ThreadShell => {
  const providerInstanceId = ProviderInstanceId.make("codex");
  return {
    id,
    projectId: ProjectId.make("project:mcp-test"),
    title: id,
    providerInstanceId,
    modelSelection: { instanceId: providerInstanceId, model: "gpt-5" },
    runtimeMode: modes.runtimeMode ?? "full-access",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
    activeProviderThreadId: null,
    lineage:
      modes.sideChatOf === undefined
        ? { rootThreadId: id, parentThreadId: null, relationshipToParent: null }
        : {
            rootThreadId: modes.sideChatOf,
            parentThreadId: modes.sideChatOf,
            relationshipToParent: "fork",
            sideChat: true,
          },
    forkedFrom: null,
    latestRunId: null,
    activeRunId: modes.activeRunId === undefined ? RunId.make("run:mcp-test") : modes.activeRunId,
    status: "running",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: EPOCH,
    updatedAt: EPOCH,
    archivedAt: null,
    doneOverride: null,
    doneAt: null,
    lastVisitedAt: null,
    deletedAt: null,
  };
};

/** The message a launch records for the run it starts. */
export const launchedMessage = (
  threadId: ThreadId,
  runId: RunId,
  initialMessage: { readonly messageId?: MessageId; readonly text: string },
): OrchestrationV2ConversationMessage => ({
  id: initialMessage.messageId!,
  threadId,
  runId,
  nodeId: null,
  role: "user",
  text: initialMessage.text,
  attachments: [],
  streaming: false,
  createdBy: "agent",
  creationSource: "mcp",
  createdAt: EPOCH,
  updatedAt: EPOCH,
});

export const liveThreadsLayer = Layer.effect(
  ThreadManagement.ThreadManagementService,
  Effect.map(ThreadManagement.ThreadManagementService, (real) =>
    ThreadManagement.ThreadManagementService.of({
      ...real,
      getThreadShell: (threadId) => Effect.succeed(liveThreadShell(threadId)),
    }),
  ),
).pipe(
  Layer.provide(McpToolkitSupport.makeMcpTestBaseLayer({ name: "mcp-tool-access-live-threads" })),
);

export const idleThreadProjection = (
  shell: OrchestrationV2ThreadShell,
): OrchestrationV2ThreadProjection => {
  const {
    status: _status,
    activeRunId: _activeRunId,
    latestRunId: _latestRunId,
    pendingRuntimeRequest: _pendingRuntimeRequest,
    latestVisibleMessage: _latestVisibleMessage,
    latestUserMessageAt: _latestUserMessageAt,
    itemCount: _itemCount,
    visibleItemCount: _visibleItemCount,
    lastVisitedAt,
    ...thread
  } = shell;
  return {
    thread: { ...thread, lastVisitedAt: lastVisitedAt ?? null },
    runs: [],
    attempts: [],
    nodes: [],
    subagents: [],
    providerSessions: [],
    providerThreads: [],
    providerTurns: [],
    runtimeRequests: [],
    messages: [],
    plans: [],
    turnItems: [],
    checkpointScopes: [],
    checkpoints: [],
    contextHandoffs: [],
    contextTransfers: [],
    visibleTurnItems: [],
    updatedAt: shell.updatedAt,
  };
};
