import type { GuestShareAccess } from "@supaterm/contracts/guestShare";
import { CAPTAIN_ROLE_ITEM_PREFIX, sentMessageFromToolItem } from "@supaterm/shared/toolOutput";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2CheckpointScope,
  OrchestrationV2ConversationMessage,
  OrchestrationV2DomainEvent,
  OrchestrationV2Notification,
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2ProviderSession,
  OrchestrationV2Run,
  OrchestrationV2Subagent,
  OrchestrationV2ThreadHistoryPage,
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
} from "@supaterm/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Struct from "effect/Struct";

type CaptainRole = Pick<OrchestrationV2AppThread, "captain" | "captainEndedAt">;

const isCaptainWork = ({ captain }: CaptainRole, at: DateTime.Utc | null): boolean =>
  captain != null && (at === null || DateTime.toEpochMillis(at) >= Date.parse(captain.promotedAt));

/** A former captain's task for a thread it took over, which holds that thread's title as its prompt. */
const isTakeoverTask = (
  { captainEndedAt }: CaptainRole,
  task: { readonly title: string | null; readonly prompt: string },
): boolean => captainEndedAt != null && task.prompt === task.title;

/**
 * Whether a guest sees this item. A captain's work is its other threads: their names, what it
 * wrote to them and what they answered. Its owner's chat hides that work too, so guests get what
 * it shows, plus the requests a guest who can send may answer.
 */
export function isShownToGuest(
  item: OrchestrationV2TurnItem,
  access: GuestShareAccess,
  role: CaptainRole,
): boolean {
  if (!isCaptainWork(role, item.startedAt ?? item.updatedAt)) {
    return item.type !== "subagent" || !isTakeoverTask(role, item);
  }
  switch (item.type) {
    case "user_message":
      return item.createdBy === "user";
    case "dynamic_tool":
      return item.status === "completed" && sentMessageFromToolItem(item) !== undefined;
    case "system_notice":
      return item.id.startsWith(CAPTAIN_ROLE_ITEM_PREFIX) && item.status !== "cancelled";
    case "approval_request":
    case "user_input_request":
      return access === "send";
    case "error":
    case "handoff_request":
    case "link_request":
    case "run_interrupt_request":
    case "secret_request":
      return true;
    default:
      return false;
  }
}

const isShownMessage = (message: OrchestrationV2ConversationMessage, role: CaptainRole) =>
  (message.role === "user" && message.createdBy === "user") ||
  !isCaptainWork(role, message.createdAt);

const isShownSubagent = (subagent: OrchestrationV2Subagent, role: CaptainRole) =>
  !isCaptainWork(role, subagent.startedAt) && !isTakeoverTask(role, subagent);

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
  captain: "hide",
  captainEndedAt: "hide",
  takenOver: "hide",
  linkedThreads: "hide",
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

/** The event as a guest may read it, or null when it is about a captain's hidden work. */
export function guestEvent(
  event: OrchestrationV2DomainEvent,
  access: GuestShareAccess,
  role: CaptainRole,
): OrchestrationV2DomainEvent | null {
  switch (event.type) {
    case "turn-item.updated":
      return isShownToGuest(event.payload, access, role)
        ? { ...event, payload: guestItem(event.payload, access) }
        : null;
    case "message.updated":
      return isShownMessage(event.payload, role)
        ? { ...event, payload: guestMessage(event.payload) }
        : null;
    case "subagent.updated":
      return isShownSubagent(event.payload, role)
        ? { ...event, payload: guestSubagent(event.payload) }
        : null;
    case "plan.updated":
    case "context-handoff.updated":
      return role.captain == null ? event : null;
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
    case "checkpoint.captured":
    case "checkpoint.rollback-requested":
    case "context-transfer.created":
    case "context-transfer.updated":
      return event;
  }
}

/** The shown rows, numbered anew because clients append only to positions without gaps. */
const guestRows = (
  rows: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  access: GuestShareAccess,
  role: CaptainRole,
  toItem = (item: OrchestrationV2TurnItem) => guestItem(item, access),
): Array<OrchestrationV2ProjectedTurnItem> =>
  rows
    .values()
    .filter((row) => isShownToGuest(row.item, access, role))
    .map((row, position) => ({ ...row, position, item: toItem(row.item) }))
    .toArray();

const guestMessages = (
  messages: ReadonlyArray<OrchestrationV2ConversationMessage>,
  role: CaptainRole,
) => messages.flatMap((message) => (isShownMessage(message, role) ? [guestMessage(message)] : []));

const guestSubagents = (subagents: ReadonlyArray<OrchestrationV2Subagent>, role: CaptainRole) =>
  subagents.flatMap((subagent) =>
    isShownSubagent(subagent, role) ? [guestSubagent(subagent)] : [],
  );

export function guestProjection(
  projection: OrchestrationV2ThreadProjection,
  access: GuestShareAccess,
): OrchestrationV2ThreadProjection {
  const { thread } = projection;
  // The snapshot's wire form leaves out a turn item that is the same object as its row's.
  const items = new Map<OrchestrationV2TurnItem, OrchestrationV2TurnItem>();
  const toItem = (item: OrchestrationV2TurnItem) => {
    const shown = items.get(item) ?? guestItem(item, access);
    items.set(item, shown);
    return shown;
  };
  return {
    ...projection,
    thread: guestThread(thread),
    runs: projection.runs.map(guestRun),
    providerSessions: projection.providerSessions.map(guestProviderSession),
    messages: guestMessages(projection.messages, thread),
    subagents: guestSubagents(projection.subagents, thread),
    plans: thread.captain == null ? projection.plans : [],
    contextHandoffs: thread.captain == null ? projection.contextHandoffs : [],
    checkpointScopes: projection.checkpointScopes.map(guestCheckpointScope),
    turnItems: projection.turnItems.flatMap((item) =>
      isShownToGuest(item, access, thread) ? [toItem(item)] : [],
    ),
    visibleTurnItems: guestRows(projection.visibleTurnItems, access, thread, toItem),
  };
}

export function guestHistoryPage(
  page: OrchestrationV2ThreadHistoryPage,
  access: GuestShareAccess,
  role: CaptainRole,
): OrchestrationV2ThreadHistoryPage {
  const { hasEarlierUserMessage, ...shown } = page;
  return {
    ...shown,
    // It can be about a message that a captain's guest does not see.
    ...(hasEarlierUserMessage && role.captain == null ? { hasEarlierUserMessage } : {}),
    items: guestRows(page.items, access, role),
    ...(page.messages ? { messages: guestMessages(page.messages, role) } : {}),
    ...(page.subagents ? { subagents: guestSubagents(page.subagents, role) } : {}),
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
      if (shown.requestKind !== "file-change" || shown.prompt === undefined) return shown;
      // Agents list the files first. Grok Build puts the edit below a blank line, and Pi sends its
      // whole tool input as JSON, which names no file on its own.
      const { prompt, ...request } = shown;
      return prompt.trimStart().startsWith("{")
        ? request
        : { ...request, prompt: prompt.split(/\n\s*\n/, 1)[0] };
    }
    case "system_notice": {
      // A captain's marker, whose text holds the other thread's title.
      const { captainThread, ...shown } = item;
      if (captainThread === undefined) return shown;
      const message =
        captainThread.said !== undefined
          ? "Wrote to another thread"
          : captainThread.taken
            ? "Took over another thread"
            : "Gave back another thread";
      return { ...shown, message };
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
    case "error":
    case "compaction":
    case "dynamic_tool":
    case "handoff":
    case "fork":
    case "thread_created":
      return item;
  }
}
