import { PROVIDER_DISPLAY_NAMES } from "@supaterm/contracts/model";
import { ProviderDriverKind } from "@supaterm/contracts/providerInstance";
import type { UsageProviderKind } from "@supaterm/contracts/usage";
import { USAGE_PROVIDER_COLORS } from "@supaterm/shared/usageProviderColors";

export const PROVIDER_LABEL: Record<UsageProviderKind, string> = {
  claude: "Claude Code",
  codex: "Codex",
  grok: PROVIDER_DISPLAY_NAMES[ProviderDriverKind.make("grok")] ?? "Grok",
  cursor: PROVIDER_DISPLAY_NAMES[ProviderDriverKind.make("cursor")] ?? "Grok Build",
  opencode: "OpenCode",
  antigravity: "Antigravity",
  pi: "Pi",
  muse: "Muse Code",
  githubCopilot: "GitHub Copilot",
};

export function providerColors(scheme: "light" | "dark"): Record<UsageProviderKind, string> {
  return USAGE_PROVIDER_COLORS[scheme];
}
