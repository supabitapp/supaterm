import type { UsageProviderKind } from "@supaterm/contracts";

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

// Any two stay apart under red-green color blindness (OKLab distance 8 or more), so check all
// pairs again before changing one. Keep in step with web's PROVIDER_PRESENTATION.
const COLORS: Record<"light" | "dark", Record<UsageProviderKind, string>> = {
  light: {
    claude: "#d97757",
    codex: "#3c3c43",
    grok: "#bb206f",
    cursor: "#7e5a1a",
    opencode: "#216e91",
    antigravity: "#4f26ba",
    pi: "#49a490",
    muse: "#3c6ff7",
  },
  dark: {
    claude: "#d97757",
    codex: "#e6e6e6",
    grok: "#aa4a77",
    cursor: "#bac52f",
    opencode: "#43d2e8",
    antigravity: "#8248dd",
    pi: "#22a38f",
    muse: "#6791f5",
  },
};

export function providerColors(scheme: "light" | "dark"): Record<UsageProviderKind, string> {
  return COLORS[scheme];
}
