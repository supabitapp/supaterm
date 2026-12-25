import type { UsageProviderKind } from "@supaterm/contracts/usage";

/**
 * "Color jobs" in docs/internals/10_web-ui.md says which hues are taken. Any two here stay 8 or
 * more apart (OKLab distance x100) under red-green color blindness; recheck every pair on a change.
 */
export const USAGE_PROVIDER_COLORS: Record<"light" | "dark", Record<UsageProviderKind, string>> = {
  light: {
    codex: "#3976bf",
    claude: "#c45a37",
    grok: "#ae398e",
    cursor: "#5c5200",
    opencode: "#0b6664",
    antigravity: "#63228a",
    pi: "#61997e",
    muse: "#1b24c5",
    githubCopilot: "#662233",
  },
  dark: {
    codex: "#78a9ed",
    claude: "#d97757",
    grok: "#ac5a77",
    cursor: "#c5cc65",
    opencode: "#6be0e5",
    antigravity: "#9e72ca",
    pi: "#72ba9a",
    muse: "#5972fd",
    githubCopilot: "#dd9900",
  },
};
