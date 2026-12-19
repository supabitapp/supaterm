import {
  OrchestratorMcpFailure,
  TerminalToolCaptureInput,
  TerminalToolCaptureResult,
  TerminalToolCloseInput,
  TerminalToolError,
  TerminalToolListInput,
  TerminalToolListResult,
  TerminalToolOpenInput,
  TerminalToolOpenResult,
  TerminalToolSendInput,
  TerminalToolSendResult,
  TerminalToolWaitInput,
  TerminalToolWaitResult,
} from "@supaterm/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as AgentTerminals from "../../../terminal/AgentTerminals.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  AgentTerminals.AgentTerminals,
];

const TerminalToolFailure = Schema.Union([TerminalToolError, OrchestratorMcpFailure]);

const TerminalListTool = Tool.make("terminal_list", {
  description:
    "List this thread's terminals: the ones you opened and the ones the user opened. `access` says whether you may read (`read`) or also type (`control`); `private` terminals are the user's alone.",
  parameters: TerminalToolListInput,
  success: TerminalToolListResult,
  failure: TerminalToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "List terminals")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const TerminalOpenTool = Tool.make("terminal_open", {
  description:
    "Open a shell in this thread's terminal drawer, where the user watches it live and can type. Use it for dev servers, watchers, REPLs, database shells and anything the user should see or continue. Keep one-off commands in your own shell. Pass `command` to run it at the first prompt.",
  parameters: TerminalToolOpenInput,
  success: TerminalToolOpenResult,
  failure: TerminalToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Open terminal")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const TerminalSendTool = Tool.make("terminal_send", {
  description:
    "Type into a terminal you control. `submit` presses Enter. Fails with user_has_control once the user types there; stop and ask them before typing again. At a password or other prompt only the user should answer, pass `handoff: true` and tell the user to type in the terminal. Never ask for passwords in chat.",
  parameters: TerminalToolSendInput,
  success: TerminalToolSendResult,
  failure: TerminalToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Type in terminal")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const TerminalCaptureTool = Tool.make("terminal_capture", {
  description:
    "Read a terminal as the user sees it: the last rendered lines, with colors removed and progress redraws collapsed. Works for full-screen programs too.",
  parameters: TerminalToolCaptureInput,
  success: TerminalToolCaptureResult,
  failure: TerminalToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Read terminal")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const TerminalWaitTool = Tool.make("terminal_wait", {
  description:
    "Wait for a terminal, then return the output it printed since your last terminal_send or terminal_wait. `match` waits for text such as `ready` or `listening`; `prompt` waits until the shell is back at its prompt; `idle` waits for silence, which does not prove a command finished. `timeout` is a normal result; call again to keep waiting.",
  parameters: TerminalToolWaitInput,
  success: TerminalToolWaitResult,
  failure: TerminalToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Wait for terminal")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const TerminalCloseTool = Tool.make("terminal_close", {
  description:
    "Close a terminal you control and stop what runs in it. Leave terminals the user asked to keep, such as a running dev server.",
  parameters: TerminalToolCloseInput,
  success: Schema.Record(Schema.String, Schema.Never),
  failure: TerminalToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Close terminal")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const TerminalToolkit = Toolkit.make(
  TerminalListTool,
  TerminalOpenTool,
  TerminalSendTool,
  TerminalCaptureTool,
  TerminalWaitTool,
  TerminalCloseTool,
);
