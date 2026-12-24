import type { UsageProviderKind } from "@supaterm/contracts";

/**
 * "Color jobs" in docs/internals/10_web-ui.md says which hues are taken. Any two here stay 8 or
 * more apart (OKLab distance x100) under red-green color blindness; recheck every pair on a change.
 */
export const USAGE_PROVIDER_COLORS: Record<
  UsageProviderKind,
  { readonly light: string; readonly dark: string }
> = {
  codex: { light: "#3976bf", dark: "#78a9ed" },
  claude: { light: "#c45a37", dark: "#d97757" },
  grok: { light: "#ae398e", dark: "#ac5a77" },
  cursor: { light: "#5c5200", dark: "#c5cc65" },
  opencode: { light: "#0b6664", dark: "#6be0e5" },
  antigravity: { light: "#63228a", dark: "#9e72ca" },
  pi: { light: "#61997e", dark: "#72ba9a" },
  muse: { light: "#1b24c5", dark: "#5972fd" },
};
