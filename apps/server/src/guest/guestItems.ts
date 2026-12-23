import type {
  GuestShareAccess,
  OrchestrationV2AppThread,
  OrchestrationV2CheckpointScope,
  OrchestrationV2ConversationMessage,
  OrchestrationV2DomainEvent,
  OrchestrationV2NotificationSource,
  OrchestrationV2Subagent,
  OrchestrationV2TurnItem,
} from "@supaterm/contracts";

const guestNotificationSource = (
  source: OrchestrationV2NotificationSource,
): OrchestrationV2NotificationSource => (source.kind === "system" ? { kind: source.kind } : source);

/** A message without the other threads that sent it or that its notice is about. */
export function guestMessage(
  message: OrchestrationV2ConversationMessage,
): OrchestrationV2ConversationMessage {
  const { senderThreadId: _senderThreadId, linkedSender: _linkedSender, ...shown } = message;
  if (shown.notification === undefined) return shown;
  const { threads: _threads, ...notification } = shown.notification;
  return {
    ...shown,
    // A notice's text is written for the agent and names the thread it is about.
    text: notification.summary,
    notification: { ...notification, source: guestNotificationSource(notification.source) },
  };
}

export function guestThread(thread: OrchestrationV2AppThread): OrchestrationV2AppThread {
  const {
    launchedFrom: _launchedFrom,
    delegatedFrom: _delegatedFrom,
    linkOrigin: _linkOrigin,
    workflowRun: _workflowRun,
    handoff: _handoff,
    ...shown
  } = thread;
  return shown;
}

export function guestSubagent(subagent: OrchestrationV2Subagent): OrchestrationV2Subagent {
  const { remoteChild: _remoteChild, remoteLaunch: _remoteLaunch, ...shown } = subagent;
  return shown;
}

/** A tracked folder can be anywhere on the host, so a guest sees its name in place of its path. */
export function guestCheckpointScope(
  scope: OrchestrationV2CheckpointScope,
): OrchestrationV2CheckpointScope {
  if (scope.repositoryPath === undefined) return scope;
  const name = scope.label ?? "repository";
  return { ...scope, cwd: name, repositoryPath: name };
}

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
    default:
      return "lineage" in event.payload
        ? ({ ...event, payload: guestThread(event.payload) } as OrchestrationV2DomainEvent)
        : event;
  }
}

/**
 * The item as a guest may read it, without other threads or files on the host that its fields
 * name. A request card keeps its state and loses the addresses, machines and form fields. The switch
 * has no default, so a new item type fails to compile here until someone decides what a guest sees. A link that lets its guests send
 * answers approvals, so it shows what an edit changes; one for viewing never shows that text.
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
    case "notification": {
      const { threads: _threads, ...shown } = item;
      return { ...shown, source: guestNotificationSource(item.source) };
    }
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
