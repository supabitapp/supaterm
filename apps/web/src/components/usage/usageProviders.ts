import type { UsageProviderKind } from "@supaterm/contracts";

import { ProviderDriverKind } from "@supaterm/contracts";
import { USAGE_PROVIDER_COLORS } from "@supaterm/shared/usageProviderColors";

type UsageProviderPresentation = {
  readonly label: string;
  readonly color: string;
  readonly driverKind: ProviderDriverKind;
};

const agentColor = (provider: UsageProviderKind) => {
  const { light, dark } = USAGE_PROVIDER_COLORS[provider];
  return `light-dark(${light}, ${dark})`;
};

export const PROVIDER_PRESENTATION = {
  codex: {
    label: "Codex",
    color: agentColor("codex"),
    driverKind: ProviderDriverKind.make("codex"),
  },
  claude: {
    label: "Claude Code",
    color: agentColor("claude"),
    driverKind: ProviderDriverKind.make("claudeAgent"),
  },
  grok: {
    label: "Grok Build",
    color: agentColor("grok"),
    driverKind: ProviderDriverKind.make("grok"),
  },
  cursor: {
    label: "Cursor",
    color: agentColor("cursor"),
    driverKind: ProviderDriverKind.make("cursor"),
  },
  opencode: {
    label: "OpenCode",
    color: agentColor("opencode"),
    driverKind: ProviderDriverKind.make("opencode"),
  },
  antigravity: {
    label: "Antigravity",
    color: agentColor("antigravity"),
    driverKind: ProviderDriverKind.make("antigravity"),
  },
  pi: {
    label: "Pi",
    color: agentColor("pi"),
    driverKind: ProviderDriverKind.make("pi"),
  },
  muse: {
    label: "Muse Code",
    color: agentColor("muse"),
    driverKind: ProviderDriverKind.make("muse"),
  },
} satisfies Record<UsageProviderKind, UsageProviderPresentation>;

export const PROVIDER_ORDER = Object.keys(PROVIDER_PRESENTATION) as UsageProviderKind[];
