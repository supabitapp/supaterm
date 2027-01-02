import {
  ScheduledTaskId,
  TrimmedNonEmptyString,
  RetiredWireField,
  RuntimeRequestId,
  IsoDateTime,
  ThreadId,
  TurnItemId,
  RunId,
  NodeId,
  RunAttemptId,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  EnvironmentId,
} from "@supaterm/contracts/baseSchemas";
import { ModelSelection } from "@supaterm/contracts/modelSelection";
import {
  OrchestrationV2ThreadForkSourcePoint,
  OrchestrationV2ContextTransfer,
  OrchestrationV2DispatchCommandResult,
  OrchestrationV2RunStatus,
  ThreadGroup,
} from "@supaterm/contracts/orchestrationV2";
import {
  OrchestratorMcpCaptainClaimInput,
  OrchestratorMcpCaptainClaimResult,
  OrchestratorMcpDelegationClaimsInput,
  OrchestratorMcpDelegationClaimsResult,
  OrchestratorMcpEnvironmentTarget,
  OrchestratorMcpFailure,
  OrchestratorMcpModelSelection,
  clampedPositiveInt,
} from "@supaterm/contracts/orchestratorMcp";
import { RuntimeMode, ProviderUserInputAnswers } from "@supaterm/contracts/providerPolicy";
import { ScheduledTask } from "@supaterm/contracts/scheduledTask";
import {
  OrchestrationSearchThreadsInput,
  OrchestrationThreadSearchMatch,
} from "@supaterm/contracts/threadSearch";
import { ThreadTag } from "@supaterm/contracts/threadTags";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as ThreadSearch from "../../../orchestration-v2/ThreadSearch.ts";
import * as CaptainClaims from "../../../peer/CaptainClaims.ts";
import * as RemoteDelegation from "../../../peer/RemoteDelegation.ts";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import * as ScheduledTaskService from "../../../scheduledTasks/ScheduledTaskService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const ThreadOrganizeTool = Tool.make("supaterm_thread_organize", {
  description:
    "Pin, snooze, mark done, archive or mark unread. Omit `threadId` for this thread or `snoozedUntil` to snooze forever. `pin_message` takes `itemId` from supaterm_thread_read. `tag` and `untag` take `tag`. For this thread, done and archive apply at turn end unless the turn fails or a message queues.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    threadId: Schema.optional(ThreadId),
    action: Schema.Literals([
      "pin",
      "unpin",
      "snooze",
      "unsnooze",
      "mark_done",
      "reopen",
      "archive",
      "unarchive",
      "mark_unread",
      "pin_message",
      "unpin_message",
      "tag",
      "untag",
    ]),
    snoozedUntil: Schema.optional(IsoDateTime),
    itemId: Schema.optional(TurnItemId),
    tag: Schema.optional(ThreadTag),
  }),
  success: Schema.Union([
    OrchestrationV2DispatchCommandResult,
    Schema.Struct({ marksDoneWhenTurnEnds: Schema.Literal(true) }),
    Schema.Struct({ archivesWhenTurnEnds: Schema.Literal(true) }),
  ]),
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    SecureRandom.SecureRandom,
  ],
})
  .annotate(Tool.Title, "Organize a thread")
  .annotate(Tool.Strict, true)
  .annotate(Tool.Destructive, true);

const commandTool = {
  success: OrchestrationV2DispatchCommandResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    SecureRandom.SecureRandom,
  ],
};
// Its own tool, so a machine with Labs → Thread groups off advertises nothing about groups.
const ThreadGroupTool = Tool.make("supaterm_thread_group", {
  ...commandTool,
  description:
    'Put a thread in a group, or take it out. Omit `threadId` for this thread. `group` needs `group` {id, name, icon?}: threads that share an id form one group across projects and machines. Reuse a group by passing its id, name and icon exactly as `supaterm_thread_list` shows them, or use a new UUID and a short topic name. For a new group, set `icon` {kind: "icon", name, color}: the Supaterm project icon name that best fits the work (such as credit-card, flask or rocket) and a color other groups do not use. Changing a group\'s name or icon updates one thread: apply it to every member. To organize loose threads, list with `allProjects` and group only threads that have no group. A thread in another group needs `ungroup` first.',
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    threadId: Schema.optional(ThreadId),
    action: Schema.Literals(["group", "ungroup"]),
    group: Schema.optional(ThreadGroup),
  }),
})
  .annotate(Tool.Title, "Group a thread")
  .annotate(Tool.Strict, true)
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileThreadGroupsOff);

const CaptainThreadTool = Tool.make("supaterm_captain_thread", {
  ...commandTool,
  description:
    "Take over a user thread or give back one you run. Use only when the user asks. `take_over`: move it under you with its history; no turn starts; active work goes on and wakes you when done. `give_back`: return it to the user; it goes on and stops reporting.",
  parameters: Schema.Struct({
    threadId: ThreadId,
    // Not `OrchestratorMcpEnvironmentTarget`: the call stays with the captain and names the thread's.
    environmentId: Schema.optional(EnvironmentId),
    action: Schema.Literals(["take_over", "give_back"]),
  }),
  dependencies: [...commandTool.dependencies, CaptainClaims.CaptainClaims],
})
  .annotate(Tool.Title, "Take over a thread")
  .annotate(Tool.Strict, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.captainsOnly);

const queueEntry = Schema.Struct({
  queuedRunId: RunId,
  text: Schema.String,
  truncated: Schema.Boolean,
});
const QUEUE_READ_ACTIONS = ["list", "read"] as const;
const QueueTool = Tool.make("supaterm_queue", {
  ...commandTool,
  description:
    "Queued messages (default: this thread). list: send order (cursor, limit). read: 16,000 chars max. edit: text only. reorder: beforeRunId (null for last). promote_to_steer: steer now. Only if asked to interrupt for a skill, pass list's targetRunId and restartForSkillAttemptId.",
  parameters: Schema.Struct({
    action: Schema.Literals([
      ...QUEUE_READ_ACTIONS,
      "edit",
      "cancel",
      "reorder",
      "promote_to_steer",
    ]),
    environmentId: OrchestratorMcpEnvironmentTarget,
    threadId: Schema.optional(ThreadId),
    queuedRunId: Schema.optional(RunId),
    text: Schema.optional(Schema.String.check(Schema.isMaxLength(100000))),
    beforeRunId: Schema.optional(Schema.NullOr(RunId)).annotateKey({ advertiseNull: true }),
    targetRunId: Schema.optional(RunId),
    restartForSkillAttemptId: Schema.optional(RunAttemptId),
    cursor: Schema.optional(NonNegativeInt),
    limit: Schema.optional(clampedPositiveInt(100)),
  }),
  success: Schema.Union([
    Schema.Struct({
      items: Schema.Array(queueEntry),
      nextCursor: Schema.NullOr(NonNegativeInt),
      targetRunId: Schema.optional(RunId),
      restartForSkillAttemptId: Schema.optional(RunAttemptId),
    }),
    queueEntry,
    OrchestrationV2DispatchCommandResult,
    Schema.Struct({ delivery: Schema.Literal("steered") }),
  ]),
}).annotate(Tool.Destructive, true);

const question = Schema.Struct({
  id: Schema.String,
  header: Schema.String,
  question: Schema.String,
  options: Schema.Array(
    Schema.Struct({
      label: Schema.String,
      description: Schema.String,
      value: Schema.optional(Schema.String),
      preview: Schema.optional(Schema.String),
    }),
  ),
  multiSelect: Schema.optional(Schema.Boolean),
  minSelections: Schema.optional(PositiveInt),
  maxSelections: Schema.optional(PositiveInt),
  allowCustomAnswer: Schema.optional(Schema.Boolean),
  initialAnswer: Schema.optional(Schema.String),
  required: Schema.optional(Schema.Boolean),
});
const PendingRequestTool = Tool.make("supaterm_pending_request", {
  ...commandTool,
  description:
    "Pending user questions in a thread. Omit `threadId` for this thread. list: their ids; approvals are not listed. read: one by `requestId`. respond: answer one with `answers`; this cannot approve a permission request.",
  parameters: Schema.Struct({
    action: Schema.Literals(["list", "read", "respond"]),
    environmentId: OrchestratorMcpEnvironmentTarget,
    threadId: Schema.optional(ThreadId),
    requestId: Schema.optional(RuntimeRequestId),
    answers: Schema.optional(ProviderUserInputAnswers),
  }),
  success: Schema.Union([
    Schema.Struct({ requestIds: Schema.Array(RuntimeRequestId) }),
    Schema.Struct({ requestId: RuntimeRequestId, questions: Schema.Array(question) }),
    Schema.Struct({
      ...OrchestrationV2DispatchCommandResult.fields,
      started: Schema.optional(
        Schema.Struct({
          runId: RunId,
          status: OrchestrationV2RunStatus,
          message: Schema.String,
        }),
      ),
      taskId: Schema.optional(NodeId),
    }),
  ]),
  dependencies: [...commandTool.dependencies, RemoteDelegation.RemoteDelegation],
})
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, true);

const threadConfiguration = Schema.Struct({
  threadId: ThreadId,
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  interactionMode: RetiredWireField(Schema.String, "default"),
});
const ThreadConfigureTool = Tool.make("supaterm_thread_configure", {
  ...commandTool,
  description:
    "Read a thread's provider, model, and modes, or set its provider, model, and options with `modelSelection`. Omit `threadId` for this thread. Permission modes stay. Values from `orchestrator_capabilities`.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    threadId: Schema.optional(ThreadId),
    modelSelection: Schema.optional(OrchestratorMcpModelSelection),
  }),
  success: Schema.Union([threadConfiguration, OrchestrationV2DispatchCommandResult]),
  dependencies: [...commandTool.dependencies, ProviderRegistry.ProviderRegistry],
}).annotate(Tool.Destructive, true);

const ThreadTransferTool = Tool.make("supaterm_thread_transfer", {
  ...commandTool,
  description:
    "Use `fork` to copy a thread from `sourcePoint` (default latest stable run) into a new thread with the same setup. No turn runs yet. Use `status` to list context transfers. Omit `threadId` for this thread.",
  parameters: Schema.Struct({
    action: Schema.Literals(["fork", "status"]),
    environmentId: OrchestratorMcpEnvironmentTarget,
    threadId: Schema.optional(ThreadId),
    sourcePoint: Schema.optional(OrchestrationV2ThreadForkSourcePoint),
    title: Schema.optional(TrimmedNonEmptyString),
  }),
  success: Schema.Union([
    Schema.Struct({ sequence: NonNegativeInt, targetThreadId: ThreadId }),
    Schema.Struct({
      transfers: Schema.Array(
        Schema.Struct({
          id: OrchestrationV2ContextTransfer.fields.id,
          sourceThreadId: OrchestrationV2ContextTransfer.fields.sourceThreadId,
          targetThreadId: OrchestrationV2ContextTransfer.fields.targetThreadId,
          status: OrchestrationV2ContextTransfer.fields.status,
        }),
      ),
    }),
  ]),
}).annotate(Tool.Destructive, true);

const ThreadSearchTool = Tool.make("supaterm_thread_search", {
  ...commandTool,
  description:
    "Search active non-subagent threads by title, branch, PR, project, then messages. `projectId` default: yours; all outside a thread. `limit`: 1-50. Not exhaustive.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    ...OrchestrationSearchThreadsInput.fields,
    projectId: Schema.optional(ProjectId),
  }),
  success: Schema.Struct({
    currentThreadId: Schema.optional(Schema.NullOr(ThreadId)),
    matches: Schema.Array(
      Schema.Struct({
        threadId: OrchestrationThreadSearchMatch.fields.threadId,
        projectId: OrchestrationThreadSearchMatch.fields.projectId,
        title: Schema.String,
        link: Schema.optional(Schema.String),
        source: Schema.Literals(["title", "user", "assistant"]),
        snippet: Schema.optional(OrchestrationThreadSearchMatch.fields.snippet),
        messageCreatedAt: Schema.optional(OrchestrationThreadSearchMatch.fields.messageCreatedAt),
      }),
    ),
  }),
  dependencies: [...commandTool.dependencies, ThreadSearch.ThreadSearch],
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const ScheduledTaskRunTool = Tool.make("run_scheduled_task_now", {
  ...commandTool,
  description:
    "Run one scheduled task now. Needs a full-access caller. Returns its thread, or null if not started. Success means started, not finished.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    taskId: ScheduledTaskId,
  }),
  success: Schema.Struct({
    taskId: ScheduledTaskId,
    threadId: ScheduledTask.fields.threadId,
    link: Schema.optional(Schema.String),
    lastRunStatus: ScheduledTask.fields.lastRunStatus,
    lastRunQueued: ScheduledTask.fields.lastRunQueued,
    lastRunError: ScheduledTask.fields.lastRunError,
    runCount: NonNegativeInt,
    nextRunAt: ScheduledTask.fields.nextRunAt,
  }),
  dependencies: [...commandTool.dependencies, ScheduledTaskService.ScheduledTaskService],
})
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, true);

const SubmitOutputTool = Tool.make("supaterm_submit_output", {
  ...commandTool,
  description:
    "Return this turn's result as data, when the message asked for one. `json`: JSON text matching the schema it gave. A rejection says what did not fit; fix it and call again.",
  // Stored on the run, which every client of the thread holds.
  parameters: Schema.Struct({ json: Schema.String.check(Schema.isMaxLength(200000)) }),
  success: Schema.Struct({ runId: RunId }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ThreadDelegationClaimsTool = Tool.make("supaterm_thread_delegation_claims", {
  ...commandTool,
  description:
    "List the threads here that claim a parent in `parentEnvironmentId`, or release the claims in `release` so those threads stand on their own.",
  parameters: OrchestratorMcpDelegationClaimsInput,
  success: OrchestratorMcpDelegationClaimsResult,
  dependencies: [...commandTool.dependencies, RemoteDelegation.RemoteDelegation],
})
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.linkedCallersOnly);

const ThreadCaptainClaimTool = Tool.make("supaterm_thread_captain_claim", {
  ...commandTool,
  description: "Hand a thread here to a captain in the calling environment, or release it.",
  parameters: OrchestratorMcpCaptainClaimInput,
  success: OrchestratorMcpCaptainClaimResult,
  dependencies: [...commandTool.dependencies, CaptainClaims.CaptainClaims],
})
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.linkedCallersOnly);

export const ThreadToolkit = Toolkit.make(
  ScheduledTaskRunTool,
  ThreadSearchTool,
  ThreadConfigureTool,
  ThreadTransferTool,
  ThreadOrganizeTool,
  CaptainThreadTool,
  ThreadGroupTool,
  PendingRequestTool,
  QueueTool,
  SubmitOutputTool,
  ThreadDelegationClaimsTool,
  ThreadCaptainClaimTool,
);
