import { languageSearchTerms } from "@supaterm/client-runtime/locales";
import { foldSearchQuery, rankSearchItems, scoreSearchTerms } from "@supaterm/shared/paletteSearch";
import { mSource, msg, type Msg } from "gt-react-native";

import { SUPPORTED_LOCALES } from "../../i18n/locales";
import { type MessageResolver } from "../../i18n/messages";
import type { SettingsPageTarget } from "./components/settings-page-targets";

/** What each page holds besides its row's label, so search finds a setting by its own name. */
const SETTINGS_SEARCH_TERMS = {
  SettingsNotifications: [
    msg("Device notifications"),
    msg("Only when a thread needs you"),
    msg("Live Activities"),
    msg("Agent Live Updates"),
    msg("Ongoing agent activity"),
    msg("Send test notification"),
  ],
  SettingsEnvironments: [
    msg({ context: "settings search keyword" })`servers`,
    msg({ context: "settings search keyword" })`connections`,
    msg({ context: "settings search keyword" })`pair`,
    msg({ context: "settings search keyword" })`add environment`,
    msg({ context: "settings search keyword" })`remote`,
    msg({ context: "settings search keyword" })`tailscale`,
    msg({ context: "settings search keyword" })`relay`,
    msg({ context: "settings search keyword" })`routes`,
    msg({ context: "settings search keyword" })`linked environments`,
    msg("Automatic thread moves"),
    msg({ context: "settings search keyword" })`link machine`,
  ],
  SettingsFleet: [
    msg("Join a fleet"),
    msg({ context: "settings search keyword" })`pair once`,
    msg({ context: "settings search keyword" })`all computers`,
    msg({ context: "settings search keyword" })`devices`,
    msg({ context: "settings search keyword" })`sign out`,
  ],
  SettingsAccess: [
    msg({ context: "settings search keyword" })`pair`,
    msg({ context: "settings search keyword" })`pairing link`,
    msg({ context: "settings search keyword" })`QR code`,
    msg({ context: "settings search keyword" })`authorized clients`,
    msg({ context: "settings search keyword" })`devices`,
    msg({ context: "settings search keyword" })`revoke`,
    msg({ context: "settings search keyword" })`permissions`,
    msg("Shared threads"),
    msg({ context: "settings search keyword" })`guest link`,
    msg({ context: "settings search keyword" })`stop sharing`,
  ],
  SettingsAppearance: [
    msg({
      context: "settings row for the typeface of code, diffs, and the terminal",
    })`Monospace font`,
    msg("Color scheme"),
    msg("Themes"),
    msg({ context: "settings search keyword" })`theme`,
    msg({ context: "settings search keyword" })`dark mode`,
    msg({ context: "settings search keyword" })`light mode`,
    msg({ context: "settings search keyword" })`colors`,
    msg({ context: "settings search keyword" })`font size`,
    msg({ context: "settings search keyword" })`text size`,
    msg({ context: "settings search keyword" })`code`,
    msg({ context: "settings search keyword" })`diffs`,
    msg({ context: "settings search keyword" })`terminal`,
    msg({ context: "settings search keyword" })`word break`,
    msg({ context: "settings search keyword" })`math`,
    msg({ context: "settings search keyword" })`tool calls in chat`,
    msg({ context: "settings search keyword" })`hide tool calls`,
    msg({ context: "settings search keyword" })`commands edits searches`,
    msg({ context: "settings search keyword" })`work log`,
    msg({ context: "settings search keyword" })`zen`,
    msg({ context: "settings search keyword" })`final answers only`,
  ],
  SettingsThreadRows: [
    msg("Swipe actions"),
    msg("Full swipe"),
    msg({ context: "settings search keyword" })`thread list`,
    msg({ context: "settings search keyword" })`layout`,
    msg({ context: "settings search keyword" })`branch`,
    msg({ context: "settings search keyword" })`project name`,
    msg({ context: "settings search keyword" })`environment`,
    msg({ context: "settings search keyword" })`row height`,
  ],
  SettingsNavigation: [
    msg({ context: "settings search keyword" })`tabs`,
    msg({ context: "settings search keyword" })`tab order`,
    msg({ context: "settings search keyword" })`reorder`,
    msg({ context: "settings search keyword" })`hide tabs`,
  ],
  SettingsKeyboard: [
    msg("Keyboard shortcuts"),
    msg({ context: "settings search keyword" })`return key`,
    msg({ context: "settings search keyword" })`send message`,
    msg({ context: "settings search keyword" })`new line`,
    msg({ context: "settings search keyword" })`hardware keyboard`,
  ],
  SettingsVoice: [
    msg("While dictating"),
    msg("Keep media playing"),
    msg("Lower volume"),
    msg("Pause media"),
    msg("Model memory"),
    msg("Unload now"),
    msg({ context: "settings search keyword" })`microphone`,
    msg({ context: "settings search keyword" })`dictation`,
    msg({ context: "settings search keyword" })`speech to text`,
    msg({ context: "settings search keyword" })`transcription`,
    msg({ context: "settings search keyword" })`transcribe on`,
    msg({ context: "settings search keyword" })`transcription model`,
    msg({ context: "settings search keyword" })`this device`,
    msg({ context: "settings search keyword" })`environment`,
    msg({ context: "settings search keyword" })`on-device`,
    msg({ context: "settings search keyword" })`audio input`,
    msg({ context: "settings search keyword" })`preferred microphone`,
    msg({ context: "settings search keyword" })`microphone order`,
    msg({ context: "settings search keyword" })`bluetooth`,
    msg("Local model"),
  ],
  SettingsTools: [
    "mcp",
    msg({ context: "settings search keyword" })`MCP servers`,
    msg({ context: "settings search keyword" })`sign in`,
    msg({ context: "settings search keyword" })`sign out`,
    "oauth",
    msg({ context: "settings search keyword" })`gateway`,
    msg({ context: "settings search keyword" })`connector`,
  ],
  SettingsScheduledTasks: [
    msg({ context: "settings search keyword" })`automations`,
    msg({ context: "settings search keyword" })`schedule`,
    msg({ context: "settings search keyword" })`cron`,
    msg({ context: "settings search keyword" })`recurring`,
  ],
  SettingsProjectOverview: [
    msg({ context: "settings search keyword" })`project`,
    msg({ context: "settings search keyword" })`overview`,
    msg({ context: "settings search keyword" })`checkouts`,
    msg({ context: "settings search keyword" })`delete project`,
    msg("Remove project"),
    msg({ context: "settings search keyword" })`pin`,
    msg({ context: "settings search keyword" })`pinned projects`,
    msg("Archive project"),
    msg("Unarchive project"),
  ],
  SettingsOrganization: [
    msg("Labs"),
    msg("Fold background updates"),
    msg("Captains"),
    msg({ context: "settings search keyword" })`language`,
    msg({ context: "settings search keyword" })`locale`,
    msg({ context: "settings search keyword" })`translation`,
    msg({ context: "settings search keyword" })`english`,
    ...languageSearchTerms(SUPPORTED_LOCALES),
    msg({ context: "settings search keyword" })`project grouping`,
    msg({ context: "settings search keyword" })`group projects`,
    msg({ context: "settings search keyword" })`organization`,
    msg({ context: "settings search keyword" })`sidebar`,
    msg({ context: "settings search keyword" })`thread grouping`,
    msg({ context: "settings search keyword" })`new threads`,
    msg({ context: "settings search keyword" })`last project`,
  ],
  SettingsThreads: [
    msg("Compact idle Claude threads"),
    msg("Labs"),
    msg("Background compaction"),
    msg("Delete old tool calls"),
    msg("Open on another device"),
    msg("Committee and advisor"),
    msg({ context: "settings search keyword" })`another device`,
    msg({ context: "settings search keyword" })`share link`,
    msg({ context: "settings search keyword" })`new threads`,
    msg({ context: "settings search keyword" })`default model`,
    msg({ context: "settings search keyword" })`fallback model`,
    msg({ context: "settings search keyword" })`thread titles`,
    msg({ context: "settings search keyword" })`new projects`,
    msg("Projects folder"),
    msg({ context: "settings search keyword" })`default workspace`,
    msg({ context: "settings search keyword" })`default permissions`,
    msg({ context: "settings search keyword" })`access`,
    msg({ context: "settings search keyword" })`response streaming`,
    msg({ context: "settings search keyword" })`preview browser`,
    msg("Agent browser access"),
    msg({ context: "settings search keyword" })`browser access`,
    msg("Auto-mark as Done"),
    msg({ context: "settings search keyword" })`auto-mark-done`,
    msg({ context: "settings search keyword" })`mark as done`,
    msg({ context: "settings search keyword" })`snooze`,
    msg({ context: "settings search keyword" })`usage limits`,
    msg({ context: "settings search keyword" })`auto-resume`,
    msg({ context: "settings search keyword" })`thread behavior`,
    msg({ context: "settings search keyword" })`thread titles`,
    msg({ context: "settings search keyword" })`next prompt suggestions`,
    msg({ context: "settings search keyword" })`orchestration skills`,
  ],
  SettingsFollowUp: [
    msg({ context: "settings search keyword" })`follow-ups`,
    msg({ context: "settings search keyword" })`queue`,
    msg({ context: "settings search keyword" })`steer`,
    msg({ context: "settings search keyword" })`while the agent is running`,
    msg("Opening threads"),
    msg("Open threads at your last message"),
    msg({ context: "settings search keyword" })`slash menu`,
    msg({ context: "settings search keyword" })`attachments`,
    msg({ context: "settings search keyword" })`resize image attachments`,
    msg({ context: "settings search keyword" })`image resizing`,
    msg({ context: "settings search keyword" })`downscale`,
    msg({ context: "settings search keyword" })`2000px`,
    msg({ context: "settings search keyword" })`full resolution`,
    msg({ context: "settings search keyword" })`original size`,
    msg({ context: "settings search keyword" })`haptics`,
    msg({ context: "settings search keyword" })`streaming haptics`,
    msg({ context: "settings search keyword" })`vibration`,
    msg({ context: "settings search keyword" })`vibrate`,
  ],
  SettingsArchive: [
    msg({ context: "settings search keyword" })`archive`,
    msg({ context: "settings search keyword" })`archived`,
    msg({ context: "settings search keyword" })`restore`,
    msg({ context: "settings search keyword" })`unarchive`,
  ],
  SettingsProviderAccounts: [
    msg("Show in Usage"),
    msg("Native sessions"),
    msg("Automatic updates"),
    msg("Status checks"),
    msg("Compact idle threads"),
    msg({ context: "settings field, the program a provider runs" })`Command`,
    msg("Display name"),
    msg("Config folder"),
    msg("Account folder"),
    msg("Name"),
    msg({ context: "settings search keyword" })`provider accounts`,
    msg({ context: "settings search keyword" })`codex`,
    msg({ context: "settings search keyword" })`claude`,
    msg({ context: "settings search keyword" })`cursor`,
    msg({ context: "settings search keyword" })`opencode`,
    "copilot",
    msg({ context: "settings search keyword" })`sign in`,
    msg({ context: "settings search keyword" })`login`,
    msg({ context: "settings search keyword" })`auth`,
    msg({ context: "settings search keyword" })`environment variables`,
    msg({ context: "settings search keyword" })`API key`,
    msg({ context: "settings search keyword" })`binary path`,
    msg({ context: "settings search keyword" })`models`,
  ],
  SettingsEnvironmentSourceControl: [
    msg({ context: "settings search keyword" })`git`,
    msg("Source control providers"),
    "jj jujutsu",
    msg("Version control"),
    msg("Accounts"),
    msg({ context: "settings search keyword" })`pull requests`,
    msg("Commits & pull requests"),
    msg("Conventional Commits"),
    msg("PR templates"),
    msg("Writing model"),
    msg("Review guides"),
    msg({ context: "settings search keyword" })`merge method`,
    msg({ context: "settings search keyword" })`co-authors`,
    msg({ context: "settings search keyword" })`agent credits`,
    msg({ context: "settings search keyword" })`default branch`,
    msg({ context: "settings search keyword" })`automatically pull`,
    msg({ context: "settings search keyword" })`clone into host folders`,
    msg({ context: "settings search keyword" })`ghq`,
  ],
  SettingsWorktrees: [
    msg("Worktree branch naming"),
    msg("Branch naming instructions"),
    msg({ context: "settings search keyword" })`worktree`,
    msg({ context: "settings search keyword" })`worktree cleanup`,
    msg({ context: "settings search keyword" })`delete worktrees`,
    msg("Worktree location"),
    msg({ context: "settings search keyword" })`branch naming`,
    msg({ context: "settings search keyword" })`branch prefix`,
    msg({ context: "settings search keyword" })`submodules`,
    msg({ context: "settings search keyword" })`start from remote`,
    msg({ context: "settings search keyword" })`fast worktree checkout`,
    msg({ context: "settings search keyword" })`clone cache`,
  ],
  SettingsDiffs: [
    msg({ context: "settings search keyword" })`diffs`,
    msg({ context: "settings search keyword" })`whitespace`,
    msg({ context: "settings search keyword" })`collapse files`,
    msg({ context: "settings search keyword" })`colorblind`,
    msg({ context: "settings search keyword" })`review`,
    msg("Diff colors"),
  ],
  SettingsEnvironmentMaintenance: [
    msg({ context: "settings search keyword" })`updates`,
    msg({ context: "settings search keyword" })`provider updates`,
    msg({ context: "settings search keyword" })`restart`,
    msg({ context: "settings search keyword" })`manage environments`,
    msg({ context: "settings search keyword" })`delete history`,
    msg({ context: "settings search keyword" })`database size`,
  ],
  SettingsAbout: [
    msg({ context: "settings search keyword" })`version`,
    msg({ context: "settings search keyword" })`diagnostics`,
    msg({ context: "settings search keyword" })`client storage`,
    msg({ context: "settings search keyword" })`cache`,
    msg({ context: "settings search keyword" })`legal`,
    msg({ context: "settings search keyword" })`privacy`,
    msg({ context: "settings search keyword" })`terms`,
    msg({ context: "settings search keyword" })`open source licenses`,
    msg({ context: "settings search keyword" })`feedback`,
  ],
} satisfies Partial<Record<SettingsPageTarget, readonly (string | Msg)[]>>;
const termsById: ReadonlyMap<string, readonly (string | Msg)[]> = new Map(
  Object.entries(SETTINGS_SEARCH_TERMS),
);
// Someone who switched to a language they cannot read looks for its name in either language.
const translatedTermsById: ReadonlyMap<string, readonly string[]> = new Map([
  ["SettingsOrganization", [msg("Language")]],
]);

export interface SettingsSearchRow {
  readonly id: string;
  readonly label: string;
}

export interface SettingsSearchSection<Row extends SettingsSearchRow> {
  readonly title?: string;
  readonly rows: readonly Row[];
}

/**
 * Keeps the rows whose label, section, or page contents match `query`, in list order, and drops
 * sections left empty. Matching is the command palette's, so both searches agree.
 */
export function filterSettingsSections<
  Row extends SettingsSearchRow,
  Section extends SettingsSearchSection<Row>,
>(sections: readonly Section[], query: string, resolve: MessageResolver = mSource): Section[] {
  const normalizedQuery = foldSearchQuery(query);
  const rows = sections.flatMap((section) =>
    section.rows.map((row) => ({ row, section: section.title })),
  );
  const matched = normalizedQuery
    ? new Set(
        rankSearchItems(rows, ({ row, section }, options) =>
          scoreSearchTerms(
            normalizedQuery,
            [
              row.label,
              ...(section ? [section] : []),
              ...(termsById.get(row.id) ?? []).map((term) => resolve(term)),
              ...(translatedTermsById.get(row.id) ?? []).map((term) => resolve(term)),
            ],
            options,
          ),
        ).map(({ item }) => item.row),
      )
    : null;
  return sections.flatMap((section) => {
    const kept = matched ? section.rows.filter((row) => matched.has(row)) : section.rows;
    return kept.length ? [{ ...section, rows: kept }] : [];
  });
}
