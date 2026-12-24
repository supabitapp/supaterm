import type { UsageProviderKind } from "@supaterm/contracts";
import { USAGE_PROVIDER_COLORS } from "@supaterm/shared/usageProviderColors";

export const PROVIDER_LABEL: Record<UsageProviderKind, string> = {
  claude: "Claude Code",
  codex: "Codex",
  grok: "Grok Build",
  cursor: "Cursor",
  opencode: "OpenCode",
  antigravity: "Antigravity",
  pi: "Pi",
  muse: "Muse Code",
};

export function providerColors(scheme: "light" | "dark"): Record<UsageProviderKind, string> {
  const color = (provider: UsageProviderKind) => USAGE_PROVIDER_COLORS[provider][scheme];
  return {
    codex: color("codex"),
    claude: color("claude"),
    grok: color("grok"),
    cursor: color("cursor"),
    opencode: color("opencode"),
    antigravity: color("antigravity"),
    pi: color("pi"),
    muse: color("muse"),
  };
}
