export const SIDEBAR = [
  {
    label: "Get started",
    items: [
      "install",
      "updating",
      "welcome-page",
      "remote-access",
      "devices",
      "background-service",
    ],
  },
  {
    label: "Threads",
    items: [
      "thread-sidebar",
      "composer",
      "permission-modes",
      "question-attachments",
      "prompt-links",
      "portable-handoffs",
      "html-renders",
      "voice-input",
      "activity-log",
      "usage",
    ],
  },
  {
    label: "Projects",
    items: ["project-settings", "multi-repo-projects", "source-control", "terminal", "automations"],
  },
  {
    label: "Providers",
    items: [
      "providers-codex",
      "providers-claude",
      "cursor",
      "providers-opencode",
      "providers-antigravity",
      "providers-kiro",
      "providers-pi",
      "providers-muse",
      "providers-fx",
      "providers-acp",
    ],
  },
  {
    label: "Tools and integrations",
    items: [
      "tools",
      "outside-agents",
      "browser-import",
      "default-browser",
      "codex-micro",
      "sidepulse",
    ],
  },
  {
    label: "Secrets",
    items: ["secrets", "secrets-1password-connect", "secrets-1password-service-account"],
  },
  {
    label: "Customize",
    items: ["appearance", "keybindings", "keyboard-focus"],
  },
  {
    label: "Administration",
    items: ["managed-policy", "telemetry", "open-source-licenses"],
  },
] as const;
