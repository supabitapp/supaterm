import type { V2AdditionalContextEntry } from "effect-codex-app-server/schema";
import { buildRuntimeInstructions } from "@supaterm/provider-core/server/runtimeInstructions";

import {
  SUPATERM_BROWSER_TOOL_INSTRUCTIONS,
  SUPATERM_DEVICE_TOOL_INSTRUCTIONS,
  supatermOrchestrationSections,
} from "@supaterm/provider-core/server/orchestrationInstructions";

export const CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES = 4_000;

export interface SupatermToolAvailability {
  readonly browser: boolean;
  readonly device: boolean;
  readonly nativeSubagents?: boolean;
  /** Its brief comes with its messages, so it gets none of the general sections. */
  readonly captain?: boolean;
}

const normalizeAvailability = (
  availability: boolean | SupatermToolAvailability,
): SupatermToolAvailability =>
  typeof availability === "boolean" ? { browser: availability, device: false } : availability;

/**
 * Describing `preview_*` or `device_*` tools that aren't in the turn's tool list would be worse
 * than saying nothing: the instructions actively steer the model away from Playwright,
 * agent-browser, and raw simctl/adb, so leaving them in would talk it out of the only automation
 * it still has.
 */
const toolInstructions = (tools: SupatermToolAvailability): string =>
  [
    tools.browser ? SUPATERM_BROWSER_TOOL_INSTRUCTIONS : "",
    tools.device ? SUPATERM_DEVICE_TOOL_INSTRUCTIONS : "",
  ]
    .filter(Boolean)
    .join("\n\n");

export interface CodexRuntimeInfo {
  readonly model: string;
  readonly modelName?: string | undefined;
  readonly reasoningEffort?: string | undefined;
}

/**
 * This must stay out of the collaboration mode: when the model catalog ships
 * its own text for a mode, as newer models do, Codex uses that text and drops
 * the client's `developer_instructions` entirely.
 */
export function buildCodexAdditionalContext(
  runtime: CodexRuntimeInfo,
  toolsAvailable: boolean | SupatermToolAvailability = true,
): Record<string, V2AdditionalContextEntry> {
  const availability = normalizeAvailability(toolsAvailable);
  const captain = availability.captain === true;
  const tools = captain ? "" : toolInstructions(availability);

  return {
    ...Object.fromEntries(
      (captain
        ? []
        : supatermOrchestrationSections(availability.nativeSubagents, { themeRouting: true })
      ).map((section, index) => [
        `supaterm_orchestration_${String(index + 1).padStart(2, "0")}`,
        { kind: "application" as const, value: section },
      ]),
    ),
    supaterm_runtime: {
      kind: "application",
      value: buildRuntimeInstructions({
        harness: "Codex",
        ...runtime,
        pullRequestLinking: !captain,
      }),
    },
    ...(tools ? { supaterm_tools: { kind: "application", value: tools } } : {}),
  };
}
