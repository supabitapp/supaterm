import type { SupatermMcpToolId } from "@supaterm/shared/supatermMcpToolPresentation";

/**
 * All a captain can call: what it takes to talk to the user and to run threads. Whatever is
 * missing here is for its threads to do.
 */
export const CAPTAIN_TOOLS: ReadonlySet<string> = new Set<SupatermMcpToolId>([
  "message_user",
  "user_status_update",
  "request_secret",
  "delegate_task",
  "task_status",
  "task_cancel",
  "orchestrator_capabilities",
  "supaterm_thread_list",
  "supaterm_thread_read",
  "supaterm_thread_send",
  "supaterm_thread_interrupt",
  "supaterm_captain_thread",
  "supaterm_pending_request",
  // Its threads may not watch: Supaterm has the parent do it, and the captain passes the news on.
  "watch_pull_request",
  "unwatch_pull_request",
  "supaterm_project_list",
  "supaterm_environment_links",
  "supaterm_environment_link",
  "schedule_task",
  "list_scheduled_tasks",
  "delete_scheduled_task",
  // Answers a request for structured output, which only the thread that got it can.
  "supaterm_submit_output",
]);

export const CAPTAIN_TOOL_REFUSAL =
  "Captains cannot use this tool; delegate the work with `delegate_task` or `supaterm_thread_send` instead.";
