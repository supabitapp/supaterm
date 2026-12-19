import * as Schema from "effect/Schema";

import { TerminalSessionStatus } from "./terminal.ts";

const TerminalToolId = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(128)).annotate({
  description: "Terminal id from `terminal_open` or `terminal_list`.",
});

export const TerminalToolAccess = Schema.Literals(["private", "read", "control"]);
export type TerminalToolAccess = typeof TerminalToolAccess.Type;

export const TerminalToolSummary = Schema.Struct({
  terminalId: Schema.String,
  label: Schema.String,
  openedBy: Schema.Literals(["agent", "user"]),
  access: TerminalToolAccess,
  status: TerminalSessionStatus,
  busy: Schema.Boolean,
  exitCode: Schema.NullOr(Schema.Int),
});
export type TerminalToolSummary = typeof TerminalToolSummary.Type;

export const TerminalToolListInput = Schema.Struct({
  includeExited: Schema.optional(
    Schema.Boolean.annotate({ description: "Also list terminals whose shell exited." }),
  ),
});
export type TerminalToolListInput = typeof TerminalToolListInput.Type;

export const TerminalToolListResult = Schema.Struct({
  terminals: Schema.Array(TerminalToolSummary),
});
export type TerminalToolListResult = typeof TerminalToolListResult.Type;

const TERMINAL_TOOL_TEXT_MAX_LENGTH = 16 * 1024;

export const TerminalToolOpenInput = Schema.Struct({
  command: Schema.optional(
    Schema.String.check(Schema.isMaxLength(TERMINAL_TOOL_TEXT_MAX_LENGTH)).annotate({
      description:
        "Typed at the shell's first prompt and submitted. Omit for an idle shell. The shell stays open after the command ends.",
    }),
  ),
  label: Schema.optional(
    Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(128)).annotate({
      description: "Tab title the user sees, such as `dev server`.",
    }),
  ),
});
export type TerminalToolOpenInput = typeof TerminalToolOpenInput.Type;

export const TerminalToolOpenResult = Schema.Struct({
  terminalId: Schema.String,
  label: Schema.String,
  screen: Schema.String,
});
export type TerminalToolOpenResult = typeof TerminalToolOpenResult.Type;

export const TerminalToolSendInput = Schema.Struct({
  terminalId: TerminalToolId,
  text: Schema.optional(
    Schema.String.check(Schema.isMaxLength(TERMINAL_TOOL_TEXT_MAX_LENGTH)).annotate({
      description:
        "Literal text to type. A trailing newline presses Enter. No escape or control characters; use `keys` for those.",
    }),
  ),
  keys: Schema.optional(
    Schema.Array(Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(32)))
      .check(Schema.isMaxLength(32))
      .annotate({
        description:
          "Keys pressed after `text`: enter, tab, escape, backspace, delete, up, down, left, right, home, end, pageup, pagedown, space, or ctrl+<letter> such as ctrl+c.",
      }),
  ),
  submit: Schema.optional(
    Schema.Boolean.annotate({ description: "Press Enter after `text` and `keys`." }),
  ),
  handoff: Schema.optional(
    Schema.Boolean.annotate({
      description:
        "Give the terminal to the user, such as at a password prompt. You keep reading it but cannot type until they give control back.",
    }),
  ),
});
export type TerminalToolSendInput = typeof TerminalToolSendInput.Type;

export const TerminalToolSendResult = Schema.Struct({ access: TerminalToolAccess });
export type TerminalToolSendResult = typeof TerminalToolSendResult.Type;

const TERMINAL_TOOL_CAPTURE_MAX_LINES = 500;

export const TerminalToolCaptureInput = Schema.Struct({
  terminalId: TerminalToolId,
  lines: Schema.optional(
    Schema.Int.check(
      Schema.isBetween({ minimum: 1, maximum: TERMINAL_TOOL_CAPTURE_MAX_LINES }),
    ).annotate({ description: "How many of the last rendered lines to return. Default 60." }),
  ),
});
export type TerminalToolCaptureInput = typeof TerminalToolCaptureInput.Type;

export const TerminalToolCaptureResult = Schema.Struct({
  text: Schema.String,
  truncated: Schema.Boolean,
  alternateScreen: Schema.Boolean,
  status: TerminalSessionStatus,
  access: TerminalToolAccess,
  exitCode: Schema.NullOr(Schema.Int),
});
export type TerminalToolCaptureResult = typeof TerminalToolCaptureResult.Type;

export const TERMINAL_TOOL_WAIT_MAX_MS = 45_000;

export const TerminalToolWaitInput = Schema.Struct({
  terminalId: TerminalToolId,
  until: Schema.Literals(["prompt", "idle", "exit", "match"]).annotate({
    description:
      "prompt: the shell is back at its prompt. idle: no output for `quietMs`. exit: the shell exited. match: new output contains `match`.",
  }),
  match: Schema.optional(
    Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(256)).annotate({
      description: "Text to find in output since your last send or wait. Required for `match`.",
    }),
  ),
  regex: Schema.optional(
    Schema.Boolean.annotate({ description: "Treat `match` as a JavaScript regular expression." }),
  ),
  quietMs: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 250, maximum: 5_000 })).annotate({
      description: "Silence that counts as idle. Default 1000.",
    }),
  ),
  timeoutMs: Schema.optional(
    Schema.Int.check(
      Schema.isBetween({ minimum: 100, maximum: TERMINAL_TOOL_WAIT_MAX_MS }),
    ).annotate({ description: "Default 15000, at most 45000. Call again to keep waiting." }),
  ),
});
export type TerminalToolWaitInput = typeof TerminalToolWaitInput.Type;

export const TerminalToolWaitResult = Schema.Struct({
  reason: Schema.Literals(["prompt", "idle", "exit", "match", "timeout"]),
  evidence: Schema.optional(
    Schema.Literals(["shell-integration", "foreground"]).annotate({
      description: "How `prompt` was detected.",
    }),
  ),
  output: Schema.String,
  truncated: Schema.Boolean,
  status: TerminalSessionStatus,
  access: TerminalToolAccess,
  exitCode: Schema.NullOr(Schema.Int),
});
export type TerminalToolWaitResult = typeof TerminalToolWaitResult.Type;

export const TerminalToolCloseInput = Schema.Struct({ terminalId: TerminalToolId });
export type TerminalToolCloseInput = typeof TerminalToolCloseInput.Type;

export const TerminalToolErrorReason = Schema.Literals([
  "not_found",
  "private",
  "user_has_control",
  "not_opened_by_agent",
  "not_running",
  "too_many_terminals",
  "start_failed",
  "invalid_input",
  "invalid_pattern",
  "pattern_too_slow",
  "workspace_unavailable",
]);
export type TerminalToolErrorReason = typeof TerminalToolErrorReason.Type;

const TERMINAL_TOOL_ERROR_MESSAGES: Record<TerminalToolErrorReason, string> = {
  not_found: "No terminal with that id is open in this thread. Call terminal_list.",
  private:
    "The user has not shared this terminal. Open your own with terminal_open, or ask the user to choose Give agent control on it.",
  user_has_control:
    "The user has control of this terminal. Ask them to choose Give agent control when you should type again. You can still read it.",
  not_opened_by_agent: "You can only close terminals you opened.",
  not_running: "The terminal's shell has exited. Open a new terminal.",
  too_many_terminals:
    "This thread already has 4 running agent terminals. Close one with terminal_close first.",
  start_failed: "The terminal's shell failed to start.",
  invalid_input:
    "Text cannot contain escape or control characters, and each key must be one the tool lists.",
  invalid_pattern: "`match` is not a valid regular expression, or `until: match` has no `match`.",
  pattern_too_slow:
    "The regular expression took too long. Use a literal match or a simpler pattern.",
  workspace_unavailable: "This thread has no project folder to open a terminal in.",
};

export class TerminalToolError extends Schema.TaggedError<TerminalToolError>()(
  "TerminalToolError",
  {
    reason: TerminalToolErrorReason,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return TERMINAL_TOOL_ERROR_MESSAGES[this.reason];
  }
}
