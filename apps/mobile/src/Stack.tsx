import { isDraftThreadRoute } from "./features/threads/thread-route-state";
import { ComponentCatalogScreen } from "./features/development/ComponentCatalogScreen";
import { PullRequestGuideStopScreen } from "./features/pull-requests/guide/PullRequestGuideScreen";
import { PullRequestInlineCommentScreen } from "./features/pull-requests/PullRequestInlineCommentScreen";
import { PullRequestDiscussionScreen } from "./features/pull-requests/PullRequestDiscussionScreen";
import { createWorkspaceStackNavigator } from "./features/layout/createWorkspaceStackNavigator";
import {
  createPathConfigForStaticNavigation,
  getPathFromState,
  NavigationState,
  StackActions,
  useNavigation,
} from "@react-navigation/native";
import { createNativeStackScreen } from "@react-navigation/native-stack";
import { useNativeWorkspaceColumnsReady } from "./native/NativeWorkspaceColumns";
import type { ReactNode } from "react";
import { Platform, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useResolveClassNames } from "uniwind";

import { AppText as Text } from "./components/ui/AppText";
import { Button } from "./components/ui/Button";
import { androidWorkspaceDestinationAnimation } from "./lib/android-workspace-navigation";
import { FILE_PATH_LINK_PARAM, THREAD_LINK_PATH } from "./lib/appLinking";
import { getCompactBrandHeaderOptions } from "./features/layout/workspace/brand-header-options";
import { WorkspaceRootScreen } from "./features/layout/workspace/WorkspaceRootScreen";
import {
  recordHomeFocus,
  recordHomeTransitionEnd,
  recordHomeTransitionStart,
} from "./features/home/home-route-visibility";
import { AndroidWorkspaceTabsProvider } from "./features/layout/workspace/AndroidWorkspaceTabsProvider";
import { PullRequestFileRouteScreen } from "./features/pull-requests/PullRequestDiffRouteScreen";
import { PullRequestRouteScreen } from "./features/pull-requests/PullRequestRouteScreen";
import { PullRequestFilesSheet } from "./features/pull-requests/PullRequestFiles";
import { PullRequestReviewSheet } from "./features/pull-requests/PullRequestReviewSheet";
import { PullRequestReviewersScreen } from "./features/pull-requests/PullRequestReviewersScreen";
import { PullRequestLabelsScreen } from "./features/pull-requests/PullRequestLabelsScreen";
import { PullRequestEditScreen } from "./features/pull-requests/PullRequestEditScreen";
import { PullRequestFilterSearchScreen } from "./features/pull-requests/PullRequestFilterSearchScreen";
import { IssueAssigneesScreen } from "./features/issues/IssueAssigneesScreen";
import { IssueEditScreen } from "./features/issues/IssueEditScreen";
import { IssueLabelsScreen } from "./features/issues/IssueLabelsScreen";
import { IssueFilterSearchScreen } from "./features/issues/IssueFilterSearchScreen";
import { IssueRouteScreen } from "./features/issues/IssueRouteScreen";
import {
  RenderErrorBoundary,
  RenderFailureView,
  type RenderFailureProps,
} from "./components/RenderErrorBoundary";
import { ArchivedThreadsRouteScreen } from "./features/archive/ArchivedThreadsRouteScreen";
import { AttachmentFileScreen } from "./features/files/AttachmentFileScreen";
import { ThreadArtifactsScreen } from "./features/threads/ThreadArtifactsScreen";
import { ThreadFilesTreeScreen, ThreadFileScreen } from "./features/files/ThreadFilesRouteScreen";
import { AdaptiveWorkspaceLayout } from "./features/layout/AdaptiveWorkspaceLayout";
import {
  HardwareKeyboardCommandOverlay,
  HardwareKeyboardCommandProvider,
} from "./features/keyboard/HardwareKeyboardCommandProvider";
import { ReviewCommentComposerSheet } from "./features/review/ReviewCommentComposerSheet";
import { ReviewSheet } from "./features/review/ReviewSheet";
import { ThreadTerminalRouteScreen } from "./features/terminal/ThreadTerminalRouteScreen";
import { DevicePreviewRouteScreen } from "./features/devices/DevicePreviewRouteScreen";
import { BrowserPreviewRouteScreen } from "./features/browser/BrowserPreviewRouteScreen";
import { LocalPreviewRouteScreen } from "./features/browser/LocalPreviewRouteScreen";
import { GitBranchesSheet } from "./features/threads/git/GitBranchesSheet";
import { GitCommitSheet } from "./features/threads/git/GitCommitSheet";
import { GitConfirmSheet } from "./features/threads/git/GitConfirmSheet";
import { GitOverviewSheet } from "./features/threads/git/GitOverviewSheet";
import { AssistantAnnotationOverlay } from "./features/threads/AssistantAnnotationOverlay";
import { ThreadPullRequestsSheet } from "./features/threads/ThreadPullRequestsSheet";
import { ThreadGroupEditSheet } from "./features/threads/ThreadGroupEditSheet";
import { ThreadAgentsSheet } from "./features/threads/ThreadAgentsSheet";
import { LinkedThreadSheet } from "./features/threads/LinkedThreadSheet";
import { ThreadGuestShareSheet } from "./features/threads/ThreadGuestShareSheet";
import { ThreadWorkspaceSheet } from "./features/threads/ThreadWorkspaceSheet";
import { ThreadHandoffSheet } from "./features/threads/ThreadHandoffSheet";
import { ThreadBackgroundWorkSheet } from "./features/threads/ThreadBackgroundWorkSheet";
import { ThreadQueueSheet } from "./features/threads/ThreadQueueControl";
import {
  FullscreenThreadRouteScreen,
  ThreadRouteScreen,
} from "./features/threads/ThreadRouteScreen";
import { SideChatDraftRouteScreen } from "./features/threads/SideChatDraftScreen";
import { McpAppFullscreenScreen } from "./features/threads/McpAppFullscreenScreen";
import { MermaidDiagramScreen } from "./features/diagrams/MermaidDiagramScreen";
import { ConnectionsRouteScreen } from "./features/connection/ConnectionsRouteScreen";
import { ConnectionsNewRouteScreen } from "./features/connection/ConnectionsNewRouteScreen";
import { WelcomeRouteScreen } from "./features/welcome/WelcomeRouteScreen";
import { AddProjectDestinationRoute } from "./features/projects/AddProjectDestinationRoute";
import {
  AddProjectLocalRoute,
  ThreadWorkspaceFolderRoute,
} from "./features/projects/AddProjectLocalRoute";
import { AddProjectNewRoute } from "./features/projects/AddProjectNewRoute";
import { AddProjectRepositoryRoute } from "./features/projects/AddProjectRepositoryRoute";
import { AddProjectSourceRoute } from "./features/projects/AddProjectSourceRoute";
import {
  NewTaskBranchPickerRouteScreen,
  NewTaskEnvironmentPickerRouteScreen,
  NewTaskRepositoriesPickerRouteScreen,
} from "./features/threads/NewTaskContextPickerScreens";
import {
  ExistingThreadSettingsRouteScreen,
  NewTaskThreadSettingsRouteScreen,
  ThreadReasoningRouteScreen,
} from "./features/threads/ThreadSettingsSheet";
import { ServedNewTaskRouteProvider } from "./features/threads/new-task-flow-provider";
import { DraftProjectSheet, NewTaskRouteScreen } from "./features/threads/NewTaskRouteScreen";
import { SettingsNavigationRouteScreen } from "./features/settings/SettingsNavigationRouteScreen";
import { SettingsThreadRowsRouteScreen } from "./features/settings/SettingsThreadRowsRouteScreen";
import { SettingsNotificationsRouteScreen } from "./features/settings/SettingsNotificationsRouteScreen";
import { SettingsAppearanceRouteScreen } from "./features/settings/SettingsAppearanceRouteScreen";
import { useAppearancePreferences } from "./features/settings/appearance/AppearancePreferencesProvider";
import { SettingsClientStorageRouteScreen } from "./features/settings/SettingsClientStorageRouteScreen";
import { SettingsDiagnosticsRouteScreen } from "./features/diagnostics/SettingsDiagnosticsRouteScreen";
import { SettingsProviderEnvironmentsRouteScreen } from "./features/settings/SettingsProviderEnvironmentsRouteScreen";
import { SettingsProviderAccountsRouteScreen } from "./features/settings/SettingsProviderAccountsRouteScreen";
import { SettingsProviderModelsRouteScreen } from "./features/settings/SettingsProviderModelsRouteScreen";
import { SettingsProviderRouteScreen } from "./features/settings/SettingsProviderRouteScreen";
import { SettingsAccessPermissionsRouteScreen } from "./features/settings/access/SessionPermissions";
import { SettingsAccessRouteScreen } from "./features/settings/access/SettingsAccessRouteScreen";
import { SettingsProviderSessionsRouteScreen } from "./features/settings/SettingsProviderSessionsRouteScreen";
import { SettingsPairingLinkRouteScreen } from "./features/settings/access/SettingsPairingLinkRouteScreen";
import { SettingsEnvironmentDetailRouteScreen } from "./features/settings/SettingsEnvironmentDetailRouteScreen";
import { SettingsIssueTrackerRouteScreen } from "./features/settings/SettingsIssueTrackerRouteScreen";
import {
  SettingsIssueTrackerOverviewRouteScreen,
  SettingsSourceControlHostRouteScreen,
  SettingsSourceControlProviderRouteScreen,
} from "./features/settings/SettingsSourceControlDetailRouteScreens";
import { SettingsFleetAddComputerRouteScreen } from "./features/settings/fleet/SettingsFleetAddComputerRouteScreen";
import { SettingsFleetJoinRouteScreen } from "./features/settings/fleet/SettingsFleetJoinRouteScreen";
import { SettingsFleetRouteScreen } from "./features/settings/fleet/SettingsFleetRouteScreen";
import { SettingsEnvironmentsRouteScreen } from "./features/settings/SettingsEnvironmentsRouteScreen";
import { SettingsConnectionRouteScreen } from "./features/settings/SettingsConnectionRouteScreen";
import {
  SettingsEnvironmentDiagnosisRouteScreen,
  SettingsLinkedEnvironmentsRouteScreen,
} from "./features/settings/SettingsEnvironmentSubpages";
import { SettingsDiffsRouteScreen } from "./features/settings/SettingsDiffsRouteScreen";
import { SettingsLinkEnvironmentRouteScreen } from "./features/settings/SettingsLinkEnvironmentRouteScreen";
import { SettingsFollowUpRouteScreen } from "./features/settings/SettingsFollowUpRouteScreen";
import {
  SettingsEnvironmentMaintenanceRouteScreen,
  SettingsThreadsRouteScreen,
  SettingsWorktreesRouteScreen,
  SettingsEnvironmentSourceControlRouteScreen,
} from "./features/settings/SettingsServerControlsRouteScreen";
import {
  SettingsScheduledTasksRouteScreen,
  SettingsScheduledTaskNewRouteScreen,
  SettingsScheduledTaskEditRouteScreen,
} from "./features/settings/SettingsScheduledTasksRouteScreen";
import { SettingsUsageSourceRouteScreen } from "./features/settings/SettingsUsageSourceRouteScreen";
import { SettingsToolsServerRouteScreen } from "./features/settings/SettingsToolsServerRouteScreen";
import { SettingsToolsRouteScreen } from "./features/settings/SettingsToolsRouteScreen";
import {
  ScheduledTaskModelPickerRouteScreen,
  ScheduledTaskBranchPickerRouteScreen,
  ScheduledTaskRepositoriesPickerRouteScreen,
  ScheduledTaskThreadPickerRouteScreen,
} from "./features/settings/ScheduledTaskPickerScreens";
import { SettingsModelPickerRouteScreen } from "./features/settings/SettingsModelPickerRouteScreen";
import { SettingsModelRouteScreen } from "./features/settings/ModelSetting";
import { SettingsKeyboardRouteScreen } from "./features/settings/SettingsKeyboardRouteScreen";
import {
  LegalDocumentRouteScreen,
  SettingsLegalRouteScreen,
} from "./features/settings/SettingsLegalRouteScreen";
import { SettingsVoiceRouteScreen } from "./features/settings/SettingsVoiceRouteScreen";
import { SettingsVoiceModelsRouteScreen } from "./features/settings/SettingsVoiceModelsRouteScreen";
import {
  SettingsOpenSourceLicenseRouteScreen,
  SettingsOpenSourceLicensesRouteScreen,
} from "./features/settings/SettingsOpenSourceLicensesRouteScreen";
import { SettingsLanguageRouteScreen } from "./features/settings/SettingsLanguageRouteScreen";
import { SettingsProjectGroupingRouteScreen } from "./features/settings/SettingsProjectGroupingRouteScreen";
import { SettingsProjectOverviewRouteScreen } from "./features/settings/SettingsProjectOverviewRouteScreen";
import { UsageLimitAccountScreen } from "./features/usage/UsageLimitsPooled";
import { UsageRouteScreen } from "./features/usage/UsageRouteScreen";
import { WorkflowRunRouteScreen } from "./features/workflows/WorkflowRunRouteScreen";
import { WorkflowStepSheet } from "./features/workflows/WorkflowStepSheet";
import { SettingsAboutRouteScreen } from "./features/settings/SettingsAboutRouteScreen";
import { SettingsRouteScreen } from "./features/settings/SettingsRouteScreen";
import { SettingsEnvironmentFilterProvider } from "./features/settings/settings-environment-filter";
import { openSettings, settingsOpenIn } from "./features/settings/settings-navigation";
import { DEFAULT_SETTINGS_PAGE } from "./features/layout/workspace/workspace-tab-navigation";
import {
  isWorkspaceOverlayRoute,
  registerPresentedRoutes,
} from "./features/layout/workspace-overlay-routes";
import { ShowcaseReadyMarker } from "./features/showcase/ShowcaseCaptureCoordinator";
import {
  immersiveRoute,
  modalRoute,
  overlayRoute,
  pageRoute,
  sheetRoute,
} from "./features/layout/route-options";
import { deriveLayout } from "./lib/layout";
import { useNativeLayoutMetrics } from "./native/native-layout-metrics";
import { isPresentedRoute } from "./native/workspace-stack-projection";
import { workspaceDetailRouter } from "./features/layout/workspace/workspace-detail-selection";
import { T, useGT, msg, useMessages, type Msg } from "gt-react-native";

const settingsPage = () => pageRoute({ itemStyle: "standard" });

// Resolved in the rendered Navigator's screenOptions so each header title follows the UI language;
// route options stay plain objects because registerPresentedRoutes reads them at load.
const ROUTE_TITLES: Readonly<Record<string, string | Msg>> = {
  Settings: msg("Settings"),
  SettingsNotifications: msg("Notifications"),
  SettingsEnvironments: msg("Environments"),
  SettingsEnvironmentDetail: msg("Environment"),
  SettingsFleet: msg({ context: "a group of the user's own computers" })`Fleet`,
  SettingsFleetAddComputer: msg("Add computer"),
  SettingsFleetJoin: msg("Join a fleet"),
  SettingsAccess: msg("Sharing & access"),
  SettingsAccessPermissions: msg("Your permissions"),
  SettingsPairingLink: msg("New pairing link"),
  SettingsLinkEnvironment: msg("Link an environment"),
  SettingsLinkedEnvironments: msg("Linked environments"),
  SettingsEnvironmentRoute: msg({ context: "a way to reach a machine" })`Route`,
  SettingsEnvironmentDiagnosis: msg("What went wrong"),
  SettingsEnvironmentNewThreads: msg("Threads"),
  SettingsEnvironmentSourceControl: msg("Source control & issues"),
  SettingsSourceControlHost: msg({
    context: "settings page of one source control provider",
  })`Provider`,
  SettingsSourceControlProvider: msg({
    context: "settings page of one source control provider",
  })`Provider`,
  SettingsIssueTrackerOverview: msg("Issue tracker"),
  SettingsIssueTracker: msg("Issue tracker"),
  SettingsEnvironmentAgentBehavior: msg("Threads"),
  SettingsWorktrees: msg("Worktrees"),
  SettingsDiffs: msg("Diffs"),
  SettingsProviderAccounts: msg("Providers"),
  SettingsProviderEnvironments: msg("Account"),
  SettingsUsageSource: msg("Usage source"),
  SettingsProviderModels: msg("Models"),
  SettingsProviderSessions: msg("Native sessions"),
  SettingsProvider: msg({ context: "settings page of one coding agent provider" })`Provider`,
  SettingsEnvironmentMaintenance: msg("Maintenance"),
  SettingsThreads: msg("Threads"),
  SettingsAbout: msg("About"),
  SettingsEnvironmentNew: msg("Connect an environment"),
  SettingsArchive: msg({ context: "noun, settings page of archived threads" })`Archive`,
  SettingsNavigation: msg("Navigation tabs"),
  SettingsThreadRows: msg("Thread rows"),
  SettingsAppearance: msg("Appearance"),
  SettingsProjectGrouping: msg("General"),
  SettingsOrganization: msg("General"),
  SettingsLanguage: msg("Language"),
  SettingsProjectOverview: msg("Projects"),
  SettingsKeyboard: msg("Keyboard"),
  SettingsVoice: msg("Voice"),
  SettingsFollowUp: msg({ context: "noun, settings page title" })`Chat`,
  SettingsScheduledTasks: msg("Scheduled tasks"),
  SettingsTools: msg("Tools"),
  SettingsToolsServer: msg("MCP server"),
  SettingsScheduledTaskNew: msg("New scheduled task"),
  SettingsScheduledTaskEdit: msg("Edit scheduled task"),
  SettingsScheduledTaskBranch: msg("Base branch"),
  SettingsScheduledTaskRepositories: msg("Repositories"),
  SettingsScheduledTaskThread: msg("Destination"),
  SettingsClientStorage: msg("Client Storage"),
  SettingsDiagnostics: msg("Diagnostics"),
  SettingsUsageAccount: msg("Account"),
  SettingsOpenSourceLicenses: msg("Open source licenses"),
  SettingsOpenSourceLicense: msg("License notice"),
  SettingsUsage: msg("Usage"),
  ComponentCatalog: msg("UI components"),
  SideChatDraft: msg("Side chat"),
  NewTaskProject: msg("Choose project"),
  DraftProjectSheet: msg("Choose project"),
  NewTaskEnvironment: msg("Environment"),
  NewTaskBranch: msg("Branch"),
  NewTaskRepositories: msg("Repositories"),
  AddProject: msg("Add project"),
  ThreadFiles: msg("Files"),
  ThreadArtifacts: msg("Artifacts"),
  WorkflowRun: msg({ context: "noun, page title for one workflow run" })`Run`,
  SettingsLegal: msg("Legal"),
  Connections: msg("Environments"),
  ConnectionsNew: msg("Connect an environment"),
};

// Thread settings keep the Duo's vertical bar so close, search and filter sit in the rail.
// The picker stack spans the sheet so its header reaches the rail, and insets its content.
const THREAD_SETTINGS_ROUTE = sheetRoute({
  detent: "full",
  header: "none",
  android: "card",
  spansRail: true,
});

// Search sheets push on Android, where a formSheet leaves the list's header peeking above it
// once the keyboard opens.
const SEARCH_SHEET_ROUTE = sheetRoute({ detent: "full", android: "card", itemStyle: "editor" });

const SETTINGS_SCREENS = {
  Settings: createNativeStackScreen({
    screen: SettingsRouteScreen,
    linking: "settings",
    options: {
      ...pageRoute({ itemStyle: "standard", root: true }),
      ...(Platform.OS === "android" ? { animation: "none" as const } : {}),
    },
  }),
  SettingsNotifications: createNativeStackScreen({
    screen: SettingsNotificationsRouteScreen,
    linking: "settings/notifications",
    options: settingsPage(),
  }),
  SettingsEnvironments: createNativeStackScreen({
    screen: SettingsEnvironmentsRouteScreen,
    linking: { path: "settings/environments", alias: ["settings/connections"] },
    options: settingsPage(),
  }),
  SettingsEnvironmentDetail: createNativeStackScreen({
    screen: SettingsEnvironmentDetailRouteScreen,
    linking: "settings/environments/:environmentId",
    options: settingsPage(),
  }),
  SettingsFleet: createNativeStackScreen({
    screen: SettingsFleetRouteScreen,
    linking: "settings/fleet",
    options: settingsPage(),
  }),
  SettingsFleetAddComputer: createNativeStackScreen({
    screen: SettingsFleetAddComputerRouteScreen,
    options: settingsPage(),
  }),
  SettingsFleetJoin: createNativeStackScreen({
    screen: SettingsFleetJoinRouteScreen,
    options: settingsPage(),
  }),
  SettingsAccess: createNativeStackScreen({
    screen: SettingsAccessRouteScreen,
    linking: "settings/access",
    options: settingsPage(),
  }),
  SettingsAccessPermissions: createNativeStackScreen({
    screen: SettingsAccessPermissionsRouteScreen,
    options: settingsPage(),
  }),
  SettingsPairingLink: createNativeStackScreen({
    screen: SettingsPairingLinkRouteScreen,
    options: settingsPage(),
  }),
  SettingsLinkEnvironment: createNativeStackScreen({
    screen: SettingsLinkEnvironmentRouteScreen,
    options: settingsPage(),
  }),
  SettingsLinkedEnvironments: createNativeStackScreen({
    screen: SettingsLinkedEnvironmentsRouteScreen,
    options: settingsPage(),
  }),
  SettingsEnvironmentRoute: createNativeStackScreen({
    screen: SettingsConnectionRouteScreen,
    options: settingsPage(),
  }),
  SettingsEnvironmentDiagnosis: createNativeStackScreen({
    screen: SettingsEnvironmentDiagnosisRouteScreen,
    options: settingsPage(),
  }),
  // Old links to New threads and Agent behavior open Threads, which absorbed them.
  SettingsEnvironmentNewThreads: createNativeStackScreen({
    screen: SettingsThreadsRouteScreen,
    linking: "settings/new-threads",
    options: settingsPage(),
  }),
  SettingsEnvironmentSourceControl: createNativeStackScreen({
    screen: SettingsEnvironmentSourceControlRouteScreen,
    linking: "settings/source-control",
    options: settingsPage(),
  }),
  SettingsSourceControlHost: createNativeStackScreen({
    screen: SettingsSourceControlHostRouteScreen,
    options: settingsPage(),
  }),
  SettingsSourceControlProvider: createNativeStackScreen({
    screen: SettingsSourceControlProviderRouteScreen,
    options: settingsPage(),
  }),
  SettingsIssueTrackerOverview: createNativeStackScreen({
    screen: SettingsIssueTrackerOverviewRouteScreen,
    options: settingsPage(),
  }),
  SettingsIssueTracker: createNativeStackScreen({
    screen: SettingsIssueTrackerRouteScreen,
    options: settingsPage(),
  }),
  SettingsEnvironmentAgentBehavior: createNativeStackScreen({
    screen: SettingsThreadsRouteScreen,
    linking: "settings/agent-behavior",
    options: settingsPage(),
  }),
  SettingsWorktrees: createNativeStackScreen({
    screen: SettingsWorktreesRouteScreen,
    linking: "settings/worktrees",
    options: settingsPage(),
  }),
  SettingsDiffs: createNativeStackScreen({
    screen: SettingsDiffsRouteScreen,
    linking: "settings/diffs",
    options: settingsPage(),
  }),
  SettingsProviderAccounts: createNativeStackScreen({
    screen: SettingsProviderAccountsRouteScreen,
    linking: { path: "settings/provider-accounts", alias: ["settings/providers"] },
    options: settingsPage(),
  }),
  SettingsProviderEnvironments: createNativeStackScreen({
    screen: SettingsProviderEnvironmentsRouteScreen,
    options: settingsPage(),
  }),
  SettingsUsageSource: createNativeStackScreen({
    screen: SettingsUsageSourceRouteScreen,
    options: settingsPage(),
  }),
  SettingsProviderSessions: createNativeStackScreen({
    screen: SettingsProviderSessionsRouteScreen,
    options: settingsPage(),
  }),
  SettingsProvider: createNativeStackScreen({
    screen: SettingsProviderRouteScreen,
    options: settingsPage(),
  }),
  SettingsProviderModels: createNativeStackScreen({
    screen: SettingsProviderModelsRouteScreen,
    options: settingsPage(),
  }),
  SettingsEnvironmentMaintenance: createNativeStackScreen({
    screen: SettingsEnvironmentMaintenanceRouteScreen,
    linking: { path: "settings/maintenance", alias: ["settings/storage"] },
    options: settingsPage(),
  }),
  SettingsThreads: createNativeStackScreen({
    screen: SettingsThreadsRouteScreen,
    linking: {
      path: "settings/thread-preferences",
      alias: ["settings/threads", "settings/labs", "settings/beta"],
    },
    options: settingsPage(),
  }),
  SettingsAbout: createNativeStackScreen({
    screen: SettingsAboutRouteScreen,
    linking: "settings/about",
    options: settingsPage(),
  }),
  SettingsEnvironmentNew: createNativeStackScreen({
    screen: ConnectionsNewRouteScreen,
    linking: "settings/environment-new",
    options: settingsPage(),
  }),
  SettingsArchive: createNativeStackScreen({
    screen: ArchivedThreadsRouteScreen,
    linking: { path: "settings/archive", alias: ["settings/archived"] },
    options: settingsPage(),
  }),
  SettingsNavigation: createNativeStackScreen({
    screen: SettingsNavigationRouteScreen,
    linking: "settings/navigation-tabs",
    options: settingsPage(),
  }),
  SettingsThreadRows: createNativeStackScreen({
    screen: SettingsThreadRowsRouteScreen,
    linking: "settings/thread-rows",
    options: settingsPage(),
  }),
  SettingsAppearance: createNativeStackScreen({
    screen: SettingsAppearanceRouteScreen,
    linking: "settings/appearance",
    options: settingsPage(),
  }),
  SettingsProjectGrouping: createNativeStackScreen({
    screen: SettingsProjectGroupingRouteScreen,
    linking: "settings/project-grouping",
    options: settingsPage(),
  }),
  SettingsOrganization: createNativeStackScreen({
    screen: SettingsProjectGroupingRouteScreen,
    linking: { path: "settings/organization", alias: ["settings/general"] },
    options: settingsPage(),
  }),
  SettingsLanguage: createNativeStackScreen({
    screen: SettingsLanguageRouteScreen,
    linking: "settings/language",
    options: settingsPage(),
  }),
  SettingsProjectOverview: createNativeStackScreen({
    screen: SettingsProjectOverviewRouteScreen,
    linking: { path: "settings/project", alias: ["settings/projects"] },
    options: settingsPage(),
  }),
  SettingsKeyboard: createNativeStackScreen({
    screen: SettingsKeyboardRouteScreen,
    linking: { path: "settings/keyboard", alias: ["settings/keybindings"] },
    options: settingsPage(),
  }),
  SettingsVoice: createNativeStackScreen({
    screen: SettingsVoiceRouteScreen,
    linking: { path: "settings/voice", alias: ["settings/voice-transcription"] },
    options: settingsPage(),
  }),
  SettingsVoiceModels: createNativeStackScreen({
    screen: SettingsVoiceModelsRouteScreen,
    options: SEARCH_SHEET_ROUTE,
  }),
  SettingsFollowUp: createNativeStackScreen({
    screen: SettingsFollowUpRouteScreen,
    linking: { path: "settings/follow-ups", alias: ["settings/chat"] },
    options: settingsPage(),
  }),
  SettingsTools: createNativeStackScreen({
    screen: SettingsToolsRouteScreen,
    linking: "settings/tools",
    options: settingsPage(),
  }),
  SettingsToolsServer: createNativeStackScreen({
    screen: SettingsToolsServerRouteScreen,
    options: settingsPage(),
  }),
  SettingsScheduledTasks: createNativeStackScreen({
    screen: SettingsScheduledTasksRouteScreen,
    linking: "settings/scheduled-tasks",
    options: {
      ...settingsPage(),
      headerTitleStyle: { fontSize: 16, fontWeight: "800" },
    },
  }),
  SettingsScheduledTaskNew: createNativeStackScreen({
    screen: SettingsScheduledTaskNewRouteScreen,
    linking: "settings/scheduled-tasks/new",
    options: settingsPage(),
  }),
  SettingsScheduledTaskEdit: createNativeStackScreen({
    screen: SettingsScheduledTaskEditRouteScreen,
    options: settingsPage(),
  }),
  SettingsScheduledTaskBranch: createNativeStackScreen({
    screen: ScheduledTaskBranchPickerRouteScreen,
    options: settingsPage(),
  }),
  SettingsScheduledTaskRepositories: createNativeStackScreen({
    screen: ScheduledTaskRepositoriesPickerRouteScreen,
    options: settingsPage(),
  }),
  SettingsScheduledTaskThread: createNativeStackScreen({
    screen: ScheduledTaskThreadPickerRouteScreen,
    options: settingsPage(),
  }),
  SettingsModelPicker: createNativeStackScreen({
    screen: SettingsModelPickerRouteScreen,
    options: THREAD_SETTINGS_ROUTE,
  }),
  SettingsModel: createNativeStackScreen({
    screen: SettingsModelRouteScreen,
    options: THREAD_SETTINGS_ROUTE,
  }),
  SettingsScheduledTaskModel: createNativeStackScreen({
    screen: ScheduledTaskModelPickerRouteScreen,
    options: THREAD_SETTINGS_ROUTE,
  }),
  SettingsClientStorage: createNativeStackScreen({
    screen: SettingsClientStorageRouteScreen,
    linking: "settings/client-storage",
    options: settingsPage(),
  }),
  SettingsDiagnostics: createNativeStackScreen({
    screen: SettingsDiagnosticsRouteScreen,
    linking: "settings/diagnostics",
    options: settingsPage(),
  }),
  // No path: its params are a tap-time snapshot (wall-clock `now`, local filter, freshly
  // aggregated pools), and React Navigation would round-trip them through the URL as a
  // permanently stale query string.
  SettingsUsageAccount: createNativeStackScreen({
    screen: UsageLimitAccountScreen,
    options: settingsPage(),
  }),
  SettingsOpenSourceLicenses: createNativeStackScreen({
    screen: SettingsOpenSourceLicensesRouteScreen,
    linking: "settings/open-source-licenses",
    options: settingsPage(),
  }),
  SettingsOpenSourceLicense: createNativeStackScreen({
    screen: SettingsOpenSourceLicenseRouteScreen,
    linking: "settings/open-source-licenses/:entryKey",
    options: settingsPage(),
  }),
  SettingsUsage: createNativeStackScreen({
    screen: UsageRouteScreen,
    linking: "settings/usage",
    options: settingsPage(),
  }),
};

// A nested stack means a second UINavigationController with its own UINavigationBar, which breaks
// iOS 26's shared-header morphing between Home and Thread (each pair inside one bar morphs;
// across two bars the whole screen slides).
const THREAD_LINKING_PREFIX = "threads/:environmentId/:threadId";

export function rootPathnameFromState(state: NavigationState): string {
  // A route param without its own path segment, such as a terminal's id, lands in the query.
  const path = getPathFromState(state, navigationPathConfig).split("?", 1)[0]!;
  return path.startsWith("/") ? path : `/${path}`;
}

function workspaceLocationFromState(state: NavigationState) {
  const routes = state.routes.filter((route) => !isWorkspaceOverlayRoute(route.name));
  const effectiveState =
    routes.length > 0 && routes.length !== state.routes.length
      ? ({ ...state, routes, index: routes.length - 1 } as NavigationState)
      : state;
  const route = effectiveState.routes[effectiveState.index];
  return {
    pathname: rootPathnameFromState(effectiveState),
    routeKey: route?.key,
    routeName: route?.name,
  };
}

function RootStackLayout(props: {
  readonly children: React.ReactNode;
  readonly state: NavigationState;
}) {
  // Keyboard commands follow the top route; the workspace layout follows the
  // thread beneath overlay sheets.
  const pathname = rootPathnameFromState(props.state);
  const workspaceLocation = workspaceLocationFromState(props.state);
  const settingsOpen = settingsOpenIn(
    props.state.routes
      .slice(0, props.state.index + 1)
      .filter((route) => !isWorkspaceOverlayRoute(route.name)),
  );
  // The topmost draft route stays served while a pushed live Thread covers it.
  const draftRoute = props.state.routes.findLast(isDraftThreadRoute);
  const draftRouteOnTop =
    draftRoute !== undefined &&
    props.state.routes.findLast((route) => route.name === "Thread") === draftRoute;

  return (
    <ServedNewTaskRouteProvider route={draftRoute} active={draftRouteOnTop}>
      <HardwareKeyboardCommandProvider pathname={pathname}>
        <ShowcaseReadyMarker />
        <SettingsEnvironmentFilterProvider open={settingsOpen}>
          <AndroidWorkspaceTabsProvider state={props.state}>
            <AdaptiveWorkspaceLayout
              pathname={workspaceLocation.pathname}
              workspaceRouteKey={workspaceLocation.routeKey}
              workspaceRouteName={workspaceLocation.routeName}
            >
              {props.children}
              <HardwareKeyboardCommandOverlay />
            </AdaptiveWorkspaceLayout>
          </AndroidWorkspaceTabsProvider>
        </SettingsEnvironmentFilterProvider>
      </HardwareKeyboardCommandProvider>
    </ServedNewTaskRouteProvider>
  );
}

function NotFoundScreen() {
  const navigation = useNavigation();
  const gt = useGT();
  const screenBgStyle = StyleSheet.flatten(useResolveClassNames("bg-screen"));

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{
        flexGrow: 1,
        alignItems: "center",
        justifyContent: "center",
        gap: 16,
        paddingHorizontal: 24,
        paddingVertical: 32,
      }}
      style={[{ flex: 1 }, screenBgStyle]}
    >
      <Text textRole="title" className="font-supaterm-bold text-foreground" selectable>
        <T>Route not found</T>
      </Text>
      <View>
        <Button
          tone="primary"
          label={gt`Return home`}
          onPress={() => navigation.dispatch(StackActions.replace("Home"))}
        />
      </View>
    </ScrollView>
  );
}

const RootStackConfig = createWorkspaceStackNavigator({
  initialRouteName: "Home",
  UNSTABLE_router: workspaceDetailRouter,
  // React Navigation calls layouts as plain functions inside its own render. Passing a
  // compiled component directly would put its memo cache among the navigator's hooks.
  layout: (props) => <RootStackLayout {...props} />,
  screenOptions: {
    headerShown: false,
    statusBarHidden: Platform.OS === "ios" ? false : undefined,
  },
  screens: {
    ...(__DEV__
      ? {
          ComponentCatalog: createNativeStackScreen({
            screen: ComponentCatalogScreen,
            linking: "dev/components",
          }),
        }
      : {}),
    Home: createNativeStackScreen({
      screen: WorkspaceRootScreen,
      linking: "",
      listeners: ({ navigation }) => ({
        transitionStart: ({ data }) => recordHomeTransitionStart(data.closing),
        transitionEnd: ({ data }) => recordHomeTransitionEnd(data.closing, navigation.isFocused()),
        focus: recordHomeFocus,
      }),
      options: {
        ...pageRoute({ duoMinimize: "never", root: true }),
        contentStyle: { backgroundColor: "transparent" },
        ...getCompactBrandHeaderOptions(),
      },
    }),
    PullRequest: createNativeStackScreen({
      screen: PullRequestRouteScreen,
      linking: {
        path: "pull-requests/:environmentId/:projectId/:repository/:number",
        parse: { number: Number },
      },
      options: pageRoute({ duoMinimize: "never" }),
    }),
    PullRequestGuideStop: createNativeStackScreen({
      screen: PullRequestGuideStopScreen,
      options: pageRoute(),
    }),
    PullRequestFile: createNativeStackScreen({
      screen: PullRequestFileRouteScreen,
      options: pageRoute(),
    }),
    PullRequestFiles: createNativeStackScreen({
      screen: PullRequestFilesSheet,
      options: sheetRoute({ detent: 0.6 }),
    }),
    PullRequestReviewers: createNativeStackScreen({
      screen: PullRequestReviewersScreen,
      options: sheetRoute({ detent: 0.75, itemStyle: "editor", duoMinimize: "never" }),
    }),
    PullRequestLabels: createNativeStackScreen({
      screen: PullRequestLabelsScreen,
      options: SEARCH_SHEET_ROUTE,
    }),
    PullRequestFilterSearch: createNativeStackScreen({
      screen: PullRequestFilterSearchScreen,
      options: SEARCH_SHEET_ROUTE,
    }),
    PullRequestDiscussion: createNativeStackScreen({
      screen: PullRequestDiscussionScreen,
      options: pageRoute(),
    }),
    PullRequestInlineComment: createNativeStackScreen({
      screen: PullRequestInlineCommentScreen,
      options: sheetRoute({ detent: 0.75, android: "fullScreen" }),
    }),
    PullRequestReview: createNativeStackScreen({
      screen: PullRequestReviewSheet,
      options: sheetRoute({ detent: 0.75, androidFit: true }),
    }),
    PullRequestEdit: createNativeStackScreen({
      screen: PullRequestEditScreen,
      options: sheetRoute({ detent: 0.75, androidFit: true }),
    }),
    Issue: createNativeStackScreen({
      screen: IssueRouteScreen,
      linking: "issues/:environmentId/:projectId/:tracker/:scope/:issueKey",
      options: pageRoute({ duoMinimize: "never" }),
    }),
    IssueEdit: createNativeStackScreen({
      screen: IssueEditScreen,
      options: sheetRoute({ detent: 0.75, androidFit: true }),
    }),
    IssueLabels: createNativeStackScreen({
      screen: IssueLabelsScreen,
      options: SEARCH_SHEET_ROUTE,
    }),
    IssueAssignees: createNativeStackScreen({
      screen: IssueAssigneesScreen,
      options: SEARCH_SHEET_ROUTE,
    }),
    IssueFilterSearch: createNativeStackScreen({
      screen: IssueFilterSearchScreen,
      options: SEARCH_SHEET_ROUTE,
    }),
    Thread: createNativeStackScreen({
      screen: ThreadRouteScreen,
      linking: { path: THREAD_LINK_PATH, alias: ["new/draft"] },
      options: { ...pageRoute({ duoMinimize: "onScrollUp" }), headerTitleStyle: undefined },
    }),
    SideChatDraft: createNativeStackScreen({
      screen: SideChatDraftRouteScreen,
      options: pageRoute(),
    }),
    NewTaskProject: createNativeStackScreen({
      screen: NewTaskRouteScreen,
      linking: { path: "new", alias: ["new/project"] },
      options: pageRoute(),
    }),
    DraftProjectSheet: createNativeStackScreen({
      screen: DraftProjectSheet,
      options: sheetRoute({ detent: 0.65, android: "fullScreen", itemStyle: "editor" }),
    }),
    NewTaskEnvironment: createNativeStackScreen({
      linking: "new/draft/environment",
      screen: NewTaskEnvironmentPickerRouteScreen,
      options: sheetRoute({ detent: 0.55, androidMaxDetent: 0.9 }),
    }),
    NewTaskBranch: createNativeStackScreen({
      linking: "new/draft/branch",
      screen: NewTaskBranchPickerRouteScreen,
      options: SEARCH_SHEET_ROUTE,
    }),
    NewTaskRepositories: createNativeStackScreen({
      linking: "new/draft/repositories",
      screen: NewTaskRepositoriesPickerRouteScreen,
      options: sheetRoute({ detent: 0.55, androidMaxDetent: 0.9 }),
    }),
    AddProject: createNativeStackScreen({
      linking: "new/add-project",
      screen: AddProjectSourceRoute,

      options: pageRoute(),
    }),
    AddProjectRepository: createNativeStackScreen({
      linking: "new/add-project/repository",
      screen: AddProjectRepositoryRoute,
      options: pageRoute(),
    }),
    AddProjectDestination: createNativeStackScreen({
      linking: "new/add-project/destination",
      screen: AddProjectDestinationRoute,
      options: pageRoute(),
    }),
    AddProjectLocal: createNativeStackScreen({
      linking: "new/add-project/local",
      screen: AddProjectLocalRoute,
      options: pageRoute(),
    }),
    AddProjectNew: createNativeStackScreen({
      linking: "new/add-project/new",
      screen: AddProjectNewRoute,
      options: pageRoute(),
    }),
    NewTaskFiles: createNativeStackScreen({
      linking: "new/draft/files",
      screen: ThreadFilesTreeScreen,
      options: pageRoute({ header: "solid" }),
    }),
    NewTaskFile: createNativeStackScreen({
      linking: `new/draft/files/${FILE_PATH_LINK_PARAM}`,
      screen: ThreadFileScreen,
      options: pageRoute({ header: "solid" }),
    }),
    NewTaskAttachment: createNativeStackScreen({
      screen: AttachmentFileScreen,
      linking: "new/draft/attachments/:attachmentId",
      options: pageRoute({ header: "solid" }),
    }),
    NewTaskThreadSettings: createNativeStackScreen({
      screen: NewTaskThreadSettingsRouteScreen,
      linking: "new/draft/settings",
      options: THREAD_SETTINGS_ROUTE,
    }),
    ThreadTerminal: createNativeStackScreen({
      screen: ThreadTerminalRouteScreen,
      linking: `${THREAD_LINKING_PREFIX}/terminal`,
      options: pageRoute({ header: "solid" }),
    }),
    ThreadInspectorFullscreen: createNativeStackScreen({
      screen: FullscreenThreadRouteScreen,
      options: modalRoute({ header: "glass", itemStyle: "editor", duoMinimize: "onScrollUp" }),
    }),
    ThreadDevicePreview: createNativeStackScreen({
      screen: DevicePreviewRouteScreen,
      linking: `${THREAD_LINKING_PREFIX}/devices`,
      options: {
        ...immersiveRoute({ hideSystemBars: true }),
        statusBarHidden: Platform.OS === "ios" ? true : undefined,
      },
    }),
    ThreadBrowserPreview: createNativeStackScreen({
      screen: BrowserPreviewRouteScreen,
      linking: `${THREAD_LINKING_PREFIX}/browser`,
      options: immersiveRoute({ fullWidth: true }),
    }),
    ThreadLocalPreview: createNativeStackScreen({
      screen: LocalPreviewRouteScreen,
      linking: "environments/:environmentId/local-preview",
      options: immersiveRoute({ fullWidth: true }),
    }),
    ThreadReview: createNativeStackScreen({
      screen: ReviewSheet,
      linking: `${THREAD_LINKING_PREFIX}/review`,
      options: pageRoute(),
    }),
    AssistantAnnotation: createNativeStackScreen({
      screen: AssistantAnnotationOverlay,
      options: overlayRoute(),
    }),
    ThreadReviewComment: createNativeStackScreen({
      screen: ReviewCommentComposerSheet,
      linking: `${THREAD_LINKING_PREFIX}/review-comment`,
      options: sheetRoute({ detent: 0.55, android: "fullScreen" }),
    }),
    ThreadArtifacts: createNativeStackScreen({
      screen: ThreadArtifactsScreen,
      linking: `${THREAD_LINKING_PREFIX}/artifacts`,
      options: pageRoute(),
    }),
    ThreadFiles: createNativeStackScreen({
      screen: ThreadFilesTreeScreen,
      linking: `${THREAD_LINKING_PREFIX}/files`,
      options: pageRoute(),
    }),
    ThreadFile: createNativeStackScreen({
      screen: ThreadFileScreen,
      linking: `${THREAD_LINKING_PREFIX}/files/${FILE_PATH_LINK_PARAM}`,
      options: pageRoute(),
    }),
    ThreadMcpApp: createNativeStackScreen({
      screen: McpAppFullscreenScreen,
      linking: `${THREAD_LINKING_PREFIX}/apps/:itemId`,
      options: { ...modalRoute({ header: "solid" }), gestureEnabled: false },
    }),
    ThreadAttachment: createNativeStackScreen({
      screen: AttachmentFileScreen,
      linking: `${THREAD_LINKING_PREFIX}/attachments/:attachmentId`,
      options: pageRoute({ header: "solid" }),
    }),
    MermaidDiagram: createNativeStackScreen({
      screen: MermaidDiagramScreen,
      options: pageRoute({ header: "solid", title: "Mermaid" }),
    }),
    ThreadReasoningSheet: createNativeStackScreen({
      screen: ThreadReasoningRouteScreen,
      options: sheetRoute({ detent: 0.5, androidMaxDetent: 0.9 }),
    }),
    ThreadSettingsSheet: createNativeStackScreen({
      screen: ExistingThreadSettingsRouteScreen,
      options: THREAD_SETTINGS_ROUTE,
    }),
    ThreadQueue: createNativeStackScreen({
      screen: ThreadQueueSheet,
      options: sheetRoute({ detent: 0.4, header: "none", androidFit: true, fixed: true }),
    }),
    WorkflowRun: createNativeStackScreen({
      screen: WorkflowRunRouteScreen,
      linking: { path: "workflows/:environmentId/:runId" },
      options: pageRoute(),
    }),
    WorkflowStep: createNativeStackScreen({
      screen: WorkflowStepSheet,
      options: sheetRoute({ detent: 0.6, androidMaxDetent: 0.95 }),
    }),
    ThreadBackgroundWork: createNativeStackScreen({
      screen: ThreadBackgroundWorkSheet,
      options: sheetRoute({ detent: 0.82, androidMaxDetent: 0.95 }),
    }),
    ThreadGroupEdit: createNativeStackScreen({
      screen: ThreadGroupEditSheet,
      options: sheetRoute({ detent: 0.82, itemStyle: "editor" }),
    }),
    ThreadAgents: createNativeStackScreen({
      screen: ThreadAgentsSheet,
      options: sheetRoute({ detent: 0.5, androidMaxDetent: 0.9 }),
    }),
    LinkedThread: createNativeStackScreen({
      screen: LinkedThreadSheet,
      options: sheetRoute({ detent: 0.9, android: "fullScreen" }),
    }),
    ThreadGuestShare: createNativeStackScreen({
      screen: ThreadGuestShareSheet,
      options: sheetRoute({ detent: 0.65 }),
    }),
    ThreadWorkspaceFolder: createNativeStackScreen({
      screen: ThreadWorkspaceFolderRoute,
      options: pageRoute(),
    }),
    ThreadWorkspace: createNativeStackScreen({
      screen: ThreadWorkspaceSheet,
      options: sheetRoute({ detent: 0.62, androidMaxDetent: 0.9 }),
    }),
    ThreadHandoff: createNativeStackScreen({
      screen: ThreadHandoffSheet,
      options: sheetRoute({ detent: 0.5, androidMaxDetent: 0.9 }),
    }),
    // Maximized from the inspector, like ThreadInspectorFullscreen.
    LinkedThreadFullscreen: createNativeStackScreen({
      screen: LinkedThreadSheet,
      options: modalRoute({ header: "glass", itemStyle: "editor", duoMinimize: "onScrollUp" }),
    }),
    GitOverview: createNativeStackScreen({
      screen: GitOverviewSheet,
      linking: `${THREAD_LINKING_PREFIX}/git`,
      options: sheetRoute({ detent: 0.55 }),
    }),
    ThreadPullRequests: createNativeStackScreen({
      screen: ThreadPullRequestsSheet,
      linking: `${THREAD_LINKING_PREFIX}/pull-requests`,
      options: sheetRoute({ detent: 0.55 }),
    }),
    GitCommit: createNativeStackScreen({
      screen: GitCommitSheet,
      linking: `${THREAD_LINKING_PREFIX}/git/commit`,
      options: sheetRoute({ detent: 0.8, androidFit: true }),
    }),
    GitBranches: createNativeStackScreen({
      screen: GitBranchesSheet,
      linking: `${THREAD_LINKING_PREFIX}/git/branches`,
      options: sheetRoute({ detent: 0.55, androidFit: true }),
    }),
    GitConfirm: createNativeStackScreen({
      screen: GitConfirmSheet,
      linking: `${THREAD_LINKING_PREFIX}/git-confirm`,
      options: sheetRoute({ detent: 0.55, maxDetent: 0.7, androidFit: true }),
    }),
    ...SETTINGS_SCREENS,
    SettingsLegal: createNativeStackScreen({
      screen: SettingsLegalRouteScreen,
      linking: "settings/legal",
      options: modalRoute({ header: "solid" }),
    }),
    LegalDocument: createNativeStackScreen({
      screen: LegalDocumentRouteScreen,
      options: modalRoute({ header: "solid" }),
    }),
    Welcome: createNativeStackScreen({
      screen: WelcomeRouteScreen,
      options: { ...immersiveRoute({ spansRail: true }), animation: "none" },
    }),
    Connections: createNativeStackScreen({
      screen: ConnectionsRouteScreen,
      linking: "connections",
      options: sheetRoute({
        detent: 0.55,
        maxDetent: 0.7,
        android: "card",
      }),
    }),
    ConnectionsNew: createNativeStackScreen({
      screen: ConnectionsNewRouteScreen,
      linking: "connections/new",
      options: sheetRoute({ detent: 0.55, maxDetent: 0.7 }),
    }),
    NotFound: createNativeStackScreen({
      screen: NotFoundScreen,
      linking: "*",
    }),
  },
});

type GuardedScreenLayoutProps = {
  readonly children: ReactNode;
  readonly route: { readonly name: string; readonly params?: object | undefined };
};

function GuardedScreenLayout(props: GuardedScreenLayoutProps) {
  return (
    <RenderErrorBoundary
      resetKeys={[props.route.params]}
      renderFallback={(fallback) => (
        <ScreenRenderFallback {...fallback} routeName={props.route.name} />
      )}
    >
      {props.children}
    </RenderErrorBoundary>
  );
}

// React Navigation calls screen layouts as plain functions inside its own render. Passing a
// compiled component directly would put its memo cache among the navigator's hooks.
function renderGuardedScreenLayout(props: GuardedScreenLayoutProps) {
  return <GuardedScreenLayout {...props} />;
}

function ScreenRenderFallback(props: RenderFailureProps & { readonly routeName: string }) {
  const navigation = useNavigation();
  const gt = useGT();
  const exit = navigation.canGoBack()
    ? { label: gt`Go back`, onPress: () => navigation.goBack() }
    : props.routeName === "Home"
      ? // Home itself failed, and the Settings list renders inside it; open a Settings page.
        {
          label: gt`Open settings`,
          onPress: () => openSettings(navigation, DEFAULT_SETTINGS_PAGE),
        }
      : {
          label: gt`Return home`,
          onPress: () => navigation.dispatch(StackActions.replace("Home")),
        };

  return <RenderFailureView {...props} exit={exit} />;
}

registerPresentedRoutes(
  Object.entries(RootStackConfig.config.screens ?? {}).flatMap(([name, screen]) => {
    const options = (screen as { readonly options?: unknown }).options;
    return options && typeof options === "object" && isPresentedRoute(options) ? [name] : [];
  }),
);

export const RootStack = RootStackConfig.with(function AdaptiveRootStack({ Navigator }) {
  const { width, height } = useWindowDimensions();
  const { themeAppearance } = useAppearancePreferences();
  const nativeMetrics = useNativeLayoutMetrics();
  const usesSplitView = deriveLayout({ width, height, nativeMetrics }).usesSplitView;
  const resolve = useMessages();
  const columnsReady = useNativeWorkspaceColumnsReady();
  // Until the navigator mounts, navigation is not ready, so the launch splash stays up.
  if (!columnsReady) return null;

  return (
    <Navigator
      screenLayout={renderGuardedScreenLayout}
      screenOptions={({ route, navigation }) => {
        const statusBarStyle = themeAppearance === "dark" ? "light" : "dark";
        const statusBarOptions = Platform.OS === "ios" ? ({ statusBarStyle } as const) : {};
        const title =
          ROUTE_TITLES[route.name] === undefined ? undefined : resolve(ROUTE_TITLES[route.name]);
        return {
          ...(title === undefined ? {} : { title }),
          ...(Platform.OS === "android"
            ? {
                animation: androidWorkspaceDestinationAnimation(
                  route,
                  navigation.getState().routes,
                  usesSplitView,
                ),
              }
            : statusBarOptions),
        };
      }}
    />
  );
});

type RootStackType = typeof RootStack;

const navigationPathConfig = {
  screens: createPathConfigForStaticNavigation(RootStack) ?? {},
};

declare module "@react-navigation/native" {
  interface RootNavigator extends RootStackType {}
}
