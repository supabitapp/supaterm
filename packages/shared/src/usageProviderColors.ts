import type { UsageProviderKind } from "@supaterm/contracts";

/**
 * "Color jobs" in docs/internals/10_web-ui.md says which hues are taken. Any two here stay 7.9 or
 * more apart (OKLab distance x100) under red-green color blindness; recheck every pair on a change.
 */
export const USAGE_PROVIDER_COLORS: Record<
  UsageProviderKind,
  { readonly light: string; readonly dark: string }
> = {
  codex: { light: "#339290", dark: "#46adb0" },
  claude: { light: "#cc6947", dark: "#d97757" },
  grok: { light: "#9d4574", dark: "#a75c84" },
  cursor: { light: "#69670b", dark: "#adbc57" },
  opencode: { light: "#2472a2", dark: "#6cc6f0" },
  antigravity: { light: "#5e2f84", dark: "#8b64c6" },
  pi: { light: "#1d5c3d", dark: "#77dcab" },
  muse: { light: "#3c83ec", dark: "#719aeb" },
};
