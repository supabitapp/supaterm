import { CodexCliNoticeDismissals } from "@supaterm/client-runtime/codex-cli-switch";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import { SavedViewIdentity } from "@supaterm/client-runtime/saved-views";
import { readSearchQueryHistory } from "@supaterm/client-runtime/search-query-history";
import { ReviewPromptHistory } from "@supaterm/client-runtime/app-store";
import {
  HostPressureDismissal,
  type HostPressureDismissals,
} from "@supaterm/client-runtime/host-pressure-dismissals";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import { ScopedProjectRef } from "@supaterm/contracts/environment";
import { IssueInvolvement, IssueListSort, IssueListState } from "@supaterm/contracts/issue";
import {
  PullRequestInvolvement,
  PullRequestListFilters,
  PullRequestListState,
  PullRequestMergeMethod,
} from "@supaterm/contracts/pullRequest";
import {
  ThreadSearchSort,
  SidebarThreadGrouping,
  SidebarThreadRows,
  type SidebarProjectGroupingMode,
  type DiffColorScheme,
} from "@supaterm/contracts/settings";
import { ToolCallVisibility } from "@supaterm/contracts/settings";
import type { AndroidNavigationStyle } from "../lib/androidNavigationStyle";
import type { MobileFontId, MobileMonoFontId } from "../lib/fontFamilies";
import type { ComposerEnterBehavior } from "../lib/composerEnterBehavior";
import { LogSettings } from "../lib/diagnosticLog";
import type { FollowUpBehavior } from "../lib/followUpBehavior";
import type { ReviewDefaultSection } from "../features/review/reviewModel";
import { ThreadSwipePreferences } from "../lib/threadSwipePreferences";
import {
  isMicrophoneKind,
  type MicrophoneEntry,
  migrateMicrophoneOrder,
  rankBuiltInAboveBluetooth,
} from "@supaterm/client-runtime/microphone-priority";
import type { ThemeDefinition } from "@supaterm/shared/themePalettes";
import {
  isMobileThemeId,
  readSavedMobileThemes,
  type MobileThemeId,
  type MobileThemeMode,
} from "../lib/mobileTheme";
import * as MobileDatabase from "./mobile-database";
import * as MobileSecureStorage from "./mobile-secure-storage";
import { MobileStorageDecodeError, MobileStorageEncodeError } from "./mobile-storage";

const PREFERENCES_KEY = "supaterm.preferences";
const PREFERENCES_FALLBACK_KEY = "supaterm.preferences.fallback";
const encodeJson = Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

export const PullRequestListControls = Schema.Struct({
  state: PullRequestListState,
  involvement: PullRequestInvolvement,
  filters: PullRequestListFilters,
  projectId: Schema.optional(Schema.String),
  projectEnvironmentId: Schema.optional(Schema.String),
  sort: Schema.Literals(["updated", "created", "oldest"]),
});
export type PullRequestListControls = typeof PullRequestListControls.Type;

export const PullRequestSavedView = Schema.Struct({
  ...SavedViewIdentity.fields,
  environmentId: Schema.NullOr(Schema.String),
  controls: PullRequestListControls,
  query: Schema.String,
});
export type PullRequestSavedView = typeof PullRequestSavedView.Type;
const isPullRequestSavedView = Schema.is(PullRequestSavedView);

export const IssueSavedView = Schema.Struct({
  ...SavedViewIdentity.fields,
  query: Schema.String,
  state: IssueListState,
  involvement: IssueInvolvement,
  sort: IssueListSort,
  labels: Schema.Array(Schema.String),
  assignee: Schema.NullOr(
    Schema.Struct({ login: Schema.String, name: Schema.NullOr(Schema.String) }),
  ),
  projectId: Schema.optional(ProjectId),
  projectEnvironmentId: Schema.optional(EnvironmentId),
});
export type IssueSavedView = typeof IssueSavedView.Type;
const isIssueSavedView = Schema.is(IssueSavedView);

const isIssueProjectFilter = Schema.is(Schema.NullOr(ScopedProjectRef));
const isThreadSwipePreferences = Schema.is(ThreadSwipePreferences);
const isCodexCliNoticeDismissals = Schema.is(CodexCliNoticeDismissals);
const isHostPressureDismissal = Schema.is(HostPressureDismissal);
const isReviewPromptHistory = Schema.is(ReviewPromptHistory);

const DictationAudioMode = Schema.Literals(["mixWithOthers", "duckOthers", "doNotMix"]);
export type DictationAudioMode = typeof DictationAudioMode.Type;
export const isDictationAudioMode = Schema.is(DictationAudioMode);
export const DEFAULT_DICTATION_AUDIO_MODE = "doNotMix";

const ThreadListFilters = Schema.Struct({
  environmentId: Schema.NullOr(EnvironmentId),
  projectKey: Schema.NullOr(Schema.String),
});
export type ThreadListFilters = typeof ThreadListFilters.Type;

const PullRequestListPreferences = Schema.Struct({
  environmentId: Schema.NullOr(Schema.String),
  controls: Schema.Record(Schema.String, PullRequestListControls),
});
export type PullRequestListPreferences = typeof PullRequestListPreferences.Type;

/**
 * The page each workspace tab last showed, reopened when the tab returns with columns. `key` is
 * that page's route key: reopening under the same key reuses the screen a tab kept mounted.
 */
const WorkspaceSelections = Schema.Struct({
  threads: Schema.optional(
    Schema.Struct({
      environmentId: Schema.String,
      threadId: Schema.String,
      key: Schema.optional(Schema.String),
    }),
  ),
  pullRequests: Schema.optional(
    Schema.Struct({
      environmentId: Schema.String,
      projectId: Schema.String,
      repository: Schema.String,
      number: Schema.Number,
      host: Schema.optional(Schema.String),
      key: Schema.optional(Schema.String),
    }),
  ),
  issues: Schema.optional(
    Schema.Struct({
      environmentId: Schema.String,
      projectId: Schema.String,
      tracker: Schema.String,
      host: Schema.optional(Schema.String),
      scope: Schema.String,
      issueKey: Schema.String,
      key: Schema.optional(Schema.String),
    }),
  ),
  settings: Schema.optional(Schema.String),
  settingsKey: Schema.optional(Schema.String),
  /** A draft the threads tab showed after its last chat; only meaningful in its session. */
  threadsDraft: Schema.optional(Schema.Struct({ key: Schema.String, params: Schema.Unknown })),
});
export type WorkspaceSelections = typeof WorkspaceSelections.Type;

const isThreadSearchSort = Schema.is(ThreadSearchSort);
const isThreadGrouping = Schema.is(SidebarThreadGrouping);
const isThreadRows = Schema.is(SidebarThreadRows);
const PullRequestActivityVisibility = Schema.Struct({
  bots: Schema.Boolean,
  resolved: Schema.Boolean,
});
export type PullRequestActivityVisibility = typeof PullRequestActivityVisibility.Type;

const isThreadListFilters = Schema.is(ThreadListFilters);
const isPullRequestActivityVisibility = Schema.is(PullRequestActivityVisibility);
const isWorkspaceSelections = Schema.is(WorkspaceSelections);
const isPullRequestListPreferences = Schema.is(PullRequestListPreferences);

export interface Preferences {
  readonly navigationTabOrder?: readonly string[];
  readonly hiddenNavigationTabs?: readonly string[];
  /** Whether pull requests or issues last held the tab bar slot they share. */
  readonly sharedSlotTab?: "pullRequests" | "issues";
  readonly pullRequestHideTestFiles?: boolean;
  readonly pullRequestHideViewedFiles?: boolean;
  /** Which hidden-by-default PR activity is shown: bot comments and resolved or dismissed ones. */
  readonly pullRequestActivityVisibility?: PullRequestActivityVisibility;
  readonly pullRequestNewestFirst?: boolean;
  readonly pullRequestMergeMethod?: PullRequestMergeMethod;
  readonly lightThemeId?: MobileThemeId;
  readonly darkThemeId?: MobileThemeId;
  readonly customThemes?: ReadonlyArray<ThemeDefinition>;
  readonly diagnosticLogging?: LogSettings;
  readonly themeMode?: MobileThemeMode;
  readonly androidNavigationStyle?: AndroidNavigationStyle;
  /** The iPhone model that last ran the app without a hinge; see `createHingeMemory`. */
  readonly hingelessDeviceModel?: string | null;
  readonly baseFontSize?: number;
  readonly fontId?: MobileFontId;
  readonly monoFontId?: MobileMonoFontId;
  readonly terminalFontSize?: number | null;
  readonly codeFontSize?: number | null;
  readonly codeWordBreak?: boolean;
  readonly diffIgnoreWhitespace?: boolean;
  readonly diffFilesCollapsed?: boolean;
  readonly diffColorScheme?: DiffColorScheme;
  readonly threadSearchSort?: ThreadSearchSort;
  readonly usageLimitsShowUsed?: boolean;
  readonly usageLimitsShowOtherModels?: boolean;
  readonly mathRenderingEnabled?: boolean;
  readonly collapsedProjectGroups?: readonly string[];
  /** The store release whose update notice was swiped away. */
  readonly dismissedStoreUpdate?: string;
  readonly dismissedMacServices?: readonly EnvironmentId[];
  readonly reviewPrompt?: ReviewPromptHistory;
  readonly hostPressureDismissals?: HostPressureDismissals;
  readonly codexCliNoticeDismissals?: CodexCliNoticeDismissals;
  /** Hardware-keyboard Return behavior in the composer. */
  readonly composerEnterBehavior?: ComposerEnterBehavior;
  readonly showSkillsInSlashMenu?: boolean;
  readonly followUpBehavior?: FollowUpBehavior;
  readonly reviewDefaultSection?: ReviewDefaultSection;
  /** Unset means off: haptic ticks stay silent until opted in. */
  readonly streamingHapticsEnabled?: boolean;
  readonly resizeImageAttachments?: boolean;
  /** The client `language` setting: a locale code or "system". Unset means English. */
  readonly language?: string;
  readonly microphonePriority?: ReadonlyArray<MicrophoneEntry>;
  readonly dictationEnabled?: boolean;
  readonly dictationAudioMode?: DictationAudioMode;
  readonly toolCallVisibility?: ToolCallVisibility;
  /** Unset means off; on, a thread opens at its last user message instead of its end. */
  readonly openThreadsAtLastUserMessage?: boolean;
  readonly threadSwipes?: ThreadSwipePreferences;
  /** Unset until chosen. Compact rows are fixed; `threadRowLayout` arranges Detailed ones. */
  readonly threadRows?: SidebarThreadRows;
  /** Thread list card layout, stored like the web client's `sidebarRowLayout`. */
  readonly threadRowLayout?: Readonly<Record<string, ReadonlyArray<string>>>;
  /** When `threadRowLayout` was last set here or by an agent; only newer agent sets apply. */
  readonly threadRowLayoutSetAt?: string;
  readonly foldBackgroundUpdates?: boolean;
  /** The kind of question the Workflows tab's Needs you list was last narrowed to. */
  readonly workflowQuestionKind?: string;
  readonly projectGroupingMode?: SidebarProjectGroupingMode;
  readonly threadGrouping?: SidebarThreadGrouping;
  readonly hideOfflineEnvironments?: boolean;
  /** Environments that were offline when the app last ran, so a relaunch hides them at once. */
  readonly offlineEnvironmentIds?: readonly EnvironmentId[];
  readonly threadListPinnedShelfExpanded?: boolean;
  readonly threadListActiveShelfExpanded?: boolean;
  readonly threadListDoneShelfExpanded?: boolean;
  readonly threadListSnoozedShelfExpanded?: boolean;
  readonly useLastProjectForNewThreads?: boolean;
  readonly threadListWorkingShelfExpanded?: boolean;
  readonly threadListCollapsedGroups?: readonly string[];
  readonly threadListToggledGroups?: readonly string[];
  readonly threadListFilters?: ThreadListFilters;
  readonly threadSearchHistory?: ReadonlyArray<string>;
  readonly pullRequestListFilters?: PullRequestListPreferences;
  readonly pullRequestSavedViews?: ReadonlyArray<PullRequestSavedView>;
  readonly issueSavedViews?: ReadonlyArray<IssueSavedView>;
  readonly workspaceSelections?: WorkspaceSelections;
  readonly issueProjectFilter?: ScopedProjectRef | null;
}

export class MobilePreferencesLoadError extends Schema.TaggedError<MobilePreferencesLoadError>()(
  "MobilePreferencesLoadError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Failed to load mobile preferences.";
  }
}

export class MobilePreferencesSaveError extends Schema.TaggedError<MobilePreferencesSaveError>()(
  "MobilePreferencesSaveError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Failed to save mobile preferences.";
  }
}

const isMobilePreferencesSaveError = Schema.is(MobilePreferencesSaveError);

const isPreferencesFallback = Schema.is(
  Schema.Struct({
    payload: Schema.String,
    updatedAt: Schema.Number,
    patchKeys: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
);

function applyFallback(
  stored: Preferences | null,
  saved: Preferences,
  patchKeys?: readonly string[],
) {
  if (!patchKeys) return saved;
  const merged = { ...stored, ...saved };
  for (const key of patchKeys) {
    if (!Object.hasOwn(saved, key)) Reflect.deleteProperty(merged, key);
  }
  return merged;
}

export class MobilePreferencesStore extends Context.Service<
  MobilePreferencesStore,
  {
    readonly load: Effect.Effect<Preferences, MobilePreferencesLoadError>;
    readonly savePatch: (
      patch: Partial<Preferences>,
    ) => Effect.Effect<Preferences, MobilePreferencesSaveError>;
    /**
     * For what the app notices by itself: saves nothing unless the stored preferences were read
     * without an error. After a failed read it would replace all of them, which the user may not see.
     */
    readonly saveNoticed: (
      patch: Partial<Preferences>,
    ) => Effect.Effect<void, MobilePreferencesSaveError>;
    readonly update: (
      transform: (current: Preferences) => Partial<Preferences>,
    ) => Effect.Effect<Preferences, MobilePreferencesSaveError>;
  }
>()("@supaterm/mobile/persistence/mobile-preferences/MobilePreferencesStore") {}

const isEnvironmentId = Schema.is(EnvironmentId);
const isPullRequestMergeMethod = Schema.is(PullRequestMergeMethod);
const isLogSettings = Schema.is(LogSettings);
const isToolCallVisibility = Schema.is(ToolCallVisibility);

function readMicrophoneEntry(entry: MicrophoneEntry): MicrophoneEntry[] {
  if (typeof entry !== "object" || entry === null || !isMicrophoneKind(entry.kind)) return [];
  if (!("uid" in entry)) return [{ kind: entry.kind }];
  return typeof entry.uid === "string" && typeof entry.name === "string"
    ? [{ kind: entry.kind, uid: entry.uid, name: entry.name }]
    : [];
}

function sanitizePreferences(
  parsed: Preferences & {
    readonly microphoneOrder?: ReadonlyArray<MicrophoneEntry>;
    readonly microphones?: ReadonlyArray<MicrophoneEntry>;
  },
): Preferences {
  const preferences: {
    navigationTabOrder?: readonly string[];
    hiddenNavigationTabs?: readonly string[];
    sharedSlotTab?: "pullRequests" | "issues";
    pullRequestHideTestFiles?: boolean;
    pullRequestHideViewedFiles?: boolean;
    pullRequestActivityVisibility?: PullRequestActivityVisibility;
    pullRequestNewestFirst?: boolean;
    pullRequestMergeMethod?: PullRequestMergeMethod;
    lightThemeId?: MobileThemeId;
    darkThemeId?: MobileThemeId;
    customThemes?: ReadonlyArray<ThemeDefinition>;
    diagnosticLogging?: LogSettings;
    themeMode?: MobileThemeMode;
    androidNavigationStyle?: AndroidNavigationStyle;
    hingelessDeviceModel?: string;
    baseFontSize?: number;
    fontId?: MobileFontId;
    monoFontId?: MobileMonoFontId;
    terminalFontSize?: number | null;
    codeFontSize?: number | null;
    codeWordBreak?: boolean;
    diffIgnoreWhitespace?: boolean;
    diffFilesCollapsed?: boolean;
    diffColorScheme?: DiffColorScheme;
    threadSearchSort?: ThreadSearchSort;
    usageLimitsShowUsed?: boolean;
    usageLimitsShowOtherModels?: boolean;
    mathRenderingEnabled?: boolean;
    collapsedProjectGroups?: readonly string[];
    hostPressureDismissals?: HostPressureDismissals;
    codexCliNoticeDismissals?: CodexCliNoticeDismissals;
    dismissedStoreUpdate?: string;
    dismissedMacServices?: readonly EnvironmentId[];
    reviewPrompt?: ReviewPromptHistory;
    composerEnterBehavior?: ComposerEnterBehavior;
    showSkillsInSlashMenu?: boolean;
    followUpBehavior?: FollowUpBehavior;
    reviewDefaultSection?: ReviewDefaultSection;
    streamingHapticsEnabled?: boolean;
    resizeImageAttachments?: boolean;
    language?: string;
    microphonePriority?: ReadonlyArray<MicrophoneEntry>;
    dictationEnabled?: boolean;
    dictationAudioMode?: DictationAudioMode;
    toolCallVisibility?: ToolCallVisibility;
    openThreadsAtLastUserMessage?: boolean;
    threadSwipes?: ThreadSwipePreferences;
    threadRows?: SidebarThreadRows;
    threadRowLayout?: Readonly<Record<string, ReadonlyArray<string>>>;
    threadRowLayoutSetAt?: string;
    foldBackgroundUpdates?: boolean;
    workflowQuestionKind?: string;
    projectGroupingMode?: SidebarProjectGroupingMode;
    threadGrouping?: SidebarThreadGrouping;
    hideOfflineEnvironments?: boolean;
    offlineEnvironmentIds?: readonly EnvironmentId[];
    threadListPinnedShelfExpanded?: boolean;
    threadListActiveShelfExpanded?: boolean;
    threadListDoneShelfExpanded?: boolean;
    threadListSnoozedShelfExpanded?: boolean;
    useLastProjectForNewThreads?: boolean;
    threadListWorkingShelfExpanded?: boolean;
    threadListCollapsedGroups?: readonly string[];
    threadListToggledGroups?: readonly string[];
    threadListFilters?: ThreadListFilters;
    threadSearchHistory?: ReadonlyArray<string>;
    pullRequestListFilters?: PullRequestListPreferences;
    pullRequestSavedViews?: ReadonlyArray<PullRequestSavedView>;
    issueSavedViews?: ReadonlyArray<IssueSavedView>;
    workspaceSelections?: WorkspaceSelections;
    issueProjectFilter?: ScopedProjectRef | null;
  } = {};

  if (Array.isArray(parsed.hiddenNavigationTabs)) {
    preferences.hiddenNavigationTabs = parsed.hiddenNavigationTabs.filter(
      (tab): tab is string => typeof tab === "string",
    );
  }

  if (Array.isArray(parsed.navigationTabOrder)) {
    preferences.navigationTabOrder = parsed.navigationTabOrder.filter(
      (tab): tab is string => typeof tab === "string",
    );
  }

  if (parsed.sharedSlotTab === "pullRequests" || parsed.sharedSlotTab === "issues") {
    preferences.sharedSlotTab = parsed.sharedSlotTab;
  }

  if (typeof parsed.pullRequestHideTestFiles === "boolean") {
    preferences.pullRequestHideTestFiles = parsed.pullRequestHideTestFiles;
  }

  if (typeof parsed.pullRequestHideViewedFiles === "boolean") {
    preferences.pullRequestHideViewedFiles = parsed.pullRequestHideViewedFiles;
  }

  if (isPullRequestActivityVisibility(parsed.pullRequestActivityVisibility)) {
    preferences.pullRequestActivityVisibility = parsed.pullRequestActivityVisibility;
  }
  if (typeof parsed.pullRequestNewestFirst === "boolean") {
    preferences.pullRequestNewestFirst = parsed.pullRequestNewestFirst;
  }

  if (isPullRequestMergeMethod(parsed.pullRequestMergeMethod)) {
    preferences.pullRequestMergeMethod = parsed.pullRequestMergeMethod;
  }

  if (parsed.customThemes !== undefined) {
    preferences.customThemes = readSavedMobileThemes(parsed.customThemes);
  }
  if (isMobileThemeId(parsed.lightThemeId)) preferences.lightThemeId = parsed.lightThemeId;
  if (isMobileThemeId(parsed.darkThemeId)) preferences.darkThemeId = parsed.darkThemeId;
  if (isLogSettings(parsed.diagnosticLogging))
    preferences.diagnosticLogging = parsed.diagnosticLogging;
  if (
    parsed.themeMode === "system" ||
    parsed.themeMode === "light" ||
    parsed.themeMode === "dark"
  ) {
    preferences.themeMode = parsed.themeMode;
  }
  if (parsed.androidNavigationStyle === "one-ui" || parsed.androidNavigationStyle === "material") {
    preferences.androidNavigationStyle = parsed.androidNavigationStyle;
  }
  if (typeof parsed.hingelessDeviceModel === "string") {
    preferences.hingelessDeviceModel = parsed.hingelessDeviceModel;
  }
  if (typeof parsed.baseFontSize === "number") preferences.baseFontSize = parsed.baseFontSize;
  if (parsed.fontId === "system" || parsed.fontId === "dm-sans") preferences.fontId = parsed.fontId;
  if (
    parsed.monoFontId === "system" ||
    parsed.monoFontId === "meslo" ||
    parsed.monoFontId === "jetbrains-mono"
  ) {
    preferences.monoFontId = parsed.monoFontId;
  }
  if (typeof parsed.terminalFontSize === "number" || parsed.terminalFontSize === null) {
    preferences.terminalFontSize = parsed.terminalFontSize;
  }
  if (typeof parsed.codeFontSize === "number" || parsed.codeFontSize === null) {
    preferences.codeFontSize = parsed.codeFontSize;
  }
  if (typeof parsed.codeWordBreak === "boolean") preferences.codeWordBreak = parsed.codeWordBreak;
  if (typeof parsed.diffIgnoreWhitespace === "boolean")
    preferences.diffIgnoreWhitespace = parsed.diffIgnoreWhitespace;
  if (typeof parsed.diffFilesCollapsed === "boolean")
    preferences.diffFilesCollapsed = parsed.diffFilesCollapsed;
  if (parsed.diffColorScheme === "red-green" || parsed.diffColorScheme === "blue-orange")
    preferences.diffColorScheme = parsed.diffColorScheme;
  if (isThreadSearchSort(parsed.threadSearchSort))
    preferences.threadSearchSort = parsed.threadSearchSort;
  if (typeof parsed.usageLimitsShowUsed === "boolean")
    preferences.usageLimitsShowUsed = parsed.usageLimitsShowUsed;
  if (typeof parsed.usageLimitsShowOtherModels === "boolean")
    preferences.usageLimitsShowOtherModels = parsed.usageLimitsShowOtherModels;
  if (typeof parsed.mathRenderingEnabled === "boolean")
    preferences.mathRenderingEnabled = parsed.mathRenderingEnabled;
  if (Array.isArray(parsed.collapsedProjectGroups)) {
    preferences.collapsedProjectGroups = parsed.collapsedProjectGroups.filter(
      (key): key is string => typeof key === "string",
    );
  }
  if (typeof parsed.dismissedStoreUpdate === "string") {
    preferences.dismissedStoreUpdate = parsed.dismissedStoreUpdate;
  }
  if (isReviewPromptHistory(parsed.reviewPrompt)) {
    preferences.reviewPrompt = parsed.reviewPrompt;
  }
  if (parsed.composerEnterBehavior === "send" || parsed.composerEnterBehavior === "newline") {
    preferences.composerEnterBehavior = parsed.composerEnterBehavior;
  }
  if (typeof parsed.showSkillsInSlashMenu === "boolean") {
    preferences.showSkillsInSlashMenu = parsed.showSkillsInSlashMenu;
  }
  if (parsed.followUpBehavior === "queue" || parsed.followUpBehavior === "steer") {
    preferences.followUpBehavior = parsed.followUpBehavior;
  }
  if (
    parsed.reviewDefaultSection === "branch-range" ||
    parsed.reviewDefaultSection === "working-tree" ||
    parsed.reviewDefaultSection === "latest-turn"
  ) {
    preferences.reviewDefaultSection = parsed.reviewDefaultSection;
  }
  if (typeof parsed.streamingHapticsEnabled === "boolean") {
    preferences.streamingHapticsEnabled = parsed.streamingHapticsEnabled;
  }
  if (typeof parsed.resizeImageAttachments === "boolean") {
    preferences.resizeImageAttachments = parsed.resizeImageAttachments;
  }
  if (typeof parsed.language === "string") preferences.language = parsed.language;
  if (typeof parsed.dictationEnabled === "boolean") {
    preferences.dictationEnabled = parsed.dictationEnabled;
  }
  if (isDictationAudioMode(parsed.dictationAudioMode)) {
    preferences.dictationAudioMode = parsed.dictationAudioMode;
  }
  if (Array.isArray(parsed.microphonePriority)) {
    preferences.microphonePriority = parsed.microphonePriority.flatMap(readMicrophoneEntry);
  } else if (Array.isArray(parsed.microphoneOrder)) {
    preferences.microphonePriority = migrateMicrophoneOrder(
      parsed.microphoneOrder.flatMap(readMicrophoneEntry),
    );
  } else if (Array.isArray(parsed.microphones)) {
    preferences.microphonePriority = migrateMicrophoneOrder(
      rankBuiltInAboveBluetooth(parsed.microphones.flatMap(readMicrophoneEntry)),
    );
  }
  if (isToolCallVisibility(parsed.toolCallVisibility)) {
    preferences.toolCallVisibility = parsed.toolCallVisibility;
  }
  if (
    parsed.projectGroupingMode === "repository" ||
    parsed.projectGroupingMode === "repository_path" ||
    parsed.projectGroupingMode === "separate"
  ) {
    preferences.projectGroupingMode = parsed.projectGroupingMode;
  }
  if (typeof parsed.hideOfflineEnvironments === "boolean") {
    preferences.hideOfflineEnvironments = parsed.hideOfflineEnvironments;
  }
  if (Array.isArray(parsed.dismissedMacServices)) {
    preferences.dismissedMacServices = parsed.dismissedMacServices.filter(isEnvironmentId);
  }
  if (Array.isArray(parsed.offlineEnvironmentIds)) {
    preferences.offlineEnvironmentIds = parsed.offlineEnvironmentIds.filter(isEnvironmentId);
  }
  if (typeof parsed.openThreadsAtLastUserMessage === "boolean") {
    preferences.openThreadsAtLastUserMessage = parsed.openThreadsAtLastUserMessage;
  }
  if (isThreadSwipePreferences(parsed.threadSwipes)) {
    preferences.threadSwipes = parsed.threadSwipes;
  }
  if (isThreadRows(parsed.threadRows)) preferences.threadRows = parsed.threadRows;
  if (typeof parsed.threadRowLayout === "object" && parsed.threadRowLayout !== null) {
    preferences.threadRowLayout = Object.fromEntries(
      Object.entries(parsed.threadRowLayout).flatMap(([line, ids]) =>
        Array.isArray(ids) ? [[line, ids.filter((id) => typeof id === "string")]] : [],
      ),
    );
  }
  if (typeof parsed.threadRowLayoutSetAt === "string") {
    preferences.threadRowLayoutSetAt = parsed.threadRowLayoutSetAt;
  }
  if (isThreadGrouping(parsed.threadGrouping)) {
    preferences.threadGrouping = parsed.threadGrouping;
  }
  if (typeof parsed.foldBackgroundUpdates === "boolean") {
    preferences.foldBackgroundUpdates = parsed.foldBackgroundUpdates;
  }
  if (typeof parsed.workflowQuestionKind === "string") {
    preferences.workflowQuestionKind = parsed.workflowQuestionKind;
  }
  if (typeof parsed.threadListPinnedShelfExpanded === "boolean") {
    preferences.threadListPinnedShelfExpanded = parsed.threadListPinnedShelfExpanded;
  }
  if (typeof parsed.useLastProjectForNewThreads === "boolean") {
    preferences.useLastProjectForNewThreads = parsed.useLastProjectForNewThreads;
  }
  if (typeof parsed.threadListActiveShelfExpanded === "boolean") {
    preferences.threadListActiveShelfExpanded = parsed.threadListActiveShelfExpanded;
  }
  if (typeof parsed.threadListDoneShelfExpanded === "boolean") {
    preferences.threadListDoneShelfExpanded = parsed.threadListDoneShelfExpanded;
  }
  if (typeof parsed.threadListSnoozedShelfExpanded === "boolean") {
    preferences.threadListSnoozedShelfExpanded = parsed.threadListSnoozedShelfExpanded;
  }
  if (typeof parsed.threadListWorkingShelfExpanded === "boolean") {
    preferences.threadListWorkingShelfExpanded = parsed.threadListWorkingShelfExpanded;
  }
  if (Array.isArray(parsed.threadListCollapsedGroups)) {
    preferences.threadListCollapsedGroups = parsed.threadListCollapsedGroups.filter(
      (key): key is string => typeof key === "string",
    );
  }
  if (Array.isArray(parsed.threadListToggledGroups)) {
    preferences.threadListToggledGroups = [
      ...new Set(
        parsed.threadListToggledGroups.filter(
          (key): key is string => typeof key === "string" && key.length > 0,
        ),
      ),
    ];
  }
  if (isCodexCliNoticeDismissals(parsed.codexCliNoticeDismissals)) {
    preferences.codexCliNoticeDismissals = parsed.codexCliNoticeDismissals;
  }
  if (Array.isArray(parsed.hostPressureDismissals)) {
    preferences.hostPressureDismissals =
      parsed.hostPressureDismissals.filter(isHostPressureDismissal);
  }
  if (isThreadListFilters(parsed.threadListFilters)) {
    preferences.threadListFilters = parsed.threadListFilters;
  }
  if (Array.isArray(parsed.threadSearchHistory)) {
    preferences.threadSearchHistory = readSearchQueryHistory(parsed.threadSearchHistory);
  }
  if (isPullRequestListPreferences(parsed.pullRequestListFilters)) {
    preferences.pullRequestListFilters = parsed.pullRequestListFilters;
  }
  if (isWorkspaceSelections(parsed.workspaceSelections)) {
    preferences.workspaceSelections = parsed.workspaceSelections;
  }
  if (Array.isArray(parsed.pullRequestSavedViews)) {
    preferences.pullRequestSavedViews = parsed.pullRequestSavedViews.filter(isPullRequestSavedView);
  }
  if (Array.isArray(parsed.issueSavedViews)) {
    preferences.issueSavedViews = parsed.issueSavedViews.filter(isIssueSavedView);
  }
  if (isIssueProjectFilter(parsed.issueProjectFilter)) {
    preferences.issueProjectFilter = parsed.issueProjectFilter;
  }
  return preferences;
}

const make = Effect.fn("MobilePreferencesStore.make")(function* () {
  const database = yield* MobileDatabase.MobileDatabase;
  const secureStorage = yield* MobileSecureStorage.MobileSecureStorage;
  const lock = yield* Semaphore.make(1);
  const lastUpdatedAt = yield* Ref.make(0);
  const databaseRevision = yield* Ref.make<number | null>(null);
  // Last committed preferences, kept only after a clean read (a valid SQLite row, or no row, with
  // no fallback) or a SQLite write on top of one. Only this store writes these keys.
  let clean: Preferences | null = null;

  const parseJson = (key: string, raw: string | null): unknown => {
    if (!raw?.trim()) return null;
    try {
      return JSON.parse(raw);
    } catch (cause) {
      console.warn(
        "[mobile-storage] ignored invalid JSON",
        new MobileStorageDecodeError({ key, cause }),
      );
      return null;
    }
  };

  const parsePayload = (raw: string) => {
    const parsed = parseJson(PREFERENCES_KEY, raw);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Preferences)
      : null;
  };

  const parseFallback = (raw: string | null) => {
    const parsed = parseJson(PREFERENCES_FALLBACK_KEY, raw);
    if (!isPreferencesFallback(parsed)) return null;
    const preferences = parsePayload(parsed.payload);
    return preferences === null ? null : { ...parsed, preferences };
  };

  const encode = Effect.fn("MobilePreferencesStore.encode")(function* (
    key: string,
    value: unknown,
  ) {
    return yield* encodeJson(value).pipe(
      Effect.mapError((cause) => new MobileStorageEncodeError({ key, cause })),
    );
  });

  const nextUpdatedAt = Ref.modify(lastUpdatedAt, (last) => {
    const next = Math.max(Date.now(), last + 1);
    return [next, next] as const;
  });

  const clearFallback = secureStorage
    .removeItem(PREFERENCES_FALLBACK_KEY)
    .pipe(
      Effect.catch((error) =>
        Effect.logWarning("Could not remove the mobile preferences fallback.").pipe(
          Effect.annotateLogs({ error }),
        ),
      ),
    );

  const saveToDatabase = Effect.fn("MobilePreferencesStore.saveToDatabase")(function* (
    payload: string,
    updatedAt: number,
    fallbackAbsent = false,
  ) {
    const result = yield* Effect.result(database.savePreferencesJson(payload, updatedAt));
    if (result._tag === "Failure") {
      yield* Effect.logWarning("Could not save preferences to the database.").pipe(
        Effect.annotateLogs({ cause: result.failure }),
      );
      return false;
    }
    yield* Ref.set(databaseRevision, updatedAt);
    if (!fallbackAbsent) yield* clearFallback;
    return true;
  });

  const readUnlocked = Effect.fn("MobilePreferencesStore.readUnlocked")(function* (
    mode: "read" | "patch" | "update",
  ) {
    const databaseResult = yield* Effect.result(database.loadPreferencesJson);
    const databaseAvailable = databaseResult._tag === "Success";
    const stored = databaseAvailable ? Option.getOrNull(databaseResult.success) : null;
    if (databaseResult._tag === "Failure") {
      yield* Effect.logWarning("Database unavailable; loading fallback preferences.").pipe(
        Effect.annotateLogs({ cause: databaseResult.failure }),
      );
    }

    const fallbackResult = yield* Effect.result(secureStorage.getItem(PREFERENCES_FALLBACK_KEY));
    let fallbackJson: string | null = null;
    if (fallbackResult._tag === "Success") {
      fallbackJson = fallbackResult.success;
    } else if (mode !== "read" || !stored) {
      return yield* fallbackResult.failure;
    } else {
      yield* Effect.logWarning("Could not inspect the mobile preferences fallback.").pipe(
        Effect.annotateLogs({ error: fallbackResult.failure }),
      );
    }

    const updatedAt = stored?.updatedAt ?? 0;
    if (databaseAvailable) yield* Ref.set(databaseRevision, updatedAt);
    const knownRevision = yield* Ref.get(databaseRevision);
    const candidate = parseFallback(fallbackJson);
    const fallback =
      !databaseAvailable &&
      knownRevision !== null &&
      candidate &&
      candidate.updatedAt <= knownRevision
        ? null
        : candidate;
    yield* Ref.update(lastUpdatedAt, (last) => Math.max(last, updatedAt, fallback?.updatedAt ?? 0));
    if (databaseResult._tag === "Failure") {
      const snapshot = fallback && fallback.patchKeys === undefined;
      if (
        (mode === "update" && !snapshot) ||
        (mode !== "read" && snapshot && knownRevision === null)
      ) {
        return yield* databaseResult.failure;
      }
      return {
        preferences: sanitizePreferences(fallback?.preferences ?? {}),
        databaseAvailable,
        patchKeys: fallback ? fallback.patchKeys : [],
      };
    }

    const current = stored && parsePayload(stored.payload);
    const pending = fallback && (!current || fallback.updatedAt > updatedAt);
    const preferences = pending
      ? applyFallback(current, fallback.preferences, fallback.patchKeys)
      : current;
    if (mode === "read" && fallbackJson !== null) {
      if (pending) {
        yield* saveToDatabase(yield* encode(PREFERENCES_KEY, preferences), fallback.updatedAt);
      } else {
        yield* clearFallback;
      }
    }
    const sanitized = sanitizePreferences(preferences ?? {});
    const fallbackAbsent = fallbackResult._tag === "Success" && fallbackJson === null;
    if (fallbackAbsent && (stored === null || current !== null)) clean = sanitized;
    return { preferences: sanitized, databaseAvailable, patchKeys: undefined };
  });

  const loadUnlocked = (mode: Parameters<typeof readUnlocked>[0]) =>
    Effect.suspend(() =>
      clean === null
        ? readUnlocked(mode)
        : Effect.succeed({ preferences: clean, databaseAvailable: true, patchKeys: undefined }),
    );

  const load = lock
    .withPermits(1)(loadUnlocked("read"))
    .pipe(
      Effect.map(({ preferences }) => preferences),
      Effect.mapError((cause) => new MobilePreferencesLoadError({ cause })),
    );

  const write = Effect.fn("MobilePreferencesStore.write")(
    function* (change: Partial<Preferences> | ((current: Preferences) => Partial<Preferences>)) {
      const { preferences, databaseAvailable, patchKeys } = yield* loadUnlocked(
        typeof change === "function" ? "update" : "patch",
      );
      const wasClean = clean !== null;
      const patch = yield* Effect.try({
        try: () => (typeof change === "function" ? change(preferences) : change),
        catch: (cause) => new MobilePreferencesSaveError({ cause }),
      });
      const next: Preferences = { ...preferences, ...patch };
      const payload = yield* encode(PREFERENCES_KEY, next);
      const updatedAt = yield* nextUpdatedAt;
      clean = null;
      if (databaseAvailable && (yield* saveToDatabase(payload, updatedAt, wasClean))) {
        if (wasClean) {
          const stored = parsePayload(payload);
          clean = stored && sanitizePreferences(stored);
        }
        return next;
      }
      const fallback = yield* encode(PREFERENCES_FALLBACK_KEY, {
        payload,
        updatedAt,
        patchKeys: patchKeys && [...new Set([...patchKeys, ...Object.keys(patch)])],
      });
      yield* secureStorage.setItem(PREFERENCES_FALLBACK_KEY, fallback);
      return next;
    },
    lock.withPermits(1),
    Effect.mapError((cause) =>
      isMobilePreferencesSaveError(cause) ? cause : new MobilePreferencesSaveError({ cause }),
    ),
  );

  return MobilePreferencesStore.of({
    load,
    update: write,
    savePatch: write,
  });
});

export const layer = Layer.effect(MobilePreferencesStore, make());
