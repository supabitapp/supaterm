import type { UsageProviderKind } from "@supaterm/contracts/usage";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { providerColors } from "./providerColors";

export const PROVIDER_ORDER: readonly UsageProviderKind[] = [
  "codex",
  "claude",
  "grok",
  "cursor",
  "opencode",
  "antigravity",
  "pi",
  "githubCopilot",
  "muse",
];

export function usageProviderKind(driver: string): UsageProviderKind | null {
  if (driver === "claudeAgent") return "claude";
  return PROVIDER_ORDER.find((kind) => kind === driver) ?? null;
}

/** For agents whose usage is not tracked, so they never borrow another agent's color. */
const UNTRACKED_AGENT_COLOR = "#8e8e93";

export function useDriverColor(): (driver: string) => string {
  const colors = useProviderColors();
  return (driver) => {
    const kind = usageProviderKind(driver);
    return kind === null ? UNTRACKED_AGENT_COLOR : colors[kind];
  };
}

export function useProviderColors(): Record<UsageProviderKind, string> {
  return providerColors(useAppearancePreferences().themeAppearance);
}
