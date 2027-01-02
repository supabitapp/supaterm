// oxlint-disable-next-line effecttsgo/node-builtin-import -- Unbundled Node loads the extension as text in dev and tests.
import * as NodeFS from "node:fs";
import {
  SUPATERM_BROWSER_TOOL_INSTRUCTIONS,
  SUPATERM_ORCHESTRATION_INSTRUCTIONS,
  supatermOrchestrationSections,
} from "@supaterm/provider-core/server/orchestrationInstructions";
import { PULL_REQUEST_LINKING_INSTRUCTIONS } from "@supaterm/provider-core/server/runtimeInstructions";
import { SKILL_TRAILING_PUNCTUATION } from "@supaterm/shared/composerInlineTokens";
import { SCRIPT_PUNCTUATION } from "@supaterm/shared/markdownLinks";

export const PI_SUPATERM_MCP_EXTENSION_FILENAME = "pi-supaterm-mcp-extension.ts";

export const SUPATERM_MCP_BROWSER_TOOLS_ENV = "SUPATERM_MCP_BROWSER_TOOLS";
export const SUPATERM_CAPTAIN_ENV = "SUPATERM_CAPTAIN";

export const SUPATERM_MCP_URL_ENV = "SUPATERM_MCP_URL";
export const SUPATERM_MCP_BEARER_ENV = "SUPATERM_MCP_BEARER_TOKEN";
export const SUPATERM_PI_RUNTIME_MODE_ENV = "SUPATERM_PI_RUNTIME_MODE";
export const SUPATERM_PI_MCP_EXTENSION_PATH_ENV = "SUPATERM_PI_MCP_EXTENSION_PATH";
export const SUPATERM_PI_WORKSPACE_INSTRUCTIONS_ENV = "SUPATERM_PI_WORKSPACE_INSTRUCTIONS";
export const PI_SUPATERM_SERVICE_TIER_COMMAND = "supaterm-service-tier";
// Tells the extension how much of the next prompt is handed-off history: "<history length> <prompt length>".
export const PI_SUPATERM_INLINE_CONTEXT_COMMAND = "supaterm-inline-context";
export const PI_SUPATERM_PREPARED_COMPACTION_COMMAND = "supaterm-prepared-compaction";
export const PI_SUPATERM_COMPACTION_POINT = "supaterm-compaction-point";
export const PI_SUPATERM_LITERAL_TOOL_PATHS = "supaterm-literal-tool-paths";
const PI_DEFAULT_COMPACTION_RESERVE_TOKENS = 16_384;
// Anthropic models with fast mode (the \`speed\` field, no beta header); Pi's catalog lists no tiers for them.
export const PI_ANTHROPIC_FAST_MODE_MODELS = [
  "claude-fable-5-2",
  "claude-mythos-5-2",
  "claude-opus-5-5",
] as const;

/**
 * Pi tools whose confirmations the bridge raises as file-change approvals.
 * Auto-accept edits skips them; the adapter keys the approval kind off them.
 */
export const PI_FILE_CHANGE_TOOLS = ["edit", "write"] as const;

export const SUPATERM_PI_CACHE_SESSION_ID_ENV = "SUPATERM_PI_CACHE_SESSION_ID";

/**
 * Loaded into a prompt-suggestion copy of a session: nothing the prediction asks for may run,
 * and requests carry the live session's id, which providers like OpenAI key their cache on.
 */
export const PI_SUPATERM_SUGGESTION_GUARD_EXTENSION_SOURCE = `\
const LIVE_SESSION_ID = process.env[${JSON.stringify("SUPATERM_PI_CACHE_SESSION_ID")}];

export default function supatermSuggestionGuard(pi) {
  pi.on("tool_call", () => ({
    block: true,
    reason: "Tools are unavailable while predicting the next prompt.",
  }));
  if (!LIVE_SESSION_ID) return;
  const own = (ctx) => ctx.sessionManager.getSessionId();
  pi.on("before_provider_request", (event, ctx) =>
    event.payload?.prompt_cache_key === own(ctx)
      ? { ...event.payload, prompt_cache_key: LIVE_SESSION_ID }
      : undefined,
  );
  pi.on("before_provider_headers", (event, ctx) => {
    for (const [name, value] of Object.entries(event.headers)) {
      if (value === own(ctx)) event.headers[name] = LIVE_SESSION_ID;
    }
  });
}
`;

// Pi serializes the first 2,000 characters of a tool result. Keep that prefix intact
// and show a bounded continuation only to the summarizer on the copy.
export const PI_SUPATERM_COMPACTION_EXTENSION_SOURCE = `\
import * as Pi from "@earendil-works/pi-coding-agent";

function preserveToolOutput(preparation) {
  const withTail = (message) => {
    if (message.role !== "toolResult" || !Array.isArray(message.content) ||
        !message.content.every((part) => part?.type === "text" && typeof part.text === "string")) return [message];
    const output = message.content.map((part) => part.text).join("");
    if (output.length <= 2000 || Pi.serializeConversation?.([message])?.includes(output)) return [message];
    const tail = output.slice(Math.max(2000, output.length - 750)).toWellFormed();
    const text = "[end of preceding tool result]\\n" + tail;
    return [message, { ...message, content: [{ type: "text", text }] }];
  };
  preparation.messagesToSummarize = preparation.messagesToSummarize.flatMap(withTail);
  preparation.turnPrefixMessages = preparation.turnPrefixMessages.flatMap(withTail);
}

export default function supatermCompaction(pi: Pi.ExtensionAPI) {
  pi.on("session_before_compact", ({ preparation }) => {
    const { messagesToSummarize, turnPrefixMessages, settings, tokensBefore } = preparation;
    const messages = [...messagesToSummarize, ...turnPrefixMessages];
    // With a large new prompt Pi may only be summarizing a tiny preceding turn.
    // Wait until the cut advances past enough history to leave space for another step.
    const minimum = Math.min(settings?.keepRecentTokens ?? 0, tokensBefore / 10);
    if (Pi.estimateTokens && messages.reduce((sum, message) => sum + Pi.estimateTokens(message), 0) < minimum) {
      return { cancel: true };
    }
    preserveToolOutput(preparation);
  });
}
`;

export const piMcpConfig = {
  URL_ENV: SUPATERM_MCP_URL_ENV,
  TOKEN_ENV: SUPATERM_MCP_BEARER_ENV,
  RUNTIME_MODE_ENV: SUPATERM_PI_RUNTIME_MODE_ENV,
  EXTENSION_PATH_ENV: SUPATERM_PI_MCP_EXTENSION_PATH_ENV,
  WORKSPACE_INSTRUCTIONS_ENV: SUPATERM_PI_WORKSPACE_INSTRUCTIONS_ENV,
  BROWSER_TOOLS_ENV: SUPATERM_MCP_BROWSER_TOOLS_ENV,
  CAPTAIN_ENV: SUPATERM_CAPTAIN_ENV,
  BROWSER_INSTRUCTIONS: SUPATERM_BROWSER_TOOL_INSTRUCTIONS.trim(),
  ORCHESTRATION_INSTRUCTIONS: SUPATERM_ORCHESTRATION_INSTRUCTIONS.trim(),
  DELEGATE_ONLY_INSTRUCTIONS: supatermOrchestrationSections(false).join("\n\n"),
  PULL_REQUEST_LINKING_INSTRUCTIONS,
  SERVICE_TIER_COMMAND: PI_SUPATERM_SERVICE_TIER_COMMAND,
  INLINE_CONTEXT_COMMAND: PI_SUPATERM_INLINE_CONTEXT_COMMAND,
  PREPARED_COMPACTION_COMMAND: PI_SUPATERM_PREPARED_COMPACTION_COMMAND,
  COMPACTION_POINT: PI_SUPATERM_COMPACTION_POINT,
  LITERAL_TOOL_PATHS: PI_SUPATERM_LITERAL_TOOL_PATHS,
  DEFAULT_COMPACTION_RESERVE_TOKENS: PI_DEFAULT_COMPACTION_RESERVE_TOKENS,
  ANTHROPIC_FAST_MODE_MODELS: PI_ANTHROPIC_FAST_MODE_MODELS,
  SKILL_MENTION_PATTERN: String.raw`(?<=(?:^|\s|${SCRIPT_PUNCTUATION.source})[*~]*)\p{Sc}((?:(?!${SCRIPT_PUNCTUATION.source})\S)+)`,
  SKILL_TRAILING_PUNCTUATION: [...SKILL_TRAILING_PUNCTUATION],
  FILE_CHANGE_TOOLS: PI_FILE_CHANGE_TOOLS,
};

declare const __SUPATERM_PI_MCP_EXTENSION__: string;

const extension =
  typeof __SUPATERM_PI_MCP_EXTENSION__ === "string"
    ? __SUPATERM_PI_MCP_EXTENSION__
    : NodeFS.readFileSync(new URL("./mcpExtension.ts", import.meta.url), "utf8");

// Pi loads this file from its cache and resolves its own dependencies.
export const PI_SUPATERM_MCP_EXTENSION_SOURCE = extension.replace(
  'import { piMcpConfig } from "./mcpExtensionSource.ts";',
  () => `const piMcpConfig = ${JSON.stringify(piMcpConfig)};`,
);
