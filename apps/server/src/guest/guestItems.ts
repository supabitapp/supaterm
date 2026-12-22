import type { GuestShareAccess, OrchestrationV2TurnItem } from "@supaterm/contracts";

/**
 * The item as a guest may read it. A request card keeps its state and loses the addresses,
 * machines and form fields it names. The switch has no default, so a new item type fails to
 * compile here until someone decides what a guest sees of it. A link that lets its guests send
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
    case "notification":
    case "user_message":
    case "assistant_message":
    case "reasoning":
    case "todo_list":
    case "user_input_request":
    case "command_execution":
    case "file_search":
    case "web_search":
    case "checkpoint":
    case "run_interrupt_request":
    case "run_interrupt_result":
    case "system_notice":
    case "error":
    case "compaction":
    case "subagent":
    case "dynamic_tool":
    case "handoff":
    case "fork":
    case "thread_created":
      return item;
  }
}
