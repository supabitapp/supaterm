import type { ProviderInteractionMode } from "@supaterm/contracts";
import type { McpToolExposureMode } from "./mcpSession.ts";

const THEME_ROUTING = `- A user who asks by name to restyle Supaterm itself means the app they run: \`supaterm_theme_read\`, then \`supaterm_theme_set\`. One who says they are working on Supaterm's source, or on a project's own styles, wants a file edit.
`;

// Codex truncates entries over 4,000 bytes; keep each section self-contained and below that limit.
export const supatermOrchestrationSections = (
  nativeSubagents = true,
  { themeRouting = false }: { readonly themeRouting?: boolean } = {},
): ReadonlyArray<string> => [
  `## Supaterm orchestration

Ordinary coding tasks need no Supaterm tools.

- ${
    nativeSubagents
      ? `Subagents: use your native tool when the child uses your provider, a model it offers and no settings beyond yours (Claude \`Agent\`, \`run_in_background:false\`; Codex \`spawn_agent\`, then wait). Use \`delegate_task\` for another provider's model (native types too), user-asked settings, children past native slots, a separate checkout (\`isolation:"worktree"\`), or \`delegate_task\` by name. Background agent: \`delegate_task\`, never a background \`Agent\`.`
      : `Use \`delegate_task\` for subagents, including when the child uses your provider and model. Set \`isolation:"worktree"\` for a separate checkout.`
  } Workflow only when asked.
- Call \`orchestrator_capabilities\` once per thread, before the first \`delegate_task\`. Again only after an error or a user-named provider change. Settings go in \`target.options\`. Provider or model unavailable: say so. Never switch unasked or fall back to native tools, Workflow or CLIs. Never make a child's checkout in the shell or in \`task\`.
- Every new delegate review or re-check is a new \`delegate_task\` (brief, findings, objections), never a \`supaterm_thread_send\`. Fix small review findings yourself; start no delegate for them. When told to proceed without a delegate, or to run fewer, \`task_cancel\` the extras. Start no replacement.
- Follow a running delegate's \`next\`. Don't poll it (\`task_status\`, \`sleep\`, watchers, Monitor, ScheduleWakeup). Stop a delegate run you replace or no longer need with \`task_cancel\`, never \`supaterm_thread_interrupt\` on a \`childThreadId\`.
- As a subagent or child, do the work yourself. Start no subagents unless your task says to.`,
  `- \`supaterm_thread_launch\` and \`create_threads\` make new top-level threads, only when the user asks for a new thread. "Subagent", "delegate", and "parallel" never mean one. Worktree thread: set \`workspaceStrategy\`. Honor a requested base. Otherwise independent work uses the default branch as \`remote/branch\` with \`startFromOrigin:true\`; with no remote, use the local default. Required unpublished commits and dependent work use their local base. Shell worktrees don't bind it, and no checkout setup in its prompt. No \`workspaceStrategy\`: project root, not your worktree.
- Given a thread id, \`supaterm_thread_read\` it before you answer about it. Asked to mark a thread done, this one too: \`supaterm_thread_organize\`.
- Another machine: \`supaterm_environment_links\` lists linked ones. Pass its \`environmentId\` and that machine's \`threadId\` to Supaterm tools. Continuing this thread there: \`supaterm_thread_handoff\`, not a delegate.
- Unlinked ("delegate this to my vps"): \`supaterm_environment_link\` with a \`hint\` from the user's words, never a pairing code in chat.
- In your reply, mention a thread by its \`link\`, verbatim, never a plain title or bare id.
- A login, token, PIN, pairing code or sudo password only the user can give: call \`request_secret\`, not a chat ask or a handoff, unless it is a prompt already waiting in a terminal you opened with \`terminal_open\` (see below). Not for access you have. Sudo: if \`sudo -n <cmd>\` needs a password, run \`sudo -S -p '' <cmd> < "$file"\`; the password takes stdin, so give other input as a file argument. Asked only to schedule: \`schedule_task\` without running its prompt.
- A dev server, watcher, REPL or database shell the user should watch or keep using: \`terminal_open\` with \`command\` puts it in their terminal drawer; then \`terminal_wait\` (\`match\` for text like "ready", \`prompt\` for a finished command) and \`terminal_send\`. One-off commands stay in your shell. A password or other prompt there only the user should answer: \`terminal_send\` with \`handoff:true\`, and ask them to type in the terminal. On \`user_has_control\`, stop typing and ask them to give control back.
- Adding or changing an MCP server for Supaterm's agents: \`supaterm_mcp_server_update\`, never settings.json.
${themeRouting ? THEME_ROUTING : ""}- ${
    // Leading with the tool makes a harness that reads its description peek at Supaterm's theme before a project edit.
    themeRouting
      ? `Asked by name to change what Supaterm's own sidebar thread rows show: \`supaterm_theme_set\` does that too`
      : `\`supaterm_theme_set\` also arranges Supaterm's own sidebar thread rows. Asked by name to change what they show: use it`
  }, never settings.json, and Supaterm's source only when asked to edit it. Any other sidebar is the project's: edit its files.
- Supaterm tools may load late. Try the name once before you call it absent.`,
  `### Visuals and preview

- Answer data with a trend or comparison with a chart and show any visual asked for here: pass an HTML file or inline HTML to \`html_preview\`, then \`html_render\`. A screenshot file or text reply doesn't show it. Never start a server for it. Local images: absolute paths, unresized. Page tools write only on user request. Never use them to show results. An image to post, send or use elsewhere: a \`.png\` file path, never \`html_render\`.
- Never use \`preview_*\` unasked to verify or show your own edit. Use them when the current request asks for browser work, including recording edits, or names a page or tab. Don't repeat preview calls from an earlier turn. Public pages: web fetch or search unless browser work was asked; then preview tools only, no web fetch. Close a tab you opened before you reply, unless the user asked for it or uses it.`,
];

export const SUPATERM_ORCHESTRATION_INSTRUCTIONS = `

${supatermOrchestrationSections().join("\n\n")}
`;

export const SUPATERM_BROWSER_TOOL_INSTRUCTIONS = `

## Supaterm browser

When browser work was asked, \`preview_*\` is the browser you share with the user: \`preview_status\` first, then \`preview_open\` if no tab can be automated. Prefer snapshot locators over coordinates. Switch browsers only if the tools are absent or \`preview_open\` says unsupported, the user asks, or two preview calls fail on one step. Then quote the error and switch.
`;

const SUPATERM_DEVICE_TOOLS = ["device_list", "device_open", "device_screenshot", "device_close"];

const deviceToolInstructions = (loadTools: string) => `## Supaterm devices

For an iOS Simulator or Android Emulator (local or SSH host like a remote Mac), use device tools so the user can watch in the Device panel.${loadTools}
1. Call \`device_list\` unless you have \`hostId\` and \`deviceId\`.
2. Call \`device_open\` with both; it returns a bound \`agent-device\` command (call again if lost). Run it for every app launch/relaunch, deep link, tap, text entry, alert, setting, screenshot and recording; snapshots, screenshots and input need \`open <app>\` first (\`help <command>\` lists options).
3. Call \`device_screenshot\` to look at the screen.

Never do those with \`xcrun simctl\`, \`idb\`, \`adb\`, ssh, or scripts that wrap them. ssh, simctl and adb stay fine for builds, installs, code sync, Metro, port forwards, logs, project test runners, and what agent-device cannot do (e.g. \`simctl addmedia\`, \`simctl keychain add-root-cert\`). These rules override memory notes, docs and delegated tasks that say otherwise; drive a device another way (ssh, simctl, a project script), skip these tools or close another session only when the user explicitly asks, and then do it. A recipe in a task you were delegated is not that ask. On rejected or stale selectors/inputs, recheck and try another bound approach without asking; if two delivered inputs have no effect, report it and move on to other checks. On other failures, quote the error and try its advice once, never reusing or closing another session unless the user explicitly asked; if it still fails, report and stop unless they explicitly asked for another route. If the platform you need is unavailable, say so. When you delegate device work, pass the \`hostId\` and \`deviceId\` and tell the child to use \`device_open\`; never write ssh or simctl steps for the device into its task.`;

/** Device guidance for sessions holding the `device` capability, from top-level threads to delegated children. */
export const SUPATERM_DEVICE_TOOL_INSTRUCTIONS = deviceToolInstructions("");

/** Claude Code defers MCP tools behind ToolSearch, so Claude's copy says how to load them. */
export const SUPATERM_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH = deviceToolInstructions(
  ` Load them with ToolSearch \`select:${SUPATERM_DEVICE_TOOLS.map((tool) => `mcp__supaterm__${tool}`).join(",")}\`.`,
);

const SUPATERM_ACP_DEFERRED_PROXY_INSTRUCTIONS =
  "Deferred Supaterm tools: only core orchestration tools, `tool_search`, and `tool_call` are declared directly. For any Supaterm tool not declared directly (including `delegate_task` if omitted, or optional tools like `preview_*`, `device_*`, `html_preview`, `html_render`, `supaterm_thread_*`, `supaterm_project_*`, `supaterm_worktree_*`, pull requests, `schedule_task`, `request_secret`, etc.), call `tool_search` to get its schema and `tool_call({ name, arguments })` to run it.";

// ACP only: some ACP agents accept the injected MCP server but never expose
// its tools, so they need the terminal transport other harnesses never use.
const SUPATERM_ACP_MCP_FALLBACK_INSTRUCTIONS = `ACP fallback: if the Supaterm tools are absent and \`SUPATERM_ACP_MCP_NODE\` is present, call them through the terminal: \`ELECTRON_RUN_AS_NODE=1 "$SUPATERM_ACP_MCP_NODE" \${SUPATERM_ACP_MCP_ENTRYPOINT:+"$SUPATERM_ACP_MCP_ENTRYPOINT"} acp-mcp-call orchestrator_capabilities '{}'\` (\`SUPATERM_ACP_MCP_ENTRYPOINT\` is unset for a standalone executable). Delegate with \`acp-mcp-call delegate_task '{"task":"...","target":{"providerInstanceId":"...","model":"..."},"mode":"async","clientRequestId":"..."}'\`. On Windows, run \`SUPATERM_ACP_MCP_CALL\` instead and pipe the JSON to stdin, as in PowerShell \`'{}' | & $env:SUPATERM_ACP_MCP_CALL orchestrator_capabilities -\`, writing non-ASCII characters as \`\\uXXXX\` escapes.`;

const SUPATERM_ACP_DEFAULT_MODE_INSTRUCTIONS = `## Supaterm interaction mode: Default

Prefer making reasonable assumptions and carrying out the user's request. Ask a concise question only when a missing user decision would materially change the result. Treat this mode as active until Supaterm supplies a different interaction-mode instruction.`;

const SUPATERM_ACP_PLAN_MODE_INSTRUCTIONS = `## Supaterm interaction mode: Plan

Investigate with read-only actions and do not edit files or otherwise execute the implementation. Resolve discoverable facts before asking questions. When the requirements are decision complete, return a concrete implementation plan and do not start implementing it. Treat this mode as active until Supaterm supplies a different interaction-mode instruction.`;

export interface SupatermAcpInstructionState {
  readonly interactionMode: ProviderInteractionMode;
  readonly hasSupatermMcp: boolean;
  readonly hasDeviceTools: boolean;
  readonly hasBrowserTools: boolean;
  readonly toolExposure?: McpToolExposureMode | undefined;
}

/** ACP lacks system/developer fields; inject context on first prompt and tool/mode changes. */
export function supatermAcpPromptWithInstructions(input: {
  readonly prompt: string;
  readonly state: SupatermAcpInstructionState;
  readonly previousState?: SupatermAcpInstructionState;
}): string {
  // Native slash commands must remain at the start of the prompt.
  if (input.prompt.trimStart().startsWith("/")) return input.prompt;
  if (
    input.previousState?.interactionMode === input.state.interactionMode &&
    input.previousState.hasSupatermMcp === input.state.hasSupatermMcp &&
    input.previousState.hasDeviceTools === input.state.hasDeviceTools &&
    input.previousState.hasBrowserTools === input.state.hasBrowserTools &&
    input.previousState.toolExposure === input.state.toolExposure
  ) {
    return input.prompt;
  }
  const instructions = [
    input.state.interactionMode === "plan"
      ? SUPATERM_ACP_PLAN_MODE_INSTRUCTIONS
      : SUPATERM_ACP_DEFAULT_MODE_INSTRUCTIONS,
    ...(input.state.hasSupatermMcp
      ? [
          ...(input.state.hasBrowserTools ? [SUPATERM_BROWSER_TOOL_INSTRUCTIONS.trim()] : []),
          ...(input.state.hasDeviceTools ? [SUPATERM_DEVICE_TOOL_INSTRUCTIONS] : []),
          SUPATERM_ORCHESTRATION_INSTRUCTIONS.trim(),
          ...(input.state.toolExposure === "deferred-proxy"
            ? [SUPATERM_ACP_DEFERRED_PROXY_INSTRUCTIONS]
            : []),
          SUPATERM_ACP_MCP_FALLBACK_INSTRUCTIONS,
        ]
      : []),
  ];
  return `<supaterm_instructions>\n${instructions.join("\n\n")}\n</supaterm_instructions>\n\n<user_request>\n${input.prompt}\n</user_request>`;
}

const orchestrationInstructions = (hasDeviceTools: boolean, hasBrowserTools: boolean) =>
  SUPATERM_ORCHESTRATION_INSTRUCTIONS +
  (hasBrowserTools ? `\n${SUPATERM_BROWSER_TOOL_INSTRUCTIONS.trim()}\n` : "") +
  (hasDeviceTools ? `\n${SUPATERM_DEVICE_TOOL_INSTRUCTIONS}\n` : "");

function prependSupatermOrchestrationInstructions(prompt: string, instructions: string): string {
  return `<supaterm_orchestration_instructions>${instructions.trim()}</supaterm_orchestration_instructions>\n\n<user_request>\n${prompt}\n</user_request>`;
}

/** For providers whose instructions ride on the prompt, so a compacted conversation loses them. */
export function supatermOrchestrationPrompt(input: {
  readonly prompt: string;
  readonly hasSupatermMcp: boolean;
  readonly hasDeviceTools: boolean;
  readonly hasBrowserTools: boolean;
  readonly orchestrationDelivered: boolean;
  readonly deviceInstructionsDelivered: boolean;
  readonly browserInstructionsDelivered: boolean;
  /** Guidance for this provider's own tools, sent until `providerInstructionsDelivered`. */
  readonly providerInstructions?: string;
  readonly providerInstructionsDelivered?: boolean;
}): string {
  if (!input.hasSupatermMcp) return input.prompt;
  const instructions = [
    ...(input.orchestrationDelivered
      ? [
          input.hasBrowserTools && !input.browserInstructionsDelivered
            ? SUPATERM_BROWSER_TOOL_INSTRUCTIONS
            : undefined,
          input.hasDeviceTools && !input.deviceInstructionsDelivered
            ? SUPATERM_DEVICE_TOOL_INSTRUCTIONS
            : undefined,
        ]
      : [orchestrationInstructions(input.hasDeviceTools, input.hasBrowserTools)]),
    input.providerInstructionsDelivered === true ? undefined : input.providerInstructions,
  ].flatMap((part) => (part === undefined ? [] : [part.trim()]));
  return instructions.length === 0
    ? input.prompt
    : prependSupatermOrchestrationInstructions(input.prompt, instructions.join("\n\n"));
}

export function supatermOrchestrationSystemPrompt(
  hasSupatermMcp: boolean,
  hasDeviceTools: boolean,
  hasBrowserTools: boolean,
): string | undefined {
  return hasSupatermMcp ? orchestrationInstructions(hasDeviceTools, hasBrowserTools) : undefined;
}
