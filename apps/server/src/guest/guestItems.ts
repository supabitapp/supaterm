import type { OrchestrationV2TurnItem } from "@supaterm/contracts";

/**
 * What a guest gets of each item type. `status` keeps a request card's state and drops the
 * addresses, machines and form fields it names. A new item type fails to compile here until
 * someone decides what a guest sees of it.
 */
const GUEST_ITEM: Record<OrchestrationV2TurnItem["type"], "whole" | "status"> = {
  notification: "whole",
  user_message: "whole",
  assistant_message: "whole",
  reasoning: "whole",
  proposed_plan: "whole",
  todo_list: "whole",
  user_input_request: "whole",
  file_change: "whole",
  command_execution: "whole",
  file_search: "whole",
  web_search: "whole",
  approval_request: "whole",
  checkpoint: "whole",
  run_interrupt_request: "whole",
  run_interrupt_result: "whole",
  system_notice: "whole",
  error: "whole",
  compaction: "whole",
  subagent: "whole",
  dynamic_tool: "whole",
  handoff: "whole",
  fork: "whole",
  thread_created: "whole",
  secret_request: "status",
  link_request: "status",
  handoff_request: "status",
};

/** The item as a guest may read it. */
export function guestItem(item: OrchestrationV2TurnItem): OrchestrationV2TurnItem {
  if (GUEST_ITEM[item.type] === "whole") return item;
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
    default:
      return item;
  }
}
