import { EasDeviceHostConfigs, SimlockDeviceHostConfigs, SshDeviceHostConfigs } from "./device.ts";
import {
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  AuthSettingsWriteScope,
  AuthProvidersManageScope,
  type AuthEnvironmentScope,
} from "./auth.ts";
import * as Option from "effect/Option";
import * as Effect from "effect/Effect";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import * as Struct from "effect/Struct";
import * as SchemaTransformation from "effect/SchemaTransformation";
import {
  EnvironmentId,
  ForwardCompatibleNullable,
  CliArgsString,
  ForwardCompatibleOptional,
  OmittedWhenNull,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
  TrimmedString,
} from "./baseSchemas.ts";
import { canonicalJsonDigest } from "./canonicalDigest.ts";
import { UsageLimitSourceId } from "./usageLimitSourceId.ts";
import { UsageModelFilter } from "./usage.ts";
import { SecretProviderId, SecretProviderSlug } from "./secretReference.ts";
import { containsSecretReference, SettingsSecretValue } from "./settingsSecretValue.ts";
import {
  EnvironmentMachineKind,
  EnvironmentName,
  ThreadEnvMode,
  WorktreeSubmodules,
} from "./environment.ts";
import { CodexMicroSettings } from "./codexMicro.ts";
import { SidePulseSettings } from "./sidePulse.ts";
import {
  CustomModelSetting,
  DEFAULT_TEXT_GENERATION_MODEL,
  DEFAULT_TEXT_GENERATION_REASONING_EFFORT,
  ProviderOptionSelections,
} from "./model.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ProjectScript, type ProjectMutation } from "./project.ts";
import { DEFAULT_RUNTIME_MODE, RuntimeMode } from "./providerPolicy.ts";
import { BrowserProfile, BrowserProfileId, DEFAULT_BROWSER_PROFILE_ID } from "./browserProfile.ts";
import {
  BrowserRecordingFrameRate,
  DEFAULT_BROWSER_RECORDING_FRAME_RATE,
  DEFAULT_PREVIEW_APPEARANCE,
  DEFAULT_PREVIEW_ZOOM_FACTOR,
  FILL_PREVIEW_VIEWPORT,
  PreviewAppearancePreference,
  PreviewViewportSetting,
  PreviewZoomFactor,
} from "./preview.ts";
import {
  ProviderInstanceConfig,
  ProviderInstanceId,
  ProviderDriverKind,
} from "./providerInstance.ts";
import { PullRequestMergeMethod } from "./pullRequest.ts";
import { IrohLookupUrlSetting, IrohRelayUrl, MAX_IROH_RELAY_URLS } from "./relay.ts";
import {
  CloudSpeechModelId,
  SpeechAcceleration,
  SpeechCorrectionCue,
  SpeechCustomWords,
  SpeechLanguage,
  SpeechModelUnloadTimeout,
  SpeechPostProcessingPromptSettings,
} from "./speech.ts";
import {
  DisabledSkills,
  DisabledSkillsProjectOverride,
  McpServerConfig,
  McpServerName,
  McpServerProjectOverride,
  McpServerProjectOverrides,
  McpServers,
} from "./agentTools.ts";

export const TimestampFormat = Schema.Literals(["locale", "12-hour", "24-hour"]);
export type TimestampFormat = typeof TimestampFormat.Type;
const DEFAULT_TIMESTAMP_FORMAT: TimestampFormat = "locale";

export const DiffLayout = Schema.Literals(["stacked", "split"]);
export type DiffLayout = typeof DiffLayout.Type;
const DEFAULT_DIFF_LAYOUT: DiffLayout = "stacked";

export const SidebarProjectSortOrder = Schema.Literals(["updated_at", "created_at", "manual"]);
export type SidebarProjectSortOrder = typeof SidebarProjectSortOrder.Type;
export const DEFAULT_SIDEBAR_PROJECT_SORT_ORDER: SidebarProjectSortOrder = "updated_at";

export const SidebarThreadGrouping = Schema.Literals(["project", "date", "environment", "none"]);
export type SidebarThreadGrouping = typeof SidebarThreadGrouping.Type;
export const DEFAULT_SIDEBAR_THREAD_GROUPING: SidebarThreadGrouping = "none";

export const SidebarThreadRows = Schema.Literals(["compact", "detailed"]);
export type SidebarThreadRows = typeof SidebarThreadRows.Type;

export const ThreadSearchSort = Schema.Struct({
  newestFirst: Schema.Boolean,
  changedAt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type ThreadSearchSort = typeof ThreadSearchSort.Type;

export const SidebarThreadSortOrder = Schema.Literals(["updated_at", "created_at"]);
export type SidebarThreadSortOrder = typeof SidebarThreadSortOrder.Type;
const DEFAULT_SIDEBAR_THREAD_SORT_ORDER: SidebarThreadSortOrder = "updated_at";

export const SidebarProjectGroupingMode = Schema.Literals([
  "repository",
  "repository_path",
  "separate",
]);
export type SidebarProjectGroupingMode = typeof SidebarProjectGroupingMode.Type;
const DEFAULT_SIDEBAR_PROJECT_GROUPING_MODE: SidebarProjectGroupingMode = "repository";
export const MIN_SIDEBAR_AUTO_MARK_DONE_AFTER_DAYS = 1;
export const MAX_SIDEBAR_AUTO_MARK_DONE_AFTER_DAYS = 90;
export const SidebarAutoMarkDoneAfterDays = Schema.Number.check(
  Schema.isBetween({
    minimum: MIN_SIDEBAR_AUTO_MARK_DONE_AFTER_DAYS,
    maximum: MAX_SIDEBAR_AUTO_MARK_DONE_AFTER_DAYS,
  }),
);
export type SidebarAutoMarkDoneAfterDays = typeof SidebarAutoMarkDoneAfterDays.Type;
const DEFAULT_SIDEBAR_AUTO_MARK_DONE_AFTER_DAYS: SidebarAutoMarkDoneAfterDays = 7;

export const MAX_SNOOZE_PRESET_MINUTES = 30 * 24 * 60;
export const MAX_SNOOZE_PRESETS = 8;
export const SnoozePresetDay = Schema.Literals([
  "today",
  "tomorrow",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
]);
export type SnoozePresetDay = typeof SnoozePresetDay.Type;
/** `after` wakes a fixed time from now. `at` wakes at a local time; a weekday is its next occurrence after today. */
export const SnoozePresetSetting = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("after"),
    minutes: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_SNOOZE_PRESET_MINUTES })),
  }),
  Schema.Struct({
    kind: Schema.Literal("at"),
    day: SnoozePresetDay,
    time: Schema.String.check(Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/)),
  }),
]);
export type SnoozePresetSetting = typeof SnoozePresetSetting.Type;
export const SnoozePresetSettings = Schema.Array(SnoozePresetSetting).check(
  Schema.isMaxLength(MAX_SNOOZE_PRESETS),
);
export const DEFAULT_SNOOZE_PRESETS: ReadonlyArray<SnoozePresetSetting> = [
  { kind: "after", minutes: 60 },
  { kind: "after", minutes: 180 },
  { kind: "at", day: "today", time: "18:00" },
  { kind: "at", day: "tomorrow", time: "09:00" },
  { kind: "at", day: "monday", time: "09:00" },
];
/** A wake so far out it never comes; the thread stays snoozed until woken by hand. */
export const INDEFINITE_SNOOZE_UNTIL = "9999-12-31T23:59:59.000Z";

export const MIN_GLASS_OPACITY = 40;
export const MAX_GLASS_OPACITY = 100;
export const GlassOpacity = Schema.Int.check(
  Schema.isBetween({
    minimum: MIN_GLASS_OPACITY,
    maximum: MAX_GLASS_OPACITY,
  }),
);
export type GlassOpacity = typeof GlassOpacity.Type;
const DEFAULT_GLASS_OPACITY: GlassOpacity = 80;

export const MIN_APPEARANCE_CONTRAST = 50;
export const MAX_APPEARANCE_CONTRAST = 200;
export const AppearanceContrast = Schema.Int.check(
  Schema.isBetween({ minimum: MIN_APPEARANCE_CONTRAST, maximum: MAX_APPEARANCE_CONTRAST }),
);
export type AppearanceContrast = typeof AppearanceContrast.Type;
const DEFAULT_APPEARANCE_CONTRAST: AppearanceContrast = 100;
export const MIN_INTERFACE_FONT_SIZE = 12;
export const MAX_INTERFACE_FONT_SIZE = 20;
export const InterfaceFontSize = Schema.Int.check(
  Schema.isBetween({ minimum: MIN_INTERFACE_FONT_SIZE, maximum: MAX_INTERFACE_FONT_SIZE }),
);
export type InterfaceFontSize = typeof InterfaceFontSize.Type;
export const DEFAULT_INTERFACE_FONT_SIZE: InterfaceFontSize = 16;

export const MIN_PROMPT_FONT_SIZE = 12;
export const MAX_PROMPT_FONT_SIZE = 20;
export const PromptFontSize = Schema.Int.check(
  Schema.isBetween({ minimum: MIN_PROMPT_FONT_SIZE, maximum: MAX_PROMPT_FONT_SIZE }),
);
export type PromptFontSize = typeof PromptFontSize.Type;
export const DEFAULT_PROMPT_FONT_SIZE: PromptFontSize = 14;

export const MIN_CODE_FONT_SIZE = 10;
export const MAX_CODE_FONT_SIZE = 18;
export const CodeFontSize = Schema.Int.check(
  Schema.isBetween({ minimum: MIN_CODE_FONT_SIZE, maximum: MAX_CODE_FONT_SIZE }),
);
export type CodeFontSize = typeof CodeFontSize.Type;
export const DEFAULT_CODE_FONT_SIZE: CodeFontSize = 13;

export const MIN_TERMINAL_FONT_SIZE = 8;
export const MAX_TERMINAL_FONT_SIZE = 20;
export const TerminalFontSize = Schema.Int.check(
  Schema.isBetween({ minimum: MIN_TERMINAL_FONT_SIZE, maximum: MAX_TERMINAL_FONT_SIZE }),
);
export type TerminalFontSize = typeof TerminalFontSize.Type;
const DEFAULT_TERMINAL_FONT_SIZE: TerminalFontSize = 12;

export const VoiceShortcutMode = Schema.Literals(["auto", "hold", "toggle"]);
export type VoiceShortcutMode = typeof VoiceShortcutMode.Type;

export const VoiceMicrophoneWarmth = Schema.Literals(["off", "after-dictation", "always"]);
export type VoiceMicrophoneWarmth = typeof VoiceMicrophoneWarmth.Type;

export const VoiceMicrophoneEntry = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("default") }),
  Schema.Struct({ kind: Schema.Literal("device"), deviceId: Schema.String, label: Schema.String }),
]);
export type VoiceMicrophoneEntry = typeof VoiceMicrophoneEntry.Type;

/**
 * Where this device sends microphone audio. A cloud grant names the forwarding environment and
 * the provider; an OpenRouter grant also names the exact model, since OpenRouter has no default.
 */
export const VoiceTranscriptionDestination = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("environment"), environmentId: EnvironmentId }),
  Schema.Struct({
    kind: Schema.Literal("cloud"),
    environmentId: EnvironmentId,
    provider: Schema.Literals(["openai", "xai", "elevenlabs"]),
  }),
  Schema.Struct({
    kind: Schema.Literal("cloud"),
    environmentId: EnvironmentId,
    provider: Schema.Literal("openrouter"),
    model: CloudSpeechModelId,
  }),
]);
export type VoiceTranscriptionDestination = typeof VoiceTranscriptionDestination.Type;

export const NotificationMode = Schema.Literals([
  "off",
  "notifications",
  "sound",
  "notifications-and-sound",
]);
export type NotificationMode = typeof NotificationMode.Type;

export const NotificationSound = Schema.Literals(["glass", "wood", "synth", "plastic", "classic"]);
export type NotificationSound = typeof NotificationSound.Type;

export const FontFamilyPreference = Schema.String.check(Schema.isMaxLength(200));
export type FontFamilyPreference = typeof FontFamilyPreference.Type;

/**
 * Set with `supaterm theme set <id>`. Each client applies it once per value, so a
 * set switches every client while a later pick in Settings sticks until the next
 * set. Empty means "no environment theme", which is also how it is cleared.
 */
export const DefaultThemePreference = Schema.String.check(Schema.isMaxLength(64));
// Absent from ClientServerSettingsPatch: `supaterm theme set` and the theme service check
// that an id is syntactically valid and resolvable, which a client RPC patch would bypass.
export type DefaultThemePreference = typeof DefaultThemePreference.Type;

/** A mode clients apply once per set, like the default theme. Empty sets none. */
export const DefaultAppearancePreference = Schema.Literals(["", "light", "dark", "system"]);
export type DefaultAppearancePreference = typeof DefaultAppearancePreference.Type;

export const DEFAULT_BROWSER_VIEWPORT: PreviewViewportSetting = FILL_PREVIEW_VIEWPORT;
export const BrowserAgentOpenTarget = Schema.Literals(["panel", "floating", "background"]);
export type BrowserAgentOpenTarget = typeof BrowserAgentOpenTarget.Type;
export const DEFAULT_BROWSER_AGENT_OPEN_TARGET: BrowserAgentOpenTarget = "floating";
export { BrowserRecordingFrameRate } from "./preview.ts";
export const BrowserLinkTarget = Schema.Literals(["system", "app"]);
export type BrowserLinkTarget = typeof BrowserLinkTarget.Type;
export const DEFAULT_BROWSER_LINK_TARGET: BrowserLinkTarget = "system";

/**
 * Where a plain click opens a subagent, a side chat or a linked environment's thread: beside the
 * thread you are in, or in its place. A modified click opens it in the other one.
 */
export const SideThreadOpenTarget = Schema.Literals(["panel", "main"]);
export type SideThreadOpenTarget = typeof SideThreadOpenTarget.Type;
const DEFAULT_SIDE_THREAD_OPEN_TARGET: SideThreadOpenTarget = "panel";
/** Where a click on a file link in the chat opens the file. */
const FileLinkOpenTarget = Schema.Literals(["dialog", "panel"]);
export const BrowserSearchEngine = Schema.Literals([
  "duckduckgo",
  "google",
  "bing",
  "brave",
  "kagi",
  "ecosia",
  "custom",
]);
export type BrowserSearchEngine = typeof BrowserSearchEngine.Type;
export const DEFAULT_BROWSER_SEARCH_ENGINE: BrowserSearchEngine = "duckduckgo";
export const BROWSER_CUSTOM_SEARCH_URL_MAX_LENGTH = 2048;
export const BrowserCustomSearchUrl = Schema.String.check(
  Schema.isMaxLength(BROWSER_CUSTOM_SEARCH_URL_MAX_LENGTH),
);

export const LoadBalancingWeights = Schema.Record(
  TrimmedNonEmptyString,
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
);

export const DiffColorScheme = Schema.Literals(["red-green", "blue-orange"]);
export type DiffColorScheme = typeof DiffColorScheme.Type;

export const ChatWidth = Schema.Literals(["comfortable", "wide", "full"]);
export type ChatWidth = typeof ChatWidth.Type;

/** How wide inline HTML previews grow: "chat" keeps them in the chat column. */
export const HtmlPreviewWidth = Schema.Literals(["chat", "wide", "full"]);
export type HtmlPreviewWidth = typeof HtmlPreviewWidth.Type;

export const ToolCallVisibility = Schema.Literals(["showAll", "hideSuccessful", "hideAll", "zen"]);
export type ToolCallVisibility = typeof ToolCallVisibility.Type;

/** What the open thread reads to a screen reader: turn status, the agent's in-between messages too, or every step. */
export const ScreenReaderAnnouncements = Schema.Literals(["status", "messages", "everything"]);
export type ScreenReaderAnnouncements = typeof ScreenReaderAnnouncements.Type;

export const ModelFavorite = Schema.Struct({
  provider: ProviderInstanceId,
  model: TrimmedNonEmptyString,
});
export const ModelFavorites = Schema.Array(ModelFavorite);
export const ProviderModelPreferences = Schema.Record(
  ProviderInstanceId,
  Schema.Struct({
    hiddenModels: Schema.Array(Schema.String).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
    modelOrder: Schema.Array(Schema.String).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  }),
);
export type ModelPreferences = {
  readonly favorites: typeof ModelFavorites.Type;
  readonly providerModelPreferences: typeof ProviderModelPreferences.Type;
};

export const ClientSettingsSchema = Schema.Struct({
  notificationMode: NotificationMode.pipe(
    Schema.withDecodingDefault(Effect.succeed("off" as const)),
  ),
  notificationSound: NotificationSound.pipe(
    Schema.withDecodingDefault(Effect.succeed("glass" as const)),
  ),
  inAppNotificationsEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  notificationsOnlyWhenNeeded: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),
  diffColorScheme: DiffColorScheme.pipe(
    Schema.withDecodingDefault(Effect.succeed("red-green" as const)),
  ),
  chatWidth: ChatWidth.pipe(Schema.withDecodingDefault(Effect.succeed("comfortable" as const))),
  htmlPreviewWidth: HtmlPreviewWidth.pipe(
    Schema.withDecodingDefault(Effect.succeed("chat" as const)),
  ),
  usageLimitsShowUsed: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  loadBalancingEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  loadBalancingWeights: LoadBalancingWeights.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  appearanceContrast: AppearanceContrast.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_APPEARANCE_CONTRAST)),
  ),
  browserDefaultViewport: PreviewViewportSetting.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_BROWSER_VIEWPORT)),
  ),
  browserDefaultZoomFactor: PreviewZoomFactor.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_PREVIEW_ZOOM_FACTOR)),
  ),
  browserDefaultAppearance: PreviewAppearancePreference.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_PREVIEW_APPEARANCE)),
  ),
  browserRecordingFrameRate: BrowserRecordingFrameRate.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_BROWSER_RECORDING_FRAME_RATE)),
  ),
  browserRecordingShowKeyPresses: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),
  browserRecordingShowMousePresses: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),

  browserLinkTarget: BrowserLinkTarget.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_BROWSER_LINK_TARGET)),
  ),

  browserSearchEngine: BrowserSearchEngine.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_BROWSER_SEARCH_ENGINE)),
  ),
  browserCustomSearchUrl: BrowserCustomSearchUrl.pipe(
    Schema.withDecodingDefault(Effect.succeed("")),
  ),
  browserAgentOpenTarget: BrowserAgentOpenTarget.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_BROWSER_AGENT_OPEN_TARGET)),
  ),

  browserProfiles: Schema.Array(BrowserProfile).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),

  browserDefaultProfileId: BrowserProfileId.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_BROWSER_PROFILE_ID)),
  ),
  keepRunningInTray: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  confirmThreadArchive: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  confirmTerminalClose: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  confirmThreadDelete: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  confirmThreadUnpin: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  diffFilesCollapsed: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  diffIgnoreWhitespace: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  diffLayout: DiffLayout.pipe(Schema.withDecodingDefault(Effect.succeed(DEFAULT_DIFF_LAYOUT))),
  glassOpacity: GlassOpacity.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_GLASS_OPACITY)),
  ),
  fontSizeInterface: InterfaceFontSize.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_INTERFACE_FONT_SIZE)),
  ),
  fontSizePrompt: PromptFontSize.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_PROMPT_FONT_SIZE)),
  ),
  fontSizeCode: CodeFontSize.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_CODE_FONT_SIZE)),
  ),
  fontSizeTerminal: TerminalFontSize.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_TERMINAL_FONT_SIZE)),
  ),
  fontFamilyCode: FontFamilyPreference.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  fontFamilyComposer: FontFamilyPreference.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  fontFamilySans: FontFamilyPreference.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  fontFamilyTerminal: FontFamilyPreference.pipe(Schema.withDecodingDefault(Effect.succeed(""))),

  fontSmoothing: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  // `null` alone does not mean "show the wizard" — every install that predates
  // this field decodes to `null` — so the gate also requires an empty workspace
  // before it treats the client as a fresh install.
  onboardingCompletedAt: Schema.NullOr(Schema.String).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  sharedPanelWidth: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  pullRequestLinksOpenInApp: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  composerRichTextEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  sendShortcut: Schema.Literals(["enter", "mod-enter-multiline", "mod-enter"]).pipe(
    Schema.withDecodingDefault(Effect.succeed("enter")),
  ),
  followUpBehavior: Schema.Literals(["queue", "steer"]).pipe(
    Schema.withDecodingDefault(Effect.succeed("steer")),
  ),
  sideThreadOpenTarget: SideThreadOpenTarget.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_SIDE_THREAD_OPEN_TARGET)),
  ),
  fileLinkOpenTarget: FileLinkOpenTarget.pipe(
    Schema.withDecodingDefault(Effect.succeed("dialog" as const)),
  ),
  proactivePanelsEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  showSkillsInSlashMenu: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  threadPopoutWindowsEnabled: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),
  toolCallVisibility: ToolCallVisibility.pipe(
    Schema.withDecodingDefault(Effect.succeed("showAll" as const)),
  ),
  foldBackgroundUpdates: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  openThreadsAtLastUserMessage: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),
  screenReaderAnnouncements: ScreenReaderAnnouncements.pipe(
    Schema.withDecodingDefault(Effect.succeed("status" as const)),
  ),
  screenReaderWindowTitle: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  // Sparse show/hide overrides for thread details card items. Missing ids use the client's
  // default, so new items appear for everyone and unknown ids survive a downgrade.
  threadDetailsItems: Schema.Record(Schema.String, Schema.Boolean).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  // Thread details card section ids, top first. Sections missing here take their default place,
  // so new sections appear and unknown ids survive a downgrade. Empty means the default order.
  threadDetailsOrder: Schema.Array(Schema.String).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  /** Null until chosen. Compact rows are fixed; `sidebarRowLayout` arranges Detailed ones. */
  sidebarThreadRows: Schema.NullOr(SidebarThreadRows).pipe(
    Schema.catchDecoding(() => Effect.succeedSome(null)),
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  // Sidebar thread row item ids per line ("top", "title", "bottom", "hidden"). Ids missing from
  // every line use the client's default line, so new items appear and unknown ids survive a downgrade.
  sidebarRowLayout: Schema.Record(Schema.String, Schema.Array(Schema.String)).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  // When `sidebarRowLayout` last changed here or by an agent; only newer agent sets apply.
  sidebarRowLayoutSetAt: Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  sidebarProjectGroupingMode: SidebarProjectGroupingMode.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_SIDEBAR_PROJECT_GROUPING_MODE)),
  ),
  sidebarProjectGroupingOverrides: Schema.Record(
    TrimmedNonEmptyString,
    SidebarProjectGroupingMode,
  ).pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  sidebarProjectSortOrder: SidebarProjectSortOrder.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_SIDEBAR_PROJECT_SORT_ORDER)),
  ),
  localThreadSearchSort: Schema.NullOr(ThreadSearchSort).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  sidebarThreadSortOrder: SidebarThreadSortOrder.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_SIDEBAR_THREAD_SORT_ORDER)),
  ),
  // An unknown grouping falls back to the default instead of failing the whole settings document.
  // So does "status", which clients saved as the old default whether or not the user chose it.
  sidebarThreadGrouping: SidebarThreadGrouping.pipe(
    Schema.catchDecoding(() => Effect.succeedSome(DEFAULT_SIDEBAR_THREAD_GROUPING)),
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_SIDEBAR_THREAD_GROUPING)),
  ),
  sidebarHideOfflineEnvironments: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),
  timestampFormat: TimestampFormat.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_TIMESTAMP_FORMAT)),
  ),
  // Superseded by voiceMicrophones; read only to seed an empty order.
  voiceMicrophone: Schema.String.pipe(
    Schema.catchDecoding(() => Effect.succeedSome("")),
    Schema.withDecodingDefault(Effect.succeed("")),
  ),
  // Device-local microphone order. Recording uses the first connected entry.
  voiceMicrophones: Schema.Array(VoiceMicrophoneEntry).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  voiceShortcutMode: VoiceShortcutMode.pipe(Schema.withDecodingDefault(Effect.succeed("auto"))),
  // Superseded by voiceMicrophoneWarmth; read while that is unset and kept in step for older clients.
  voiceKeepMicrophoneWarm: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  voiceMicrophoneWarmth: Schema.NullOr(VoiceMicrophoneWarmth).pipe(
    Schema.catchDecoding(() => Effect.succeedSome(null)),
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  speechLanguage: SpeechLanguage.pipe(Schema.withDecodingDefault(Effect.succeed("auto"))),
  speechTranslateToEnglish: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  speechCustomWords: SpeechCustomWords.pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  speechSilenceFiltering: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  speechStreaming: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  speechRemoveFillerWords: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  speechPostProcessingPrompt: SpeechPostProcessingPromptSettings.pipe(
    Schema.withDecodingDefault(
      Effect.succeed({ mode: "default" as const, customInstructions: "" }),
    ),
  ),
  speechCorrectionWord: SpeechCorrectionCue.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  // A locale code or "system". Open string so new locales and downgrades need no migration.
  language: Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed("en"))),
  codexMicro: CodexMicroSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  sidePulse: SidePulseSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  wordWrap: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  broadcastMode: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  // Opt-in TeX typesetting in rendered Markdown. Off keeps math parsing and
  // KaTeX out of the render path entirely.
  mathRenderingEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
});
export type ClientSettings = typeof ClientSettingsSchema.Type;

export const DEFAULT_CLIENT_SETTINGS: ClientSettings = Schema.decodeSync(ClientSettingsSchema)({});

const UsageModelTokenPrice = Schema.Number.check(
  Schema.isFinite(),
  Schema.isGreaterThanOrEqualTo(0),
);

/** Omitted cache rates use the input rate. */
export const UsageModelPriceOverride = Schema.Struct({
  inputCostPerMillionTokens: UsageModelTokenPrice,
  outputCostPerMillionTokens: UsageModelTokenPrice,
  cacheReadCostPerMillionTokens: Schema.optionalKey(UsageModelTokenPrice),
  cacheWriteCostPerMillionTokens: Schema.optionalKey(UsageModelTokenPrice),
});
export type UsageModelPriceOverride = typeof UsageModelPriceOverride.Type;

export const makeBinaryPathSetting = (fallback: string) =>
  TrimmedString.pipe(
    Schema.decodeTo(
      Schema.String,
      SchemaTransformation.transformEffect({
        decode: (value) => Effect.succeed(value || fallback),
        encode: (value) => Effect.succeed(value),
      }),
    ),
    Schema.withDecodingDefault(Effect.succeed(fallback)),
  );

export type ProviderSettingsFormControl = "text" | "password" | "textarea" | "switch" | "select";

export interface ProviderSettingsFormOption {
  readonly value: string;
  readonly label: string;
}

export interface ProviderSettingsFormAnnotation {
  readonly control?: ProviderSettingsFormControl | undefined;
  readonly placeholder?: string | undefined;
  readonly hidden?: boolean | undefined;
  readonly clearWhenEmpty?: "omit" | "persist" | undefined;
  readonly descriptionLink?: { readonly label: string; readonly href: string } | undefined;
  /** Holds a short value such as a number, so it needs no room for a path or an address. */
  readonly short?: boolean | undefined;
  /** Decides how the provider signs in, so it goes with the account, not with how it starts. */
  readonly signIn?: boolean | undefined;
  readonly options?: ReadonlyArray<ProviderSettingsFormOption> | undefined;
  /** Shows the field only while the named select field holds one of these values. */
  readonly visibleWhen?:
    | { readonly field: string; readonly values: ReadonlyArray<string> }
    | undefined;
}

export function secretSettingsFields(schema: {
  readonly fields: Readonly<Record<string, Schema.Top>>;
}): ReadonlyArray<string> {
  return Object.entries(schema.fields).flatMap(([field, fieldSchema]) => {
    return isSecretSetting(fieldSchema) ? [field] : [];
  });
}

export interface ProviderSettingsFormSchemaAnnotation {
  readonly order?: readonly string[] | undefined;
}

declare module "effect/Schema" {
  namespace Annotations {
    interface Annotations {
      /** Store this credential separately and expose only whether it is configured to clients. */
      readonly settingsSecret?: boolean | undefined;
      /** Set by `SettingsSecretValue`: the credential may name a secret provider reference. */
      readonly settingsSecretReference?: boolean | undefined;
      readonly providerSettingsForm?: ProviderSettingsFormAnnotation | undefined;
      readonly providerSettingsFormSchema?: ProviderSettingsFormSchemaAnnotation | undefined;
    }
  }
}

export function secretSetting<S extends Schema.Top>(schema: S): S["Rebuild"] {
  return schema.annotateKey({ settingsSecret: true });
}

/** A masked form field is a credential too, so none is saved or sent to clients as plain text. */
export function isSecretSetting(schema: Schema.Top): boolean {
  const annotations = Schema.resolveAnnotationsKey(schema) ?? Schema.resolveAnnotations(schema);
  return (
    annotations?.settingsSecret === true ||
    annotations?.providerSettingsForm?.control === "password"
  );
}

export type ProviderSettingsOrder<Fields extends Schema.Struct.Fields> = readonly Extract<
  keyof Fields,
  string
>[];

export function makeProviderSettingsSchema<const Fields extends Schema.Struct.Fields>(
  fields: Fields,
  options?: {
    readonly order?: ProviderSettingsOrder<Fields> | undefined;
  },
): Schema.Struct<Fields> {
  return Schema.Struct(fields).pipe(
    Schema.annotate({
      providerSettingsFormSchema:
        options?.order === undefined ? undefined : { order: options.order },
    }),
  );
}

export const CodexSettings = makeProviderSettingsSchema(
  {
    setupMode: Schema.optionalKey(Schema.Literals(["managed", "existing"])).pipe(
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    /** The user moved it off its ChatGPT connection, so clients offer the way back. */
    switchedFromChatGpt: Schema.optionalKey(Schema.Boolean).pipe(
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    enabled: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(true)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    binaryPath: makeBinaryPathSetting("codex").pipe(
      Schema.annotateKey({
        title: "Command",
        description: "Program to run, as a name or a full path.",
        providerSettingsForm: { placeholder: "codex", clearWhenEmpty: "omit" },
      }),
    ),
    homePath: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Config folder",
        description: "Where Codex keeps its settings, sign-in and sessions. Sets CODEX_HOME.",
        providerSettingsForm: {
          placeholder: "~/.codex",
          clearWhenEmpty: "omit",
        },
      }),
    ),
    shadowHomePath: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Account folder",
        description: "Separate sign-in for a second account.",
        providerSettingsForm: {
          placeholder: "Optional",
          clearWhenEmpty: "omit",
        },
      }),
    ),
    launchArgs: CliArgsString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Launch arguments",
        description: "Extra arguments for codex app-server.",
      }),
    ),
    customModels: Schema.Array(CustomModelSetting).pipe(
      Schema.withDecodingDefault(Effect.succeed([])),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
  },
  {
    order: ["binaryPath", "homePath", "shadowHomePath", "launchArgs"],
  },
);
export type CodexSettings = typeof CodexSettings.Type;

const CLAUDE_AUTO_COMPACT_WINDOW_PATTERN = /^(?:|[1-9]\d{5}|1000000)$/;

export const IDLE_COMPACTION_MODES = [
  { value: "onReturn", label: "When you return" },
  { value: "beforeCacheExpires", label: "Before the cache expires (beta)" },
  { value: "off", label: "Never" },
] as const;
export const IdleCompactionMode = Schema.Literals(IDLE_COMPACTION_MODES.map((mode) => mode.value));
export type IdleCompactionMode = typeof IdleCompactionMode.Type;

const INSTANCE_IDLE_COMPACTION_MODES = [
  { value: "default", label: "Use default" },
  ...IDLE_COMPACTION_MODES,
] as const;
const InstanceIdleCompaction = Schema.Literals(
  INSTANCE_IDLE_COMPACTION_MODES.map((mode) => mode.value),
);

const CLAUDE_QUESTION_TIMEOUTS = [
  { value: "never", label: "Never" },
  { value: "5", label: "5 minutes" },
  { value: "15", label: "15 minutes" },
  { value: "30", label: "30 minutes" },
  { value: "60", label: "1 hour" },
] as const;

export const ClaudeSettings = makeProviderSettingsSchema(
  {
    enabled: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(true)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    binaryPath: makeBinaryPathSetting("claude").pipe(
      Schema.annotateKey({
        title: "Command",
        description: "Program to run, as a name or a full path.",
        providerSettingsForm: { placeholder: "claude", clearWhenEmpty: "omit" },
      }),
    ),
    homePath: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Config folder",
        description:
          "Where Claude keeps its settings, sign-in and sessions. Sets CLAUDE_CONFIG_DIR.",
        providerSettingsForm: { placeholder: "~/.claude", clearWhenEmpty: "omit" },
      }),
    ),
    pluginCachePath: Schema.optionalKey(TrimmedString).pipe(
      Schema.annotateKey({
        title: "Shared plugins folder",
        description:
          "Share installed plugins and marketplaces across Claude accounts. Each account chooses which plugins to enable.",
        providerSettingsForm: { placeholder: "~/.claude/plugins", clearWhenEmpty: "omit" },
      }),
    ),
    customModels: Schema.Array(CustomModelSetting).pipe(
      Schema.withDecodingDefault(Effect.succeed([])),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    launchArgs: Schema.String.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Launch arguments",
        description: "Extra arguments for claude.",
        providerSettingsForm: {
          placeholder: "e.g. --chrome",
          clearWhenEmpty: "omit",
        },
      }),
    ),
    autoCompactWindow: TrimmedString.check(
      Schema.isPattern(CLAUDE_AUTO_COMPACT_WINDOW_PATTERN),
    ).pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Auto-compact after",
        description: "From 100,000 to 1,000,000 tokens.",
        providerSettingsForm: {
          placeholder: "e.g. 300000",
          short: true,
          clearWhenEmpty: "omit",
        },
      }),
    ),
    unattendedQuestionTimeout: Schema.optionalKey(
      Schema.Literals(CLAUDE_QUESTION_TIMEOUTS.map((option) => option.value)),
    ).pipe(
      Schema.annotateKey({
        title: "Skip unanswered questions",
        description: "Only for scheduled tasks and agent-started turns. Approvals always wait.",
        providerSettingsForm: {
          control: "select",
          options: CLAUDE_QUESTION_TIMEOUTS,
          clearWhenEmpty: "omit",
        },
      }),
    ),
    idleCompaction: InstanceIdleCompaction.pipe(
      Schema.withDecodingDefault(Effect.succeed("default" as const)),
      Schema.annotateKey({
        title: "Compact idle threads",
        description: "For idle threads over 200,000 tokens.",
        providerSettingsForm: {
          control: "select",
          options: INSTANCE_IDLE_COMPACTION_MODES,
          clearWhenEmpty: "omit",
        },
      }),
    ),
  },
  {
    order: [
      "binaryPath",
      "homePath",
      "pluginCachePath",
      "autoCompactWindow",
      "idleCompaction",
      "unattendedQuestionTimeout",
      "launchArgs",
    ],
  },
);
export type ClaudeSettings = typeof ClaudeSettings.Type;

const ANTIGRAVITY_AUTH_METHODS = [
  { value: "oauth-personal", label: "Google account" },
  { value: "oauth-business", label: "Gemini Enterprise" },
  { value: "gemini-api-key", label: "Gemini API key" },
  { value: "agent-platform", label: "Agent Platform (Vertex AI)" },
] as const satisfies ReadonlyArray<ProviderSettingsFormOption>;
export const AntigravityAuthMethod = Schema.Literals(
  ANTIGRAVITY_AUTH_METHODS.map((method) => method.value),
);
export type AntigravityAuthMethod = typeof AntigravityAuthMethod.Type;
const antigravityGcpFieldVisibility = {
  field: "authMethod",
  values: ["oauth-business", "agent-platform"],
} satisfies ProviderSettingsFormAnnotation["visibleWhen"];

export const AntigravitySettings = makeProviderSettingsSchema(
  {
    enabled: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(false)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    authMethod: AntigravityAuthMethod.pipe(
      Schema.withDecodingDefault(Effect.succeed("oauth-personal" as const)),
      Schema.annotateKey({
        title: "Sign-in method",
        description: "API key and Agent Platform charge per use.",
        providerSettingsForm: {
          control: "select",
          signIn: true,
          options: ANTIGRAVITY_AUTH_METHODS,
          clearWhenEmpty: "omit",
        },
      }),
    ),
    apiKey: SettingsSecretValue.pipe(
      secretSetting,
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "API key",
        description: "Gemini or Vertex AI express key.",
        providerSettingsForm: {
          control: "password",
          signIn: true,
          placeholder: "Optional",
          clearWhenEmpty: "omit",
          visibleWhen: { field: "authMethod", values: ["gemini-api-key", "agent-platform"] },
        },
      }),
    ),
    gcpProject: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Google Cloud project",
        description: "The project's ID, not its name.",
        providerSettingsForm: {
          signIn: true,
          placeholder: "my-project-id",
          clearWhenEmpty: "omit",
          visibleWhen: antigravityGcpFieldVisibility,
        },
      }),
    ),
    gcpLocation: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Google Cloud region",
        description: "Needed together with the project.",
        providerSettingsForm: {
          signIn: true,
          placeholder: "us-central1",
          short: true,
          clearWhenEmpty: "omit",
          visibleWhen: antigravityGcpFieldVisibility,
        },
      }),
    ),
    binaryPath: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Command",
        description: "Program to run, as a name or a full path.",
        providerSettingsForm: { placeholder: "Automatic", clearWhenEmpty: "persist" },
      }),
    ),
    customModels: Schema.Array(CustomModelSetting).pipe(
      Schema.withDecodingDefault(Effect.succeed([])),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
  },
  { order: ["authMethod", "apiKey", "gcpProject", "gcpLocation", "binaryPath"] },
);
export type AntigravitySettings = typeof AntigravitySettings.Type;

export const UsageLimitSourceConfig = Schema.Struct({
  kind: Schema.Literals(["cliproxy", "http"]),
  label: Schema.optional(TrimmedNonEmptyString),
  url: TrimmedNonEmptyString,
  managementKey: SettingsSecretValue.pipe(
    Schema.withDecodingDefault(Effect.succeed("")),
    secretSetting,
  ),
  enabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
});
export type UsageLimitSourceConfig = typeof UsageLimitSourceConfig.Type;

export const SecretProviderKind = SecretProviderSlug.pipe(Schema.brand("SecretProviderKind"));
export type SecretProviderKind = typeof SecretProviderKind.Type;

export const SecretProviderLabel = TrimmedNonEmptyString.check(Schema.isMaxLength(64));

/** Kinds decode their own config; unknown-kind envelopes round-trip verbatim across versions. */
export const SecretProviderConfig = Schema.Struct({
  kind: SecretProviderKind,
  label: TrimmedNonEmptyString,
  config: Schema.optionalKey(Schema.Unknown),
});
export type SecretProviderConfig = typeof SecretProviderConfig.Type;

// Limits that may change later are enforced on writes only, never on the stored envelope. The
// server also checks the kind and its config against the secret providers it has loaded.
const SecretProviderConfigWrite = Schema.Struct({
  ...SecretProviderConfig.fields,
  label: SecretProviderLabel,
});

/** A value a secret provider's driver suggests for one config field. */
export const SecretProviderConfigChoice = Schema.Struct({
  value: TrimmedNonEmptyString,
  label: Schema.String,
  description: Schema.optional(Schema.String),
});
export type SecretProviderConfigChoice = typeof SecretProviderConfigChoice.Type;

export const SecretProviderConfigChoicesInput = Schema.Struct({
  kind: SecretProviderKind,
  field: TrimmedNonEmptyString,
});
export type SecretProviderConfigChoicesInput = typeof SecretProviderConfigChoicesInput.Type;

export const SourceControlHostSettings = Schema.Record(Schema.String, Schema.Unknown);
export type SourceControlHostSettings = typeof SourceControlHostSettings.Type;

export const ObservabilitySettings = Schema.Struct({
  otlpTracesUrl: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  otlpMetricsUrl: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  otlpLogsUrl: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
});
export type ObservabilitySettings = typeof ObservabilitySettings.Type;

export const SourceControlWritingStyleMode = Schema.Literals([
  "repo_conventions",
  "conventional_commits",
  "custom",
]);
export type SourceControlWritingStyleMode = typeof SourceControlWritingStyleMode.Type;

export const SourceControlWritingStyleSettings = Schema.Struct({
  mode: SourceControlWritingStyleMode.pipe(
    Schema.withDecodingDefault(Effect.succeed("repo_conventions" as const)),
  ),
  customInstructions: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  followChangeRequestTemplates: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(true)),
  ),
});
export type SourceControlWritingStyleSettings = typeof SourceControlWritingStyleSettings.Type;

const LegacySourceControlWritingStyle = TrimmedString.pipe(
  Schema.decodeTo(
    Schema.toType(SourceControlWritingStyleSettings),
    SchemaTransformation.transform({
      decode: (value): SourceControlWritingStyleSettings => ({
        mode: value.length > 0 ? "custom" : "repo_conventions",
        customInstructions: value,
        followChangeRequestTemplates: true,
      }),
      encode: (value) => value.customInstructions,
    }),
  ),
);

// The struct member comes first so encoding uses its defaulted fields: the server strips
// default sub-fields before writing settings.json, and a toType target would reject them.
const SourceControlWritingStyleSetting = Schema.Union([
  SourceControlWritingStyleSettings,
  LegacySourceControlWritingStyle,
]);

export const BranchNamingMode = Schema.Literals(["static", "semantic", "custom"]);
export type BranchNamingMode = typeof BranchNamingMode.Type;

export interface BranchNamingOptions {
  mode: BranchNamingMode;
  prefix: string;
  instructions: string;
}

/**
 * The naming choices clients offer. Repository naming is static naming with
 * `branchNamePrefixFromRepository` set, so `branchNamingMode` keeps the literal set older clients decode.
 */
export const BRANCH_NAMING_CHOICES = ["static", "repository", "semantic", "custom"] as const;
export type BranchNamingChoice = (typeof BRANCH_NAMING_CHOICES)[number];

export function branchNamingChoiceOf(
  mode: BranchNamingMode,
  prefixFromRepository: boolean,
): BranchNamingChoice {
  return mode === "static" && prefixFromRepository ? "repository" : mode;
}

export function branchNamingChoicePatch(
  choice: BranchNamingChoice,
): Pick<ServerSettingsPatch, "branchNamingMode" | "branchNamePrefixFromRepository"> {
  return {
    branchNamingMode: choice === "repository" ? "static" : choice,
    branchNamePrefixFromRepository: choice === "repository",
  };
}

export const DEFAULT_AUTOMATIC_GIT_FETCH_INTERVAL = Duration.seconds(30);
export const DEFAULT_PROVIDER_HEALTH_REFRESH_INTERVAL = Duration.minutes(5);

export const BackgroundActivityProfile = Schema.Literals([
  "balanced",
  "performance",
  "battery-saver",
]);
export type BackgroundActivityProfile = typeof BackgroundActivityProfile.Type;
export const DEFAULT_BACKGROUND_ACTIVITY_PROFILE: BackgroundActivityProfile = "balanced";

export const BackgroundActivityProfileSelection = Schema.Literals([
  "balanced",
  "performance",
  "battery-saver",
  "custom",
]);
export type BackgroundActivityProfileSelection = typeof BackgroundActivityProfileSelection.Type;

export const BackgroundActivityOverrides = Schema.Struct({
  automaticGitFetchInterval: Schema.optionalKey(Schema.DurationFromMillis),
  providerHealthRefreshInterval: Schema.optionalKey(Schema.DurationFromMillis),
  hostPowerMonitorActiveInterval: Schema.optionalKey(Schema.DurationFromMillis),
  hostPowerMonitorIdleInterval: Schema.optionalKey(Schema.DurationFromMillis),
  pauseWhenHostLocked: Schema.optionalKey(Schema.Boolean),
  pauseWhenHostLowPower: Schema.optionalKey(Schema.Boolean),
  pauseWhenClientLowPower: Schema.optionalKey(Schema.Boolean),
  pauseWhenOnBattery: Schema.optionalKey(Schema.Boolean),
});
export type BackgroundActivityOverrides = typeof BackgroundActivityOverrides.Type;

export const BackgroundActivitySettings = Schema.Struct({
  schemaVersion: Schema.Literal(1).pipe(Schema.withDecodingDefault(Effect.succeed(1 as const))),
  profile: BackgroundActivityProfileSelection.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_BACKGROUND_ACTIVITY_PROFILE)),
  ),
  baseProfile: Schema.optionalKey(BackgroundActivityProfile),
  overrides: BackgroundActivityOverrides.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
}).pipe(Schema.withDecodingDefault(Effect.succeed({})));
export type BackgroundActivitySettings = typeof BackgroundActivitySettings.Type;

export const ResponseStreamingMode = Schema.Literals(["turn", "paragraph"]);
export type ResponseStreamingMode = typeof ResponseStreamingMode.Type;

const StorageRetentionDays = Schema.NullOr(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3650 })),
);
const DoneWorktreeRetentionDays = Schema.NullOr(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3650 })),
);

export const WorktreeKeepWhen = Schema.Literals([
  "any-local-files",
  "uncommitted-changes",
  "tracked-changes",
]);
export type WorktreeKeepWhen = typeof WorktreeKeepWhen.Type;

export const WorktreeCleanupRules = Schema.Struct({
  worktreeKeepWhen: WorktreeKeepWhen.pipe(
    Schema.withDecodingDefault(Effect.succeed("uncommitted-changes")),
  ),
  worktreeAfterDays: StorageRetentionDays,
  worktreeDoneAfterDays: DoneWorktreeRetentionDays.pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  worktreeOnMerge: Schema.Boolean,
  worktreeOnDelete: Schema.Boolean,
  worktreeUnchanged: Schema.Boolean,
});
export type WorktreeCleanupRules = typeof WorktreeCleanupRules.Type;

export const WorktreeCleanup = Schema.NullOr(
  Schema.Union([
    Schema.Struct({ mode: Schema.Literal("off") }),
    Schema.Struct({ mode: Schema.Literal("custom"), rules: WorktreeCleanupRules }),
  ]),
);
export type WorktreeCleanup = typeof WorktreeCleanup.Type;

export const PROJECT_SCOPED_SERVER_SETTING_KEYS = [
  "worktreeCleanup",
  "defaultModelSelection",
  "defaultRuntimeMode",
  "defaultThreadEnvMode",
  "newWorktreesStartFromOrigin",
  "worktreeSubmodules",
  "defaultAutoPull",
  "defaultProjectScripts",
  "enableAgentBrowserAccess",
  "enableAgentDeviceAccess",
  "textGenerationModelSelection",
  "threadTitleInstructions",
  "sourceControlWriterModelSelection",
  "reviewGuideModelSelection",
  "reviewGuideInstructions",
  "sourceControlWritingStyle",
  "removeAgentCreditsOnMerge",
  "branchNamingMode",
  "branchNamePrefix",
  "branchNamePrefixFromRepository",
  "branchNameInstructions",
  "pullRequestMergeMethod",
  "sidebarAutoMarkDoneOnMerge",
  "sidebarAutoMarkDoneAfterDays",
  "sidebarAutoMarkDoneKeepPullRequests",
  "continueThreadsAfterServerUpdate",
  "responseStreamingMode",
  "speechProjectCustomWords",
  "mcpServers",
  "disabledSkills",
] as const;
export type ProjectScopedServerSettingKey = (typeof PROJECT_SCOPED_SERVER_SETTING_KEYS)[number];

export const ProjectProviderInstanceOverride = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
});
export type ProjectProviderInstanceOverride = typeof ProjectProviderInstanceOverride.Type;

/**
 * An absent key inherits the environment value; `null` is a real value where the environment type
 * is nullable. Outside `PROJECT_SCOPED_SERVER_SETTING_KEYS`: `providerInstances` overrides field by
 * field per `ProviderInstanceId`, and `disabledFileScripts` has no environment value.
 */
export const ProjectSettingsOverrides = Schema.Struct({
  worktreeCleanup: Schema.optionalKey(WorktreeCleanup),
  defaultModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  defaultRuntimeMode: Schema.optionalKey(RuntimeMode),
  defaultThreadEnvMode: Schema.optionalKey(ThreadEnvMode),
  newWorktreesStartFromOrigin: Schema.optionalKey(Schema.Boolean),
  worktreeSubmodules: ForwardCompatibleOptional(WorktreeSubmodules),
  defaultAutoPull: Schema.optionalKey(Schema.Boolean),
  defaultProjectScripts: Schema.optionalKey(Schema.Array(ProjectScript)),
  enableAgentBrowserAccess: Schema.optionalKey(Schema.Boolean),
  enableAgentDeviceAccess: Schema.optionalKey(Schema.Boolean),
  textGenerationModelSelection: Schema.optionalKey(ModelSelection),
  threadTitleInstructions: Schema.optionalKey(TrimmedString),
  sourceControlWriterModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  reviewGuideModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  reviewGuideInstructions: Schema.optionalKey(TrimmedString),
  sourceControlWritingStyle: Schema.optionalKey(SourceControlWritingStyleSetting),
  removeAgentCreditsOnMerge: Schema.optionalKey(Schema.Boolean),
  branchNamingMode: Schema.optionalKey(BranchNamingMode),
  branchNamePrefix: Schema.optionalKey(TrimmedString),
  branchNamePrefixFromRepository: Schema.optionalKey(Schema.Boolean),
  branchNameInstructions: Schema.optionalKey(TrimmedString),
  pullRequestMergeMethod: Schema.optionalKey(Schema.NullOr(PullRequestMergeMethod)),
  sidebarAutoMarkDoneOnMerge: Schema.optionalKey(Schema.Boolean),
  sidebarAutoMarkDoneAfterDays: Schema.optionalKey(Schema.NullOr(SidebarAutoMarkDoneAfterDays)),
  sidebarAutoMarkDoneKeepPullRequests: Schema.optionalKey(Schema.Boolean),
  continueThreadsAfterServerUpdate: Schema.optionalKey(Schema.Boolean),
  responseStreamingMode: Schema.optionalKey(ResponseStreamingMode),
  speechProjectCustomWords: Schema.optionalKey(SpeechCustomWords),
  providerInstances: Schema.optionalKey(
    Schema.Record(ProviderInstanceId, ProjectProviderInstanceOverride),
  ),
  mcpServers: ForwardCompatibleOptional(McpServerProjectOverrides),
  disabledSkills: ForwardCompatibleOptional(DisabledSkillsProjectOverride),
  /** Names of `supaterm.json` actions this project leaves out. */
  disabledFileScripts: ForwardCompatibleOptional(Schema.Array(TrimmedNonEmptyString)),
} satisfies Record<
  ProjectScopedServerSettingKey | "providerInstances" | "disabledFileScripts",
  unknown
>);
export type ProjectSettingsOverrides = typeof ProjectSettingsOverrides.Type;

// Whole-entry writers must round-trip unknown keys; keep the type closed to catch misspellings.
const keepUnknownOverrideKeys = <Entry extends Schema.Struct<Schema.Struct.Fields>>(
  entry: Entry,
): Schema.Codec<
  Entry["Type"],
  Entry["Encoded"],
  Entry["DecodingServices"],
  Entry["EncodingServices"]
> => Schema.StructWithRest(entry, [Schema.Record(Schema.String, Schema.Unknown)]);

/**
 * An override entry as a settings patch carries it. Clients built before `worktreeKeepWhen` or
 * `worktreeDoneAfterDays` send custom worktree rules without them, so they are optional here and
 * the stored rule fills them in.
 */
export const ProjectSettingsOverridesPatchEntry = Schema.Struct({
  ...ProjectSettingsOverrides.fields,
  worktreeCleanup: Schema.optionalKey(
    Schema.NullOr(
      Schema.Union([
        Schema.Struct({ mode: Schema.Literal("off") }),
        Schema.Struct({
          mode: Schema.Literal("custom"),
          rules: Schema.Struct({
            ...WorktreeCleanupRules.fields,
            worktreeKeepWhen: Schema.optionalKey(WorktreeKeepWhen),
            worktreeDoneAfterDays: Schema.optionalKey(DoneWorktreeRetentionDays),
          }),
        }),
      ]),
    ),
  ),
});
export type ProjectSettingsOverridesPatchEntry = typeof ProjectSettingsOverridesPatchEntry.Type;

/**
 * Whether `null` is a stored override value for this key rather than "unset".
 * Clients writing a project override treat null for every other key as a
 * request to remove the override, so a picker's "Inherit" item and the row's
 * reset do the same thing.
 */
export function isNullableProjectSettingsOverride(key: ProjectScopedServerSettingKey): boolean {
  return NULLABLE_PROJECT_SETTINGS_OVERRIDES.has(key);
}
const NULLABLE_PROJECT_SETTINGS_OVERRIDES: ReadonlySet<ProjectScopedServerSettingKey> = new Set<
  {
    [K in ProjectScopedServerSettingKey]: null extends ProjectSettingsOverrides[K] ? K : never;
  }[ProjectScopedServerSettingKey]
>([
  "defaultModelSelection",
  "sourceControlWriterModelSelection",
  "reviewGuideModelSelection",
  "pullRequestMergeMethod",
  "sidebarAutoMarkDoneAfterDays",
]);

/** Free bytes from which a database is worth reclaiming, offline or by faster automatic shrinking. */
export const DATABASE_COMPACTION_RECOMMENDED_BYTES = 1024 ** 3;

/** Live SQLite file accounting for the environment's state database. */
export const DatabaseStorageStatus = Schema.Struct({
  databaseBytes: Schema.Number,
  /** Free pages inside the file that an offline VACUUM (or incremental auto_vacuum) returns to disk. */
  reclaimableBytes: Schema.Number,
  /** False on databases created before incremental auto_vacuum; `supaterm doctor` converts them. */
  incrementalVacuumEnabled: Schema.Boolean,
  /** Command to run on the host to reclaim the space offline. */
  compactCommand: Schema.String,
  /** The server can run the repair itself: the desktop app or background service restarts it. */
  canReclaim: Schema.optionalKey(Schema.Boolean),
  /** Like `canReclaim`, for databases that shrink on their own. Older servers refuse those. */
  canReclaimIncremental: Schema.optionalKey(Schema.Boolean),
  /** Why the last repair started from Settings failed. */
  reclaimFailure: Schema.optionalKey(Schema.String),
});
export type DatabaseStorageStatus = typeof DatabaseStorageStatus.Type;

export class DatabaseReclaimError extends Schema.TaggedError<DatabaseReclaimError>()(
  "DatabaseReclaimError",
  { reason: Schema.String },
) {
  override get message() {
    return this.reason;
  }
}

/** Only suggest the offline conversion when it can reclaim enough to matter. */
export function shouldRecommendDatabaseCompaction(status: DatabaseStorageStatus): boolean {
  return status.reclaimableBytes >= DATABASE_COMPACTION_RECOMMENDED_BYTES;
}

/** Whether the server can run the repair itself. Otherwise `compactCommand` runs it on the host. */
export function canReclaimDatabase(status: DatabaseStorageStatus): boolean {
  return (
    (status.incrementalVacuumEnabled ? status.canReclaimIncremental : status.canReclaim) === true
  );
}

/** Offline minutes the repair takes, at 30 s per GiB of live data (a BB-1 NVMe disk took 21 s). */
export function databaseReclaimMinutes(status: DatabaseStorageStatus): number {
  const liveGiB = (status.databaseBytes - status.reclaimableBytes) / 1024 ** 3;
  return Math.max(1, Math.ceil(liveGiB / 2));
}

export const StorageCleanupReportEntry = Schema.Struct({
  kind: Schema.Literals(["worktree", "browser-artifacts", "logs"]),
  outcome: Schema.Literals(["removed", "kept", "failed"]),
  reason: Schema.String,
  path: Schema.NullOr(Schema.String),
  projectPath: Schema.NullOr(Schema.String).pipe(Schema.withDecodingDefault(Effect.succeed(null))),
  threadId: Schema.NullOr(ThreadId),
  threadTitle: Schema.NullOr(Schema.String),
  bytes: Schema.NullOr(Schema.Number).pipe(Schema.withDecodingDefault(Effect.succeed(null))),
  files: Schema.NullOr(Schema.Number).pipe(Schema.withDecodingDefault(Effect.succeed(null))),
  /** Space freed inside a worktree that was kept; `bytes` is the size of what was removed. */
  bytesFreed: Schema.optionalKey(Schema.Number),
});
export type StorageCleanupReportEntry = typeof StorageCleanupReportEntry.Type;
export const StorageCleanupReport = Schema.Struct({
  trigger: Schema.Literals(["automatic", "manual"]),
  startedAt: Schema.String,
  finishedAt: Schema.String,
  entries: Schema.Array(StorageCleanupReportEntry),
  counts: Schema.Struct({ removed: Schema.Number, kept: Schema.Number, failed: Schema.Number }),
  omittedCount: Schema.Number,
  bytesFreed: Schema.Number.pipe(Schema.withDecodingDefault(Effect.succeed(0))),
});
export type StorageCleanupReport = typeof StorageCleanupReport.Type;

export const StorageCleanupSettings = Schema.Struct({
  worktreeKeepWhen: WorktreeKeepWhen.pipe(
    Schema.withDecodingDefault(Effect.succeed("uncommitted-changes")),
  ),
  worktreeAfterDays: StorageRetentionDays.pipe(Schema.withDecodingDefault(Effect.succeed(null))),
  worktreeDoneAfterDays: DoneWorktreeRetentionDays.pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  worktreeOnMerge: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  worktreeOnDelete: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  worktreeUnchanged: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  browserArtifactsAfterDays: StorageRetentionDays.pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  logsAfterDays: StorageRetentionDays.pipe(Schema.withDecodingDefault(Effect.succeed(null))),
});
export type StorageCleanupSettings = typeof StorageCleanupSettings.Type;

export const DEFAULT_WORKFLOW_SKIPPED_RUNS_KEPT = 500;
export const MAX_WORKFLOW_SKIPPED_RUNS_KEPT = 10_000;
const WorkflowSkippedRunsKept = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: MAX_WORKFLOW_SKIPPED_RUNS_KEPT }),
);

const CloudSpeechCredential = SettingsSecretValue.pipe(
  Schema.withDecodingDefault(Effect.succeed("")),
);
export const CloudSpeechCredentials = Schema.Struct({
  openai: CloudSpeechCredential,
  xai: CloudSpeechCredential,
  openrouter: CloudSpeechCredential,
  elevenlabs: CloudSpeechCredential,
});

const UsageHistoryRetentionDays = Schema.Union([
  Schema.Int.check(Schema.isGreaterThan(0)),
  Schema.Literal("unlimited"),
]);
export const CodexMcpToolApproval = Schema.Struct({
  projectId: ProjectId,
  instanceId: ProviderInstanceId,
  server: Schema.Literals(["supaterm", "supaterm-direct"]),
  tool: TrimmedNonEmptyString,
});
export type CodexMcpToolApproval = typeof CodexMcpToolApproval.Type;

export function codexMcpToolApprovalKey(approval: CodexMcpToolApproval): string {
  return JSON.stringify([approval.projectId, approval.instanceId, approval.server, approval.tool]);
}

export const ServerSettings = Schema.Struct({
  threadSearchSort: Schema.NullOr(ThreadSearchSort).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  idleCompaction: IdleCompactionMode.pipe(
    Schema.withDecodingDefault(Effect.succeed("onReturn" as const)),
  ),
  publicRelayEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  irohLookupUrl: IrohLookupUrlSetting.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  /** The relays the Encrypted Relay uses. None means Supaterm's. */
  irohRelayUrls: Schema.Array(Schema.String).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  favorites: ModelFavorites.pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  providerModelPreferences: ProviderModelPreferences.pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  worktreeCleanup: WorktreeCleanup.pipe(Schema.withDecodingDefault(Effect.succeed(null))),
  storageCleanup: StorageCleanupSettings.pipe(
    Schema.withDecodingDefault(Effect.succeed(Schema.decodeSync(StorageCleanupSettings)({}))),
  ),

  worktreesDirectory: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  /** Labs beta: prepare new worktrees while typing or, on macOS, clone them from a cached checkout. */
  fastWorktreeCheckout: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /** Labs: deletes tool calls and reasoning of idle threads, and tool output from before a compaction. */
  deleteOldToolCalls: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /**
   * Custom locations used before the current one. Server-maintained so
   * worktrees left there stay eligible for cleanup and review diffs.
   */
  previousWorktreesDirectories: Schema.Array(TrimmedString).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  responseStreamingMode: ResponseStreamingMode.pipe(
    Schema.withDecodingDefault(Effect.succeed("paragraph" as const)),
  ),
  enableProviderUpdateChecks: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  autoUpdateProviders: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  continueThreadsAfterServerUpdate: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(true)),
  ),
  /** Holds an OS sleep inhibitor while any run is active; closing a laptop lid still sleeps it. */
  keepAwakeWhileAgentsWork: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  /**
   * While someone uses this environment from a computer, a finished turn waits up to two minutes to
   * be read before phones alert. Approvals, questions and failures never wait.
   */
  holdPhoneAlertsAtComputer: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  enableAgentBrowserAccess: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  /** Lets clients reach this machine's loopback ports over `/api/preview/tunnel`. */
  enablePreviewTunnel: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  cloudSpeechCredentials: CloudSpeechCredentials.pipe(
    Schema.withDecodingDefault(
      Effect.succeed({ openai: "", xai: "", openrouter: "", elevenlabs: "" }),
    ),
  ),
  speechModelId: Schema.String.pipe(
    Schema.withDecodingDefault(Effect.succeed("handy-computer/parakeet-unified-en-0.6b-gguf")),
  ),
  speechAcceleration: SpeechAcceleration.pipe(Schema.withDecodingDefault(Effect.succeed("auto"))),
  speechModelUnloadTimeout: SpeechModelUnloadTimeout.pipe(
    Schema.withDecodingDefault(Effect.succeed("min_15")),
  ),
  // Vocabulary shared by everyone who dictates in a project; it lives with the project's environment.
  speechProjectCustomWords: SpeechCustomWords.pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  // Null follows textGenerationModelSelection; a selection pins transcript cleanup to its own model.
  speechPostProcessingModelSelection: Schema.NullOr(ModelSelection).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  defaultAutoPull: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  defaultProjectScripts: Schema.Array(ProjectScript).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  defaultModelSelection: Schema.NullOr(ModelSelection).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  fallbackModelSelection: Schema.NullOr(ModelSelection).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  defaultRuntimeMode: RuntimeMode.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_RUNTIME_MODE)),
  ),
  /**
   * Per-project overrides of the keys in `PROJECT_SCOPED_SERVER_SETTING_KEYS`,
   * plus `providerInstances`. The source of truth for project settings.
   */
  projectSettingsOverrides: Schema.Record(
    ProjectId,
    keepUnknownOverrideKeys(ProjectSettingsOverrides),
  ).pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  /**
   * The fold runs once so a later reset in the settings UI is not undone by the
   * next server start.
   */
  projectSettingsFolded: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /** Rename old default provider names once so users can choose them again. */
  providerDisplayNamesMigrated: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),

  enableAgentDeviceAccess: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /**
   * Kept separate from agent access so enabling the user's Device panel does
   * not also grant providers control of simulators and emulators.
   */
  enableDeviceSupport: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  deviceOnboardingCompleted: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  deviceHosts: SshDeviceHostConfigs.pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  easDeviceHosts: EasDeviceHostConfigs.pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  simlockDeviceHosts: SimlockDeviceHostConfigs.pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  sidebarAutoMarkDoneAfterDays: Schema.NullOr(SidebarAutoMarkDoneAfterDays).pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_SIDEBAR_AUTO_MARK_DONE_AFTER_DAYS)),
  ),
  snoozeLimitedThreads: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  autoResumeLimitedThreads: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  snoozePresets: SnoozePresetSettings.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_SNOOZE_PRESETS)),
  ),
  /** Clients hide threads with these tags while `hideTaggedThreads` is on. Bad entries drop alone, so a hand edit cannot reset settings. */
  hiddenThreadTags: Schema.Array(Schema.Unknown).pipe(
    Schema.decodeTo(
      Schema.Array(Schema.String),
      SchemaTransformation.transform<ReadonlyArray<string>, ReadonlyArray<unknown>>({
        decode: (values) => values.filter((value) => typeof value === "string"),
        encode: (values) => values,
      }),
    ),
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  hideTaggedThreads: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /** Beta: durable workflows from the workflows folder of the Supaterm home. Off runs none of them. */
  workflowsEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /** Skipped top-level runs kept per workflow; older ones are deleted. */
  workflowSkippedRunsKept: WorkflowSkippedRunsKept.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_WORKFLOW_SKIPPED_RUNS_KEPT)),
  ),
  /** Beta: share links for this machine's threads. Off refuses new links and pauses existing ones. */
  guestSharingEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  sidebarAutoMarkDoneKeepPullRequests: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),
  sidebarAutoMarkDoneOnMerge: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  backgroundActivity: BackgroundActivitySettings,
  defaultTheme: DefaultThemePreference.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  /**
   * When the environment's theme was last set, so clients can tell a re-set of
   * the same value from one they already applied: `supaterm theme set` must act even
   * when it names the theme it named before.
   */
  defaultThemeSetAt: Schema.String.check(Schema.isMaxLength(64)).pipe(
    Schema.withDecodingDefault(Effect.succeed("")),
  ),
  defaultAppearance: DefaultAppearancePreference.pipe(
    Schema.withDecodingDefault(Effect.succeed("" as const)),
  ),
  defaultAppearanceSetAt: Schema.String.check(Schema.isMaxLength(64)).pipe(
    Schema.withDecodingDefault(Effect.succeed("")),
  ),
  /** A sidebar row layout clients adopt once per set, like the default theme. Empty is the stock layout. */
  defaultSidebarRowLayout: Schema.Record(Schema.String, Schema.Array(Schema.String)).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  defaultSidebarRowLayoutSetAt: Schema.String.check(Schema.isMaxLength(64)).pipe(
    Schema.withDecodingDefault(Effect.succeed("")),
  ),
  environmentIcon: ForwardCompatibleNullable(EnvironmentMachineKind).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  /** Empty uses the machine's name. */
  environmentName: EnvironmentName.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  /**
   * Null means inherit: the repository's supaterm.json, then "local". Null stays off the wire
   * so older clients, which require a literal here, keep decoding.
   */
  defaultThreadEnvMode: OmittedWhenNull(ThreadEnvMode),
  newWorktreesStartFromOrigin: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(true)),
  ),
  /**
   * Null defers to the repository's supaterm.json, then to recursive. A value
   * picked on a newer server decodes as null here rather than failing the
   * whole settings snapshot for an older client.
   */
  worktreeSubmodules: ForwardCompatibleNullable(WorktreeSubmodules).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  /** Where new projects and clones go and the folder browser opens. Empty keeps each default. */
  addProjectBaseDirectory: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  /** Clones default to `<addProjectBaseDirectory>/<host>/<owner>/<repo>`, like ghq. */
  ghqCloneLayout: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  textGenerationModelSelection: ModelSelection.pipe(
    Schema.withDecodingDefault(
      Effect.succeed({
        instanceId: ProviderInstanceId.make("codex"),
        model: DEFAULT_TEXT_GENERATION_MODEL,
        options: [
          {
            id: "reasoningEffort",
            value: DEFAULT_TEXT_GENERATION_REASONING_EFFORT,
          },
        ],
      }),
    ),
  ),
  backgroundCompactionEnabled: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),
  promptSuggestionsEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  eagerMcpServers: Schema.Array(Schema.String).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  disabledAgentMcpServers: Schema.Array(Schema.String).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  /** MCP servers whose sign-in notice the user turned off; new threads no longer show it. */
  dismissedMcpSignIns: Schema.Array(Schema.String).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  /** The name earlier versions read and write; servers keep it equal to `promptSuggestionsEnabled`. */
  nextPromptSuggestionsEnabled: Schema.optionalKey(Schema.Boolean),
  threadTitleInstructions: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  branchNamingMode: BranchNamingMode.pipe(
    Schema.withDecodingDefault(Effect.succeed("static" as const)),
  ),
  branchNamePrefix: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed("supaterm"))),
  branchNamePrefixFromRepository: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),
  branchNameInstructions: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  removeAgentCreditsOnMerge: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  sourceControlWritingStyle: SourceControlWritingStyleSetting.pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  sourceControlWriterModelSelection: Schema.NullOr(ModelSelection).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  reviewGuidesEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /**
   * Legacy: older servers gated links behind this switch and report it here. A current server
   * always reports it on and ignores patches to it.
   */
  linkedEnvironmentsEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /**
   * Beta: thread groups, for this machine's threads on every client and for its agents. Off hides
   * groups and refuses agent edits; threads keep their group.
   */
  threadGroupsEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /**
   * Beta: captains, threads that delegate their work and message the user on purpose. Off stops new
   * promotions; a thread that is already a captain stays one.
   */
  captainsEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /**
   * Thread links given to outside agents go through app.supaterm.com, which opens the app where it
   * is installed. Off gives the web address of this server instead.
   */
  threadLinksOpenApp: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  reviewGuideModelSelection: Schema.NullOr(ModelSelection).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  reviewGuideInstructions: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),

  pullRequestMergeMethod: Schema.NullOr(PullRequestMergeMethod).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),

  // The driver-specific config blob is `Schema.Unknown` at this layer so
  // envelopes with unknown drivers (forks, downgrades, in-flight PR branches)
  // round-trip without loss. See providerInstance.ts for the forward/backward
  // compatibility invariant.
  providerInstances: Schema.Record(ProviderInstanceId, ProviderInstanceConfig).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  observability: ObservabilitySettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  usageLimitSources: Schema.Record(UsageLimitSourceId, UsageLimitSourceConfig).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  sourceControlHosts: Schema.Record(Schema.String, SourceControlHostSettings).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  secretProviders: Schema.Record(SecretProviderId, SecretProviderConfig).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),

  usageHistoryRetentionDays: UsageHistoryRetentionDays.pipe(
    Schema.withDecodingDefault(Effect.succeed(92)),
  ),

  usagePriceOverrides: Schema.Record(TrimmedNonEmptyString, UsageModelPriceOverride).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),

  usageModelAliases: Schema.Record(TrimmedNonEmptyString, TrimmedNonEmptyString).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),

  /** Sent by the Usage tab with each summary request to this environment; edit in settings.json. Invalid values are ignored. */
  usageModelFilter: ForwardCompatibleOptional(UsageModelFilter),
  mcpServers: McpServers.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  codexMcpToolApprovals: Schema.Array(CodexMcpToolApproval).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  disabledSkills: DisabledSkills.pipe(Schema.withDecodingDefault(Effect.succeed([]))),
});
export type ServerSettings = typeof ServerSettings.Type;

export const DEFAULT_SERVER_SETTINGS: ServerSettings = Schema.decodeSync(ServerSettings)({});

/** A server older than the rename reports prompt suggestions under `nextPromptSuggestionsEnabled` only. */
export function withLegacyPromptSuggestions(settings: ServerSettings): ServerSettings {
  return settings.nextPromptSuggestionsEnabled === false && settings.promptSuggestionsEnabled
    ? { ...settings, promptSuggestionsEnabled: false }
    : settings;
}

export const SparseServerSettings = Schema.Record(Schema.String, Schema.Unknown);
export type SparseServerSettings = typeof SparseServerSettings.Type;

export const ServerSettingsWirePatch = Schema.Struct({
  set: SparseServerSettings,
  reset: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
});
export type ServerSettingsWirePatch = typeof ServerSettingsWirePatch.Type;

const ServerSettingsJsonCodec = Schema.toCodecJson(ServerSettings);
const encodeServerSettingsJson = Schema.encodeSync(ServerSettingsJsonCodec);
const decodeServerSettingsJson = Schema.decodeUnknownSync(ServerSettingsJsonCodec);
const ENCODED_DEFAULT_SERVER_SETTINGS = encodeServerSettingsJson(
  DEFAULT_SERVER_SETTINGS,
) as Readonly<Record<string, unknown>>;

const SPARSE_NESTED_SETTINGS_KEYS: ReadonlySet<string> = new Set([
  "storageCleanup",
  "cloudSpeechCredentials",
  "observability",
  "sourceControlWritingStyle",
]);

/** Compiled defaults digest gating sparse wire settings; mismatches fall back to full settings. */
export const SERVER_SETTINGS_DEFAULTS_DIGEST = canonicalJsonDigest({
  defaults: ENCODED_DEFAULT_SERVER_SETTINGS,
  nested: [...SPARSE_NESTED_SETTINGS_KEYS].sort(),
});

function isPlainJsonRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function sameJsonValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (
    typeof left !== "object" ||
    typeof right !== "object" ||
    left === null ||
    right === null ||
    Array.isArray(left) !== Array.isArray(right)
  ) {
    return false;
  }
  if (Array.isArray(left)) {
    const rightArray = right as ReadonlyArray<unknown>;
    if (left.length !== rightArray.length) return false;
    for (let index = 0; index < left.length; index += 1) {
      if (!sameJsonValue(left[index], rightArray[index])) return false;
    }
    return true;
  }
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftRecord).filter((key) => leftRecord[key] !== undefined);
  const rightKeys = Object.keys(rightRecord).filter((key) => rightRecord[key] !== undefined);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    if (!Object.hasOwn(rightRecord, key)) return false;
    if (!sameJsonValue(leftRecord[key], rightRecord[key])) return false;
  }
  return true;
}

function stripDefaultEncodedServerSettings(
  encoded: Readonly<Record<string, unknown>>,
): SparseServerSettings {
  const sparse: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(encoded)) {
    if (value === undefined) continue;
    const defaultValue = ENCODED_DEFAULT_SERVER_SETTINGS[key];
    if (
      SPARSE_NESTED_SETTINGS_KEYS.has(key) &&
      isPlainJsonRecord(value) &&
      isPlainJsonRecord(defaultValue)
    ) {
      const nested: Record<string, unknown> = {};
      for (const [subKey, subValue] of Object.entries(value)) {
        if (subValue !== undefined && !sameJsonValue(subValue, defaultValue[subKey])) {
          nested[subKey] = subValue;
        }
      }
      if (Object.keys(nested).length > 0) {
        sparse[key] = nested;
      }
      continue;
    }
    if (!sameJsonValue(value, defaultValue)) {
      sparse[key] = value;
    }
  }
  return sparse;
}

export function encodeSparseServerSettings(settings: ServerSettings): SparseServerSettings {
  return stripDefaultEncodedServerSettings(
    encodeServerSettingsJson(settings) as Readonly<Record<string, unknown>>,
  );
}

export function decodeSparseServerSettings(sparse: SparseServerSettings): ServerSettings {
  return decodeServerSettingsJson(sparse);
}

export function diffServerSettingsWire(
  previous: ServerSettings,
  next: ServerSettings,
): ServerSettingsWirePatch {
  const previousSparse = encodeSparseServerSettings(previous);
  const nextSparse = encodeSparseServerSettings(next);
  const set: Record<string, unknown> = {};
  const reset: Array<string> = [];
  for (const [key, value] of Object.entries(nextSparse)) {
    if (!Object.hasOwn(previousSparse, key) || !sameJsonValue(previousSparse[key], value)) {
      set[key] = value;
    }
  }
  for (const key of Object.keys(previousSparse)) {
    if (!Object.hasOwn(nextSparse, key)) {
      reset.push(key);
    }
  }
  return reset.length > 0 ? { set, reset } : { set };
}

export function applyServerSettingsWirePatch(
  current: ServerSettings,
  patch: ServerSettingsWirePatch,
): ServerSettings {
  const nextSparse: Record<string, unknown> = { ...encodeSparseServerSettings(current) };
  if (patch.reset !== undefined) {
    for (const key of patch.reset) {
      delete nextSparse[key];
    }
  }
  for (const [key, value] of Object.entries(patch.set)) {
    nextSparse[key] = value;
  }
  return decodeSparseServerSettings(nextSparse);
}

// `toCodecJson` turns `Schema.Unknown` into a recursive JSON check of the whole tree.
const ParsedJsonSettings = Schema.declare((_: unknown): _ is unknown => true, {
  toCodecJson: () => undefined,
});

const ServerSettingsWireSchema = ServerSettings.mapFields((fields) => ({
  ...fields,
  sparseWire: Schema.optionalKey(Schema.Literal(true)),
}));
const ServerSettingsWireJsonCodec = Schema.toCodecJson(ServerSettingsWireSchema);
type EncodedServerSettingsWire = typeof ServerSettingsWireJsonCodec.Encoded;

/** Opt-in sparse wire envelope for `server.updateSettings`; decodes transparently to `ServerSettings`. */
export const ServerSettingsUpdateResult = ParsedJsonSettings.pipe(
  Schema.decodeTo(ServerSettingsWireJsonCodec, {
    decode: SchemaGetter.transform((raw: unknown): EncodedServerSettingsWire => {
      if (
        isPlainJsonRecord(raw) &&
        raw._tag === "SparseServerSettings" &&
        isPlainJsonRecord(raw.settings)
      ) {
        return raw.settings as EncodedServerSettingsWire;
      }
      return raw as EncodedServerSettingsWire;
    }),
    encode: SchemaGetter.transform((encoded: EncodedServerSettingsWire): unknown => {
      if (isPlainJsonRecord(encoded) && encoded.sparseWire === true) {
        const { sparseWire: _sparseWire, ...rest } = encoded;
        return {
          _tag: "SparseServerSettings" as const,
          settings: stripDefaultEncodedServerSettings(rest),
        };
      }
      return encoded;
    }),
  }),
);

export const providerInstanceConfigEnabledFlag = (config: unknown): boolean | undefined => {
  if (config === null || typeof config !== "object" || Array.isArray(config)) {
    return undefined;
  }
  const enabled = (config as { readonly enabled?: unknown }).enabled;
  return typeof enabled === "boolean" ? enabled : undefined;
};

const DEFAULT_DISABLED_PROVIDER_DRIVERS: ReadonlySet<ProviderDriverKind> = new Set(
  ["cursor", "githubCopilot", "fx", "kiro", "muse", "pi", "opencode", "antigravity"].map((driver) =>
    ProviderDriverKind.make(driver),
  ),
);

const DEFAULT_ENABLED_DEFAULT_INSTANCES: ReadonlySet<ProviderInstanceId> = new Set(
  ["codex", "claudeAgent"].map((instanceId) => ProviderInstanceId.make(instanceId)),
);

const isUnconfiguredDefaultInstanceEnabled = (instanceId: ProviderInstanceId): boolean =>
  DEFAULT_ENABLED_DEFAULT_INSTANCES.has(instanceId);

const defaultEnabledForDriver = (driver: ProviderDriverKind): boolean =>
  !DEFAULT_DISABLED_PROVIDER_DRIVERS.has(driver);

export const resolveProviderInstanceEnabled = (
  instance: Pick<ProviderInstanceConfig, "driver" | "enabled" | "config">,
): boolean => {
  if (instance.driver === "grok") return false;
  const configEnabled = providerInstanceConfigEnabledFlag(instance.config);
  if (instance.enabled === false || configEnabled === false) {
    return false;
  }
  return instance.enabled ?? configEnabled ?? defaultEnabledForDriver(instance.driver);
};

export const resolveProjectProviderInstanceEnabled = (
  settings: Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides">,
  projectId: ProjectId | null,
  instanceId: ProviderInstanceId,
): boolean => {
  const instanceConfig = Object.hasOwn(settings.providerInstances, instanceId)
    ? settings.providerInstances[instanceId]
    : undefined;
  // The built-in Grok CLI instance is retired too, and a project could turn it on without saving it.
  if ((instanceConfig?.driver ?? instanceId) === "grok") return false;
  const override =
    projectId === null
      ? undefined
      : settings.projectSettingsOverrides[projectId]?.providerInstances?.[instanceId]?.enabled;
  if (override !== undefined) return override;
  return instanceConfig !== undefined
    ? resolveProviderInstanceEnabled(instanceConfig)
    : isUnconfiguredDefaultInstanceEnabled(instanceId);
};

/** The saved switch of a retired Grok CLI instance, which was off until someone turned it on. */
export const legacyGrokInstanceEnabled = (
  instance: Pick<ProviderInstanceConfig, "enabled" | "config"> | undefined,
): boolean => {
  const configEnabled = providerInstanceConfigEnabledFlag(instance?.config);
  return (
    instance?.enabled !== false &&
    configEnabled !== false &&
    (instance?.enabled === true || configEnabled === true)
  );
};

/** An older server still ships the Grok CLI driver; a newer one reports it as unavailable. */
export const serverRunsLegacyGrok = (
  driver: string,
  provider: Pick<ReportedProvider, "availability"> | undefined,
): boolean =>
  driver === "grok" && provider !== undefined && provider.availability !== "unavailable";

/**
 * A provider snapshot the connected server is actually running.
 * `availability` is absent on snapshots from before that field existed.
 */
export interface ReportedProvider {
  readonly instanceId: ProviderInstanceId;
  readonly driver: string;
  readonly enabled: boolean;
  readonly installed: boolean;
  readonly availability?: "available" | "unavailable" | undefined;
  readonly auth: { readonly status: string };
}

/**
 * This client retires the legacy Grok driver. An older server can still have it
 * signed in and ready. That snapshot outranks the retirement.
 */
const reportedLegacyGrokStillRuns = (provider: ReportedProvider): boolean =>
  serverRunsLegacyGrok(provider.driver, provider) &&
  provider.enabled &&
  provider.installed &&
  // Older Grok drivers report "unknown" when the CLI authenticates through its own config.
  provider.auth.status !== "unauthenticated";

/** Settings enablement, except a live legacy Grok snapshot stays selectable. */
export const resolveReportedProviderEnabled = (
  settings: Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides">,
  projectId: ProjectId | null,
  provider: ReportedProvider,
): boolean => {
  if (!reportedLegacyGrokStillRuns(provider)) {
    return resolveProjectProviderInstanceEnabled(settings, projectId, provider.instanceId);
  }
  const override =
    projectId === null
      ? undefined
      : settings.projectSettingsOverrides[projectId]?.providerInstances?.[provider.instanceId]
          ?.enabled;
  if (override !== undefined) return override;
  // The snapshot can be on for one project only, so the device's own switch decides elsewhere.
  return legacyGrokInstanceEnabled(
    Object.hasOwn(settings.providerInstances, provider.instanceId)
      ? settings.providerInstances[provider.instanceId]
      : undefined,
  );
};

const decodeClaudeSettings = Schema.decodeUnknownOption(ClaudeSettings);
export const resolveIdleCompaction = (
  settings: Pick<ServerSettings, "providerInstances" | "idleCompaction">,
  instanceId: ProviderInstanceId,
): IdleCompactionMode => {
  const instance = Object.hasOwn(settings.providerInstances, instanceId)
    ? settings.providerInstances[instanceId]
    : undefined;
  const override = decodeClaudeSettings(instance?.config ?? {}).pipe(
    Option.map((config) => config.idleCompaction),
    Option.getOrElse(() => "default" as const),
  );
  return override === "default" ? settings.idleCompaction : override;
};

export const ServerSettingsOperation = Schema.Literals([
  "normalize",
  "check-exists",
  "create-provider-instance",
  "read-file",
  "read-project-settings",
  "read-secret",
  "remove-secret",
  "remove-stale-secret",
  "write-secret",
  "write-secret-provider",
  "write-file",
  "prepare-directory",
  "write-managed-setting",
  "use-disallowed-provider",
]);
export type ServerSettingsOperation = typeof ServerSettingsOperation.Type;

/** Why a provider the administrator's policy leaves out cannot be used. */
export const disallowedProviderMessage = (organization: string | undefined, label: string) =>
  `${organization === undefined ? "Your organization" : `${organization}'s`} policy does not allow the ${label} provider.`;

export class ServerSettingsError extends Schema.TaggedError<ServerSettingsError>()(
  "ServerSettingsError",
  {
    settingsPath: Schema.String,
    operation: ServerSettingsOperation,
    providerInstanceId: Schema.optional(Schema.String),
    environmentVariable: Schema.optional(Schema.String),
    /** For `write-managed-setting`: the locked dot path and who manages it. */
    managedSetting: Schema.optional(Schema.String),
    managedBy: Schema.optional(Schema.String),
    /** For `use-disallowed-provider`: the provider's name as users know it. */
    providerLabel: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    if (this.operation === "write-managed-setting") {
      return `${this.managedSetting ?? "This setting"} is managed by ${this.managedBy ?? "your organization"} and cannot be changed.`;
    }
    if (this.operation === "use-disallowed-provider") {
      return disallowedProviderMessage(
        this.managedBy,
        this.providerLabel ?? this.providerInstanceId ?? "this",
      );
    }
    const provider =
      this.providerInstanceId === undefined ? "" : ` for provider ${this.providerInstanceId}`;
    const variable =
      this.environmentVariable === undefined
        ? ""
        : ` and environment variable ${this.environmentVariable}`;
    return `Server settings ${this.operation} failed${provider}${variable} at ${this.settingsPath}.`;
  }
}

export type UnifiedSettings = ServerSettings & ClientSettings;
export const DEFAULT_UNIFIED_SETTINGS: UnifiedSettings = {
  ...DEFAULT_SERVER_SETTINGS,
  ...DEFAULT_CLIENT_SETTINGS,
};

const ModelSelectionPatch = Schema.Struct({
  instanceId: Schema.optionalKey(ProviderInstanceId),
  model: Schema.optionalKey(TrimmedNonEmptyString),
  options: Schema.optionalKey(ProviderOptionSelections),
});

export const ServerSettingsPatch = Schema.Struct({
  threadSearchSort: Schema.optionalKey(ThreadSearchSort),
  idleCompaction: Schema.optionalKey(IdleCompactionMode),
  publicRelayEnabled: Schema.optionalKey(Schema.Boolean),
  irohLookupUrl: Schema.optionalKey(IrohLookupUrlSetting),
  irohRelayUrls: Schema.optionalKey(
    Schema.Array(IrohRelayUrl).check(Schema.isMaxLength(MAX_IROH_RELAY_URLS)),
  ),
  rememberCodexMcpToolApproval: Schema.optionalKey(CodexMcpToolApproval),
  revokeCodexMcpToolApprovals: Schema.optionalKey(Schema.Array(CodexMcpToolApproval)),
  setModelFavorites: Schema.optionalKey(
    Schema.Array(Schema.Struct({ ...ModelFavorite.fields, favorite: Schema.Boolean })),
  ),
  setModelsHidden: Schema.optionalKey(
    Schema.Array(Schema.Struct({ ...ModelFavorite.fields, hidden: Schema.Boolean })),
  ),
  setProviderModelOrder: Schema.optionalKey(
    Schema.Struct({ provider: ProviderInstanceId, modelOrder: Schema.Array(TrimmedString) }),
  ),
  favorites: Schema.optionalKey(ModelFavorites),
  providerModelPreferences: Schema.optionalKey(ProviderModelPreferences),
  worktreeCleanup: Schema.optionalKey(
    Schema.NullOr(
      Schema.Union([
        Schema.Struct({ mode: Schema.Literal("off") }),
        Schema.Struct({
          mode: Schema.Literal("custom"),
          rules: Schema.Struct({
            worktreeKeepWhen: Schema.optionalKey(WorktreeKeepWhen),
            worktreeAfterDays: Schema.optionalKey(StorageRetentionDays),
            worktreeDoneAfterDays: Schema.optionalKey(DoneWorktreeRetentionDays),
            worktreeOnMerge: Schema.optionalKey(Schema.Boolean),
            worktreeOnDelete: Schema.optionalKey(Schema.Boolean),
            worktreeUnchanged: Schema.optionalKey(Schema.Boolean),
          }),
        }),
      ]),
    ),
  ),
  storageCleanup: Schema.optionalKey(
    Schema.Struct({
      worktreeKeepWhen: Schema.optionalKey(WorktreeKeepWhen),
      worktreeAfterDays: Schema.optionalKey(StorageRetentionDays),
      worktreeDoneAfterDays: Schema.optionalKey(DoneWorktreeRetentionDays),
      worktreeOnMerge: Schema.optionalKey(Schema.Boolean),
      worktreeOnDelete: Schema.optionalKey(Schema.Boolean),
      worktreeUnchanged: Schema.optionalKey(Schema.Boolean),
      browserArtifactsAfterDays: Schema.optionalKey(StorageRetentionDays),
      logsAfterDays: Schema.optionalKey(StorageRetentionDays),
    }),
  ),
  worktreesDirectory: Schema.optionalKey(TrimmedString),
  fastWorktreeCheckout: Schema.optionalKey(Schema.Boolean),
  deleteOldToolCalls: Schema.optionalKey(Schema.Boolean),
  responseStreamingMode: Schema.optionalKey(ResponseStreamingMode),
  enableProviderUpdateChecks: Schema.optionalKey(Schema.Boolean),
  autoUpdateProviders: Schema.optionalKey(Schema.Boolean),
  continueThreadsAfterServerUpdate: Schema.optionalKey(Schema.Boolean),
  keepAwakeWhileAgentsWork: Schema.optionalKey(Schema.Boolean),
  holdPhoneAlertsAtComputer: Schema.optionalKey(Schema.Boolean),
  enableAgentBrowserAccess: Schema.optionalKey(Schema.Boolean),
  enablePreviewTunnel: Schema.optionalKey(Schema.Boolean),
  cloudSpeechCredentials: Schema.optionalKey(
    Schema.Struct({
      openai: Schema.optionalKey(SettingsSecretValue),
      xai: Schema.optionalKey(SettingsSecretValue),
      openrouter: Schema.optionalKey(SettingsSecretValue),
      elevenlabs: Schema.optionalKey(SettingsSecretValue),
    }),
  ),
  speechModelId: Schema.optionalKey(Schema.String),
  speechAcceleration: Schema.optionalKey(SpeechAcceleration),
  speechModelUnloadTimeout: Schema.optionalKey(SpeechModelUnloadTimeout),
  speechProjectCustomWords: Schema.optionalKey(SpeechCustomWords),
  speechPostProcessingModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  defaultAutoPull: Schema.optionalKey(Schema.Boolean),
  defaultProjectScripts: Schema.optionalKey(Schema.Array(ProjectScript)),
  defaultModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  defaultRuntimeMode: Schema.optionalKey(RuntimeMode),
  fallbackModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  /**
   * Each entry replaces the project's whole override set and `null` removes it, except keys
   * added after clients already resent whole entries: omitting one keeps the stored value, so
   * older clients cannot wipe it. Clear provider overrides with `providerInstances: {}` and
   * other keys via `projectSettingsOverrideRemovals`.
   */
  projectSettingsOverrides: Schema.optionalKey(
    Schema.Record(
      ProjectId,
      Schema.NullOr(
        keepUnknownOverrideKeys(
          Schema.Struct({
            ...ProjectSettingsOverridesPatchEntry.fields,
            sourceControlWritingStyle: Schema.optionalKey(SourceControlWritingStyleSettings),
          }),
        ),
      ),
    ),
  ),
  projectSettingsOverrideRemovals: Schema.optionalKey(
    Schema.Record(ProjectId, Schema.Array(Schema.Literals(PROJECT_SCOPED_SERVER_SETTING_KEYS))),
  ),
  enableAgentDeviceAccess: Schema.optionalKey(Schema.Boolean),
  enableDeviceSupport: Schema.optionalKey(Schema.Boolean),
  deviceOnboardingCompleted: Schema.optionalKey(Schema.Boolean),
  deviceHosts: Schema.optionalKey(SshDeviceHostConfigs),
  easDeviceHosts: Schema.optionalKey(EasDeviceHostConfigs),
  simlockDeviceHosts: Schema.optionalKey(SimlockDeviceHostConfigs),
  sidebarAutoMarkDoneAfterDays: Schema.optionalKey(Schema.NullOr(SidebarAutoMarkDoneAfterDays)),
  sidebarAutoMarkDoneKeepPullRequests: Schema.optionalKey(Schema.Boolean),
  sidebarAutoMarkDoneOnMerge: Schema.optionalKey(Schema.Boolean),
  autoResumeLimitedThreads: Schema.optionalKey(Schema.Boolean),
  snoozeLimitedThreads: Schema.optionalKey(Schema.Boolean),
  snoozePresets: Schema.optionalKey(SnoozePresetSettings),
  hiddenThreadTags: Schema.optionalKey(Schema.Array(Schema.String)),
  hideTaggedThreads: Schema.optionalKey(Schema.Boolean),
  workflowsEnabled: Schema.optionalKey(Schema.Boolean),
  workflowSkippedRunsKept: Schema.optionalKey(WorkflowSkippedRunsKept),
  guestSharingEnabled: Schema.optionalKey(Schema.Boolean),
  backgroundActivity: Schema.optionalKey(
    Schema.Struct({
      schemaVersion: Schema.optionalKey(Schema.Literal(1)),
      profile: Schema.optionalKey(BackgroundActivityProfileSelection),
      baseProfile: Schema.optionalKey(BackgroundActivityProfile),
      overrides: Schema.optionalKey(BackgroundActivityOverrides),
    }),
  ),
  automaticGitFetchInterval: Schema.optionalKey(Schema.DurationFromMillis),
  providerHealthRefreshInterval: Schema.optionalKey(Schema.DurationFromMillis),
  backgroundActivityProfile: Schema.optionalKey(BackgroundActivityProfile),
  defaultTheme: Schema.optionalKey(DefaultThemePreference),
  defaultThemeSetAt: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
  defaultAppearance: Schema.optionalKey(DefaultAppearancePreference),
  defaultAppearanceSetAt: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
  defaultSidebarRowLayout: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Array(Schema.String)),
  ),
  defaultSidebarRowLayoutSetAt: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
  environmentIcon: Schema.optionalKey(Schema.NullOr(EnvironmentMachineKind)),
  environmentName: Schema.optionalKey(EnvironmentName),
  defaultThreadEnvMode: Schema.optionalKey(Schema.NullOr(ThreadEnvMode)),
  newWorktreesStartFromOrigin: Schema.optionalKey(Schema.Boolean),
  worktreeSubmodules: Schema.optionalKey(Schema.NullOr(WorktreeSubmodules)),
  addProjectBaseDirectory: Schema.optionalKey(TrimmedString),
  ghqCloneLayout: Schema.optionalKey(Schema.Boolean),
  textGenerationModelSelection: Schema.optionalKey(ModelSelectionPatch),
  backgroundCompactionEnabled: Schema.optionalKey(Schema.Boolean),
  promptSuggestionsEnabled: Schema.optionalKey(Schema.Boolean),
  nextPromptSuggestionsEnabled: Schema.optionalKey(Schema.Boolean),
  setMcpServerEager: Schema.optionalKey(
    Schema.Struct({ name: Schema.String, eager: Schema.Boolean }),
  ),
  setAgentMcpServerOff: Schema.optionalKey(
    Schema.Struct({ name: Schema.String, off: Schema.Boolean }),
  ),
  dismissMcpSignIn: Schema.optionalKey(Schema.String),
  restoreMcpSignIn: Schema.optionalKey(Schema.String),
  threadTitleInstructions: Schema.optionalKey(TrimmedString),
  branchNamingMode: Schema.optionalKey(BranchNamingMode),
  branchNamePrefix: Schema.optionalKey(TrimmedString),
  branchNamePrefixFromRepository: Schema.optionalKey(Schema.Boolean),
  branchNameInstructions: Schema.optionalKey(TrimmedString),
  removeAgentCreditsOnMerge: Schema.optionalKey(Schema.Boolean),
  sourceControlWritingStyle: Schema.optionalKey(
    Schema.Struct({
      mode: Schema.optionalKey(SourceControlWritingStyleMode),
      customInstructions: Schema.optionalKey(TrimmedString),
      followChangeRequestTemplates: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  sourceControlWriterModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  reviewGuidesEnabled: Schema.optionalKey(Schema.Boolean),
  linkedEnvironmentsEnabled: Schema.optionalKey(Schema.Boolean),
  threadGroupsEnabled: Schema.optionalKey(Schema.Boolean),
  captainsEnabled: Schema.optionalKey(Schema.Boolean),
  threadLinksOpenApp: Schema.optionalKey(Schema.Boolean),
  reviewGuideModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  reviewGuideInstructions: Schema.optionalKey(TrimmedString),
  pullRequestMergeMethod: Schema.optionalKey(Schema.NullOr(PullRequestMergeMethod)),
  observability: Schema.optionalKey(
    Schema.Struct({
      otlpTracesUrl: Schema.optionalKey(TrimmedString),
      otlpMetricsUrl: Schema.optionalKey(TrimmedString),
      otlpLogsUrl: Schema.optionalKey(TrimmedString),
    }),
  ),
  /**
   * Merges per host: a patched field replaces the saved one, and redaction markers keep saved
   * secrets while empty ones remove them. A non-empty token map keeps the saved tokens of hosts
   * it omits; an empty map clears them all.
   */
  sourceControlHosts: Schema.optionalKey(Schema.Record(Schema.String, SourceControlHostSettings)),
  usageLimitSources: Schema.optionalKey(
    Schema.Record(UsageLimitSourceId, Schema.NullOr(UsageLimitSourceConfig)),
  ),
  updateGitHubHostAccount: Schema.optionalKey(
    Schema.Struct({
      host: TrimmedNonEmptyString,
      enabled: Schema.optionalKey(Schema.Boolean),
      account: Schema.optionalKey(Schema.NullOr(TrimmedNonEmptyString)),
      rule: Schema.optionalKey(
        Schema.Struct({
          kind: Schema.Literals(["owner", "repository"]),
          name: TrimmedNonEmptyString,
          account: Schema.NullOr(TrimmedNonEmptyString),
        }),
      ),
    }),
  ),
  // Whole-map replacement for the new instance config. Patching individual
  // entries is intentionally out of scope: the map is small, and partial
  // patches risk leaving driver-specific config in a half-merged state.
  providerInstances: Schema.optionalKey(Schema.Record(ProviderInstanceId, ProviderInstanceConfig)),
  secretProviders: Schema.optionalKey(
    Schema.Record(SecretProviderId, Schema.NullOr(SecretProviderConfigWrite)),
  ),

  usageHistoryRetentionDays: Schema.optionalKey(UsageHistoryRetentionDays),

  usagePriceOverrides: Schema.optionalKey(
    Schema.Record(TrimmedNonEmptyString, Schema.NullOr(UsageModelPriceOverride)),
  ),

  usageModelAliases: Schema.optionalKey(
    Schema.Record(TrimmedNonEmptyString, Schema.NullOr(TrimmedNonEmptyString)),
  ),
  mcpServers: Schema.optionalKey(Schema.Record(McpServerName, Schema.NullOr(McpServerConfig))),
  /** Remove just this server under the settings write lock, preserving concurrent project edits. */
  removeProjectMcpServer: Schema.optionalKey(
    Schema.Struct({ projectId: ProjectId, name: McpServerName }),
  ),
  /** Save just this server, as above. */
  setProjectMcpServer: Schema.optionalKey(
    Schema.Struct({ projectId: ProjectId, name: McpServerName, server: McpServerProjectOverride }),
  ),
  disabledSkills: Schema.optionalKey(DisabledSkills),
});
export type ServerSettingsPatch = typeof ServerSettingsPatch.Type;

/** Clients choose approvals through the request that offered them. Theme tools validate their defaults. */
export const ClientServerSettingsPatch = ServerSettingsPatch.mapFields(
  Struct.omit([
    "rememberCodexMcpToolApproval",
    "defaultTheme",
    "defaultThemeSetAt",
    "defaultAppearance",
    "defaultAppearanceSetAt",
    "defaultSidebarRowLayout",
    "defaultSidebarRowLayoutSetAt",
  ]),
);

const sameProjectScripts = Schema.toEquivalence(Schema.Array(ProjectScript));

export type SavedProjectScripts = Pick<
  ServerSettings,
  "defaultProjectScripts" | "projectSettingsOverrides"
>;

/**
 * Either way counts: turning one setup script off lets the next one run. An entry that omits the
 * list keeps the stored one, as a client built before it would send.
 */
function changesDisabledFileScripts(
  overrides: NonNullable<ServerSettingsPatch["projectSettingsOverrides"]>,
  saved: SavedProjectScripts,
  projectId: ProjectId,
): boolean {
  if (!(projectId in overrides)) return false;
  const current = saved.projectSettingsOverrides[projectId]?.disabledFileScripts ?? [];
  const entry = overrides[projectId];
  const next = entry === null ? [] : (entry?.disabledFileScripts ?? current);
  return next.length !== current.length || next.some((name) => !current.includes(name));
}

/**
 * The host runs saved project scripts, some without anyone asking: on worktree creation and on
 * done. Clients resend a project's whole override entry, so scripts equal to `saved` change
 * nothing, while dropping a project's override brings the environment's scripts back for it and
 * turning a `supaterm.json` script on or off changes which one the host runs.
 */
export function changesProjectScripts(
  patch: ServerSettingsPatch,
  saved: SavedProjectScripts | undefined,
): boolean {
  const differs = (
    next: ReadonlyArray<ProjectScript> | undefined,
    current: ReadonlyArray<ProjectScript> | undefined,
  ) =>
    next === undefined || current === undefined
      ? next !== current
      : !sameProjectScripts(next, current);
  const overrides = patch.projectSettingsOverrides ?? {};
  if (saved === undefined) {
    return (
      patch.defaultProjectScripts !== undefined ||
      Object.values(overrides).some(
        (entry) =>
          entry?.defaultProjectScripts !== undefined || entry?.disabledFileScripts !== undefined,
      )
    );
  }
  const removals = patch.projectSettingsOverrideRemovals ?? {};
  return (
    (patch.defaultProjectScripts !== undefined &&
      differs(patch.defaultProjectScripts, saved.defaultProjectScripts)) ||
    [...new Set([...Object.keys(overrides), ...Object.keys(removals)])].some((key) => {
      const projectId = key as ProjectId;
      const current = saved.projectSettingsOverrides[projectId]?.defaultProjectScripts;
      const next = removals[projectId]?.includes("defaultProjectScripts")
        ? undefined
        : projectId in overrides
          ? overrides[projectId]?.defaultProjectScripts
          : current;
      return differs(next, current) || changesDisabledFileScripts(overrides, saved, projectId);
    })
  );
}

export function requiredScopesForServerSettingsPatch(
  patch: ServerSettingsPatch,
  saved?: SavedProjectScripts,
): ReadonlyArray<AuthEnvironmentScope> {
  // A project's provider switches turn instances on and off like the machine-level ones.
  let changesProviders =
    patch.removeProjectMcpServer !== undefined ||
    patch.setProjectMcpServer !== undefined ||
    Object.values(patch.projectSettingsOverrides ?? {}).some(
      (entry) => entry === null || entry?.providerInstances !== undefined,
    );
  let changesSettings = false;
  let changesAccess = false;
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (key === "enablePreviewTunnel") {
      changesAccess = true;
    } else if (
      key === "providerInstances" ||
      key === "usageLimitSources" ||
      key === "secretProviders" ||
      key === "autoUpdateProviders" ||
      key === "mcpServers"
    ) {
      changesProviders = true;
    } else {
      changesSettings = true;
    }
  }
  // A reference can name any secret the store holds; choosing where one goes is provider authority.
  if (containsSecretReference(patch)) changesProviders = true;
  // Removing a secret provider also clears the settings fields that read from it.
  if (Object.values(patch.secretProviders ?? {}).some((entry) => entry === null)) {
    changesSettings = true;
  }
  if (
    Object.values(patch.projectSettingsOverrides ?? {}).some((entry) =>
      Object.values(entry?.mcpServers ?? {}).some((server) => server.transport !== undefined),
    )
  ) {
    changesProviders = true;
  }
  return [
    ...(changesSettings || (!changesProviders && !changesAccess) ? [AuthSettingsWriteScope] : []),
    ...(changesProviders ? [AuthProvidersManageScope] : []),
    ...(changesAccess ? [AuthAccessWriteScope] : []),
    // Saving a script is choosing a command for the host to run, wherever the patch carries it.
    ...(changesProjectScripts(patch, saved) ? [AuthOrchestrationOperateScope] : []),
  ];
}

/**
 * Project scripts run on the host when a worktree is created or a thread
 * is marked done, so a project mutation that carries them needs the same grant as
 * saving project scripts through settings, on top of `orchestration:operate`.
 */
export function requiredScopesForProjectMutation(
  mutation: ProjectMutation,
): ReadonlyArray<AuthEnvironmentScope> {
  if (mutation.type === "project.delete" || mutation.scripts === undefined) {
    return [AuthOrchestrationOperateScope];
  }
  return [
    ...new Set([
      AuthOrchestrationOperateScope,
      ...requiredScopesForServerSettingsPatch({ defaultProjectScripts: mutation.scripts }),
    ]),
  ];
}

export type ClientSettingsPatch = Partial<ClientSettings>;
