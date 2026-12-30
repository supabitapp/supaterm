import type { GuestShareAccess } from "@supaterm/contracts/guestShare";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2CheckpointScope,
  OrchestrationV2ConversationMessage,
  OrchestrationV2DomainEvent,
  OrchestrationV2Notification,
  OrchestrationV2ProviderSession,
  OrchestrationV2Run,
  OrchestrationV2Subagent,
  OrchestrationV2ThreadHistoryPage,
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
} from "@supaterm/contracts/orchestrationV2";
import * as Struct from "effect/Struct";

/** A notice without the threads and the linked machine it is about. */
function guestNotification<Notice extends OrchestrationV2Notification>(notice: Notice) {
  const { threads: _threads, machine, ...shown } = notice;
  return {
    ...shown,
    source: shown.source.kind === "system" ? { kind: shown.source.kind } : shown.source,
    summary: machine ? shown.summary.replaceAll(machine, "another machine") : shown.summary,
  };
}

/** A message without the other threads that sent it or that its notice is about. */
function guestMessage(
  message: OrchestrationV2ConversationMessage,
): OrchestrationV2ConversationMessage {
  const { senderThreadId: _senderThreadId, linkedSender: _linkedSender, ...shown } = message;
  if (shown.notification === undefined) return shown;
  const notification = guestNotification(shown.notification);
  // A notice's text is written for the agent and names the thread it is about.
  return { ...shown, text: notification.summary, notification };
}

/** Every field of a record, so that adding one fails to compile until someone decides what a guest sees. */
type Visibility<Fields> = Readonly<Record<keyof Fields, "show" | "hide">>;

const hiding = <Fields extends object>(fields: Visibility<Fields>) => {
  const hidden = Struct.keys(fields).filter((field) => fields[field] === "hide");
  return (value: Fields): Fields => {
    const shown = { ...value };
    for (const field of hidden) delete shown[field];
    return shown;
  };
};

const THREAD_FIELDS = {
  lastResultAt: "hide",
  createdBy: "show",
  creationSource: "show",
  id: "show",
  projectId: "show",
  title: "show",
  providerInstanceId: "show",
  modelSelection: "show",
  runtimeMode: "show",
  interactionMode: "show",
  branch: "show",
  worktreePath: "show",
  linkedPullRequest: "show",
  pullRequests: "show",
  markDoneOnMerge: "hide",
  branchPullRequest: "show",
  issues: "show",
  activeProviderThreadId: "show",
  historyOrigin: "show",
  linkOrigin: "hide",
  delegatedFrom: "hide",
  launchedFrom: "hide",
  workflowRun: "hide",
  handoff: "hide",
  movedFrom: "hide",
  keptAfterHandoff: "hide",
  movedSubagentBranches: "hide",
  lineage: "show",
  forkedFrom: "show",
  createdAt: "show",
  updatedAt: "show",
  archivedAt: "show",
  doneOverride: "show",
  doneAt: "show",
  reopenedAt: "show",
  snoozedUntil: "show",
  snoozedAt: "show",
  lastSnoozeWakeAt: "show",
  limitRecovery: "show",
  guestShare: "show",
  pinnedAt: "show",
  sideChatPromotedAt: "show",
  autoMarkDoneDisabledAt: "show",
  pinOrderKey: "show",
  activeOrderKey: "show",
  pinnedMessages: "show",
  toolOverrides: "show",
  activeOrderAt: "show",
  tags: "show",
  group: "show",
  lastVisitedAt: "show",
  opens: "hide",
  titleRegeneration: "show",
  lastTitleRegeneration: "show",
  titleRenamed: "show",
  rollbackRequestId: "show",
  rollbackFailure: "show",
  rollbackUnrestored: "show",
  deletedAt: "show",
} satisfies Visibility<OrchestrationV2AppThread>;

const guestThread = hiding<OrchestrationV2AppThread>(THREAD_FIELDS);

const SUBAGENT_FIELDS = {
  id: "show",
  threadId: "show",
  runId: "show",
  parentNodeId: "show",
  origin: "show",
  createdBy: "show",
  driver: "show",
  providerInstanceId: "show",
  providerThreadId: "show",
  childThreadId: "show",
  remoteChild: "hide",
  remoteLaunch: "hide",
  remoteResultRunId: "hide",
  openQuestionRequestIds: "hide",
  nativeTaskRef: "show",
  prompt: "show",
  title: "show",
  model: "show",
  modelSelection: "show",
  executedModel: "show",
  completionWake: "show",
  completionDelivery: "show",
  cancelledRunId: "show",
  status: "show",
  parked: "show",
  progress: "show",
  workflow: "show",
  result: "show",
  startedAt: "show",
  completedAt: "show",
  updatedAt: "show",
  promptOmitted: "show",
  resultOmitted: "show",
} satisfies Visibility<OrchestrationV2Subagent>;

const withoutRemoteTask = hiding<OrchestrationV2Subagent>(SUBAGENT_FIELDS);

function guestSubagent(subagent: OrchestrationV2Subagent): OrchestrationV2Subagent {
  const shown = withoutRemoteTask(subagent);
  if (shown.workflow === undefined) return shown;
  // The handles are paths on the host.
  const { runHandles: _runHandles, ...workflow } = shown.workflow;
  return { ...shown, workflow };
}

const RUN_FIELDS = {
  permissionDenied: "show",
  id: "show",
  threadId: "show",
  ordinal: "show",
  providerInstanceId: "show",
  modelSelection: "show",
  providerThreadId: "show",
  userMessageId: "show",
  rootNodeId: "show",
  activeAttemptId: "show",
  status: "show",
  queuePosition: "show",
  queueHeld: "show",
  explicitQueue: "show",
  steerWhenReadyRunId: "show",
  requestedAt: "show",
  startedAt: "show",
  completedAt: "show",
  checkpointId: "show",
  contextHandoffId: "show",
  restartContinuationOfRunId: "show",
  manualContinuationOfRunId: "show",
  usageLimitContinuationOfRunId: "show",
  delegatedTaskId: "show",
  workStartedAt: "show",
  restartNoteRead: "hide",
  restartCancelledBackgroundWork: "show",
  delegatedCompletion: "show",
  workspacePreparation: "hide",
  freshContext: "show",
  outputSchema: "show",
  output: "show",
} satisfies Visibility<OrchestrationV2Run>;

const guestRun = hiding<OrchestrationV2Run>(RUN_FIELDS);

/** A tracked folder can be anywhere on the host, so a guest sees its name in place of its path. */
function guestCheckpointScope(
  scope: OrchestrationV2CheckpointScope,
): OrchestrationV2CheckpointScope {
  if (scope.repositoryPath === undefined) return scope;
  const name = scope.label ?? "repository";
  return { ...scope, cwd: name, repositoryPath: name };
}

/** Threads can share a session, whose folder is then the one of whichever thread opened it. */
const guestProviderSession = (
  session: OrchestrationV2ProviderSession,
): OrchestrationV2ProviderSession => ({ ...session, cwd: "workspace" });

export function guestEvent(
  event: OrchestrationV2DomainEvent,
  access: GuestShareAccess,
): OrchestrationV2DomainEvent {
  switch (event.type) {
    case "turn-item.updated":
      return { ...event, payload: guestItem(event.payload, access) };
    case "message.updated":
      return { ...event, payload: guestMessage(event.payload) };
    case "subagent.updated":
      return { ...event, payload: guestSubagent(event.payload) };
    case "checkpoint-scope.created":
      return { ...event, payload: guestCheckpointScope(event.payload) };
    case "run.created":
    case "run.updated":
      return { ...event, payload: guestRun(event.payload) };
    case "thread.created":
    case "thread.archived":
    case "thread.unarchived":
    case "thread.deleted":
    case "thread.marked-done":
    case "thread.reopened":
    case "thread.snoozed":
    case "thread.unsnoozed":
    case "thread.pinned":
    case "thread.auto-mark-done-set":
    case "thread.unpinned":
    case "thread.pin-reordered":
    case "thread.active-reordered":
    case "thread.pinned-messages-updated":
    case "thread.tool-overrides-updated":
    case "thread.tags-updated":
    case "thread.visited":
    case "thread.marked-unread":
    case "thread.metadata-updated":
    case "thread.pull-request-synced":
    case "thread.issue-synced":
    case "thread.workflow-run-watch-synced":
    case "thread.runtime-mode-updated":
    case "thread.interaction-mode-updated":
    case "thread.model-selection-updated":
    case "thread.provider-switched":
    case "thread.guest-share-updated":
      return { ...event, payload: guestThread(event.payload) };
    case "thread.visit-recorded": {
      const { opens: _opens, ...payload } = event.payload;
      return { ...event, payload };
    }
    case "provider-session.attached":
    case "provider-session.updated":
      return { ...event, payload: guestProviderSession(event.payload) };
    case "thread.pull-request-link-updated":
    case "run.background-work-cancelled":
    case "run.output-submitted":
    case "run-attempt.created":
    case "run-attempt.updated":
    case "node.updated":
    case "provider-session.detached":
    case "provider-thread.updated":
    case "provider-turn.updated":
    case "runtime-request.updated":
    case "plan.updated":
    case "checkpoint.captured":
    case "checkpoint.rollback-requested":
    case "context-handoff.updated":
    case "context-transfer.created":
    case "context-transfer.updated":
      return event;
  }
}

const guestRow =
  (access: GuestShareAccess) =>
  <Row extends { readonly item: OrchestrationV2TurnItem }>(row: Row): Row => ({
    ...row,
    item: guestItem(row.item, access),
  });

export function guestProjection(
  projection: OrchestrationV2ThreadProjection,
  access: GuestShareAccess,
): OrchestrationV2ThreadProjection {
  return {
    ...projection,
    thread: guestThread(projection.thread),
    runs: projection.runs.map(guestRun),
    providerSessions: projection.providerSessions.map(guestProviderSession),
    messages: projection.messages.map(guestMessage),
    subagents: projection.subagents.map(guestSubagent),
    checkpointScopes: projection.checkpointScopes.map(guestCheckpointScope),
    turnItems: projection.turnItems.map((item) => guestItem(item, access)),
    visibleTurnItems: projection.visibleTurnItems.map(guestRow(access)),
  };
}

export function guestHistoryPage(
  page: OrchestrationV2ThreadHistoryPage,
  access: GuestShareAccess,
): OrchestrationV2ThreadHistoryPage {
  return {
    ...page,
    items: page.items.map(guestRow(access)),
    ...(page.messages ? { messages: page.messages.map(guestMessage) } : {}),
    ...(page.subagents ? { subagents: page.subagents.map(guestSubagent) } : {}),
  };
}

/**
 * The item as a guest may read it, without other threads or files on the host that its fields
 * name. The switch has no default, so a new item type fails to compile here until someone decides
 * what a guest sees.
 */
export function guestItem(
  item: OrchestrationV2TurnItem,
  access: GuestShareAccess,
): OrchestrationV2TurnItem {
  switch (item.type) {
    case "secret_request": {
      const { url: _url, placeholder: _placeholder, fields: _fields, ...shown } = item;
      return shown;
    }
    case "link_request": {
      const {
        url: _url,
        environmentId: _environmentId,
        label: _label,
        hint: _hint,
        linkedEnvironmentId: _linkedEnvironmentId,
        linkedLabel: _linkedLabel,
        failure: _failure,
        ...shown
      } = item;
      return shown;
    }
    case "handoff_request": {
      const {
        environmentId: _environmentId,
        label: _label,
        projectId: _projectId,
        continuationPrompt: _continuationPrompt,
        acceptedEnvironmentId: _acceptedEnvironmentId,
        acceptedLabel: _acceptedLabel,
        acceptedHandoffId: _acceptedHandoffId,
        failure: _failure,
        ...shown
      } = item;
      return shown;
    }
    // Guests who can send answer approvals, so they see what an edit changes.
    case "file_change": {
      if (access === "send") return item;
      const { diffStr: _diff, oldStr: _old, newStr: _new, ...shown } = item;
      return shown;
    }
    case "approval_request": {
      if (access === "send") return item;
      const { proposedDiff: _proposed, ...shown } = item;
      return shown;
    }
    case "command_execution":
      // Null keeps the notice that the output was cut without naming a file on the host.
      return item.savedOutputPath ? { ...item, savedOutputPath: null } : item;
    case "notification":
      return guestNotification(item);
    case "user_message": {
      const { senderThreadId: _senderThreadId, linkedSender: _linkedSender, ...shown } = item;
      return shown;
    }
    case "user_input_request": {
      const { answeredBy: _answeredBy, ...shown } = item;
      return shown;
    }
    case "run_interrupt_request": {
      const { stoppedBy: _stoppedBy, ...shown } = item;
      return shown;
    }
    case "subagent": {
      const { remoteChild: _remoteChild, ...shown } = item;
      return shown;
    }
    case "assistant_message":
    case "reasoning":
    case "todo_list":
    case "file_search":
    case "web_search":
    case "checkpoint":
    case "run_interrupt_result":
    case "system_notice":
    case "error":
    case "compaction":
    case "dynamic_tool":
    case "handoff":
    case "fork":
    case "thread_created":
      return item;
  }
}
