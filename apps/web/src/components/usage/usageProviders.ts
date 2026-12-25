import { ProviderDriverKind } from "@supaterm/contracts/providerInstance";
import type { UsageProviderKind } from "@supaterm/contracts/usage";

import { USAGE_PROVIDER_COLORS } from "@supaterm/shared/usageProviderColors";

type UsageProviderPresentation = {
  readonly label: string;
  readonly color: string;
  readonly driverKind: ProviderDriverKind;
};

const agentColor = (provider: UsageProviderKind) =>
  `light-dark(${USAGE_PROVIDER_COLORS.light[provider]}, ${USAGE_PROVIDER_COLORS.dark[provider]})`;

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
  githubCopilot: {
    label: "GitHub Copilot",
    color: agentColor("githubCopilot"),
    driverKind: ProviderDriverKind.make("githubCopilot"),
  },
  muse: {
    label: "Muse Code",
    color: agentColor("muse"),
    driverKind: ProviderDriverKind.make("muse"),
  },
} satisfies Record<UsageProviderKind, UsageProviderPresentation>;

export const PROVIDER_ORDER = Object.keys(PROVIDER_PRESENTATION) as UsageProviderKind[];
