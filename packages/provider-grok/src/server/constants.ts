import type { OrchestrationV2ProviderCapabilities } from "@supaterm/contracts/orchestrationV2";
import { ProviderDriverKind } from "@supaterm/contracts/providerInstance";
import type { RuntimeMode } from "@supaterm/contracts/providerPolicy";
import { AcpProviderCapabilities } from "@supaterm/provider-acp/server/capabilities";
import { normalizeModelSlug } from "@supaterm/shared/model";

const GROK_DRIVER_KIND = ProviderDriverKind.make("grok");

// grok agent treats settings-only acceptEdits as ask; it has no Auto-accept edits launch mode.
export const GROK_SUPPORTED_RUNTIME_MODES = [
  "approval-required",
  "auto",
  "full-access",
] as const satisfies ReadonlyArray<RuntimeMode>;

// This product name is not an ACP model ID; it selects the current session model.
export const GROK_DEFAULT_MODEL_SLUG = "grok-build";

export function resolveGrokAcpBaseModelId(model: string | null | undefined): string {
  const trimmed = model?.trim();
  const base = trimmed && trimmed.length > 0 ? trimmed : GROK_DEFAULT_MODEL_SLUG;
  return normalizeModelSlug(base, GROK_DRIVER_KIND) ?? GROK_DEFAULT_MODEL_SLUG;
}

const GROK_REASONING_EFFORT_TOKEN = /^[a-z0-9][a-z0-9._-]{0,31}$/i;

export function isValidGrokReasoningEffortToken(value: string): boolean {
  return GROK_REASONING_EFFORT_TOKEN.test(value);
}

export const GrokProviderCapabilities = {
  ...AcpProviderCapabilities,
  sessions: {
    ...AcpProviderCapabilities.sessions,
    supportsModelSwitchInSession: true,
    supportsRuntimeModeSwitchInSession: false,
  },
  threads: {
    ...AcpProviderCapabilities.threads,
    canReadThreadSnapshot: true,
    canForkThread: false,
    canForkFromTurn: false,
  },
  subagents: {
    ...AcpProviderCapabilities.subagents,
    supportsSubagents: true,
    exposesSubagentThreadIds: true,
    emitsSubagentLifecycle: true,
  },
  tools: {
    ...AcpProviderCapabilities.tools,
    supportsMcpTools: true,
  },
  checkpointing: {
    ...AcpProviderCapabilities.checkpointing,
    providerCanReadConversationSnapshot: true,
  },
  turns: {
    ...AcpProviderCapabilities.turns,
    // `_x.ai/interject` lets the running tool finish; the model reads the message at its next step.
    supportsActiveSteering: true,
    activeSteeringInterruptsTools: false,
    // Cancelling a Grok prompt kills its running foreground tool.
    supportsSteeringByInterruptRestart: false,
  },
} satisfies OrchestrationV2ProviderCapabilities;
