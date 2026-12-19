import type { OrchestrationV2TurnItem } from "@supaterm/contracts";

/**
 * The item as a guest may read it. A request card keeps its state and loses the addresses,
 * machines and form fields it names. The switch has no default, so a new item type fails to
 * compile here until someone decides what a guest sees of it.
 */
export function guestItem(item: OrchestrationV2TurnItem): OrchestrationV2TurnItem {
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
    case "notification":
    case "user_message":
    case "assistant_message":
    case "reasoning":
    case "proposed_plan":
    case "todo_list":
    case "user_input_request":
    case "file_change":
    case "command_execution":
    case "file_search":
    case "web_search":
    case "approval_request":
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
