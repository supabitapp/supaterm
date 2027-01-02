import { NotificationSound } from "@supaterm/contracts/settings";
import { SUPATERM_TOOLS_TITLE } from "@supaterm/client-runtime/state/shared-settings";
import { isElectron } from "~/env";
import { isMacPlatform, isWindowsPlatform, normalizeSearchText } from "~/lib/utils";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  STATIC_KEYBINDING_COMMANDS,
  type KeybindingCommand,
} from "@supaterm/contracts/keybindings";
import { PHONE_ALERT_HOLD_TITLE } from "@supaterm/client-runtime/phone-alert-hold";
import { languageSearchTerms } from "@supaterm/client-runtime/locales";
import type { EnvironmentConnectionPhase } from "@supaterm/client-runtime/connection";
import {
  sourceControlClients,
  type SourceControlDefinition,
  sourceControlProviderName,
} from "@supaterm/client-runtime/source-control-clients";
import { isMessageWordStartAt } from "@supaterm/shared/paletteSearch";
import { DEFAULT_KEYBINDINGS } from "@supaterm/shared/keybindings";
import { BUILT_IN_THEMES } from "@supaterm/shared/themePalettes";
import { getCodexMicroBridge } from "../codexMicro/codexMicroBridge";
import { CODEX_MICRO_SETTINGS_SEARCH_ITEMS } from "../codexMicro/codexMicroSettingsSearch";
import { getSidePulseBridge } from "../sidePulse/sidePulseBridge";
import { SIDE_PULSE_SETTINGS_SEARCH_ITEMS } from "../sidePulse/sidePulseSettingsSearch";
import * as Schema from "effect/Schema";
import { TYPOGRAPHY_ADVANCED_STORAGE_KEY } from "../../appearanceFonts";
import { writeLocalStorageValue } from "../../hooks/useLocalStorage";
import { SUPPORTED_LOCALES } from "../../i18n/locales";
import { commandLabel, commandSearchTerms } from "./KeybindingsSettings.logic";
import type { ResolvedSettingsScope } from "./settingsScope";
import { msg, useMessages, type Msg, mSource } from "gt-react";
import type { MessageResolver } from "~/i18n/messages";

export type SettingsPath =
  | "/settings/projects"
  | "/settings/general"
  | "/settings/diagnostics"
  | "/settings/appearance"
  | "/settings/chat"
  | "/settings/diffs"
  | "/settings/keybindings"
  | "/settings/codex-micro"
  | "/settings/sidepulse"
  | "/settings/providers"
  | "/settings/tools"
  | "/settings/threads"
  | "/settings/voice"
  | "/settings/browser"
  | "/settings/devices"
  | "/settings/source-control"
  | "/settings/worktrees"
  | "/settings/connections"
  | "/settings/access"
  | "/settings/secrets"
  | "/settings/maintenance"
  | "/settings/labs"
  | "/settings/about"
  | "/settings/archived";

export type SettingsSearchScope =
  | "environment"
  | "environment-defaults"
  | "project-defaults"
  | "project"
  | "checkout";

export interface SettingsSearchItem {
  readonly id: string;
  readonly title: string | Msg;
  readonly to: SettingsPath;
  readonly targetId?: string;
  readonly searchTerms?: ReadonlyArray<string | Msg>;
  readonly scope?: SettingsSearchScope;
  readonly desktopOnly?: boolean;
  readonly macOnly?: boolean;
  readonly nonMacOnly?: boolean;
  readonly windowsOnly?: boolean;
  readonly environmentOnly?: boolean;
  readonly requiresClientAccess?: boolean;
  readonly providerSettingsOnly?: boolean;
  readonly localBackendManagementOnly?: boolean;
  readonly primaryEnvironmentOnly?: boolean;
  readonly wslAvailableOnly?: boolean;
  readonly fastWorktreeCheckoutOnly?: boolean;
  readonly deleteOldToolCallsOnly?: boolean;
  readonly phoneAlertHoldOnly?: boolean;
  readonly peerLinksOnly?: boolean;
  readonly fleetOnly?: boolean;
  readonly requiresToolApprovals?: boolean;
  readonly requiresAgentMcpServerUpdates?: boolean;
  readonly secretProvidersOnly?: boolean;
  readonly secondary?: boolean;
  readonly keybindingCommand?: KeybindingCommand;
  readonly requiresThreadAutoMarkDone?: boolean;
}

export interface SettingsSearchAvailability {
  readonly hasEnvironment: boolean;
  readonly canAccessClients: boolean;
  readonly hasProviderSettingsEnvironment: boolean;
  readonly canManageLocalBackend: boolean;
  readonly isWslSettingsRowVisible: boolean;
  readonly hasThreadAutoMarkDone: boolean;
  readonly hasFastWorktreeCheckoutEnvironment?: boolean;
  readonly hasDeleteOldToolCallsEnvironment?: boolean;
  readonly hasPhoneAlertHoldEnvironment?: boolean;
  readonly hasPeerLinkHost?: boolean;
  readonly hasFleet?: boolean;
  readonly hasToolApprovals?: boolean;
  readonly hasPrimaryEnvironment?: boolean;
  readonly hasSecretProvidersEnvironment?: boolean;
  readonly hasAgentMcpServerUpdates?: boolean;
}

export const SETTINGS_SECTION_LABELS: Readonly<Record<SettingsPath, string | Msg>> = {
  "/settings/diagnostics": msg("Diagnostics"),
  "/settings/projects": msg("Projects"),
  "/settings/general": msg("General"),
  "/settings/appearance": msg("Appearance"),
  "/settings/chat": msg("Chat"),
  "/settings/diffs": msg("Diffs & pull requests"),
  "/settings/keybindings": msg("Keybindings"),
  "/settings/codex-micro": "Codex Micro",
  "/settings/sidepulse": "SidePulse",
  "/settings/providers": msg("Providers"),
  "/settings/threads": msg("Threads"),
  "/settings/tools": msg("Tools"),
  "/settings/voice": msg("Voice"),
  "/settings/browser": msg("Browser"),
  "/settings/devices": msg("Devices"),
  "/settings/source-control": msg("Source control & issues"),
  "/settings/worktrees": msg("Worktrees"),
  "/settings/connections": msg("Environments"),
  "/settings/access": msg("Sharing & access"),
  "/settings/secrets": msg("Secrets"),
  "/settings/maintenance": msg("Maintenance"),
  "/settings/labs": msg("Labs"),
  "/settings/about": msg("About"),
  "/settings/archived": msg({
    context: "noun, settings page of archived threads",
  })`Archive`,
};

export const SETTINGS_NAV_GROUPS: ReadonlyArray<{
  readonly heading: string;
  readonly foldable?: true;
  readonly paths: ReadonlyArray<SettingsPath>;
}> = [
  {
    heading: msg("Preferences"),
    paths: [
      "/settings/general",
      "/settings/appearance",
      "/settings/chat",
      "/settings/keybindings",
      "/settings/voice",
    ],
  },
  {
    heading: msg("Agents"),
    foldable: true,
    paths: [
      "/settings/providers",
      "/settings/tools",
      "/settings/threads",
      "/settings/archived",
      "/settings/browser",
      "/settings/devices",
    ],
  },
  {
    heading: msg("Code"),
    foldable: true,
    paths: [
      "/settings/projects",
      "/settings/source-control",
      "/settings/diffs",
      "/settings/worktrees",
    ],
  },
  {
    heading: msg("Connections"),
    foldable: true,
    paths: ["/settings/connections", "/settings/access", "/settings/secrets"],
  },
  {
    heading: msg("App"),
    foldable: true,
    paths: [
      "/settings/codex-micro",
      "/settings/sidepulse",
      "/settings/maintenance",
      "/settings/labs",
      "/settings/about",
    ],
  },
];

const SETTINGS_SECTION_AVAILABILITY: Partial<Record<SettingsPath, () => boolean>> = {
  "/settings/codex-micro": () => getCodexMicroBridge() !== null,
  "/settings/sidepulse": () => getSidePulseBridge() !== null,
};

/** An unavailable section is hidden from navigation and search, and its route redirects. */
export function isSettingsSectionAvailable(path: SettingsPath): boolean {
  return SETTINGS_SECTION_AVAILABILITY[path]?.() ?? true;
}

export function keybindingSearchAnchorId<Command extends KeybindingCommand>(command: Command) {
  return `keybinding-${command}` as const;
}

const untranslated = ((message) => message) as MessageResolver;

const KEYBINDING_SEARCH_ITEMS = STATIC_KEYBINDING_COMMANDS.toSorted((left, right) =>
  commandLabel(left).localeCompare(commandLabel(right)),
).map((command) => {
  const defaultKeys = DEFAULT_KEYBINDINGS.filter((binding) => binding.command === command).map(
    (binding) => binding.key,
  );
  return {
    id: keybindingSearchAnchorId(command),
    title: commandLabel(command, untranslated),
    to: "/settings/keybindings" as const,
    keybindingCommand: command,
    searchTerms: [command, ...commandSearchTerms(command), ...defaultKeys],
    secondary: true,
  };
});

export function sourceControlHostSettingsSearchId(kind: string) {
  return `source-control-host-${kind}` as const;
}

/** Each host's own settings: its accounts and token, or the fields of its settings form. */
function sourceControlHostSearchItems(
  definitions: ReadonlyArray<SourceControlDefinition>,
): ReadonlyArray<
  SettingsSearchItem & { readonly id: ReturnType<typeof sourceControlHostSettingsSearchId> }
> {
  return definitions.flatMap((definition) => {
    if (!definition.settings) return [];
    const names = [
      sourceControlProviderName(definition.kind),
      ...(definition.searchKeywords ?? []),
    ].join(" ");
    const { credentials } = definition;
    return [
      {
        id: sourceControlHostSettingsSearchId(definition.kind),
        title: credentials
          ? msg`${{ label: sourceControlProviderName(definition.kind) }} accounts and token`
          : msg`${{ label: sourceControlProviderName(definition.kind) }} credentials`,
        to: "/settings/source-control" as const,
        searchTerms: [
          credentials
            ? msg`${{ names }} ${{ cli: credentials.cliName }} account login user host switch multiple accounts disable sign in token personal access token pat api key credential`
            : msg`${{ names }} ${{ fields: Object.keys(definition.settings.fields).join(" ") }} token credentials sign in`,
          ...(credentials?.accountRules
            ? ["owner organization org work company per repository"]
            : []),
        ],
        environmentOnly: true,
        scope: "environment-defaults" as const,
      },
    ];
  });
}

/** For settings that apply to every host. */
const SOURCE_CONTROL_HOST_LABELS = sourceControlClients.definitions
  .map((definition) => definition.label)
  .join(" ");
const SOURCE_CONTROL_HOST_TERMS = sourceControlClients.definitions
  .flatMap((definition) => [definition.label, ...(definition.searchKeywords ?? [])])
  .join(" ");

const SETTINGS_ROWS = [
  {
    id: "add-device",
    environmentOnly: true,
    title: msg("Pair a device"),
    to: "/settings/access",
    searchTerms: [
      msg("Phone"),
      msg("pairing words add device"),
      msg("pair a phone mobile tablet browser invitation QR code"),
      msg("pairing my phone iPhone Android"),
    ],
  },
  {
    id: "authorized-clients",
    requiresClientAccess: true,
    environmentOnly: true,
    title: msg("Authorized clients"),
    to: "/settings/access",
    searchTerms: [msg("Paired devices"), msg("Revoke others"), msg("Pairing links")],
  },
  {
    id: "app-version",
    title: msg("Version"),
    to: "/settings/about",
    searchTerms: [msg("about check for updates download install upgrade release")],
  },
  {
    id: "update-track",
    title: msg("Update track"),
    to: "/settings/about",
    searchTerms: [msg("release channel stable latest nightly prerelease")],
    desktopOnly: true,
  },
  {
    id: "telemetry-export",
    title: msg("OpenTelemetry export"),
    to: "/settings/diagnostics",
    targetId: "telemetry-export",
    scope: "environment",
    searchTerms: [msg("OTel OTLP telemetry export endpoints logs traces metrics Grafana")],
  },
  {
    id: "storage-worktree-keep-when",
    targetId: "storage-worktrees",
    title: msg("Keep worktrees with local changes"),
    to: "/settings/worktrees",
    scope: "project-defaults",
    searchTerms: [
      msg(
        "any local files uncommitted changes edited tracked files ignored env build output cleanup",
      ),
    ],
  },
  {
    id: "storage-delete-now",
    title: msg("Delete now"),
    to: "/settings/maintenance",
    scope: "environment-defaults",
    searchTerms: [msg("storage cleanup run now results report removed kept failed")],
  },
  {
    id: "storage-worktrees",
    title: msg("Worktree cleanup"),
    to: "/settings/worktrees",
    scope: "project-defaults",
    searchTerms: [
      msg("Automatic worktree cleanup"),
      msg("Delete worktrees with deleted threads"),
      msg("Delete merged worktrees"),
      msg("Delete inactive worktrees"),
      msg("Delete done worktrees"),
      msg("Delete unchanged worktrees"),
      msg(
        "disk storage automatic delete deleted archived threads old inactive merged done unchanged worktrees retention days project inherit off custom",
      ),
    ],
  },
  {
    id: "storage-worktrees-location",
    title: msg("Worktree location"),
    to: "/settings/worktrees",
    scope: "environment-defaults",
    searchTerms: [
      msg({ context: "settings section about creating worktrees" })`Creation`,
      msg("worktree location folder directory path drive external disk"),
    ],
  },
  {
    id: "worktree-fast-checkout",
    title: msg("Fast worktree checkout"),
    to: "/settings/worktrees",
    scope: "environment-defaults",
    fastWorktreeCheckoutOnly: true,
    searchTerms: [
      msg({ context: "settings section about creating worktrees" })`Creation`,
      msg("fast worktree checkout clone apfs copy-on-write cache macos windows linux speed"),
    ],
  },
  {
    id: "storage-artifacts",
    title: msg("Artifacts and logs"),
    to: "/settings/maintenance",
    scope: "environment-defaults",
    searchTerms: [
      msg("Delete old browser artifacts"),
      msg("Delete old rotated logs"),
      msg(
        "disk storage delete old browser artifacts screenshots captures rotated logs cleanup retention",
      ),
    ],
  },
  {
    id: "project-defaults",
    title: msg("Project defaults and overrides"),
    to: "/settings/threads",
    scope: "project-defaults",
    searchTerms: [msg("model workspace environments projects inheritance checkout")],
  },
  {
    id: "default-model",
    title: msg("Default model"),
    to: "/settings/threads",
    scope: "project-defaults",
    searchTerms: [msg("new thread project provider reasoning effort")],
  },
  {
    id: "fallback-model",
    title: msg("Fallback model"),
    to: "/settings/threads",
    searchTerms: [msg("new thread out of usage limit quota provider switch backup")],
    environmentOnly: true,
    scope: "environment-defaults",
  },
  {
    id: "default-permissions",
    title: msg("Permissions"),
    to: "/settings/threads",
    scope: "project-defaults",
    searchTerms: [
      msg("new thread default runtime mode supervised approvals auto accept edits full access"),
    ],
  },
  {
    id: "sidebar",
    title: msg("Sidebar"),
    to: "/settings/appearance",
    searchTerms: [
      msg("Sidebar settings"),
      msg("Navigation entries"),
      msg("Project order"),
      msg("Thread grouping"),
    ],
  },
  {
    id: "sidebar-row-layout",
    title: msg("Sidebar thread rows"),
    to: "/settings/appearance",
    searchTerms: [
      msg(
        "compact detailed customize layout sidebar thread row card line branch worktree environment machine project pull request issues terminals agents hide move",
      ),
    ],
  },
  {
    id: "new-threads",
    title: msg("New threads"),
    to: "/settings/threads",
    scope: "project-defaults",
    searchTerms: [msg("default workspace mode draft local worktree")],
  },
  {
    id: "worktree-submodules",
    title: msg("Submodules"),
    to: "/settings/worktrees",
    scope: "project-defaults",
    searchTerms: [
      msg({ context: "settings section about creating worktrees" })`Creation`,
      msg("git submodule init recursive top-level none worktree supaterm.json"),
    ],
  },
  {
    id: "start-from-origin",
    title: msg("Start from remote"),
    to: "/settings/worktrees",
    scope: "project-defaults",
    searchTerms: [
      msg({ context: "settings section about creating worktrees" })`Creation`,
      msg("new worktrees latest matching remote branch local"),
    ],
  },
  {
    id: "thread-notifications",
    title: msg("Thread notifications"),
    to: "/settings/general",
    searchTerms: [msg("notification sound alert completion input approval desktop")],
  },
  {
    id: "notification-sound",
    title: msg("Notification sound"),
    to: "/settings/general",
    searchTerms: [msg("Thread notifications"), ...NotificationSound.literals],
  },
  {
    id: "notifications-only-when-needed",
    title: msg("Only when a thread needs you"),
    to: "/settings/general",
    searchTerms: [
      msg("Notifications"),
      msg("notification sound quiet completion finished approval input failure"),
    ],
  },
  {
    id: "phone-alert-hold",
    title: PHONE_ALERT_HOLD_TITLE,
    to: "/settings/general",
    phoneAlertHoldOnly: true,
    // Searching "phone" is for pairing one.
    secondary: true,
    searchTerms: [msg("mobile push notification delay quiet mute read active desk away")],
  },
  {
    id: "in-app-notifications",
    title: msg("In-app notifications"),
    to: "/settings/general",
    searchTerms: [msg("notification toast popup completion input approval failure")],
  },
  {
    id: "response-streaming",
    title: msg("Response streaming"),
    to: "/settings/threads",
    scope: "project-defaults",
    searchTerms: [msg("Text generation"), msg("output token paragraph buffered wait turn legacy")],
  },
  {
    id: "auto-resume-limited-threads",
    title: msg("Resume after usage limits"),
    to: "/settings/threads",
    searchTerms: [msg("Usage limits"), msg("usage quota rate limit reset recover continue")],
  },
  {
    id: "snooze-options",
    title: msg("Snooze options"),
    to: "/settings/threads",
    searchTerms: [msg("snooze presets times later tonight tomorrow next week remind")],
    environmentOnly: true,
    scope: "environment-defaults",
  },
  {
    id: "snooze-limited-threads",
    title: msg("Snooze until limits reset"),
    to: "/settings/threads",
    searchTerms: [msg("usage quota rate limit reset wake recover continue")],
  },
  {
    id: "auto-mark-done-merged-threads",
    title: msg("Automatically mark merged threads as Done"),
    to: "/settings/threads",
    searchTerms: [
      msg("Auto-mark as Done"),
      "auto-mark-done",
      msg("pull request merge closed automatically sidebar"),
    ],
    requiresThreadAutoMarkDone: true,
    scope: "project-defaults",
  },
  {
    id: "auto-mark-done-inactive-threads",
    title: msg("Automatically mark inactive threads as Done"),
    to: "/settings/threads",
    searchTerms: [
      msg("Auto-mark as Done"),
      "auto-mark-done",
      msg("sidebar inactivity days no activity automatically"),
    ],
    requiresThreadAutoMarkDone: true,
    scope: "project-defaults",
  },
  {
    id: "auto-mark-done-keep-pull-requests",
    title: msg("Keep threads with an open PR"),
    to: "/settings/threads",
    targetId: "auto-mark-done-inactive-threads",
    searchTerms: [
      msg("Auto-mark as Done"),
      "auto-mark-done",
      msg("pull request review inactivity sidebar"),
    ],
    requiresThreadAutoMarkDone: true,
    scope: "project-defaults",
  },
  {
    id: "days-before-auto-mark-done",
    title: msg("Days of inactivity before marking Done"),
    to: "/settings/threads",
    targetId: "auto-mark-done-inactive-threads",
    searchTerms: [
      msg("Auto-mark as Done"),
      "auto-mark-done",
      msg("thread timeout activity sidebar"),
    ],
    requiresThreadAutoMarkDone: true,
    scope: "project-defaults",
  },
  {
    id: "continue-threads-after-server-update",
    title: msg("Continue threads after restarts"),
    to: "/settings/maintenance",
    scope: "project-defaults",
    searchTerms: [
      msg(
        "resume running active interrupted work restart reboot machine crash desktop update automatically",
      ),
    ],
  },
  {
    id: "send-shortcut",
    title: msg("Send shortcut"),
    to: "/settings/chat",
    searchTerms: [msg("enter return command ctrl multiline prompt new line composer")],
  },
  {
    id: "follow-up-behavior",
    title: msg("Follow-up behavior"),
    to: "/settings/chat",
    searchTerms: [
      msg("Follow-ups"),
      msg("queue steer running turn send default behavior composer"),
    ],
  },
  {
    id: "composer-rich-text",
    title: msg("Rich text composer"),
    to: "/settings/chat",
    searchTerms: [msg("composer rich text tiptap bold italic markdown styled wysiwyg")],
  },
  {
    id: "skills-in-slash-menu",
    title: msg("Show skills in slash menu"),
    to: "/settings/chat",
    searchTerms: ["command menu dollar $ slash /"],
  },
  {
    id: "resize-image-attachments",
    title: msg("Resize image attachments"),
    to: "/settings/chat",
    searchTerms: [
      msg("downscale scale 2000px original full resolution photo screenshot upload composer"),
    ],
  },
  {
    id: "share-links",
    title: msg("Open on another device"),
    to: "/settings/labs",
    scope: "environment-defaults",
    searchTerms: [msg("beta open thread another device phone browser link share watch relay")],
  },
  {
    id: "background-compaction-beta",
    title: msg("Background compaction"),
    to: "/settings/labs",
    scope: "environment-defaults",
    searchTerms: [msg("beta compact compaction context window summarize pause codex claude pi")],
  },
  {
    id: "workflows-beta",
    title: msg("Workflows"),
    to: "/settings/labs",
    scope: "environment-defaults",
    searchTerms: [msg("beta workflow durable runs automation steps schedule webhook folder")],
  },
  {
    id: "workflow-skipped-runs",
    title: msg("Skipped runs kept"),
    to: "/settings/labs",
    // Shown only while workflows are on, so search lands on the switch that turns them on.
    targetId: "workflows-beta",
    scope: "environment-defaults",
    searchTerms: [msg("workflow history retention delete old skipped runs webhook")],
  },
  {
    id: "thread-groups",
    title: msg("Thread groups"),
    to: "/settings/labs",
    scope: "environment-defaults",
    searchTerms: [
      msg(
        "beta group related threads sidebar machines add to group move to group organize projects forks",
      ),
    ],
  },
  {
    id: "captains",
    title: msg("Captains"),
    to: "/settings/labs",
    scope: "environment-defaults",
    searchTerms: [
      msg("beta captain coordinator orchestrator manager agents delegate threads message user"),
    ],
  },
  {
    id: "broadcast-mode",
    title: msg("Broadcast mode"),
    to: "/settings/labs",
    searchTerms: [msg("streaming screen sharing privacy secrets")],
  },
  {
    id: "thread-popout-windows",
    title: msg("Thread pop-out windows"),
    to: "/settings/labs",
    searchTerms: [msg("beta popout pop out detach floating standalone thread window")],
    desktopOnly: true,
  },
  {
    id: "fold-background-updates",
    title: msg("Fold background updates"),
    to: "/settings/labs",
    searchTerms: [msg("beta collapse hide subagent review pull request watch status replies chat")],
  },
  {
    id: "orchestration-skills",
    title: msg("Committee and advisor"),
    to: "/settings/labs",
    scope: "environment-defaults",
    searchTerms: [
      msg("Orchestration skills"),
      msg(
        "committee and advisor supaterm commitee install uninstall native skills agents delegation",
      ),
    ],
  },
  {
    id: "delete-old-tool-calls",
    title: msg("Delete old tool calls"),
    to: "/settings/labs",
    scope: "environment-defaults",
    deleteOldToolCallsOnly: true,
    searchTerms: [msg("beta database size disk storage cleanup retention tool output reasoning")],
  },
  {
    id: "open-threads-at-last-user-message",
    title: msg("Open threads at your last message"),
    to: "/settings/chat",
    searchTerms: [
      msg("Opening threads"),
      msg("scroll position anchor jump bottom end last message reply start reading"),
    ],
  },
  {
    id: "tool-call-visibility",
    title: msg("Tool calls in chat"),
    to: "/settings/chat",
    searchTerms: [
      msg(
        "hide tool calls commands edits searches work log activity quiet chat zen final answers only",
      ),
    ],
  },
  {
    id: "screen-reader-announcements",
    title: msg("Screen reader announcements"),
    to: "/settings/chat",
    searchTerms: [
      msg(
        "accessibility a11y screen reader nvda jaws voiceover orca narrator speech announce read aloud messages activity steps",
      ),
    ],
  },
  {
    id: "screen-reader-window-title",
    title: msg("Screen reader window title"),
    to: "/settings/chat",
    searchTerms: [
      msg(
        "accessibility a11y screen reader nvda jaws voiceover orca narrator window title tab title alt tab taskbar thread status order working approval",
      ),
    ],
  },
  {
    id: "proactive-panels",
    title: msg("Open panels automatically"),
    to: "/settings/diffs",
    searchTerms: [
      msg("Open subagents, pull requests, and changes panels proactively"),
      msg(
        "proactive automatically open subagents agents diff pull request pr right panel agent completion",
      ),
    ],
  },
  {
    id: "shared-threads",
    title: msg("Shared threads"),
    to: "/settings/access",
    searchTerms: [msg("guest link stop sharing revoke end access")],
  },
  {
    id: "default-diff-file-state",
    title: msg("Collapse diff files"),
    to: "/settings/diffs",
    searchTerms: [
      msg("default diff file state collapsed expanded expand pull request pr code tab"),
    ],
  },
  {
    id: "hide-whitespace-changes",
    title: msg("Hide whitespace changes"),
    to: "/settings/diffs",
    searchTerms: [msg("diff ignore spaces edits default")],
  },
  {
    id: "thread-grouping",
    title: msg("Thread grouping"),
    to: "/settings/appearance",
    searchTerms: [msg("sidebar group by project date environment none inbox")],
  },
  {
    id: "project-grouping",
    title: msg("Project grouping"),
    to: "/settings/appearance",
    searchTerms: [msg("combine matching repositories environments sidebar")],
  },
  {
    id: "navigation-entries",
    title: msg("Navigation entries"),
    to: "/settings/appearance",
    searchTerms: [
      msg("hide show sidebar tabs pull requests issues usage"),
      msg("Automations"),
      msg("Sidebar visibility"),
    ],
  },
  {
    id: "project-order",
    title: msg("Project order"),
    to: "/settings/appearance",
    searchTerms: [msg("sort projects sidebar manual created recent")],
  },
  {
    id: "remembered-tool-approvals",
    title: SUPATERM_TOOLS_TITLE,
    to: "/settings/threads",
    requiresToolApprovals: true,
    searchTerms: [msg("Revoke"), msg("Always allow in this project"), "Codex", "MCP"],
  },
  {
    id: "add-project-starts-in",
    title: msg("Projects folder"),
    to: "/settings/threads",
    scope: "environment-defaults",
    searchTerms: [msg("New projects"), msg("base directory folder browser path home")],
  },
  {
    id: "ghq-clone-layout",
    title: msg("Clone into host folders"),
    to: "/settings/threads",
    scope: "environment-defaults",
    searchTerms: [
      msg("New projects"),
      msg("ghq clone destination host owner repository root layout"),
    ],
  },
  {
    id: "unpin-confirmation",
    title: msg("Unpin confirmation"),
    to: "/settings/general",
    searchTerms: [msg("Confirmations"), msg("ask before thread pinned section")],
  },
  {
    id: "archive-confirmation",
    title: msg("Archive confirmation"),
    to: "/settings/general",
    searchTerms: [msg("Confirmations"), msg("ask before thread second click inline action")],
  },
  {
    id: "delete-confirmation",
    title: msg("Delete confirmation"),
    to: "/settings/general",
    searchTerms: [msg("Confirmations"), msg("ask before thread chat history")],
  },
  {
    id: "terminal-close-confirmation",
    title: msg("Terminal close confirmation"),
    to: "/settings/general",
    searchTerms: [
      msg("Confirmations"),
      msg("ask before delete stop process shell console history"),
    ],
  },
  {
    id: "language",
    title: msg("Language"),
    to: "/settings/general",
    searchTerms: [
      msg("Language & time"),
      msg(
        "locale translation english deutsch german español spanish français french português portuguese brasil brazilian chinese 中文 japanese 日本語 korean 한국어 russian русский swedish svenska sprache idioma langue 语言 言語 언어 язык",
      ),
      ...languageSearchTerms(SUPPORTED_LOCALES),
    ],
  },
  {
    id: "time-format",
    title: msg("Time format"),
    to: "/settings/general",
    searchTerms: [
      msg("Language & time"),
      msg("timestamp clock locale system browser os 12 hour 24 hour"),
      msg("System default"),
      msg("12-hour"),
      msg("24-hour"),
    ],
  },
  {
    id: "text-generation-model",
    title: msg("Text generation model"),
    to: "/settings/threads",
    scope: "project-defaults",
    searchTerms: [
      msg("Text generation"),
      msg("generated thread titles source control content default provider"),
    ],
  },
  {
    id: "thread-title-instructions",
    title: msg("Thread title instructions"),
    to: "/settings/threads",
    scope: "project-defaults",
    searchTerms: [
      msg("Text generation"),
      msg("generated thread titles prompt custom style naming rename regenerate"),
    ],
  },
  {
    id: "voice-transcription-destination",
    title: msg("Transcribe with"),
    to: "/settings/voice",
    searchTerms: [
      msg(
        "send microphone audio dictation destination speech voice stt transcription environment machine consent privacy cloud OpenAI Grok OpenRouter ElevenLabs Scribe",
      ),
    ],
  },
  {
    id: "voice-microphone",
    title: msg("Microphone"),
    to: "/settings/voice",
    searchTerms: [msg("mic input audio device order priority preferred")],
  },
  {
    id: "voice-keep-microphone-warm",
    title: msg("Keep the microphone warm"),
    to: "/settings/voice",
    searchTerms: [
      msg("mic open ready instant fast start delay latency bluetooth airpods always 90 seconds"),
    ],
  },
  {
    id: "dictation-shortcut-mode",
    title: msg("Dictation shortcut"),
    to: "/settings/voice",
    searchTerms: [msg("Microphone"), msg("speech voice keyboard hotkey hold toggle auto")],
  },
  {
    id: "speech-language",
    title: msg("Transcription language"),
    to: "/settings/voice",
    searchTerms: [msg("speech voice translate english auto detect")],
  },
  {
    id: "speech-translate-to-english",
    title: msg("Translate to English"),
    to: "/settings/voice",
    searchTerms: [msg("Recognition")],
  },
  {
    id: "speech-dictionary",
    title: msg("Dictionary"),
    to: "/settings/voice",
    searchTerms: [
      msg("Recognition"),
      msg("Your dictionary"),
      msg("speech voice transcription vocabulary names glossary alias"),
    ],
  },
  {
    id: "speech-project-dictionary",
    title: msg("Project dictionary"),
    to: "/settings/voice",
    scope: "project-defaults",
    searchTerms: [
      msg("Shared dictionary"),
      msg("speech voice transcription vocabulary shared dictionary team environment glossary"),
    ],
  },
  {
    id: "speech-cleanup-instructions",
    title: msg("Cleanup instructions"),
    to: "/settings/voice",
    searchTerms: [msg("Custom cleanup instructions")],
  },
  {
    id: "speech-post-processing-model",
    title: msg("Separate cleanup model"),
    to: "/settings/voice",
    scope: "environment-defaults",
    searchTerms: [
      msg("Cleanup model"),
      msg("speech voice transcript cleanup provider model post-processing"),
    ],
  },
  {
    id: "speech-correction-word",
    title: msg("Correction phrase"),
    to: "/settings/voice",
    searchTerms: [
      msg("Cleanup"),
      msg("Correction cue"),
      msg("speech voice cleanup sorry scratch that fix mistake"),
    ],
  },
  {
    id: "speech-silence-filtering",
    title: msg("Skip silence"),
    to: "/settings/voice",
    searchTerms: [
      msg("Recognition"),
      msg("Silence filtering"),
      msg("voice speech vad silero pauses noise"),
    ],
  },
  {
    id: "remove-filler-words",
    title: msg("Remove filler words"),
    to: "/settings/voice",
    searchTerms: [msg("Recognition"), msg("voice speech transcription hesitation um uh cleanup")],
  },
  {
    id: "speech-post-processing",
    title: msg("Clean up transcripts"),
    to: "/settings/voice",
    searchTerms: [
      msg("Cleanup"),
      msg("speech transcription polish clean provider prompt post-processing"),
    ],
  },
  {
    id: "speech-models",
    title: msg("Transcription models"),
    to: "/settings/voice",
    searchTerms: [
      msg(
        "speech voice stt download whisper parakeet canary moonshine accuracy speed benchmark languages",
      ),
    ],
  },
  {
    id: "speech-hardware",
    title: msg("Transcription hardware and model unloading"),
    to: "/settings/voice",
    searchTerms: [
      msg("Recognition"),
      msg("Unload model"),
      msg("Model memory"),
      msg("Unload now"),
      msg("speech voice stt advanced gpu cpu acceleration memory unload idle"),
    ],
  },
  {
    id: "speech-streaming",
    title: msg("Transcribe while recording"),
    to: "/settings/voice",
    searchTerms: [
      msg("Recognition"),
      msg("Streaming transcription"),
      msg("speech voice stt advanced native live preview batch after stopping slow lag"),
    ],
  },
  {
    id: "microphone-test",
    title: msg("Test microphone"),
    to: "/settings/voice",
    searchTerms: [msg("test mic audio playback loopback record input level")],
  },
  {
    id: "transcription-test",
    title: msg("Test model"),
    to: "/settings/voice",
    searchTerms: [msg("test voice speech model transcription recognition")],
  },
  {
    id: "keep-running-in-tray",
    title: msg("Keep running in tray"),
    to: "/settings/labs",
    searchTerms: [
      msg("beta system tray background close window minimize hide server agents remote"),
    ],
    desktopOnly: true,
    nonMacOnly: true,
  },
  {
    id: "prompt-suggestions",
    title: msg("Suggest next prompt"),
    to: "/settings/threads",
    scope: "environment-defaults",
    searchTerms: [
      msg(
        "tab complete autocomplete completion predict next prompt message claude codex ghost text",
      ),
    ],
  },
  {
    id: "side-thread-open-target",
    title: msg("Open subagents and side chats in"),
    to: "/settings/chat",
    searchTerms: [
      msg("Subagents and side chats"),
      msg(
        "subagent side chat linked thread click right panel side panel main view command ctrl middle click",
      ),
    ],
  },
  {
    id: "file-link-open-target",
    title: msg("Open file links in"),
    to: "/settings/chat",
    searchTerms: [msg("click file path chip preview dialog popup modal right panel side panel")],
  },
  {
    id: "provider-update-checks",
    title: msg("Provider update checks"),
    to: "/settings/maintenance",
    searchTerms: [
      msg(
        "installed cli versions newer available codex claude cursor grok fx kiro opencode copilot",
      ),
    ],
    scope: "environment-defaults",
  },
  {
    id: "keep-awake-while-agents-work",
    title: msg("Keep awake while agents work"),
    to: "/settings/maintenance",
    scope: "environment-defaults",
    searchTerms: [msg("caffeinate sleep prevent stay awake power laptop lid inhibit")],
  },
  {
    id: "background-activity",
    title: msg("Background activity"),
    to: "/settings/maintenance",
    scope: "environment-defaults",
    searchTerms: [
      msg(
        "balanced performance battery saver advanced git fetch provider health refresh host power monitor idle policy",
      ),
      msg("Balanced"),
      msg("Performance"),
      msg("Battery saver"),
      msg({ context: "background activity power profile" })`Advanced`,
    ],
  },
  {
    id: "cli-command",
    title: msg("supaterm command"),
    to: "/settings/about",
    searchTerms: [msg("cli terminal shell path install command line")],
    desktopOnly: true,
  },
  {
    id: "mobile-app",
    title: msg("Mobile app"),
    to: "/settings/about",
    searchTerms: [msg("phone tablet iPhone iPad iOS TestFlight QR")],
  },
  {
    id: "welcome-page",
    title: msg("Welcome page"),
    to: "/settings/about",
    primaryEnvironmentOnly: true,
    searchTerms: [msg("onboarding setup first run getting started agents import projects")],
  },
  {
    id: "privacy-policy",
    title: msg("Privacy policy"),
    to: "/settings/about",
    searchTerms: [msg("Legal"), msg("telemetry analytics usage data tracking legal opt out")],
  },
  {
    id: "diagnostics",
    title: msg("Diagnostics"),
    to: "/settings/maintenance",
    searchTerms: [
      msg("Trace Diagnostics"),
      msg("Span Logs"),
      msg("logs traces processes resource history failures spans cpu memory"),
      msg("Live Processes"),
      msg("Latest Failures"),
      msg("Most Common Failures"),
      msg("Slowest Spans"),
      msg("Top Span Names"),
      msg("Resource monitor"),
      msg("Host & collection"),
      msg("Resource timeline"),
      msg("Live process tree"),
      msg("Instrumented application I/O"),
    ],
  },
  {
    id: "open-source-licenses",
    title: msg("Open source licenses"),
    to: "/settings/about",
    searchTerms: [msg("Legal"), msg("Third-party notices")],
  },
  {
    id: "project-overview",
    title: msg("Project overview"),
    to: "/settings/projects",
    searchTerms: [
      msg("Project icon"),
      msg("Checkouts"),
      msg("Archive"),
      msg({ context: "verb, archives a project" })`Archive`,
      msg("Unarchive"),
      msg("Pin"),
      msg("Pinned projects come first in project pickers."),
      msg("Remove project"),
      msg("name icon emoji image checkout remove delete"),
    ],
  },
  {
    id: "color-scheme",
    title: msg("Color scheme"),
    to: "/settings/appearance",
    searchTerms: [msg("appearance light dark system mode")],
    targetId: "appearance",
  },
  {
    id: "theme",
    title: msg("Themes"),
    to: "/settings/appearance",
    searchTerms: [
      msg("Colors & themes"),
      msg("appearance colors palette custom import light dark"),
      BUILT_IN_THEMES.map((theme) => theme.label).join(" "),
    ],
    // The light and dark theme pickers sit directly under the scheme tiles;
    // the section is the stable scroll destination for both.
    targetId: "appearance",
  },
  {
    // Prefixed because the slider control already owns the `appearance-contrast` id.
    id: "setting-appearance-contrast",
    title: msg("Contrast"),
    to: "/settings/appearance",
    searchTerms: [msg("colors borders interface")],
  },
  {
    // Prefixed because the slider control already owns the `glass-opacity` id.
    id: "setting-glass-opacity",
    title: msg("Glass opacity"),
    to: "/settings/appearance",
    searchTerms: [msg("transparent transparency solid menus dialogs composer")],
  },
  {
    id: "diff-color-scheme",
    title: msg("Diff colors"),
    to: "/settings/diffs",
    searchTerms: [
      msg("red green blue orange additions deletions changes counts palette colorblind"),
    ],
  },
  {
    id: "chat-width",
    title: msg("Chat width"),
    to: "/settings/appearance",
    searchTerms: [msg("wide full width column layout messages composer monitor")],
  },
  {
    id: "html-preview-width",
    title: msg("HTML preview width"),
    to: "/settings/appearance",
    searchTerms: [msg("wide full width inline page render chart dashboard artifact centered")],
  },
  {
    id: "thread-details-items",
    title: msg("Thread details"),
    to: "/settings/appearance",
    searchTerms: [
      msg(
        "customize show hide panel card environment editor scripts branch pull request git changes context fork servers automations lineage usage limits 5 hour weekly quota",
      ),
    ],
  },
  {
    id: "interface-font",
    title: msg("Interface font"),
    to: "/settings/appearance",
    searchTerms: [msg("typography family size system sans")],
  },
  {
    id: "prompt-font",
    title: msg("Prompt font"),
    to: "/settings/appearance",
    searchTerms: [msg("typography family size composer input")],
  },
  {
    id: "code-font",
    title: msg("Code font"),
    to: "/settings/appearance",
    searchTerms: [
      msg("Typography"),
      msg("Monospace font"),
      msg("typography family size monospace code blocks diffs file previews"),
    ],
  },
  {
    id: "terminal-font",
    title: msg("Terminal font"),
    to: "/settings/appearance",
    searchTerms: [msg("typography family size monospace output")],
  },
  {
    id: "font-smoothing",
    title: msg("Font smoothing"),
    to: "/settings/appearance",
    searchTerms: [msg("typography text grayscale anti aliasing macos thin")],
    macOnly: true,
  },
  {
    id: "math-rendering",
    title: msg("Render math"),
    to: "/settings/appearance",
    searchTerms: [msg("latex tex katex equations formulas markdown")],
  },
  {
    id: "word-wrap",
    title: msg("Word wrap"),
    to: "/settings/appearance",
    searchTerms: [msg("long lines code blocks diffs file previews")],
  },
  {
    id: "keybindings",
    title: msg("Keybindings"),
    to: "/settings/keybindings",
    searchTerms: [msg("keyboard shortcuts hotkeys commands bindings json")],
  },
  ...KEYBINDING_SEARCH_ITEMS,
  ...CODEX_MICRO_SETTINGS_SEARCH_ITEMS,
  ...SIDE_PULSE_SETTINGS_SEARCH_ITEMS,
  {
    id: "providers",
    title: msg("Providers"),
    to: "/settings/providers",
    searchTerms: [
      msg("Show in Usage"),
      msg("Native sessions"),
      msg({ context: "settings field, the program a provider runs" })`Command`,
      msg("Display name"),
      msg("ChatGPT account"),
      msg("ChatGPT usage"),
      msg("Installation"),
      msg("Launch settings"),
      msg("Config folder"),
      msg("Account folder"),
      "agents cli codex claude cursor grok fx kiro opencode github copilot antigravity google sign in sign out install subscription instances authentication api key models configuration binary path config directory codex_home shadow home endpoint arguments environment variables display name accent color custom favorite hidden auto compact native sessions import resume",
    ],
  },
  {
    id: "usage-providers",
    title: msg("Usage sources"),
    to: "/settings/providers",
    searchTerms: [
      "HTTP usage providers CLIProxyAPI CLI proxy hub HTTP quota subscription limits management key bearer token add edit remove",
    ],
    providerSettingsOnly: true,
  },
  {
    id: "claude-idle-compaction",
    title: msg("Compact idle Claude threads"),
    to: "/settings/providers",
    searchTerms: ["Claude prompt cache expiry compaction tokens"],
    providerSettingsOnly: true,
  },
  {
    id: "provider-auto-update",
    title: msg("Automatically update provider CLIs"),
    to: "/settings/providers",
    providerSettingsOnly: true,
  },
  {
    id: "provider-health-check-interval",
    title: msg("Health check interval"),
    to: "/settings/providers",
    searchTerms: [
      msg("refresh availability versions auth state models background probes seconds off"),
    ],
    providerSettingsOnly: true,
  },
  {
    id: "mcp-servers",
    requiresAgentMcpServerUpdates: true,
    title: msg("MCP servers"),
    to: "/settings/tools",
    scope: "environment",
    searchTerms: [
      msg("tools mcp server add edit remove sign in sign out oauth gateway connector token revoke"),
    ],
  },
  {
    id: "agent-browser-access",
    title: msg("Agent browser access"),
    to: "/settings/browser",
    scope: "project-defaults",
    searchTerms: [
      msg("Claude in Chrome extension"),
      msg("Agent access"),
      msg("allow disable enable open drive preview tools sessions project override"),
    ],
  },
  {
    id: "device-hosts",
    title: msg("Device hosts"),
    to: "/settings/devices",
    searchTerms: [
      msg("ssh remote simulator emulator ios android mac mini identity key connection"),
    ],
  },
  {
    id: "agent-device-access",
    title: msg("Agent device access"),
    to: "/settings/devices",
    targetId: "devices",
    searchTerms: [msg("allow simulator emulator ios android drive tools sessions")],
  },
  {
    id: "device-hub",
    title: msg("Device hub"),
    to: "/settings/devices",
    targetId: "devices",
    searchTerms: [msg("simulator emulator ios android install start")],
  },
  {
    id: "device-platform-support",
    title: msg("Simulator support"),
    to: "/settings/devices",
    targetId: "devices",
    searchTerms: [msg("xcode android studio sdk avd runtime")],
  },
  {
    id: "browser-profiles",
    title: msg("Browser profiles"),
    to: "/settings/browser",
  },
  {
    id: "browser-default-profile",
    title: msg("Default browser profile"),
    to: "/settings/browser",
    targetId: "browser-profiles",
  },
  {
    id: "browser-default-viewport",
    title: msg("Default browser viewport"),
    to: "/settings/browser",
    searchTerms: [msg("preview size width height device desktop mobile rotate")],
  },
  {
    id: "browser-default-zoom",
    title: msg("Default browser zoom"),
    to: "/settings/browser",
    searchTerms: [msg("preview page scale tabs percent")],
  },
  {
    id: "browser-default-appearance",
    title: msg("Default browser appearance"),
    to: "/settings/browser",
    searchTerms: [msg("preview color scheme light dark system os")],
  },
  {
    id: "browser-recording-frame-rate",
    title: msg("Browser recording frame rate"),
    to: "/settings/browser",
  },
  {
    id: "browser-recording-input",
    title: msg("Browser recording overlays"),
    to: "/settings/browser",
    searchTerms: [
      msg(
        "browser preview key presses keyboard shortcuts keystrokes mouse presses clicks buttons drag overlay capture",
      ),
    ],
  },
  {
    id: "browser-link-target",
    title: msg("Open links in"),
    to: "/settings/browser",
    searchTerms: [msg("links default browser in-app browser external open")],
  },
  {
    id: "browser-search-engine",
    title: msg("Search engine"),
    to: "/settings/browser",
    searchTerms: [
      msg("Custom search URL"),
      msg("address bar duckduckgo google bing brave kagi ecosia custom url"),
    ],
  },
  {
    id: "pull-request-links-open-in-app",
    title: msg("Open pull requests in Supaterm"),
    to: "/settings/diffs",
    searchTerms: [
      msg`pr commit links ${{ hosts: SOURCE_CONTROL_HOST_LABELS }} browser external click default pull request view panel`,
    ],
  },
  {
    id: "browser-agent-open-target",
    title: msg("Show agent browsers and devices in"),
    to: "/settings/browser",
    searchTerms: [
      msg(
        "agent opens browser device simulator emulator sidebar right panel floating preview picture in picture pip background show hide",
      ),
    ],
  },
  {
    id: "automatic-pull",
    title: msg("Automatically pull"),
    to: "/settings/source-control",
    scope: "project-defaults",
    searchTerms: [msg("auto pull default branch current checkout fast forward upstream")],
  },
  {
    id: "remove-agent-credits-on-merge",
    title: msg("Remove agent credits when merging"),
    to: "/settings/source-control",
    scope: "project-defaults",
    searchTerms: [
      msg`pull request ${{ hosts: SOURCE_CONTROL_HOST_LABELS }} squash co-authored-by attribution claude codex generated`,
    ],
  },
  {
    id: "pull-request-merge-method",
    title: msg("Default merge method"),
    to: "/settings/source-control",
    scope: "project-defaults",
    searchTerms: [msg("pull request merge squash rebase last selected")],
  },
  {
    id: "issue-trackers",
    title: msg("Issue trackers"),
    to: "/settings/source-control",
    scope: "environment-defaults",
    searchTerms: [msg("linear jira issues tracker team api key connect bind project")],
  },
  {
    id: "source-control",
    title: msg("Source control"),
    to: "/settings/source-control",
    scope: "environment-defaults",
    searchTerms: [
      msg("Source control providers"),
      msg("Version Control"),
      msg("Server environment"),
      msg`version control git ${{ hosts: SOURCE_CONTROL_HOST_TERMS }} hosting integrations credentials scan server environment`,
    ],
  },
  {
    id: "git-fetch-interval",
    title: msg("Git fetch interval"),
    to: "/settings/source-control",
    searchTerms: [
      msg("automatic remote branch refresh background credentials security keys seconds off"),
    ],
    environmentOnly: true,
    scope: "environment-defaults",
  },
  {
    id: "worktree-branch-naming",
    title: msg("Worktree branch naming"),
    to: "/settings/worktrees",
    searchTerms: [
      msg("Branch prefix"),
      msg("Branch naming instructions"),
      msg("Branches"),
      msg(
        "static repository name semantic prefix custom prompt instructions feat fix refactor chore",
      ),
    ],
    environmentOnly: true,
    scope: "project-defaults",
  },
  ...sourceControlHostSearchItems(sourceControlClients.definitions),
  {
    id: "source-control-writing-style",
    title: msg("Commit and pull request writing"),
    to: "/settings/source-control",
    searchTerms: [
      msg(
        "repository conventions conventional commits custom instructions commit messages change pr pull request merge request titles descriptions body style prompt write my own",
      ),
    ],
    environmentOnly: true,
    scope: "project-defaults",
  },
  {
    id: "follow-change-request-templates",
    title: msg("Follow pull request templates"),
    to: "/settings/source-control",
    searchTerms: [
      msg("repository pr pull request merge request change request description structure"),
    ],
    environmentOnly: true,
    scope: "project-defaults",
  },
  {
    id: "source-control-writer-model",
    title: msg("Source control writer model"),
    to: "/settings/source-control",
    searchTerms: [
      msg("override generated commit change request pr titles descriptions branch bookmark"),
    ],
    environmentOnly: true,
    scope: "project-defaults",
  },
  {
    id: "review-guides",
    title: msg("Review guides (beta)"),
    to: "/settings/source-control",
    searchTerms: [msg("pull request pr guided review guide tour beta experimental")],
    environmentOnly: true,
  },
  {
    id: "review-guide-model",
    title: msg("Review guide model"),
    to: "/settings/source-control",
    // Hidden until review guides are on, so a search lands on the switch that shows it.
    targetId: "review-guides",
    searchTerms: [msg("pull request pr guided review guide brief maintainer")],
    environmentOnly: true,
    scope: "project-defaults",
  },
  {
    id: "review-guide-instructions",
    title: msg("Review guide instructions"),
    to: "/settings/source-control",
    targetId: "review-guides",
    searchTerms: [msg("pull request pr guided review guide preferences taste prompt custom")],
    environmentOnly: true,
    scope: "project-defaults",
  },
  {
    id: "project-actions",
    title: msg("Actions"),
    to: "/settings/projects",
    scope: "project-defaults",
    searchTerms: [
      msg("commands scripts setup run dev server checkout worktree supaterm.json import"),
    ],
  },
  {
    id: "project-repositories",
    title: msg("Repositories"),
    to: "/settings/projects",
    searchTerms: [msg("tracked folders multi repo workspace code-workspace rescan add folder")],
  },
  {
    id: "environment-icon",
    title: msg("Environment icon"),
    to: "/settings/access",
    targetId: "connections-environment",
    searchTerms: [msg("machine glyph sidebar mac mini studio laptop desktop server cloud vm")],
  },
  {
    id: "fleet",
    fleetOnly: true,
    title: msg({ context: "a group of the user's own computers that trust each other" })`Fleet`,
    to: "/settings/connections",
    searchTerms: [
      msg("pair once all computers devices apps join leave remove sign out create invitation"),
    ],
  },
  {
    id: "linked-environments",
    peerLinksOnly: true,
    title: msg("Linked environments"),
    to: "/settings/connections",
    targetId: "linked-environments",
    searchTerms: [
      msg(
        "link peer another machine vps agents work there delegate handoff pairing code permissions",
      ),
      msg("Automatic thread moves"),
    ],
  },
  {
    id: "local-environment",
    title: msg("Local environment"),
    to: "/settings/connections",
    searchTerms: [msg("turn off on disable enable local server agents remote only restart")],
    desktopOnly: true,
  },
  {
    id: "public-relay",
    title: msg("Encrypted Relay"),
    to: "/settings/access",
    searchTerms: [msg("remote end-to-end encrypted tunnel pairing companion")],
    localBackendManagementOnly: true,
  },
  {
    id: "network-access",
    title: msg("Network access"),
    to: "/settings/access",
    searchTerms: [msg("expose backend remote pairing local machine interfaces host restart")],
    localBackendManagementOnly: true,
  },
  {
    id: "tailscale-https",
    title: msg("Tailscale HTTPS"),
    to: "/settings/access",
    searchTerms: [msg("serve magicdns endpoint remote secure network")],
    desktopOnly: true,
    localBackendManagementOnly: true,
  },
  {
    id: "wsl-backend",
    title: msg("WSL backend"),
    to: "/settings/access",
    searchTerms: [
      msg(
        "windows subsystem linux distro second server projects stop windows backend restart wsl only",
      ),
    ],
    desktopOnly: true,
    windowsOnly: true,
    localBackendManagementOnly: true,
    wslAvailableOnly: true,
  },
  {
    id: "mcp-url",
    primaryEnvironmentOnly: true,
    title: msg("MCP URL"),
    to: "/settings/access",
    searchTerms: [msg("outside agents chatgpt claude codex hosted bot oauth server address copy")],
  },
  {
    id: "thread-links-open-app",
    title: msg("Open thread links in the app"),
    to: "/settings/access",
    searchTerms: [
      msg(
        "outside agents thread link url app.supaterm.com universal deep link web address browser",
      ),
    ],
  },
  {
    id: "preview-tunnel",
    title: msg("Preview tunnel"),
    to: "/settings/access",
    searchTerms: [
      msg("localhost loopback port forwarding open on this device browser tabs stream security"),
    ],
  },
  {
    id: "connections-environment",
    title: msg("Sharing & access"),
    to: "/settings/access",
    searchTerms: [
      msg(
        "connections server backend local remote access administrative permissions scope pairing links qr code authorized clients sessions revoke endpoint",
      ),
      msg("This machine"),
    ],
  },
  {
    id: "connection-permissions",
    environmentOnly: true,
    title: msg("Your permissions"),
    to: "/settings/access",
    searchTerms: [msg("Sharing & access")],
  },
  {
    id: "network-and-server",
    environmentOnly: true,
    title: msg("Network & server"),
    to: "/settings/access",
    searchTerms: [msg("Sharing & access"), msg("Version"), msg("Use in another app (MCP)")],
  },
  {
    id: "remote-environments",
    title: msg("Connect an environment"),
    to: "/settings/connections",
    searchTerms: [
      msg("Environments"),
      msg("Connections"),
      msg("add environment pair backend host code ssh config agent tunnel saved"),
    ],
  },
  {
    id: "load-balancing",
    title: msg("Load balancing"),
    to: "/settings/connections",
    searchTerms: [
      msg(
        "automatic machine environment resources cpu memory capacity preference weight shared projects",
      ),
    ],
  },
  {
    id: "secret-providers",
    title: msg("Secret providers"),
    to: "/settings/secrets",
    searchTerms: [msg("1password vault credentials api key")],
    secretProvidersOnly: true,
  },
  {
    id: "secret-providers-add",
    title: msg("Add secret provider"),
    to: "/settings/secrets",
    targetId: "secret-providers",
    searchTerms: [msg("new 1password vault op cli account")],
    secretProvidersOnly: true,
  },
  {
    id: "archive",
    title: msg("Archived threads"),
    to: "/settings/archived",
    searchTerms: [msg("restore reopen deleted history projects")],
  },
] as const satisfies ReadonlyArray<SettingsSearchItem>;

export type SettingsSearchItemId = (typeof SETTINGS_ROWS)[number]["id"];

// Panels take their section headings from here, so search finds each row by the heading shown above it.
const SETTINGS_SUBSECTIONS = {
  notifications: {
    title: msg("Notifications"),
    rows: [
      "thread-notifications",
      "notification-sound",
      "notifications-only-when-needed",
      "phone-alert-hold",
      "in-app-notifications",
    ],
  },
  sidebar: {
    title: msg("Sidebar"),
    rows: ["navigation-entries", "project-grouping", "project-order", "thread-grouping"],
  },
  confirmations: {
    title: msg("Confirmations"),
    rows: [
      "unpin-confirmation",
      "archive-confirmation",
      "delete-confirmation",
      "terminal-close-confirmation",
    ],
  },
  display: { title: msg("Language & time"), rows: ["language", "time-format"] },
  composer: {
    title: msg("Composer"),
    rows: [
      "composer-rich-text",
      "send-shortcut",
      "resize-image-attachments",
      "skills-in-slash-menu",
      "follow-up-behavior",
      "share-links",
    ],
  },
  "file-links": { title: msg("File links"), rows: ["file-link-open-target"] },
  activity: { title: msg("Activity"), rows: ["tool-call-visibility", "remembered-tool-approvals"] },
  "screen-reader": {
    title: msg("Screen reader"),
    rows: ["screen-reader-announcements", "screen-reader-window-title"],
  },
  "new-projects": {
    title: msg("New projects"),
    rows: ["add-project-starts-in", "ghq-clone-layout", "start-from-origin", "worktree-submodules"],
  },
  "limited-threads": {
    title: msg("Usage limits"),
    rows: ["auto-resume-limited-threads", "snooze-limited-threads"],
  },
  "auto-mark-done": {
    title: msg("Auto-mark as Done"),
    rows: [
      "auto-mark-done-merged-threads",
      "auto-mark-done-inactive-threads",
      "days-before-auto-mark-done",
      "auto-mark-done-keep-pull-requests",
    ],
  },
  "text-generation": {
    title: msg("Text generation"),
    rows: [
      "text-generation-model",
      "prompt-suggestions",
      "thread-title-instructions",
      "response-streaming",
    ],
  },
  updates: {
    title: msg("Updates"),
    rows: ["provider-update-checks", "continue-threads-after-server-update"],
  },
  background: {
    title: msg("Background activity"),
    rows: ["background-activity", "keep-awake-while-agents-work", "git-fetch-interval"],
  },
  "diagnostics-section": { title: msg("Troubleshooting"), rows: ["diagnostics"] },
  browser: {
    title: msg("Browsing"),
    rows: [
      "browser-profiles",
      "browser-default-profile",
      "browser-link-target",
      "browser-search-engine",
      "browser-default-viewport",
      "browser-default-zoom",
      "browser-default-appearance",
      "browser-agent-open-target",
    ],
  },
  "browser-recordings": {
    title: msg("Recordings"),
    rows: ["browser-recording-frame-rate", "browser-recording-input"],
  },
  "source-control-text-generation": {
    title: msg("Commits & pull requests"),
    rows: [
      "source-control-writing-style",
      "review-guides",
      "review-guide-model",
      "review-guide-instructions",
      "follow-change-request-templates",
      "source-control-writer-model",
    ],
  },
  "source-control-defaults": {
    title: msg("Repositories"),
    rows: ["automatic-pull", "remove-agent-credits-on-merge", "pull-request-merge-method"],
  },
  "project-defaults": {
    title: msg("New threads"),
    rows: [
      "project-defaults",
      "default-model",
      "fallback-model",
      "new-threads",
      "default-permissions",
    ],
  },
  "providers-advanced": {
    title: msg("Advanced"),
    rows: ["provider-auto-update", "provider-health-check-interval", "claude-idle-compaction"],
  },
  "device-sources": {
    title: msg("Device sources"),
    rows: ["device-platform-support", "device-hosts"],
  },
  appearance: { title: msg("Colors & themes"), rows: ["color-scheme", "theme"] },
  "appearance-interface": {
    title: msg("Interface"),
    rows: [
      "setting-appearance-contrast",
      "setting-glass-opacity",
      "chat-width",
      "html-preview-width",
      "thread-details-items",
      "sidebar-row-layout",
      "math-rendering",
      "side-thread-open-target",
    ],
  },
  typography: {
    title: msg("Typography"),
    rows: [
      "interface-font",
      "prompt-font",
      "code-font",
      "terminal-font",
      "word-wrap",
      "font-smoothing",
    ],
  },
  "voice-transcription": {
    title: msg("Transcription"),
    rows: [
      "voice-transcription-destination",
      "speech-language",
      "speech-dictionary",
      "speech-post-processing",
      "voice-microphone",
      "microphone-test",
      "dictation-shortcut-mode",
      "speech-translate-to-english",
      "speech-silence-filtering",
      "remove-filler-words",
      "speech-streaming",
      "speech-hardware",
      "speech-models",
      "transcription-test",
      "speech-project-dictionary",
      "speech-cleanup-instructions",
      "speech-post-processing-model",
      "speech-correction-word",
      "voice-keep-microphone-warm",
    ],
  },
  "this-app": { title: msg("This app"), rows: ["local-environment"] },
  beta: {
    title: msg("Beta"),
    rows: [
      "thread-groups",
      "captains",
      "broadcast-mode",
      "thread-popout-windows",
      "fold-background-updates",
      "workflows-beta",
      "workflow-skipped-runs",
      "background-compaction-beta",
      "keep-running-in-tray",
      "orchestration-skills",
      "delete-old-tool-calls",
    ],
  },
  about: {
    title: msg("App"),
    rows: ["app-version", "update-track", "cli-command", "mobile-app", "welcome-page"],
  },
  "opening-threads": { title: msg("Opening threads"), rows: ["open-threads-at-last-user-message"] },
  diffs: {
    title: msg("Diffs"),
    rows: ["diff-color-scheme", "default-diff-file-state", "hide-whitespace-changes"],
  },
  "pull-requests": { title: msg("Pull requests"), rows: ["proactive-panels"] },
  snooze: { title: msg("Snooze"), rows: ["snooze-options"] },
  legal: { title: msg("Legal"), rows: ["privacy-policy", "open-source-licenses"] },
} satisfies Record<string, { title: string | Msg; rows: SettingsSearchItemId[] }>;

export function useSettingsSubsection() {
  const m = useMessages();
  return (id: keyof typeof SETTINGS_SUBSECTIONS) => ({
    id,
    title: m(SETTINGS_SUBSECTIONS[id].title),
  });
}

const headingByRow = new Map<string, string | Msg>(
  Object.values(SETTINGS_SUBSECTIONS).flatMap(({ title, rows }) =>
    rows.map((id) => [id, title] as const),
  ),
);

const SETTINGS_SEARCH_ITEMS = SETTINGS_ROWS.map((item: SettingsSearchItem) => {
  const heading = headingByRow.get(item.id);
  return heading ? { ...item, searchTerms: [heading, ...(item.searchTerms ?? [])] } : item;
});

const SEARCH_ITEMS_BY_ID = new Map(SETTINGS_SEARCH_ITEMS.map((item) => [item.id, item] as const));

const SETTINGS_CATEGORY_SCOPES: Readonly<Record<SettingsPath, SettingsSearchScope | null>> = {
  "/settings/diagnostics": "environment",
  "/settings/projects": "project",
  "/settings/general": null,
  "/settings/appearance": null,
  "/settings/chat": null,
  "/settings/diffs": null,
  "/settings/codex-micro": null,
  "/settings/sidepulse": null,
  "/settings/keybindings": null,
  "/settings/providers": null,
  "/settings/threads": null,
  "/settings/tools": null,
  "/settings/voice": null,
  "/settings/browser": null,
  "/settings/devices": null,
  "/settings/source-control": "environment-defaults",
  "/settings/worktrees": "project-defaults",
  "/settings/connections": null,
  "/settings/access": null,
  "/settings/secrets": null,
  "/settings/maintenance": null,
  "/settings/labs": null,
  "/settings/about": null,
  "/settings/archived": "project-defaults",
};

const RENAMED_SETTINGS_PATHS: ReadonlyMap<string, SettingsPath> = new Map([
  ["/settings/integrations", "/settings/browser"],
  ["/settings/storage", "/settings/maintenance"],
  ["/settings/skills", "/settings/labs"],
]);
const SPLIT_SETTINGS_PATHS: ReadonlySet<string> = new Set([
  "/settings/general",
  "/settings/appearance",
  "/settings/chat",
  "/settings/threads",
  "/settings/source-control",
  "/settings/connections",
  ...RENAMED_SETTINGS_PATHS.keys(),
]);
// Section anchors that moved but are not search results themselves.
const MOVED_SECTION_ANCHORS: ReadonlyMap<string, SettingsPath> = new Map([
  ["threads", "/settings/threads"],
  ["voice-input", "/settings/voice"],
  ["voice-language", "/settings/voice"],
  ["voice-transcription", "/settings/voice"],
  ["devices", "/settings/devices"],
  ["composer", "/settings/chat"],
  ["review", "/settings/diffs"],
  ["about", "/settings/about"],
]);

/** Where an old settings link now lives. Its anchor finds the page its row moved to. */
export function movedSettingsPath(pathname: string, hash: string): SettingsPath | null {
  if (!SPLIT_SETTINGS_PATHS.has(pathname)) return null;
  const items: readonly SettingsSearchItem[] = SETTINGS_SEARCH_ITEMS;
  const anchored = hash
    ? (items.find((item) => item.id === hash) ?? items.find((item) => item.targetId === hash))
    : undefined;
  const to =
    anchored?.to ?? MOVED_SECTION_ANCHORS.get(hash) ?? RENAMED_SETTINGS_PATHS.get(pathname) ?? null;
  return to === pathname ? null : to;
}

export function getSettingsSearchTargetScope(targetId: string) {
  const items: readonly SettingsSearchItem[] = SETTINGS_SEARCH_ITEMS;
  const item =
    items.find((candidate) => candidate.id === targetId) ??
    items.find((candidate) => candidate.targetId === targetId);
  return item
    ? {
        title: item.title,
        scope: item.scope ?? SETTINGS_CATEGORY_SCOPES[item.to],
        ...(item.requiresThreadAutoMarkDone ? { requiresThreadAutoMarkDone: true } : {}),
      }
    : null;
}

interface AutoMarkDoneSearchEnvironment {
  readonly environmentId: EnvironmentId;
  readonly connection: { readonly phase: EnvironmentConnectionPhase };
  readonly serverConfig: object | null;
}

export function getThreadAutoMarkDoneSearchAvailability(
  environments: readonly AutoMarkDoneSearchEnvironment[],
  scope?: Pick<ResolvedSettingsScope, "kind" | "environmentIds">,
) {
  const connected = environments.filter(
    (environment) =>
      environment.connection.phase === "connected" && environment.serverConfig !== null,
  );
  const eligibleEnvironmentIds = connected.map((environment) => environment.environmentId);
  const selected = connected.filter((environment) =>
    scope?.environmentIds.includes(environment.environmentId),
  );
  return {
    eligibleEnvironmentIds,
    isTargetAvailable: scope !== undefined && scope.kind !== "unavailable" && selected.length > 0,
  };
}

export function isSettingsSearchScopeAvailable(
  requiredScope: SettingsSearchScope | null,
  scopeKind: ResolvedSettingsScope["kind"],
): boolean {
  switch (requiredScope) {
    case null:
      return true;
    case "environment":
    case "checkout":
      return requiredScope === scopeKind;
    case "project":
      return scopeKind === "project" || scopeKind === "checkout";
    case "environment-defaults":
      return scopeKind === "environment" || scopeKind === "all";
    case "project-defaults":
      return (
        scopeKind === "environment" ||
        scopeKind === "all" ||
        scopeKind === "project" ||
        scopeKind === "checkout"
      );
  }
}

export function searchableSetting(id: SettingsSearchItemId): {
  readonly id: string;
  readonly title: string | Msg;
} {
  const { id: anchorId, title } = SEARCH_ITEMS_BY_ID.get(id)!;
  return { id: anchorId, title };
}

export function useSearchableSetting() {
  const m = useMessages();
  return (id: SettingsSearchItemId) => {
    const setting = searchableSetting(id);
    return { ...setting, title: m(setting.title) };
  };
}

export function filterAvailableSettingsSearchItems(
  availability: SettingsSearchAvailability,
): ReadonlyArray<SettingsSearchItem> {
  const items: ReadonlyArray<SettingsSearchItem> = SETTINGS_SEARCH_ITEMS;
  return items.filter(
    (item) =>
      (!item.environmentOnly || availability.hasEnvironment) &&
      (!item.requiresClientAccess || availability.canAccessClients) &&
      (!item.providerSettingsOnly || availability.hasProviderSettingsEnvironment) &&
      (!item.localBackendManagementOnly || availability.canManageLocalBackend) &&
      (!item.primaryEnvironmentOnly || availability.hasPrimaryEnvironment === true) &&
      (!item.wslAvailableOnly || availability.isWslSettingsRowVisible) &&
      (!item.requiresThreadAutoMarkDone || availability.hasThreadAutoMarkDone) &&
      (!item.fastWorktreeCheckoutOnly ||
        availability.hasFastWorktreeCheckoutEnvironment === true) &&
      (!item.requiresToolApprovals || availability.hasToolApprovals === true) &&
      (!item.peerLinksOnly || availability.hasPeerLinkHost === true) &&
      (!item.fleetOnly || availability.hasFleet === true) &&
      (!item.deleteOldToolCallsOnly || availability.hasDeleteOldToolCallsEnvironment === true) &&
      (!item.phoneAlertHoldOnly || availability.hasPhoneAlertHoldEnvironment === true) &&
      (!item.requiresAgentMcpServerUpdates || availability.hasAgentMcpServerUpdates === true) &&
      (!item.secretProvidersOnly || availability.hasSecretProvidersEnvironment === true),
  );
}

/** The settings that exist on this platform and app channel. */
export function settingsForThisPlatform(
  items: ReadonlyArray<SettingsSearchItem>,
): ReadonlyArray<SettingsSearchItem> {
  const platform = typeof navigator === "undefined" ? "" : navigator.platform;
  return items.filter(
    (item) =>
      isSettingsSectionAvailable(item.to) &&
      (isElectron || item.desktopOnly !== true) &&
      (!item.macOnly || isMacPlatform(platform)) &&
      (!item.nonMacOnly || !isMacPlatform(platform)) &&
      (!item.windowsOnly || isWindowsPlatform(platform)),
  );
}

function startsWord(field: string, query: string) {
  for (let start = field.indexOf(query); start !== -1; start = field.indexOf(query, start + 1)) {
    if (isMessageWordStartAt(field, { start, end: start + query.length })) return true;
  }
  return false;
}

function settingsMatchRank(titles: string[], keywords: string[], query: string, tokens: string[]) {
  if (titles.includes(query)) return 8;
  if (titles.some((title) => title.startsWith(query))) return 7;
  if (titles.some((title) => startsWord(title, query))) return 6;
  if (keywords.includes(query)) return 5;
  if (keywords.some((term) => term.startsWith(query))) return 4;
  if (keywords.some((term) => startsWord(term, query))) return 3;
  if (titles.some((title) => title.includes(query))) return 2;
  return titles.some((title) => tokens.every((token) => title.includes(token))) ? 1 : 0;
}

export function searchSettings(
  query: string,
  items: ReadonlyArray<SettingsSearchItem> = SETTINGS_SEARCH_ITEMS,
  translate: (message: string | Msg) => string = mSource,
): ReadonlyArray<SettingsSearchItem> {
  const normalizedQuery = normalizeSearchText(query);
  if (normalizedQuery.length === 0) return [];
  const queryTokens = normalizedQuery.split(" ");

  return settingsForThisPlatform(items)
    .flatMap((item, index) => {
      const titles = [
        normalizeSearchText(mSource(item.title)),
        normalizeSearchText(translate(item.title)),
      ];
      const keywords = (item.searchTerms ?? []).flatMap((term) => [
        normalizeSearchText(mSource(term)),
        normalizeSearchText(translate(term)),
      ]);
      const fields = [
        ...titles,
        ...keywords,
        normalizeSearchText(mSource(SETTINGS_SECTION_LABELS[item.to])),
        normalizeSearchText(translate(SETTINGS_SECTION_LABELS[item.to])),
      ];
      if (!queryTokens.every((token) => fields.some((field) => field.includes(token)))) return [];

      const rank = settingsMatchRank(titles, keywords, normalizedQuery, queryTokens);
      return [{ item, index, rank }];
    })
    .toSorted(
      (left, right) =>
        Number(left.item.secondary ?? false) - Number(right.item.secondary ?? false) ||
        right.rank - left.rank ||
        left.index - right.index,
    )
    .map(({ item }) => item);
}

// Font smoothing only renders on macOS, so a search jump to it elsewhere
// must not flip the section - the target would never mount to be scrolled to.
const ADVANCED_TYPOGRAPHY_TARGET_IDS: ReadonlySet<string> = new Set([
  "prompt-font",
  "terminal-font",
  ...(typeof navigator !== "undefined" && isMacPlatform(navigator.platform)
    ? ["font-smoothing"]
    : []),
]);

export function isAdvancedTypographyTarget(targetId: string): boolean {
  return ADVANCED_TYPOGRAPHY_TARGET_IDS.has(targetId);
}

/**
 * Opens the persisted section a search result lives in before jumping to it, so
 * its row is mounted to scroll to. The terminal reads the same flag, so it must
 * stay on after the jump.
 */
export function revealSettingsSearchTarget(targetId: string): void {
  if (isAdvancedTypographyTarget(targetId)) {
    writeLocalStorageValue(TYPOGRAPHY_ADVANCED_STORAGE_KEY, true, false, Schema.Boolean);
  }
}
