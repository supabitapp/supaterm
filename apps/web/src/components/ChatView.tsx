import {
  composerRequiresModifier,
  composerShortcutEmpty,
} from "@supaterm/client-runtime/composer-shortcut-context";
import { thrownErrorMessage } from "@supaterm/client-runtime/errors";
import { resolveThreadOrigin } from "@supaterm/client-runtime/thread-origin";
import { useThreadTitle } from "../state/threadTitles";
import {
  threadHandoffSendBlockReason,
  useThreadHandoffBannerItem,
} from "./chat/ThreadHandoffBanner";

import { resolveTerminalSessionLabel } from "@supaterm/shared/terminalLabelsCopy";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { ChildThreadApprovals } from "./chat/ChildThreadApprovals";
import { ThreadSideChatsRow } from "./chat/ThreadSideChatsRow";
import { workspaceAreaProps } from "../lib/workspaceFocus";
import { canQueueComposerMessageAtom } from "../state/composerQueue";
import {
  pendingThreadCreationMessage,
  resolvePendingThreadCreation,
} from "@supaterm/client-runtime/pending-thread-creation";
import {
  pendingOutboxMessage,
  pendingThreadCreation as presentPendingThreadCreation,
  type WebPendingThreadCreation,
} from "../state/pendingThreadCreation";
import { useThreadOutboxAttachments } from "../state/threadOutboxEditing";
import { ThreadFind, ThreadFindCanvas } from "./chat/ThreadFindProvider";
import { closeThreadFind, openThreadFind, useThreadFindOpen } from "./chat/threadFindStore";
import { useUsageLimitRecoveryBannerItem } from "./chat/UsageLimitRecoveryBanner";
import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";
import { resolveNewThreadModelSelection } from "@supaterm/shared/usageLimits";
import { queuedRunEditBlockedReason } from "@supaterm/client-runtime/queued-run-edit";
import { useFocusComposerOnThreadOpen } from "./chat/useFocusComposerOnThreadOpen";
import {
  announcedRun,
  isDetailBehindShell,
} from "@supaterm/client-runtime/state/thread-activity-announcement";
import {
  deriveAvailableRevertTurnCounts,
  presentThreadShellFromProjection,
  type LocalThreadErrorEntry,
  isThreadEnvironmentLocked,
  makeThreadErrorSetter,
  resolveDraftHeroState,
  resolveThreadErrorBanner,
} from "./ChatView.logic";
import { useQueuedRunEditWithOutbox } from "./chat/useQueuedRunEditWithOutbox";
import { environmentFileUploadLimit } from "./chat/composerAttachmentFiles";
import { ThreadVisitWatermark } from "./chat/ThreadVisitWatermark";
import { ChatTerminalDrawers } from "./chat/ChatTerminalDrawers";
import { RightPanelTerminalReconciler } from "./PersistentThreadTerminals";
import { ChatRightPanel } from "./chat/ChatRightPanel";
import type { RightPanelTabsHandle } from "./RightPanelTabs";
import { threadCanStartHandoff } from "@supaterm/client-runtime/state/peerLinks";
import { canMoveThreadWorkspaceAtom } from "../state/threadWorkspace";
import { MissingWorkspaceWarning } from "./chat/ThreadWorkspaceDialog";
import { ChatBannerLane } from "./chat/ChatBannerLane";
import { useComposerFocus } from "./chat/useComposerFocus";
import { useProjectCloneBanner } from "./chat/useProjectCloneBanner";
import { useTimelineFollow } from "./chat/useTimelineFollow";
import { useTimelineRewind } from "./chat/useTimelineRewind";
import { useComposerSelection } from "./chat/useComposerSelection";
import { useRightPanelActions } from "./chat/useRightPanelActions";
import { useThreadLifecycle } from "./chat/useThreadLifecycle";
import { useComposerSend } from "./chat/useComposerSend";
import { useSideChat, useSideChatBlockedReason } from "./chat/useSideChat";
import { SideChatHeaderActions } from "./chat/SideChatHeaderActions";
import { useComposerResume } from "./chat/useComposerResume";
import { useSkipWorktree } from "./chat/useSkipWorktree";
import { skippableWorktreePrompt } from "@supaterm/client-runtime/worktree-setup";
import { type TerminalLaunchContext, useChatTerminalActions } from "./chat/useChatTerminalActions";
import { useDraftEnvironmentRouting } from "./chat/useDraftEnvironmentRouting";
import { branchMismatchBannerItem, extensionStatusBannerItem } from "./chat/ThreadActivityBanners";
import {
  type EnvironmentUnavailableState,
  useSystemComposerBanners,
} from "./chat/useSystemComposerBanners";
import { usePasteToFocusComposer } from "./chat/usePasteToFocusComposer";
import { useDraftHeroLayoutTransition } from "./chat/useDraftHeroLayoutTransition";
import { draftFanoutSelectionsAtom, draftSendState } from "./chat/chatViewSend";
import { recallCheckoutIsRepo, rememberCheckoutIsRepo } from "./ChatView.logic";
import { useAddProjectTargets } from "../hooks/useAddProjectTargets";
import { useProjectActions } from "../hooks/useProjectActions";
import { useLogicalProjectEnvironments } from "../hooks/useLogicalProjectEnvironments";
import { useStableCallback } from "../hooks/useStableCallback";
import { useProjectScriptEditing } from "./chat/useProjectScriptEditing";
import {
  ThreadDetailsPanelHost,
  ThreadFilePreviewDialogHost,
  ThreadRightPanelSurfaceContent,
  ThreadWorkspaceMutationIdProvider,
} from "./chat/ThreadWorkspaceReaders";
import {
  filterNonRolledBackSubagentShells,
  hasAnyThreadSubagents,
  partitionProjectionSubagents,
} from "@supaterm/client-runtime/state/thread-subagents";
import {
  deriveProactiveSubagentsKey,
  hasActiveFamilySubagents,
} from "./chat/threadSubagentsPanel.logic";
import { subagentRequest } from "@supaterm/client-runtime/state/threads";
import { usePendingThreadRequestsWithTimerPause } from "./chat/usePendingThreadRequestsWithTimerPause";
import { createWorktreeWhileTyping } from "@supaterm/client-runtime/state/vcs";
import { isScratchProject } from "@supaterm/client-runtime/state/projects";
import { resolveWorktreeRepositorySelection } from "@supaterm/client-runtime/state/thread-repositories";
import { visibleThreadPullRequests } from "@supaterm/shared/threadPullRequests";
import type { AssistantCitation } from "@supaterm/contracts/assistantCitations";
import {
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
  AuthPreviewOperateScope,
  AuthTerminalOperateScope,
} from "@supaterm/contracts/auth";
import type { EnvironmentId, MessageId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ChatFileAttachment } from "@supaterm/contracts/chatAttachment";
import type {
  ResponseContextRecord,
  ThreadContextRecord,
} from "@supaterm/contracts/composerContext";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { PreviewAnnotationPayload } from "@supaterm/contracts/ipc";
import type { ModelSelection } from "@supaterm/contracts/modelSelection";
import {
  missingWorkspacePath,
  sideChatContextThreadId,
  WORKSPACE_MISSING_ERROR_CODE,
  isProviderNativeSubagentThread,
  isOrchestrationV2RunUnsettled,
  type OrchestrationV2Run,
  type ThreadPinnedMessage,
} from "@supaterm/contracts/orchestrationV2";
import type { ProjectScript } from "@supaterm/contracts/project";
import { RuntimeMode } from "@supaterm/contracts/providerPolicy";
import type { UsageLimitSourceSnapshots } from "@supaterm/contracts/providerUsageLimits";
import type { ServerProvider } from "@supaterm/contracts/server";
import type { SourceControlProviderKind } from "@supaterm/contracts/sourceControl";
import { feedbackBannerItem } from "./chat/ComposerFeedback";
import { captainDraftBannerItem, freshSessionBannerItem } from "./chat/ComposerFreshSession";
import { heldComposerSendBannerItem } from "./chat/ComposerHeldSendBanner";
import { armFreshSession, disarmFreshSession, useFreshSessionArmed } from "./chat/freshSessionArms";
import {
  cancelHeldComposerSend,
  countPreparingComposerImages,
  invalidatePendingSubmit,
  useComposerSendHeld,
} from "./chat/preparingComposerImages";
import { useUsageLimitsPanel } from "./chat/useUsageLimitsPanel";
import { useWorktreeSetup } from "./chat/useWorktreeSetup";
import {
  runStateSelector,
  selectCompactionRows,
  selectConversationRows,
  selectHasDeferredTurnWork,
  selectPendingBackgroundTasks,
  selectPendingRequests,
  selectRowCounts,
  selectStopRequestedRunIds,
  selectThreadStartCheckpointInFullHistory,
  selectThreadStartCheckpointInPagedHistory,
} from "./chat/threadSelections";
import { useChatShortcuts } from "./chat/useChatShortcuts";
import { SPEED_TOGGLE_LABELS } from "@supaterm/client-runtime/provider-speed-toggle";
import {
  canResumeThread,
  deriveProviderExtensionStatuses,
  deriveReportedModelSelection,
  formatModelSelectionEffort,
  makeBackgroundWorkTurnItemsSelector,
  shellPendingBackgroundTasks,
  limitRecoveryOwnsSnooze,
  threadLimitNoticeResetAt,
} from "@supaterm/client-runtime/state/thread-execution";
import {
  resolveWorkflowOpening,
  workflowOpeningParentThreadId,
} from "@supaterm/client-runtime/state/subagentRuntime";
import {
  getUserQueuedThreadRuns,
  threadCanSteer,
  threadProviderSwitchAwaitsWorktree,
  threadSupportsProviderHandoff,
} from "@supaterm/client-runtime/state/thread-workflows";
import { canContinueConversation } from "@supaterm/client-runtime/handoff";
import {
  codexFeedbackMessage,
  isCompleteTurnItemRow,
  resolveThreadSyncPhase,
  shouldShowLoadEarlierControl,
  type CodexFeedbackSubmission,
  resolveLatestForkTarget,
} from "@supaterm/client-runtime/state/threads";
import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@supaterm/client-runtime/environment";
import { formatModelSlugName, resolveSelectableModel } from "@supaterm/shared/model";
import { projectScriptCwd } from "@supaterm/shared/projectScripts";
import { resolveProjectSettings } from "@supaterm/shared/projectSettings";
import { backgroundWorkHoldsCompletion } from "@supaterm/shared/orchestrationV2PendingBackgroundWork";
import { useAtomValue } from "@effect/atom-react";
import {
  type MouseEvent as ReactMouseEvent,
  type SetStateAction,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { BackgroundThreadContext } from "./chat/backgroundThread";
import {
  assistantCitationFromLocation,
  selectAssistantCitationHref,
  selectAssistantCitationKey,
  useSideChatCitationReveal,
} from "../lib/assistantCitationNavigation";
import type { AssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";
import { useStore } from "zustand";
import { shallow } from "zustand/vanilla/shallow";
import { useShallow } from "zustand/react/shallow";
import {
  isAtomCommandInterrupted,
  mapAtomCommandResult,
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@supaterm/client-runtime/state/runtime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { isElectron } from "../env";
import { useActiveThreadRef } from "../hooks/useActiveThreadRef";
import { composerShortcutContext, formatAssistantCitationForComposer } from "../composer-logic";
import {
  derivePhase,
  createTimelineEntriesProjector,
  deriveCanInterruptRunningThread,
  deriveTimelineEntriesFromVisibleTurnItems,
  findLatestTaskList,
  isLatestRunSettled,
  type TimelineEntry,
} from "../session-logic";
import {
  resolveThreadWorkingStartedAt,
  threadRuntimeIsUnsettled,
} from "@supaterm/client-runtime/state/models";
import { type LegendListRef } from "@legendapp/list/react";
import { useThreadChatGitStatus, useWorkspaceVisit } from "../hooks/useWorkspaceRevision";
import { type ChatMessage } from "../types";
import { useTheme } from "../hooks/useTheme";
import { copyActiveReference } from "../lib/copyThreadReference";
import {
  useIsPaneInputOwner,
  usePaneInputOwner,
  usePaneScope,
  useSplitPaneId,
} from "../chatPanes/paneScope";
import { useChatPaneStore } from "../chatPanes/store";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { FileMetadataThreadProvider } from "../hooks/FileMetadataThreadProvider";
import { createDiffCommentSession, DiffCommentSessionContext } from "./diffs/useDiffCommentDraft";
import { useRightPanelVisibility } from "../hooks/useRightPanelSheetLayout";
import { PopoverCreateHandle } from "./ui/popover";
import {
  withoutConversationSurfaces,
  selectThreadPanelPopoverOpen,
  selectThreadRightPanelState,
  type RightPanelSurface,
  useRightPanelStore,
} from "../rightPanelStore";
import { useThreadDetailsOpen } from "../threadDetailsOpen";
import { isPreviewSupportedInRuntime } from "../previewStateStore";
import { ThreadPreviewMiniPlayerHost } from "./preview/ThreadPreviewMiniPlayerHost";
import { useThreadPreviewCanvasSource } from "./preview/threadPreviewMiniPlayerState";
import {
  createChatCanvasStore,
  resolveChatCanvasModel,
  selectCanvasMeasurements,
} from "./chat/canvasStore";
import { usePreviewSession } from "./preview/usePreviewSession";

import {
  previewMiniPlayerSourceKey,
  selectThreadPreviewMiniPlayer,
  usePreviewMiniPlayerStore,
} from "../previewMiniPlayerStore";
import { threadPullRequestPanelTarget } from "./pullRequest/pullRequestDetail.logic";
import { useDeviceState } from "~/state/device";
import { BranchToolbar, type BranchToolbarHandle } from "./BranchToolbar";
import {
  makeWorkspaceFileDropHandlers,
  type WorkspaceFileDropHost,
} from "./chat/workspaceFileDrop";
import { isEditableFocused } from "../lib/editableFocus";
import { hasTextSelection } from "../lib/textSelection";
import { formatVoiceDuration } from "../speech/formatVoiceDuration";
import { hasPresentedActiveVoiceInput } from "../speech/voiceInputSession";
import { DEFAULT_RESOLVED_KEYBINDINGS, isMacPlatform } from "@supaterm/shared/keybindings";
import { effectiveShortcutsForCommand, shortcutLabelForCommand } from "../keybindings";
import { cn } from "~/lib/utils";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "~/workspaceTitlebar";
import { toastManager } from "./ui/toast";
import { projectScriptIdFromCommand } from "~/projectScripts";
import { newMessageId } from "~/lib/utils";
import { useOwnerWindow } from "~/lib/ownerWindow";
import {
  lockSelectionDuringTimelineDrag,
  TIMELINE_SELECTION_DRAG_LOCK_CLASS,
} from "~/lib/timelineSelectionDragLock";
import { onDragEndInAnyWindow, useThreadPopoutStore } from "~/threadPopoutStore";
import {
  NO_PROVIDER_MODEL_SELECTION,
  providerInstanceEntriesFor,
  resolveProjectDefaultProviderModelSelection,
  shouldShowInstanceBadge,
} from "../providerInstances";
import {
  useClientSettings,
  useClientSettingsHydrated,
  useEnvironmentSettings,
} from "../hooks/useSettings";
import { useNowAfter, useNowAfterDeadlines } from "../hooks/useDeadline";
import { usePanelAnimationSettings, usePanelPresence } from "../panelAnimations";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { useWorktreeRepositoryChoices } from "../hooks/useWorktreeRepositoryChoices";
import { useRememberedWorktreeRepositories } from "../worktreeRepositoryChoiceStore";
import { useActiveCopyReferenceReader } from "../hooks/useActiveCopyReferenceTarget";
import { isPreviewFocused } from "../lib/previewFocus";
import { getTerminalFocusOwner } from "../lib/terminalFocus";
import { draftModelSelectionApplies, threadHasStarted } from "../lib/chatThreadActions";
import { readNewThreadProjectRef } from "../lib/newThreadProject";
import {
  deriveLogicalProjectKeyFromSettings,
  selectProjectGroupingSettings,
} from "@supaterm/client-runtime/state/project-grouping";
import {
  isSameFileDropTarget,
  useSidebarPendingFileDropStore,
} from "../sidebarPendingFileDropStore";
import {
  composerDraftHasNonPromptContent,
  type ComposerFileAttachment,
  type ComposerImageAttachment,
  type DraftThreadEnvMode,
  composerTargetKey,
  useComposerDraftStore,
  DraftId,
} from "../composerDraftStore";
import { type TerminalContextDraft } from "../lib/terminalContext";
import { referencedThreadContexts as threadContextsLinkedByPrompt } from "./chat/composerSend.logic";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";
import { useKnownTerminalSessions, useThreadRunningTerminalIds } from "../state/terminalSessions";
import { useEnvironmentQuery, useEnvironmentQueryRefresh } from "../state/query";
import { filesystemEnvironment } from "../state/filesystem";
import { usePaginatedBranches } from "../state/queries";
import { useEnvironmentScope } from "~/state/session";
import {
  primaryServerKeybindingsAtom,
  providersIgnoringCheckedAtAtom,
  serverEnvironment,
} from "../state/server";
import { holdBrowserTraceUploads } from "../state/browserTraceUpload";
import { hostEnvironmentIdAtom } from "../state/primaryEnvironment";
import { FORK_UNAVAILABLE } from "@supaterm/client-runtime/state/composer-dispatch";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import {
  captainRequestThreadsAtom,
  environmentThreadDetails,
  runningCaptainAtom,
  threadEnvironment,
} from "../state/threads";
import {
  resolveProviderMentionSkillsForCwd,
  resolveProvidersForCwd,
} from "@supaterm/client-runtime/providerSkills";
import { vcsEnvironment } from "../state/vcs";
import {
  useEnvironmentLabel,
  useEnvironmentProvidersIgnoringCheckedAt,
  useEnvironments,
  usePrimaryEnvironment,
} from "../state/environments";
import {
  resolveThreadDetailRef,
  useEnvironmentSupportsServerBrowser,
  useProject,
  useThreadOutline,
  useThreadNodes,
  useThreadStructureValue,
  useQuietThreadVisibleTurnItemsValue,
  useThreadUpdatedAt,
  useThreadLastVisitedAt,
  useQuietThreadVisibleTurnItems,
  useThreadError,
  useThreadStatus,
  useThreadHistory,
  useDescendantSubagentShells,
  useWorkflowAgentCounts,
  useExcludedSubagentIds,
  useQuietThreadShell,
  useReopenedRemoteTasks,
  useThreadCheckpointSummaries,
} from "../state/entities";
import { useEnvironmentShellHasSnapshot } from "../state/shell";
import { ChatComposer, type ChatComposerHandle } from "./chat/ChatComposer";
import {
  buildComposerPromptHistoryEntries,
  type ComposerPromptHistory,
} from "./chat/composerPromptHistory";
import { DraftProjectPicker } from "./chat/DraftProjectPicker";
import { ExpandedImageDialogHost, openExpandedImagePreview } from "./chat/ExpandedImageDialog";
import { pendingDraftWork } from "./chat/pendingDraftWork";
import { DeviceSetupDialogHost, RevertConfirmHost } from "./chat/ChatOverlayHosts";
import type { AssistantCitationRequest } from "./chat/AssistantCitationSource";
import { useCitedHistory } from "./chat/citationProcedure";
import type { MessagesTimelineHistoryControls, TimelineShortcuts } from "./chat/MessagesTimeline";
import type { PinnableProjectedItem } from "./chat/PinnedMessages";
import type { MessageJump, MessageJumpFailure } from "@supaterm/client-runtime/message-jump";
import { ThreadTimeline } from "./chat/ThreadTimeline";
import { NativeChildWorkDialog } from "./chat/NativeChildWorkDialog";
import { CaptainRequests } from "./chat/CaptainRequests";
import { CaptainWorkerBar } from "./chat/CaptainWorkerBar";
import { ProviderSubagentBar } from "./chat/ProviderSubagentBar";
import { getTriggerDisplayModelName } from "./chat/providerIconUtils";
import {
  overlayComposerIsResting,
  resolveComposerTimelineInset,
  resolveScrollToEndClearance,
} from "./composerFooterLayout";
import { ChatHeader } from "./chat/ChatHeader";
import { useRemoteOpenState } from "~/remoteOpen";
import { shouldShowOpenInPicker } from "./chat/OpenInPicker.logic";
import { useOpenFavoriteEditorShortcut } from "./chat/OpenInPickerShortcut";
import { PanelLayoutControls, type PanelLayoutControlsProps } from "./chat/PanelLayoutControls";
import type { ExpandedImagePreview } from "./chat/ExpandedImagePreview";
import { CaptainThreadsPanel } from "./chat/CaptainThreadsPanel";
import { ThreadDetailsCard } from "./chat/ThreadDetailsCard";
import { useCaptainActivityStore } from "../captainActivityStore";
import { threadContextRecord } from "@supaterm/shared/composerContextReferences";
import {
  canRemoveFromCaptain,
  captainCounts,
  captainMenuState,
  composerQuestions,
  type CaptainCounts,
} from "@supaterm/client-runtime/state/captain";
import { useOpenSideThread } from "../lib/sideThreadNavigation";
import { useMoveToCaptain } from "../hooks/useMoveToCaptain";
import { useSetThreadCaptain } from "../hooks/useSetThreadCaptain";
import { NoActiveThreadState } from "./NoActiveThreadState";
import {
  offersWorkspaceModes,
  resolveEffectiveEnvMode,
  resolveLocalCheckoutBranchMismatch,
  resolveWorktreeBaseBranch,
  shouldShowEnvironmentIndicator,
} from "./BranchToolbar.logic";
import {
  getProviderStatusDismissalKey,
  shouldShowProviderStatusBanner,
  useProviderStatusBannerDismissed,
} from "./chat/ProviderStatusBanner";
import {
  getThreadErrorBannerKey,
  isThreadErrorBannerDismissedForSession,
  shouldShowThreadErrorBanner,
} from "./chat/ThreadErrorBanner";
import { QueuedRunsControl, type QueuedRunsControlHandle } from "./chat/QueuedRunsControl";
import { useThreadLinkedPullRequest } from "./pullRequest/useThreadLinkedPullRequest";
import { usePullRequestHandoffs } from "./pullRequest/usePullRequestActions";
import { usePendingDraftCheckout } from "~/lib/newDraftWorkspace";
import { useProactivePanels } from "../hooks/useProactivePanels";
import { useRightPanelSurfaceClose } from "../hooks/useRightPanelSurfaceClose";
import { ComposerBannerStack, type ComposerBannerStackItem } from "./chat/ComposerBannerStack";
import { modelFallbackBannerItem } from "./chat/ComposerUsageLimits";
import { ComposerSurface } from "./chat/ComposerSurface";
import { hasAvailableCompactionProvider } from "./chat/ContextWindow.logic";
import {
  deriveLatestContextWindowSnapshot,
  keptProviderTurns,
  latestProviderTurnTokenUsage,
} from "../lib/contextWindow";
import { animationsSettled, runningSizeAnimation } from "../lib/motion";
import { ScrollToEndPill } from "./chat/ScrollToEndPill";
import { ThreadNow, ThreadSyncStatus } from "./chat/ThreadNow";
import { useDelayedStatus } from "../hooks/useDelayedStatus";
import { WorkspaceDropOverlay } from "./WorkspaceDropOverlay";
import {
  buildLocalDraftThread,
  deriveCommittedServerUserMessageIds,
  deriveTimelineWorking,
  dismissBranchMismatchForSession,
  shouldRenderPreviewMiniPlayer,
  deriveLockedProvider,
  resolveFileAttachmentUrl,
  resolveComposerProviderSelection,
  resolveThreadMetadataUpdateForNextTurn,
  resolveSendEnvMode,
  startNewThreadForProject,
  shouldRefocusComposerOnWindowFocus,
  hasCompactableConversation,
} from "./ChatView.logic";
import { useComposerHandleContext } from "../composerHandleContext";
import { appAtomRegistry } from "../rpc/atomRegistry";
import {
  enqueueThreadOutboxTurns,
  usePendingThreadCreation,
  useTranscribingTurn,
  useHasPendingTurns,
  useInlineOutboxTurns,
  webThreadOutbox,
} from "../state/threadOutbox";
import { ThreadOutboxControl, type ThreadOutboxControlHandle } from "./chat/ThreadOutboxControl";
import { assetEnvironment } from "../state/assets";
import {
  readEnvironmentScope,
  readPreparedConnection,
  usePreparedConnection,
} from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { useAtomQueryRunner } from "../state/use-atom-query-runner";
import { TooltipProvider } from "./ui/tooltip";
import {
  ChatToolsContext,
  ChatToolsLayout,
  ChatToolsToggle,
  ChatToolsToggleSlot,
} from "./chatPanes/ChatToolsLayout";
import { observeResize } from "~/lib/observeResize";
import { pastedSecretReferenceFiles } from "@supaterm/client-runtime/secret-request";
import { resolveUnstartedThreadModelSelection } from "@supaterm/client-runtime/state/unstarted-thread-model";
import { useCodexCliNotice } from "./chat/useCodexCliNotice";
import {
  focusAdjacentPaneFromKeyboard,
  focusPaneIndexFromKeyboard,
  openThreadPickerBeside,
} from "../chatPanes/actions";
import { ChatPaneActions, PanelMenuItems } from "./chatPanes/ChatPaneActions";
import { ChatPaneHeaderControls } from "./chatPanes/ChatPaneHeaderControls";

const PANE_NAVIGATION_COMMANDS = {
  "pane.splitRight": () => openThreadPickerBeside("right"),
  "pane.splitDown": () => openThreadPickerBeside("bottom"),
  "pane.focusNext": () => focusAdjacentPaneFromKeyboard(1),
  "pane.focusPrevious": () => focusAdjacentPaneFromKeyboard(-1),
  "pane.focus.1": () => focusPaneIndexFromKeyboard(0),
  "pane.focus.2": () => focusPaneIndexFromKeyboard(1),
  "pane.focus.3": () => focusPaneIndexFromKeyboard(2),
  "pane.focus.4": () => focusPaneIndexFromKeyboard(3),
};

const NO_REQUEST_THREADS_ATOM = Atom.make<ReadonlyArray<EnvironmentThreadShell>>([]);
const NO_RUNNING_CAPTAIN_ATOM = Atom.make<EnvironmentThreadShell | null>(null);
const NO_CAPTAIN_COUNTS: CaptainCounts = { asks: false, needsYou: 0, working: 0 };
const EMPTY_PROVIDERS: ServerProvider[] = [];
const EMPTY_PROVIDER_MODELS: ServerProvider["models"] = [];
const EMPTY_USAGE_LIMIT_SOURCES: UsageLimitSourceSnapshots = [];
import {
  codexArtifactTemplatePromptToAppend,
  type CodexArtifactTemplate,
} from "@supaterm/shared/codexArtifactTemplates";
import { useLocale, useMessages, useGT, plural, part as gtPart, msg } from "gt-react";

const EMPTY_FEEDBACK_SUBMISSIONS: ReadonlyArray<CodexFeedbackSubmission> = [];
const EMPTY_PROVIDER_SKILLS: ServerProvider["skills"] = [];
const EMPTY_RUNS: ReadonlyArray<OrchestrationV2Run> = [];
const EMPTY_COMPOSER_BANNER_ITEMS: ReadonlyArray<ComposerBannerStackItem> = [];
const EMPTY_THREAD_CONTEXTS: ReadonlyArray<ThreadContextRecord> = [];
const EMPTY_DEADLINES: ReadonlyArray<number> = [];

const EMPTY_PENDING_FILE_SURFACE_IDS: ReadonlySet<string> = new Set();
const EMPTY_PINNED_MESSAGES: ReadonlyArray<ThreadPinnedMessage> = [];

type ChatViewProps =
  | {
      environmentId: EnvironmentId;
      threadId: ThreadId;
      onDiffPanelOpen?: () => void;
      reserveTitleBarControlInset?: boolean;
      forceExpandedMobileComposer?: boolean;
      routeKind: "server";
      draftId?: never;
    }
  | {
      environmentId: EnvironmentId;
      threadId: ThreadId;
      onDiffPanelOpen?: () => void;
      reserveTitleBarControlInset?: boolean;
      forceExpandedMobileComposer?: boolean;
      routeKind: "draft";
      draftId: DraftId;
    };

function useChatComposerRef() {
  const localComposerRef = useRef<ChatComposerHandle | null>(null);
  return useComposerHandleContext() ?? localComposerRef;
}

const DismissedFallbackWindowSchema = Schema.NullOr(Schema.String);

const ignoreComposerFocus = () => {};

function createPromptHistoryReader(input: {
  readonly threadRef: ScopedThreadRef | null;
  readonly entries: ReadonlyArray<TimelineEntry>;
  readonly renderedRows: ReturnType<typeof selectConversationRows>;
}) {
  const { threadRef, entries, renderedRows } = input;
  return (): ComposerPromptHistory => {
    const history =
      threadRef && appAtomRegistry.get(environmentThreadDetails.historyAtom(threadRef));
    const rows =
      threadRef &&
      appAtomRegistry.get(
        environmentThreadDetails.quietVisibleTurnItemsValueAtom(threadRef, selectConversationRows),
      );
    // A completed page can reach the store before React commits its timeline entries.
    const currentEntries =
      rows === null || rows === renderedRows
        ? entries
        : deriveTimelineEntriesFromVisibleTurnItems({
            visibleTurnItems: rows,
            anchoredMessages: entries.flatMap((entry) =>
              entry.kind === "message" && entry.projectedItem === undefined ? [entry.message] : [],
            ),
          });
    // Recall stops at the newest gap until it has loaded the prompts inside it.
    const gap = history?.gaps?.at(-1);
    const cursor = gap?.cursor ?? (history?.hasMoreHistory ? history.historyCursor : null);
    return {
      entries: buildComposerPromptHistoryEntries(
        currentEntries.flatMap((entry) =>
          entry.kind === "message" &&
          !entry.message.pendingOutbox &&
          (gap === undefined ||
            entry.projectedItem === undefined ||
            entry.projectedItem.item.ordinal >= gap.ordinal)
            ? [entry.message]
            : [],
        ),
      ),
      earlier:
        threadRef && cursor !== null
          ? {
              cursor,
              load: async () => {
                await runAtomCommand(
                  appAtomRegistry,
                  threadEnvironment.loadEarlierHistory,
                  {
                    environmentId: threadRef.environmentId,
                    input: {
                      threadId: threadRef.threadId,
                      ...(gap === undefined ? {} : { gapSeamItemId: gap.seamItemId }),
                    },
                  },
                  { reportFailure: false },
                );
              },
            }
          : null,
    };
  };
}

export default function ChatView(props: ChatViewProps) {
  const tools = use(ChatToolsContext);
  return tools ? (
    <ChatViewContent {...props} />
  ) : (
    <ChatToolsLayout
      standalone
      target={{ kind: "server", threadRef: scopeThreadRef(props.environmentId, props.threadId) }}
    >
      <ChatViewContent {...props} />
    </ChatToolsLayout>
  );
}

function ChatViewContent(props: ChatViewProps) {
  const tools = use(ChatToolsContext)!;
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const {
    environmentId,
    threadId,
    routeKind,
    onDiffPanelOpen,
    reserveTitleBarControlInset = true,
    forceExpandedMobileComposer = false,
  } = props;
  const canOperateThread = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const isPaneInputOwner = usePaneInputOwner();
  const paneScope = usePaneScope();
  const ownerWindow = useOwnerWindow();
  const ownerDocument = ownerWindow.document;
  const poppedOut = ownerWindow !== window;
  const conversationArea = workspaceAreaProps("conversation", 1, gt`Conversation`);
  const splitPaneId = useSplitPaneId();
  const ownsPaneInput = useIsPaneInputOwner();
  const canQueueMessage = useAtomValue(canQueueComposerMessageAtom(environmentId));
  const canOperateTerminal = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const draftId = routeKind === "draft" ? props.draftId : null;
  const handleNewThread = useNewThreadHandler();
  const routeThreadRef = scopeThreadRef(environmentId, threadId);
  const routeThreadKey = scopedThreadKey(routeThreadRef);
  const pendingCreationEntry = usePendingThreadCreation(routeThreadRef);
  const queuedCreation = pendingCreationEntry
    ? presentPendingThreadCreation(pendingCreationEntry)
    : null;
  const currentRouteThreadKeyRef = useRef<string | null>(routeThreadKey);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes the committed route thread key to a ref that async handlers check before applying results
  useLayoutEffect(() => {
    currentRouteThreadKeyRef.current = routeThreadKey;
    return () => {
      currentRouteThreadKeyRef.current = null;
    };
  }, [routeThreadKey]);
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const canWriteSourceControl = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const setThreadRuntimeMode = useOrchestrationCommand(threadEnvironment.setRuntimeMode, {
    reportFailure: false,
  });
  const createAttachmentAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });
  const interruptThreadTurn = useOrchestrationCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });
  const pinThreadMessage = useOrchestrationCommand(threadEnvironment.pinMessage);
  const unpinThreadMessage = useOrchestrationCommand(threadEnvironment.unpinMessage);
  const loadEarlierThreadHistory = useAtomCommand(threadEnvironment.loadEarlierHistory, {
    label: "load earlier thread history",
    reportFailure: false,
  });
  const { environments } = useEnvironments();
  const providersByEnvironment = useEnvironmentProvidersIgnoringCheckedAt();
  const primaryEnvironment = usePrimaryEnvironment();
  const environmentById = new Map(
    environments.map((environment) => [environment.environmentId, environment]),
  );
  const baseComposerDraftTarget: ScopedThreadRef | DraftId =
    routeKind === "server" ? routeThreadRef : props.draftId;
  const setDraftThreadContext = useComposerDraftStore((store) => store.setDraftThreadContext);
  const draftThread = useComposerDraftStore((store) =>
    routeKind === "server"
      ? store.getDraftSessionByRef(routeThreadRef)
      : draftId
        ? store.getDraftSession(draftId)
        : null,
  );
  const serverThreadShell = useQuietThreadShell(routeThreadRef);
  const routeThreadDetailRef = resolveThreadDetailRef(routeThreadRef, {
    shellExists: serverThreadShell !== null,
    waitForShell: draftThread !== null || pendingCreationEntry !== null,
  });
  const serverThreadProjection = useThreadOutline(routeThreadDetailRef);
  const serverProjection = serverThreadProjection?.projection ?? null;
  const pinnedMessages = serverProjection?.thread.pinnedMessages ?? EMPTY_PINNED_MESSAGES;
  const [pinnedMessagesSlot, setPinnedMessagesSlot] = useState<HTMLElement | null>(null);
  const [pinnedMessageJump, setPinnedMessageJump] = useState<
    (MessageJump & { readonly threadKey: string }) | null
  >(null);
  const threadPinJump = pinnedMessageJump?.threadKey === routeThreadKey ? pinnedMessageJump : null;
  const togglePinnedMessageStable = useStableCallback(
    (projectedItem: PinnableProjectedItem, pinned: boolean) => {
      const command = pinned ? unpinThreadMessage : pinThreadMessage;
      void command({ environmentId, input: { threadId, itemId: projectedItem.sourceItemId } });
    },
  );
  const unpinMessageStable = useStableCallback((pin: ThreadPinnedMessage) => {
    void unpinThreadMessage({ environmentId, input: { threadId, itemId: pin.itemId } });
  });
  const reportPinnedMessageJumpFailureStable = useStableCallback(
    (jump: MessageJump, failure: MessageJumpFailure) => {
      if (failure === "history-error") {
        toastManager.add({
          type: "error",
          title: gt`Could not load the pinned message`,
          description: gt`Check the connection, then select the pin again.`,
        });
        return;
      }
      const pin = pinnedMessages.find((candidate) => candidate.messageId === jump.messageId);
      const id = toastManager.add({
        type: "warning",
        title: gt`Pinned message not found`,
        description: gt`It may have been reverted.`,
        ...(pin && canOperateThread
          ? {
              actionProps: {
                children: gt({ context: "verb, unpins a message" })`Unpin`,
                onClick: () => {
                  toastManager.close(id);
                  unpinMessageStable(pin);
                },
              },
            }
          : {}),
      });
    },
  );
  const jumpToPinnedMessageStable = useStableCallback((pin: ThreadPinnedMessage) => {
    setPinnedMessageJump((previous) => ({
      threadKey: routeThreadKey,
      key: (previous?.key ?? 0) + 1,
      messageId: pin.messageId,
    }));
  });
  // Only the shell-less fallback needs these; with a shell, the shell carries them.
  const fallbackDetailRef = serverThreadShell === null ? routeThreadDetailRef : null;
  const fallbackUpdatedAt = useThreadUpdatedAt(fallbackDetailRef);
  const fallbackLastVisitedAt = useThreadLastVisitedAt(fallbackDetailRef);
  const hasServerThread =
    serverThreadShell !== null || (serverProjection !== null && fallbackUpdatedAt !== null);
  const activityProviders = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const serverRunState = useThreadStructureValue(
    routeThreadDetailRef,
    runStateSelector(hasServerThread ? activityProviders : undefined),
  );
  const fallbackRowCounts = useThreadStructureValue(fallbackDetailRef, selectRowCounts);
  const serverThread =
    serverThreadShell !== null ||
    serverProjection === null ||
    fallbackUpdatedAt === null ||
    serverRunState === null ||
    fallbackRowCounts === null
      ? serverThreadShell
      : presentThreadShellFromProjection(environmentId, threadId, serverProjection, {
          updatedAt: fallbackUpdatedAt,
          lastVisitedAt: fallbackLastVisitedAt,
          latestRun: serverRunState.latestRun,
          runtime: serverRunState.runtime,
          ...fallbackRowCounts,
        });
  const serverPendingRequests = useThreadStructureValue(
    routeThreadDetailRef,
    selectPendingRequests,
  );
  const promptRef = useRef("");
  const composerRef = useChatComposerRef();
  const queuedRunEdit = useQueuedRunEditWithOutbox({
    environmentId,
    routeThreadRef,
    currentRouteThreadKeyRef,
    threadDraftTarget: baseComposerDraftTarget,
    activeThreadId: serverThread !== null || draftThread !== null ? threadId : null,
    serverProjection,
    openQuestionCount: serverThread?.captain
      ? composerQuestions(serverPendingRequests?.userInputs ?? []).length
      : (serverPendingRequests?.userInputs.length ?? 0),
    promptRef,
    composerRef,
  });
  const composerDraftTarget = queuedRunEdit.draftTarget;
  const [previousCreation, setPreviousCreation] = useState<WebPendingThreadCreation | null>(null);
  const pendingThreadCreation = resolvePendingThreadCreation({
    threadKey: routeThreadKey,
    pending: queuedCreation,
    previous: routeKind === "draft" && !draftThread?.promotedTo ? null : previousCreation,
    detail: serverProjection,
  });
  if (previousCreation !== pendingThreadCreation) setPreviousCreation(pendingThreadCreation);
  const serverConversationRows = useQuietThreadVisibleTurnItemsValue(
    routeThreadDetailRef,
    selectConversationRows,
  );
  const committedServerMessageIds = deriveCommittedServerUserMessageIds(serverConversationRows);
  const queuedRuns = serverProjection ? getUserQueuedThreadRuns(serverProjection) : [];
  const serverOutboxIds = queuedRuns.length
    ? new Set([...committedServerMessageIds, ...queuedRuns.map((run) => run.userMessageId)])
    : committedServerMessageIds;
  const inlineTurns = useInlineOutboxTurns(routeThreadKey, serverOutboxIds);
  const transcribing = useTranscribingTurn(routeThreadKey);
  const hasPendingTurns = useHasPendingTurns(routeThreadKey, transcribing?.id);
  const initialTurn = transcribing ?? pendingThreadCreation?.message.entry;
  const pendingTurns =
    initialTurn && !serverOutboxIds.has(initialTurn.payload.input.message.messageId)
      ? [initialTurn, ...inlineTurns]
      : inlineTurns;
  const pendingMessages = useThreadOutboxAttachments(pendingTurns).map(
    ({ entry, attachments }): ChatMessage => {
      const message = pendingOutboxMessage(entry);
      const voice = entry.payload.voice;
      const recording =
        voice &&
        (transcribing
          ? `${messages(msg("Transcribing…"))} · ${formatVoiceDuration(voice.durationMs)}`
          : gt`Voice message · ${{ duration: formatVoiceDuration(voice.durationMs) }}`);
      return {
        ...pendingThreadCreationMessage(message),
        pendingOutbox: entry.status !== "delivered",
        text: recording ? [message.text, recording].filter(Boolean).join("\n\n") : message.text,
        attachments: attachments.map(({ attachment, url }) => ({
          ...attachment,
          ...(url ? { previewUrl: url } : {}),
        })),
      };
    },
  );
  const reportedModelSelection = serverProjection
    ? deriveReportedModelSelection(serverProjection)
    : null;
  const threadStatus = useThreadStatus(routeThreadDetailRef);
  const threadSyncError = useThreadError(routeThreadDetailRef);
  const threadSyncPhase = resolveThreadSyncPhase({
    detailExists: serverProjection !== null,
    shellExists: serverThread !== null,
    status: threadStatus,
    hasError: threadSyncError !== null,
  });
  const syncingPrimaryThread =
    environmentId === primaryEnvironment?.environmentId &&
    threadSyncError === null &&
    (threadSyncPhase === "loading" || threadSyncPhase === "syncing");
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- Keep telemetry off the link while this view catches up.
  useEffect(
    () => (syncingPrimaryThread ? holdBrowserTraceUploads() : undefined),
    [syncingPrimaryThread],
  );
  const threadLoadError =
    threadSyncPhase === "failed" && serverProjection === null ? threadSyncError : null;
  // After a failed load the detail is still missing, and a send would treat the thread as empty.
  const threadDetailLoading = threadSyncPhase === "loading" || threadLoadError !== null;
  // Held back briefly, so a quick sync does not flash a status line at the end of the timeline.
  const delayedThreadSyncPhase = useDelayedStatus(routeThreadKey, threadSyncPhase);
  const activeProviderThread = serverProjection?.providerThreads.find(
    (thread) => thread.id === serverProjection.thread.activeProviderThreadId,
  );
  const activeThreadLiveTokenUsage = latestProviderTurnTokenUsage(
    serverProjection ? keptProviderTurns(serverProjection) : [],
    serverProjection,
    activeProviderThread,
  );
  const serverCompactionRows = useQuietThreadVisibleTurnItemsValue(
    routeThreadDetailRef,
    selectCompactionRows,
  );
  const serverThreadHistory = useThreadHistory(routeThreadDetailRef);
  const loadOldestTimelineHistory = (signal: AbortSignal) => {
    if (routeThreadDetailRef === null) return;
    return loadEarlierThreadHistory(
      {
        environmentId: routeThreadDetailRef.environmentId,
        input: { threadId: routeThreadDetailRef.threadId, throughStart: true },
      },
      { signal },
    );
  };
  const hasDeferredTurnWork = useQuietThreadVisibleTurnItemsValue(
    routeThreadDetailRef,
    selectHasDeferredTurnWork,
  );
  const threadHistoryControls = ((): MessagesTimelineHistoryControls | undefined => {
    const historyGaps = serverThreadHistory.gaps ?? [];
    if (
      routeThreadDetailRef === null ||
      (!shouldShowLoadEarlierControl(serverThreadHistory) &&
        historyGaps.length === 0 &&
        !hasDeferredTurnWork)
    ) {
      return undefined;
    }
    return {
      historyCursor: serverThreadHistory.historyCursor,
      hasMoreHistory: serverThreadHistory.hasMoreHistory,
      loading: serverThreadHistory.loading,
      error: serverThreadHistory.error,
      gaps: historyGaps,
      onLoadEarlier: (throughEntryId, runId) => {
        void loadEarlierThreadHistory({
          environmentId: routeThreadDetailRef.environmentId,
          input: {
            threadId: routeThreadDetailRef.threadId,
            // This timeline draws gaps, so a target far back loads as the page around it.
            ...(throughEntryId === undefined ? {} : { throughEntryId, detach: true }),
            ...(runId === undefined ? {} : { runId }),
          },
        });
      },
      onLoadGap: (gapSeamItemId) =>
        loadEarlierThreadHistory({
          environmentId: routeThreadDetailRef.environmentId,
          input: { threadId: routeThreadDetailRef.threadId, gapSeamItemId },
        }),
    };
  })();
  const settings = useEnvironmentSettings(environmentId);
  const clientSettingsHydrated = useClientSettingsHydrated();
  const timestampFormat = settings.timestampFormat;
  const navigate = useNavigate();
  // Selects a quote link's location only: any other navigation would render the outgoing
  // thread once more before the route's params change.
  const routeCitationHref = useLocation({ select: selectAssistantCitationHref });
  const routeCitationKey = useLocation({ select: selectAssistantCitationKey });
  // A pop-out's quote is its own: the URL belongs to the main window.
  const popoutCitation = useThreadPopoutStore((state) =>
    poppedOut ? state.citations[routeThreadKey] : undefined,
  );
  const routeCitation =
    routeCitationHref === null ? null : assistantCitationFromLocation(routeCitationHref);
  const locationCitation = poppedOut ? (popoutCitation?.citation ?? null) : routeCitation;
  const citationActivation = poppedOut
    ? (popoutCitation?.activation ?? "")
    : (routeCitationKey ?? routeCitationHref ?? "");
  const citationRequest: AssistantCitationRequest | null =
    locationCitation &&
    locationCitation.environmentId === environmentId &&
    locationCitation.threadId === threadId
      ? { citation: locationCitation, key: citationActivation }
      : null;
  useSideChatCitationReveal(
    ownsPaneInput && !poppedOut ? routeThreadRef : null,
    locationCitation,
    citationActivation,
  );
  const citationHistory = useCitedHistory(citationRequest);
  const { resolvedTheme } = useTheme();
  const composerRuntimeMode = useComposerDraftStore(
    (store) => store.getComposerDraft(composerDraftTarget)?.runtimeMode ?? null,
  );
  const composerActiveProvider = useComposerDraftStore(
    (store) => store.getComposerDraft(composerDraftTarget)?.activeProvider ?? null,
  );
  const composerModelSelectionExplicit = useComposerDraftStore(
    (store) => store.getComposerDraft(composerDraftTarget)?.modelSelectionExplicit === true,
  );
  const composerSelectedModelSelection = useComposerDraftStore((store) => {
    const draft = store.getComposerDraft(composerDraftTarget);
    return draft?.activeProvider
      ? (draft.modelSelectionByProvider[draft.activeProvider] ?? null)
      : null;
  });
  const setComposerDraftPrompt = useComposerDraftStore((store) => store.setPrompt);
  const composerImagesRef = useRef<ComposerImageAttachment[]>([]);
  const composerFilesRef = useRef<ComposerFileAttachment[]>([]);
  const composerTerminalContextsRef = useRef<TerminalContextDraft[]>([]);
  const branchToolbarRef = useRef<BranchToolbarHandle>(null);
  const [restingComposerControlsHost, setRestingComposerControlsHost] =
    useState<HTMLDivElement | null>(null);
  const [restingComposerControlsVisible, setRestingComposerControlsVisible] = useState(false);
  const [workspaceLayoutElement, setWorkspaceLayoutElement] = useState<HTMLDivElement | null>(null);
  const citeAssistantText = (
    citation: AssistantCitation,
    sourceAnchor?: AssistantCitationSourceAnchor,
  ) => {
    const inserted = composerRef.current?.citeAssistantText(citation, sourceAnchor) ?? false;
    if (!inserted) {
      toastManager.add({
        type: "warning",
        title: gt`The composer is not ready`,
        description: gt`Try citing the selection after the connection or pending input is resolved.`,
      });
    }
    return inserted;
  };
  const citeAssistantTextStable = useStableCallback(citeAssistantText);
  const replyToResponseStable = useStableCallback((response: ResponseContextRecord) => {
    // A saving edit has already taken its reply; a new one would land in a draft about to clear.
    const accepted =
      !queuedRunEdit.isSaving && (composerRef.current?.replyToResponse(response) ?? false);
    if (!accepted) {
      toastManager.add({
        type: "warning",
        title: gt`The composer is not ready`,
        description: gt`Try replying after the connection or pending input is resolved.`,
      });
    }
    return accepted;
  });
  const [isWorkspaceFileDragActive, setIsWorkspaceFileDragActive] = useState(false);
  const [feedbackSubmissionsByThreadKey, setFeedbackSubmissionsByThreadKey] = useState<
    Record<string, ReadonlyArray<CodexFeedbackSubmission>>
  >({});
  const feedbackSubmissions =
    feedbackSubmissionsByThreadKey[routeThreadKey] ?? EMPTY_FEEDBACK_SUBMISSIONS;
  const feedbackUploading = feedbackSubmissions.some(
    (submission) => submission.status === "uploading",
  );
  const [localDraftErrorsByDraftId, setLocalDraftErrorsByDraftId] = useState<
    Record<string, LocalThreadErrorEntry>
  >({});
  const [localServerErrorsByThreadKey, setLocalServerErrorsByThreadKey] = useState<
    Record<string, LocalThreadErrorEntry>
  >({});
  const isRevertingCheckpoint = useComposerDraftStore((store) =>
    store.rewindingThreadKeys.has(routeThreadKey),
  );
  const rewindStatus = isRevertingCheckpoint ? gt`Rewinding conversation` : null;
  const shownRewind = useDelayedStatus(
    isRevertingCheckpoint ? routeThreadKey : "",
    rewindStatus,
    150,
  );

  const [workspaceFileDragScope, setWorkspaceFileDragScope] = useState({ draftId, routeThreadKey });
  if (
    workspaceFileDragScope.draftId !== draftId ||
    workspaceFileDragScope.routeThreadKey !== routeThreadKey
  ) {
    setWorkspaceFileDragScope({ draftId, routeThreadKey });
    setIsWorkspaceFileDragActive(false);
  }

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- window dragend listener that clears the workspace file drag state
  useEffect(() => {
    if (!isWorkspaceFileDragActive) return;
    return onDragEndInAnyWindow(() => setIsWorkspaceFileDragActive(false));
  }, [isWorkspaceFileDragActive]);
  const isMobileViewport = useMediaQuery("max-sm");
  // Focusing the composer without a tap raises the on-screen keyboard on touch devices.
  const isCoarsePointer = useMediaQuery({ pointer: "coarse" });
  const threadPanelPopoverAnchorRef = useRef<HTMLElement | null>(null);
  const [terminalUiLaunchContext, setTerminalUiLaunchContext] =
    useState<TerminalLaunchContext | null>(null);
  const legendListRef = useRef<LegendListRef | null>(null);
  const timelineShortcutsRef = useRef<TimelineShortcuts | null>(null);
  const getTimelineScrollableNode = () => legendListRef.current?.getScrollableNode() ?? null;
  const getTimelineScrollableNodeStable = useStableCallback(getTimelineScrollableNode);
  const [composerOverlayElement, setComposerOverlayElement] = useState<HTMLDivElement | null>(null);
  const [composerTimelineInset, setComposerTimelineInset] = useState(0);
  const composerTimelineInsetRef = useRef(0);
  const [composerReservedHeight, setComposerReservedHeight] = useState(0);
  const composerReservedHeightRef = useRef(0);
  const composerExpandedHeightRef = useRef(0);
  const composerRestingRef = useRef(false);
  const [scrollToEndClearance, setScrollToEndClearance] = useState(0);
  const [sideChatsHeight, setSideChatsHeight] = useState(0);
  const [timelineOverflows, setTimelineOverflows] = useState(false);
  const fanoutSelectionsAtom = draftFanoutSelectionsAtom(routeThreadKey);
  const { sendInFlight: sendInFlightRef, checkingDestination: checkingDestinationRef } =
    draftSendState(routeThreadKey);
  const isSendInFlightStable = useStableCallback(
    () => sendInFlightRef.current && !checkingDestinationRef.current,
  );
  const multipleModelSelections = useAtomValue(fanoutSelectionsAtom);
  const setMultipleModelSelections = (
    selections: SetStateAction<ReadonlyArray<ModelSelection> | null>,
  ) => {
    appAtomRegistry.update(fanoutSelectionsAtom, (current) =>
      typeof selections === "function" ? selections(current) : selections,
    );
  };
  const setMultipleModelSelectionsStable = useStableCallback(setMultipleModelSelections);
  const feedbackUploadsInFlightRef = useRef(new Set<string>());

  const terminalUiState = useTerminalUiStateStore((state) =>
    selectThreadTerminalUiState(state.terminalUiStateByThreadKey, routeThreadRef),
  );

  const fallbackDraftProjectRef = draftThread
    ? scopeProjectRef(draftThread.environmentId, draftThread.projectId)
    : null;
  const fallbackDraftProject = useProject(fallbackDraftProjectRef);
  const localDraftError = serverThread
    ? null
    : ((draftId ? localDraftErrorsByDraftId[draftId]?.message : null) ?? null);
  const localServerError = localServerErrorsByThreadKey[routeThreadKey]?.message ?? null;
  const pendingDraftErrorEntry =
    serverThread && draftId ? localDraftErrorsByDraftId[draftId] : undefined;
  if (draftId && pendingDraftErrorEntry !== undefined) {
    setLocalDraftErrorsByDraftId((existing) => {
      if (existing[draftId] === undefined) {
        return existing;
      }
      const next = { ...existing };
      delete next[draftId];
      return next;
    });
    setLocalServerErrorsByThreadKey((existing) => {
      const currentEntry = existing[routeThreadKey];
      if (
        currentEntry !== undefined &&
        (currentEntry.at > pendingDraftErrorEntry.at ||
          currentEntry.message === pendingDraftErrorEntry.message)
      ) {
        return existing;
      }
      return {
        ...existing,
        [routeThreadKey]: pendingDraftErrorEntry,
      };
    });
  }
  const draftProviders = draftThread
    ? (providersByEnvironment.get(draftThread.environmentId) ?? EMPTY_PROVIDERS)
    : EMPTY_PROVIDERS;
  const draftDefaultModelSelection = draftThread
    ? resolveProjectSettings(
        settings,
        fallbackDraftProject?.id ?? null,
        fallbackDraftProject ?? undefined,
        undefined,
        draftProviders,
      ).settings.defaultModelSelection
    : null;
  const draftResolvedDefaultSelection = draftThread
    ? (draftDefaultModelSelection ??
      resolveProjectDefaultProviderModelSelection(draftProviders, settings, draftThread.projectId))
    : null;
  const draftFallbackResetDeadlines = (() => {
    if (!draftThread || !draftResolvedDefaultSelection || !settings.fallbackModelSelection) {
      return EMPTY_DEADLINES;
    }
    const deadlines: number[] = [];
    for (const instanceId of [
      draftResolvedDefaultSelection.instanceId,
      settings.fallbackModelSelection.instanceId,
    ]) {
      const provider = draftProviders.find((entry) => entry.instanceId === instanceId);
      for (const window of provider?.usageLimits?.windows ?? []) {
        if ((window.usedPercent ?? 0) < 100 || !window.resetsAt) continue;
        const resetsAtMs = Date.parse(window.resetsAt);
        if (Number.isFinite(resetsAtMs)) deadlines.push(resetsAtMs);
      }
    }
    return deadlines;
  })();
  const draftModelNowMs = useNowAfterDeadlines(draftFallbackResetDeadlines);
  const draftModelResolution = draftThread
    ? resolveNewThreadModelSelection({
        defaultSelection: draftResolvedDefaultSelection,
        fallbackSelection: settings.fallbackModelSelection,
        providers: draftProviders,
        settings,
        projectId: draftThread.projectId,
        now: draftModelNowMs,
      })
    : null;
  const draftFallback = draftModelResolution?.fallback ? draftModelResolution : null;
  const localDraftThread = draftThread
    ? buildLocalDraftThread(
        threadId,
        draftThread,
        (draftFallback ? draftFallback.selection : draftDefaultModelSelection) ??
          NO_PROVIDER_MODEL_SELECTION,
        messages,
      )
    : undefined;
  const isServerThread = serverThread !== null;
  const serverThreadProviders = serverThread
    ? (providersByEnvironment.get(serverThread.environmentId) ?? [])
    : [];
  const serverThreadModelSelection = serverThread
    ? resolveUnstartedThreadModelSelection(serverThread, serverThreadProviders, () =>
        resolveProjectDefaultProviderModelSelection(
          serverThreadProviders.filter((provider) => provider.installed),
          settings,
          serverThread.projectId,
        ),
      )
    : null;
  const activeThread =
    serverThread && serverThreadModelSelection
      ? serverThreadModelSelection === serverThread.modelSelection
        ? serverThread
        : { ...serverThread, modelSelection: serverThreadModelSelection }
      : (pendingThreadCreation?.message.shell ?? localDraftThread);
  // A side chat's parent: its lineage parent once forked, or the thread its draft will fork.
  const sideChatParentRef = (() => {
    const parentThreadId =
      activeThread && sideChatContextThreadId(activeThread.lineage) !== null
        ? sideChatContextThreadId(activeThread.lineage)
        : isServerThread
          ? null
          : (draftThread?.sideChatOf ?? null);
    return activeThread && parentThreadId !== null
      ? scopeThreadRef(activeThread.environmentId, parentThreadId)
      : null;
  })();
  const isSideChat = activeThread
    ? activeThread.lineage.sideChat === true
    : sideChatParentRef !== null;
  const serverLatestRun = serverRunState?.latestRun ?? null;
  const serverActivityRun = serverRunState?.activityRun ?? null;
  const serverRuntime = serverRunState?.runtime ?? null;
  const runlessWorkStartedAt = serverRunState?.runlessWorkStartedAt ?? null;
  const providerSubagentStatus = serverRunState?.providerSubagentStatus ?? null;
  const activeCaptain = serverThread?.captain ?? null;
  const captainActivityShown = useCaptainActivityStore((state) => state.shown.has(routeThreadKey));
  // Null for an ordinary thread, and for a captain whose hidden work the user asked to see.
  const captainView = captainActivityShown ? null : activeCaptain;
  const runningCaptain = useAtomValue(
    routeKind === "server" ? runningCaptainAtom(routeThreadRef) : NO_RUNNING_CAPTAIN_ATOM,
  );
  const isProviderSubagent =
    serverThread !== null && isProviderNativeSubagentThread(serverThread.source);
  // A queued message hands off when its own turn starts, so the running turn never locks its edit.
  const supportsProviderSwitchingViaHandoff =
    queuedRunEdit.isEditing || threadSupportsProviderHandoff(serverProjection);
  const activeLatestRun = isServerThread ? serverLatestRun : (activeThread?.latestRun ?? null);
  const activeActivityRun = isServerThread ? serverActivityRun : (activeThread?.latestRun ?? null);
  const activeRuntime = isServerThread ? serverRuntime : (activeThread?.runtime ?? null);
  const hasHeldQueuedRuns =
    isServerThread &&
    serverProjection?.runs.some((run) => run.status === "queued" && run.queueHeld === true) ===
      true;
  const resumableRunId = isServerThread ? (serverRunState?.resumableRunId ?? null) : null;
  const queueMoving = useAtomValue(environmentThreadDetails.queueMovingAtom(routeThreadRef));
  const canResume =
    !queueMoving &&
    serverProjection !== null &&
    canResumeThread(serverProjection, resumableRunId, hasHeldQueuedRuns);
  // A workflow coordinator's thread opens with its script; the plan that replaces it lives on
  // the parent's coordinator row, so the parent's detail loads only for such a thread.
  const workflowOpeningParentId =
    serverProjection === null
      ? null
      : workflowOpeningParentThreadId({
          thread: serverProjection.thread,
          messages: serverProjection.messages,
        });
  const workflowOpeningParentProjection = useThreadOutline(
    workflowOpeningParentId === null
      ? null
      : scopeThreadRef(environmentId, workflowOpeningParentId),
  );
  const workflowOpening =
    serverProjection === null || workflowOpeningParentId === null
      ? null
      : resolveWorkflowOpening({
          thread: serverProjection.thread,
          messages: serverProjection.messages,
          parentSubagents: workflowOpeningParentProjection?.projection.subagents ?? null,
        });
  const delegatedFrom = activeThread?.delegatedFrom ?? null;
  const origin =
    (activeThread
      ? resolveThreadOrigin(
          {
            lineage: activeThread.lineage,
            forkedFrom: activeThread.forkedFrom,
            delegatedFrom,
            workflowRun: activeThread.workflowRun,
            launchedFrom: serverProjection?.thread.launchedFrom ?? null,
          },
          environmentId,
        )
      : null) ??
    // A side chat's draft has no lineage yet.
    (sideChatParentRef === null
      ? null
      : { kind: "side-chat" as const, ref: sideChatParentRef, title: null });
  const originRef = origin === null || origin.kind === "workflow" ? null : origin.ref;
  const originTitle = useThreadTitle(originRef, environmentId);
  // Named beside the thread when it is on another machine.
  const originEnvironmentId =
    delegatedFrom?.environmentId ??
    (originRef !== null && originRef.environmentId !== environmentId
      ? originRef.environmentId
      : null);
  const originEnvironmentLabel = useEnvironmentLabel(originEnvironmentId);
  const { threadError, sessionDismissal: threadErrorSessionDismissal } = resolveThreadErrorBanner({
    isServerThread,
    localServerError,
    localDraftError,
    runtimeError: serverRuntime?.lastError ?? null,
    runtimeErrorSource: serverRuntime?.lastErrorSource ?? null,
  });
  const threadErrorBannerKey =
    threadErrorSessionDismissal === null
      ? null
      : getThreadErrorBannerKey(
          routeThreadKey,
          threadErrorSessionDismissal.error,
          threadErrorSessionDismissal.source,
        );
  const visibleThreadError = shouldShowThreadErrorBanner(
    routeThreadKey,
    threadError,
    isThreadErrorBannerDismissedForSession(threadErrorBannerKey),
  )
    ? threadError
    : null;
  const [, setThreadErrorBannerDismissTick] = useState(0);
  const threadErrorIsServerRuntimeError =
    localServerError === null && visibleThreadError === serverRuntime?.lastError;
  const defaultRuntimeMode = resolveProjectSettings(settings, activeThread?.projectId ?? null)
    .settings.defaultRuntimeMode;
  const runtimeMode =
    composerRuntimeMode ??
    (isServerThread || pendingThreadCreation ? activeThread?.runtimeMode : undefined) ??
    defaultRuntimeMode;
  const isLocalDraftThread =
    !isServerThread && !pendingThreadCreation && localDraftThread !== undefined;
  const canCheckoutPullRequestIntoThread =
    canWriteSourceControl && isLocalDraftThread && !isSideChat;
  const activeThreadId = activeThread?.id ?? null;
  // Prefer the larger of turn-item-committed ids and projection messages so
  // env lock does not unlock while turn items lag projection hydration.
  const activeMessageCount = isServerThread
    ? Math.max(committedServerMessageIds.size, serverProjection?.messages.length ?? 0)
    : 0;
  const runningTerminalIds = useThreadRunningTerminalIds({
    environmentId: activeThread?.environmentId ?? null,
    threadId: activeThreadId,
  });
  const activeThreadKnownSessionsRaw = useKnownTerminalSessions({
    environmentId: activeThread?.environmentId ?? null,
    threadId: activeThreadId,
  });
  const activeThreadKnownSessions = (() => {
    if (activeThreadId === null || activeThreadKnownSessionsRaw === null) {
      return [];
    }
    return activeThreadKnownSessionsRaw.filter(
      (session) => session.target.threadId === activeThreadId,
    );
  })();
  const activeServerOrderedTerminalIds = activeThreadKnownSessions.map(
    (session) => session.target.terminalId,
  );
  const activeTerminalLabelsById = (() => {
    const labels = new Map<string, string>();
    for (const session of activeThreadKnownSessions) {
      labels.set(
        session.target.terminalId,
        resolveTerminalSessionLabel(session.target.terminalId, session.state.summary, messages),
      );
    }
    return labels;
  })();
  const activeTerminalHasRunningSubprocessById = new Map(
    activeThreadKnownSessions.map((session) => [
      session.target.terminalId,
      session.state.hasRunningSubprocess,
    ]),
  );
  const activeThreadRef = useActiveThreadRef(activeThread);
  const activeThreadKey = activeThreadRef ? scopedThreadKey(activeThreadRef) : null;
  const activeEnvironmentServerBrowser = useEnvironmentSupportsServerBrowser(
    activeThreadRef?.environmentId ?? null,
  );
  const browserAvailable = isPreviewSupportedInRuntime() || activeEnvironmentServerBrowser;
  const activeThreadShell = serverThread;
  const captainRequestThreads = useAtomValue(
    activeCaptain !== null && activeThreadRef !== null
      ? captainRequestThreadsAtom(activeThreadRef)
      : NO_REQUEST_THREADS_ATOM,
  );
  const activeCaptainCounts =
    activeThreadShell === null
      ? NO_CAPTAIN_COUNTS
      : captainCounts(activeThreadShell, captainRequestThreads);
  const limitRecoveryRun =
    serverRuntime?.status === "failed" && serverRuntime.lastErrorClass === "usage_limit"
      ? (activeThreadShell?.latestRun ?? null)
      : null;
  const snoozedUntilMs = activeThreadShell?.snoozedUntil
    ? Date.parse(activeThreadShell.snoozedUntil)
    : null;
  const limitRecoveryNowMs = useNowAfter(snoozedUntilMs);
  const limitRecoveryResetAt =
    limitRecoveryRun === null || activeThreadShell === null
      ? null
      : threadLimitNoticeResetAt(activeThreadShell, limitRecoveryNowMs);
  // The recovery banner offers Wake now for a snooze it set.
  const limitRecoveryHoldsSnooze = limitRecoveryOwnsSnooze({
    runId: limitRecoveryRun?.runId,
    resetAt: limitRecoveryResetAt,
    recovery: activeThreadShell?.limitRecovery,
    snoozedUntil: activeThreadShell?.snoozedUntil,
  });
  const timelineThreadError =
    limitRecoveryRun !== null && visibleThreadError === serverRuntime?.lastError
      ? null
      : visibleThreadError;

  const [timelineAnchor, setTimelineAnchor] = useState<{
    readonly threadKey: string | null;
    readonly messageId: MessageId | null;
  }>({ threadKey: activeThreadKey, messageId: null });
  if (timelineAnchor.threadKey !== activeThreadKey) {
    setTimelineAnchor({ threadKey: activeThreadKey, messageId: null });
  }
  const timelineAnchorMessageId = timelineAnchor.messageId;
  // LegendList sizes the anchored end-space filler for the geometry at anchor
  // time and never recomputes it, so a lingering anchor leaves stale filler
  // height behind the composer — phantom scroll range on threads whose content
  // fits.
  const anchorRunSettled = (() => {
    if (timelineAnchorMessageId === null) return false;
    const anchorRun = serverProjection?.runs.find(
      (run) => run.userMessageId === timelineAnchorMessageId,
    );
    if (anchorRun === undefined) return false;
    return !isOrchestrationV2RunUnsettled(anchorRun.status);
  })();
  if (anchorRunSettled) {
    setTimelineAnchor({ threadKey: activeThreadKey, messageId: null });
  }
  const storedRightPanelState = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, activeThreadRef),
  );
  const rightPanelState = poppedOut
    ? withoutConversationSurfaces(storedRightPanelState)
    : storedRightPanelState;
  const sheetVisible = useRightPanelVisibility(
    rightPanelState,
    tools.sheet ? activeThreadKey : null,
    splitPaneId !== null,
    ownsPaneInput,
  );
  const rightPanelOpen = ownsPaneInput && tools.open && (!tools.sheet || sheetVisible);
  const activeRightPanelSurface = rightPanelOpen
    ? (rightPanelState.surfaces.find((surface) => surface.id === rightPanelState.activeSurfaceId) ??
      null)
    : null;
  const diffOpen = activeRightPanelSurface?.kind === "diff";
  const activePreviewMiniPlayer = usePreviewMiniPlayerStore((state) =>
    selectThreadPreviewMiniPlayer(state.byThreadKey, activeThreadRef),
  );
  const panelTerminalIds = new Set(
    rightPanelState.surfaces.flatMap((surface) =>
      surface.kind === "terminal" ? surface.terminalIds : [],
    ),
  );
  const canReuseTerminal = activeThreadKnownSessionsRaw !== null;
  const previewPanelOpen = activeRightPanelSurface?.kind === "preview" && browserAvailable;
  const { active: panelAnimationsActive, durationMs: panelAnimationDurationMs } =
    usePanelAnimationSettings();
  // `usePanelPresence` keeps the last open value and compares it by identity, so it takes the
  // store's own object. An object built in this render is new each time, and renders forever.
  const rightPanelPresence = usePanelPresence(
    tools.open && activeThreadRef !== null && (ownsPaneInput || rightPanelState.isOpen),
    storedRightPanelState,
    panelAnimationsActive,
    activeThreadKey,
    panelAnimationDurationMs,
  );
  const rightPanelPresent = rightPanelPresence.present;
  // What the panel draws, which outlives `rightPanelState` while the panel animates closed.
  const renderedRightPanelState =
    rightPanelPresence.value !== null && poppedOut
      ? withoutConversationSurfaces(rightPanelPresence.value)
      : rightPanelPresence.value;
  const renderedRightPanelSurfaces = renderedRightPanelState?.surfaces ?? [];
  const renderedRightPanelSurface =
    renderedRightPanelSurfaces.find(
      (surface) => surface.id === renderedRightPanelState?.activeSurfaceId,
    ) ?? null;
  const previewMiniPlayerVisible = shouldRenderPreviewMiniPlayer(
    activePreviewMiniPlayer?.source ?? null,
    renderedRightPanelSurface,
  );
  const canMaximizeRightPanel = rightPanelOpen;
  const rightPanelMaximized = canMaximizeRightPanel && rightPanelState.maximized === true;
  const inlineRightPanelOwnsTitleBar = tools.open && !tools.sheet;
  const [threadPanelPopoverHandle] = useState(PopoverCreateHandle);
  const [chatCanvasStore] = useState(createChatCanvasStore);
  const [diffCommentSession] = useState(createDiffCommentSession);

  const latestRunSettled = isLatestRunSettled(activeLatestRun, activeRuntime);
  const activeThreadEnvironmentId = activeThread?.environmentId ?? null;
  const activeThreadProjectId = activeThread?.projectId ?? null;
  const activeProjectRef =
    activeThreadEnvironmentId !== null && activeThreadProjectId !== null
      ? scopeProjectRef(activeThreadEnvironmentId, activeThreadProjectId)
      : null;
  const activeProject = useProject(activeProjectRef);
  const canMoveWorkspace = useAtomValue(canMoveThreadWorkspaceAtom(environmentId));
  const workspacePath = activeThread?.worktreePath ?? activeProject?.workspaceRoot;
  const missingPath = missingWorkspacePath(serverRuntime?.lastError);
  const workspaceError =
    missingPath !== undefined || serverRuntime?.lastErrorCode === WORKSPACE_MISSING_ERROR_CODE;
  const workspaceRecovery = useEnvironmentQuery(
    isServerThread && workspacePath !== undefined && missingPath === workspacePath
      ? filesystemEnvironment.workspaceRecovery({
          environmentId,
          input: {
            path: workspacePath,
            failureKey: serverRuntime?.lastErrorSource ?? activeLatestRun?.runId ?? routeThreadKey,
          },
        })
      : null,
  );
  const missingWorkspace =
    isServerThread &&
    workspacePath !== undefined &&
    missingPath === workspacePath &&
    // A failed check, such as on a connection without filesystem read, must not block sending.
    workspaceRecovery.error === null &&
    workspaceRecovery.data?.entries[0]?.kind !== "directory"
      ? {
          path: workspacePath,
          changeProject: !activeThread?.worktreePath && activeProject?.isScratch !== true,
          canMove:
            canMoveWorkspace &&
            canOperateThread &&
            activeThreadShell?.archivedAt === null &&
            activeThreadShell.lineage.relationshipToParent !== "subagent" &&
            threadCanStartHandoff(activeThreadShell.handoff),
        }
      : null;
  const activeProjectSettings = resolveProjectSettings(
    settings,
    activeProject?.id ?? null,
    activeProject ?? undefined,
    undefined,
    providersByEnvironment.get(environmentId),
  );
  const {
    actions: activeProjectActions,
    refresh: refreshProjectActions,
    readToRun: readProjectActionToRun,
  } = useProjectActions(environmentId, activeProject, settings);
  const activeProjectScripts = activeProjectActions.scripts;
  const { projectCloneBannerItem, projectCloneSendBlockReason } =
    useProjectCloneBanner(activeProjectRef);
  const activeProjectDefaultModelSelection =
    !isServerThread && draftFallback
      ? draftFallback.selection
      : activeProjectSettings.settings.defaultModelSelection;
  const handleNewThreadInActiveProject = () => {
    startNewThreadForProject(
      activeProjectRef && readNewThreadProjectRef(activeProjectRef),
      handleNewThread,
    );
  };
  const handleNewThreadInActiveProjectStable = useStableCallback(handleNewThreadInActiveProject);
  const projectGroupingSettings = selectProjectGroupingSettings(settings);
  const activeDraftLogicalProjectKey =
    !isServerThread && activeProject
      ? deriveLogicalProjectKeyFromSettings(activeProject, projectGroupingSettings)
      : undefined;
  const handleOpenDraftProjectSettings = () => {
    if (!activeDraftLogicalProjectKey) return;
    void navigate({
      to: "/projects/$projectKey",
      params: { projectKey: activeDraftLogicalProjectKey },
    });
  };
  const handleOpenDraftProjectSettingsStable = useStableCallback(handleOpenDraftProjectSettings);
  const activeEnvironmentBootstrapComplete = useEnvironmentShellHasSnapshot(
    activeThread?.environmentId ?? null,
  );
  const activeProjectKey = activeProject
    ? `${activeProject.environmentId}:${activeProject.workspaceRoot}`
    : null;
  const [pendingFileSurfaceIdsByProject, setPendingFileSurfaceIdsByProject] = useState<
    ReadonlyMap<string, ReadonlySet<string>>
  >(() => new Map());
  const pendingFileSurfaceIds = activeProjectKey
    ? (pendingFileSurfaceIdsByProject.get(activeProjectKey) ?? EMPTY_PENDING_FILE_SURFACE_IDS)
    : EMPTY_PENDING_FILE_SURFACE_IDS;
  const handleFilePendingChange = (relativePath: string, pending: boolean) => {
    if (!activeProjectKey) return;
    setPendingFileSurfaceIdsByProject((currentByProject) => {
      const current = currentByProject.get(activeProjectKey) ?? EMPTY_PENDING_FILE_SURFACE_IDS;
      const surfaceId = `file:${relativePath}`;
      if (current.has(surfaceId) === pending) return currentByProject;
      const next = new Set(current);
      if (pending) next.add(surfaceId);
      else next.delete(surfaceId);
      const nextByProject = new Map(currentByProject);
      if (next.size === 0) nextByProject.delete(activeProjectKey);
      else nextByProject.set(activeProjectKey, next);
      return nextByProject;
    });
  };
  const handleFilePendingChangeStable = useStableCallback(handleFilePendingChange);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- drops file surfaces from the right panel store once bootstrap shows the thread has no workspace
  useEffect(() => {
    if (!activeThreadRef || !activeEnvironmentBootstrapComplete) return;
    useRightPanelStore.getState().reconcileFileSurfaces(activeThreadRef, activeProject !== null);
  }, [activeEnvironmentBootstrapComplete, activeProject, activeThreadRef]);

  const activeEnvironment =
    activeThread == null ? null : (environmentById.get(activeThread.environmentId) ?? null);
  const activeEnvironmentConnectionPhase = activeEnvironment?.connection.phase ?? "available";
  const activeEnvironmentUnavailable =
    activeEnvironment !== null && activeEnvironmentConnectionPhase !== "connected";
  const activeEnvironmentUnavailableLabel = activeEnvironment?.label ?? null;
  const activeEnvironmentUnavailableState = ((): EnvironmentUnavailableState | null => {
    if (!activeEnvironmentUnavailable || !activeEnvironmentUnavailableLabel || !activeEnvironment) {
      return null;
    }

    return {
      environmentId: activeEnvironment.environmentId,
      label: activeEnvironmentUnavailableLabel,
      connection: activeEnvironment.connection,
    };
  })();
  const activeProjectIsScratch =
    activeProject !== null &&
    isScratchProject(
      activeProject,
      environmentById.get(activeProject.environmentId)?.serverConfig?.scratchWorkspaceRoot ?? null,
    );
  const logicalProjectEnvironments = useLogicalProjectEnvironments(
    activeProject,
    activeProjectIsScratch && draftId !== null,
    draftId !== null,
  );
  const hasMultipleEnvironments = logicalProjectEnvironments.length > 1;
  const canAutoBalanceEnvironments = hasMultipleEnvironments && !activeProjectIsScratch;
  const canAddProjectToMachine =
    useAddProjectTargets(activeProject, logicalProjectEnvironments).length > 0;
  const activeEnvironmentOption =
    logicalProjectEnvironments.find(
      (environment) => environment.environmentId === activeThread?.environmentId,
    ) ?? null;
  const showComposerEnvironmentIndicator = shouldShowEnvironmentIndicator({
    activeEnvironment: activeEnvironmentOption,
    canPickEnvironment: hasMultipleEnvironments || canAddProjectToMachine,
  });

  const serverConfig = activeThread
    ? (activeEnvironment?.serverConfig ?? null)
    : (primaryEnvironment?.serverConfig ?? null);
  const providerEnvironmentId = (activeThread ? activeEnvironment : primaryEnvironment)
    ?.environmentId;
  const gitCwd = activeProject
    ? projectScriptCwd({
        project: { cwd: activeProject.workspaceRoot },
        worktreePath: activeThread?.worktreePath ?? null,
      })
    : null;
  const providerStatuses = resolveProvidersForCwd(
    (providerEnvironmentId === undefined
      ? undefined
      : providersByEnvironment.get(providerEnvironmentId)) ?? EMPTY_PROVIDERS,
    gitCwd,
  );
  const composerModelSelectionApplies = draftModelSelectionApplies(
    { modelSelectionExplicit: composerModelSelectionExplicit },
    threadHasStarted(activeThread),
  );
  const selectedProviderByThreadId = composerModelSelectionApplies ? composerActiveProvider : null;
  // A handoff can start in the detail projection before the shell catches up.
  const composerThreadModelSelection =
    serverProjection &&
    serverProjection.thread.modelSelection.instanceId !== activeThread?.modelSelection.instanceId &&
    serverLatestRun?.requestedAt &&
    serverLatestRun.requestedAt > (activeThread?.latestRun?.requestedAt ?? "")
      ? serverProjection.thread.modelSelection
      : activeThread?.modelSelection;
  const threadProvider =
    composerThreadModelSelection?.instanceId ??
    activeProjectDefaultModelSelection?.instanceId ??
    null;
  const lockedProvider = deriveLockedProvider({
    thread: activeThread,
    selectedProvider: selectedProviderByThreadId,
    threadProvider,
    providers: providerStatuses,
    supportsProviderSwitchingViaHandoff,
  });
  const pullRequestsCapabilityKnown = serverConfig !== null;
  const supportsPullRequests = serverConfig != null;
  const attachmentEnvironmentConfig = environmentById.get(environmentId)?.serverConfig ?? null;
  const attachmentUploadsCapabilityKnown = attachmentEnvironmentConfig !== null;
  const supportsQuestionAttachments = attachmentEnvironmentConfig != null;
  const supportsAttachmentUploads = attachmentEnvironmentConfig != null;
  const { maxFileAttachmentBytes, indirectRoute } = environmentFileUploadLimit(
    attachmentEnvironmentConfig,
    Option.getOrNull(usePreparedConnection(environmentId)),
  );
  const hasSecuredKeys = useComposerDraftStore(
    (store) =>
      draftId !== null &&
      pastedSecretReferenceFiles(store.getComposerDraft(draftId)?.prompt ?? "").length > 0,
  );
  const workspaceLocked =
    isSideChat ||
    (Boolean(activeThread) &&
      isThreadEnvironmentLocked({
        messageCount: activeMessageCount,
        hasRuntime: activeRuntime !== null,
        activeProviderThreadId: serverThread?.activeProviderThreadId ?? null,
      }));
  const machineLocked = workspaceLocked || hasSecuredKeys;
  // onEnvironmentChange only retargets an unsent draft. machineLocked alone does not
  // rule out a started thread: one whose machine is offline never loads its
  // messages, so it would otherwise be offered a machine picker that does nothing.
  const canChangeEnvironment =
    hasMultipleEnvironments && !machineLocked && draftId !== null && !draftThread?.promotedTo;

  const loadBalancingSettings = useClientSettings((settings) => ({
    loadBalancingEnabled: settings.loadBalancingEnabled,
    loadBalancingWeights: settings.loadBalancingWeights,
  }));
  const canAutoBalanceDraft = Boolean(
    draftId &&
    !machineLocked &&
    canAutoBalanceEnvironments &&
    loadBalancingSettings.loadBalancingEnabled,
  );
  const composerHasAttachments = useComposerDraftStore((store) => {
    if (!canAutoBalanceDraft) return false;
    const draft = store.getComposerDraft(composerDraftTarget);
    return (draft?.images.length ?? 0) > 0 || (draft?.files.length ?? 0) > 0;
  });
  const automaticEnvironment = Boolean(
    clientSettingsHydrated &&
    canAutoBalanceDraft &&
    draftThread?.environmentSelection !== "manual" &&
    (!composerHasAttachments || Boolean(draftThread?.loadBalancedEnvironmentId)) &&
    (!draftThread?.branch || draftThread.environmentSelection === "auto") &&
    !draftThread?.worktreePath,
  );
  const referencedThreadContexts = useComposerDraftStore(
    useShallow((store) => {
      if (!automaticEnvironment) return EMPTY_THREAD_CONTEXTS;
      const draft = store.getComposerDraft(composerDraftTarget);
      return draft ? threadContextsLinkedByPrompt(draft) : EMPTY_THREAD_CONTEXTS;
    }),
  );
  const autoUpdateEnvironments = automaticEnvironment
    ? logicalProjectEnvironments.flatMap(({ environmentId }) => {
        const environment = environmentById.get(environmentId);
        return environment ? [environment] : [];
      })
    : [];
  const systemComposerBannerItems = useSystemComposerBanners({
    activeEnvironment,
    activeEnvironmentUnavailable,
    activeEnvironmentUnavailableState,
    activeThreadEnvironmentId: activeThread?.environmentId ?? null,
    serverConfig,
    hasMultipleRegisteredEnvironments: environments.length > 1,
    automaticEnvironment,
    autoUpdateEnvironments,
  });
  const providerInstanceEntries = providerInstanceEntriesFor(
    providerStatuses,
    settings,
    activeProject?.id ?? null,
  );
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- drops disabled provider instances from the draft's fanout selections in the shared atom registry
  useEffect(() => {
    if (!isLocalDraftThread) return;
    const disabled = new Set(
      providerInstanceEntries.filter((entry) => !entry.enabled).map((entry) => entry.instanceId),
    );
    appAtomRegistry.update(fanoutSelectionsAtom, (current) => {
      if (current === null) return current;
      const next = current.filter((selection) => !disabled.has(selection.instanceId));
      return next.length === current.length ? current : next;
    });
  }, [fanoutSelectionsAtom, isLocalDraftThread, providerInstanceEntries]);
  const { selectedProviderEntry, requestedDriverKind } = resolveComposerProviderSelection({
    entries: providerInstanceEntries,
    candidateInstanceIds: [
      selectedProviderByThreadId,
      activeRuntime?.providerInstanceId,
      activeThread?.modelSelection.instanceId,
      activeProjectDefaultModelSelection?.instanceId,
    ],
    lockedProvider,
    lockedInstanceId: activeRuntime?.providerInstanceId ?? activeThread?.modelSelection.instanceId,
  });
  const selectedProvider = selectedProviderEntry?.driverKind ?? requestedDriverKind;
  const activeProviderInstanceId = selectedProviderEntry?.instanceId ?? null;
  const activeProviderStatus = selectedProviderEntry?.snapshot ?? null;
  const activeUsageModel =
    [
      composerModelSelectionApplies ? composerSelectedModelSelection : null,
      composerThreadModelSelection,
    ].find((selection) => selection?.instanceId === activeProviderInstanceId)?.model ?? null;

  const conversationProviderStatus =
    providerStatuses.find((status) => status.instanceId === activeRuntime?.providerInstanceId) ??
    activeProviderStatus;
  const supportsConversationRollback =
    canOperateThread &&
    conversationProviderStatus !== null &&
    conversationProviderStatus.supportsConversationRollback !== false;
  const phase = derivePhase(activeRuntime);
  const serverThreadId = serverThread?.id;
  const serverThreadEnvironmentId = serverThread?.environmentId;
  const setThreadError = makeThreadErrorSetter({
    routeThreadRef,
    routeThreadKey,
    draftId,
    serverThreadRef:
      serverThreadId && serverThreadEnvironmentId
        ? { threadId: serverThreadId, environmentId: serverThreadEnvironmentId }
        : null,
    setLocalServerErrorsByThreadKey,
    setLocalDraftErrorsByDraftId,
  });
  // Main-thread surfaces show this reason; `/side` sent anyway gets it as a toast.
  const sideChatBlockedReason = useSideChatBlockedReason({
    environmentId,
    thread: serverThread,
    sideChatDraft: isSideChat,
  });
  const sideChatDisabledReason = poppedOut
    ? gt`Return to the main window to start a side chat.`
    : sideChatBlockedReason;
  const sideChat = useSideChat({
    parent: sideChatDisabledReason === null ? serverThread : null,
    readSettings: () => ({
      runtimeMode,
      modelSelection: composerRef.current?.getSendContext().selectedModelSelection,
    }),
    onError: (message) => {
      if (activeThread) setThreadError(activeThread.id, message);
    },
  });
  // The citation goes to the side chat's own draft, unsent; this thread's draft stays as it is.
  const askInSideChatStable = useStableCallback((citation: AssistantCitation) =>
    sideChat.openDraft(formatAssistantCitationForComposer(citation)),
  );
  const {
    pendingApprovals,
    pendingUserInputs,
    activePendingApproval,
    activePendingUserInput,
    activePendingIsResponding,
    respondingRequestIds,
    supportsQuestionAutoDismiss,
    onQuestionAttachment,
    onRespondToApproval: onRespondToApprovalStable,
    onDismissUserInput: onDismissUserInputStable,
    onSelectActivePendingUserInputOption: onSelectActivePendingUserInputOptionStable,
    onChangeActivePendingUserInputCustomAnswer,
    onAdvanceActivePendingUserInput,
    onAdvanceActivePendingUserInputStable,
    onPreviousActivePendingUserInputQuestion: onPreviousActivePendingUserInputQuestionStable,
  } = usePendingThreadRequestsWithTimerPause({
    environmentId,
    activeThreadId,
    serverProjection,
    pendingRequests: serverPendingRequests,
    supportsQuestionAttachments,
    composerDraftTarget,
    setComposerDraftPrompt,
    promptRef,
    composerRef,
    setThreadError,
  });
  const [heldApprovalRequestIds, setHeldApprovalRequestIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const onHeldRequestIdsChange = useStableCallback((requestIds: ReadonlySet<string>) => {
    setHeldApprovalRequestIds((current) => (shallow(current, requestIds) ? current : requestIds));
  });
  // A pending approval or question is part of the key: once it is answered,
  // from this client or any other, the agent resumes and spends quota.
  const usageLimitsKey =
    activeProviderInstanceId === null || (isServerThread && activeThread === undefined)
      ? null
      : [
          routeThreadKey,
          activeProviderInstanceId,
          activeUsageModel,
          activeThread?.latestRun?.runId ?? "",
          activePendingApproval?.requestId ?? activePendingUserInput?.requestId ?? "",
        ].join(":");
  const {
    banner: usageLimitsBanner,
    offered: providerOffersUsageLimits,
    open: openUsageLimits,
    clearFor: clearUsageLimitsFor,
  } = useUsageLimitsPanel({
    environmentId,
    providerEnvironmentId,
    threadKey: routeThreadKey,
    panelKey: usageLimitsKey,
    providerInstanceId: activeProviderInstanceId,
    model: activeUsageModel,
    providerDriver: activeProviderStatus?.driver ?? null,
    providers: providerStatuses,
    sources: serverConfig?.usageLimitSources ?? EMPTY_USAGE_LIMIT_SOURCES,
  });
  // Updating a queued message saves `/usage-limits` as its text.
  const usageLimitsOffered =
    providerOffersUsageLimits && !queuedRunEdit.isEditing && !queuedRunEdit.outbox.isEditing;
  const latestServerUserItem = serverConversationRows.findLast(
    (row) => row.item.type === "user_message",
  )?.item;
  const compactRequestIsActive =
    latestServerUserItem?.type === "user_message" &&
    latestServerUserItem.text.trim().toLowerCase() === "/compact" &&
    latestServerUserItem.attachments.length === 0 &&
    latestServerUserItem.runId === activeActivityRun?.runId &&
    !isLatestRunSettled(activeActivityRun, activeRuntime);
  const compactionSettled = serverCompactionRows.some(
    ({ item }) =>
      item.type === "compaction" &&
      item.runId === activeActivityRun?.runId &&
      (item.status === "completed" ||
        item.status === "failed" ||
        item.status === "interrupted" ||
        item.status === "cancelled"),
  );
  const runningCompaction = serverCompactionRows.find(
    ({ item }) =>
      item.type === "compaction" &&
      item.runId !== null &&
      item.runId === activeRuntime?.activeRunId &&
      item.status === "running",
  )?.item;
  const compactCommandIsActive = compactRequestIsActive && !compactionSettled;
  const isCompacting =
    (phase === "connecting" || phase === "running") &&
    (runningCompaction !== undefined || compactCommandIsActive);
  const steerInput = {
    compactCommandIsActive,
    compactionRunning: runningCompaction !== undefined,
    activeRunId: activeRuntime?.activeRunId,
  };
  // Stop is read from the rows only for a run that could otherwise be steered.
  const steerableUnlessStopped =
    steerInput.activeRunId != null &&
    threadCanSteer(serverProjection, { ...steerInput, stopRequested: false });
  const stopRequestedRunIds = useThreadStructureValue(
    steerableUnlessStopped ? routeThreadDetailRef : null,
    selectStopRequestedRunIds,
  );
  const canSteer = threadCanSteer(serverProjection, {
    ...steerInput,
    stopRequested:
      steerInput.activeRunId != null && stopRequestedRunIds.includes(steerInput.activeRunId),
  });
  const isWorking = deriveTimelineWorking({
    phase,
    isCompacting,
    runlessWorkStartedAt,
  });
  // Of the rows, the snapshot reads only the latest completed compaction.
  const activeContextWindow = deriveLatestContextWindowSnapshot(
    serverCompactionRows,
    activeThreadLiveTokenUsage,
    activeProviderThread,
  );
  const shellBackgroundTasks = shellPendingBackgroundTasks(serverThreadShell);
  const projectedBackgroundTasks = useThreadStructureValue(
    shellBackgroundTasks === null ? routeThreadDetailRef : null,
    selectPendingBackgroundTasks,
  );
  const pendingBackgroundTasks = shellBackgroundTasks ?? projectedBackgroundTasks;
  const backgroundWorkTurnItems = useThreadStructureValue(
    pendingBackgroundTasks.length > 0 ? routeThreadDetailRef : null,
    makeBackgroundWorkTurnItemsSelector(pendingBackgroundTasks),
  );
  const activeWorkStartedAt =
    resolveThreadWorkingStartedAt({ latestRun: activeActivityRun, runtime: activeRuntime }) ??
    runlessWorkStartedAt;
  const compactionStartedAt = runningCompaction?.startedAt
    ? DateTime.formatIso(runningCompaction.startedAt)
    : activeWorkStartedAt;
  const activeRunPreparing = activeActivityRun?.status === "preparing";
  // The server queues a message behind a run that is still preparing its
  // worktree or starting its agent, so a send during setup waits there and
  // starts on its own instead of being refused. Before the server has the
  // thread, a send waits in the outbox behind the pending task creating it.
  const sendQueuesBehindSetup = isServerThread
    ? activeRunPreparing || activeActivityRun?.status === "starting"
    : pendingThreadCreation !== null;
  const deferredSteering = serverConfig?.environment.capabilities.deferredSteering === true;
  const downloadFileAttachment = async (attachment: ChatFileAttachment) => {
    const connection = readPreparedConnection(environmentId);
    if (!connection) {
      toastManager.add({ type: "error", title: gt`The environment is not connected.` });
      return;
    }

    try {
      const url = await resolveFileAttachmentUrl({
        attachment,
        environmentId,
        httpBaseUrl: connection.httpBaseUrl,
        createAssetUrl: createAttachmentAssetUrl,
      });
      const anchor = ownerDocument.createElement("a");
      anchor.href = url;
      anchor.download = attachment.name;
      anchor.click();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not download ${{ name: attachment.name }}`,
        description: thrownErrorMessage(error, messages) ?? gt`The attachment is unavailable.`,
      });
    }
  };
  const downloadFileAttachmentStable = useStableCallback(downloadFileAttachment);
  const openFileAttachment = (attachment: ChatFileAttachment) => {
    if (activeThreadRef) {
      useRightPanelStore.getState().openAttachment(activeThreadRef, attachment);
      return;
    }
  };
  const openFileAttachmentStable = useStableCallback(openFileAttachment);
  const anchoredTimelineMessages = feedbackSubmissions.flatMap((submission) =>
    submission.status === "interrupted"
      ? []
      : [
          { ...codexFeedbackMessage(submission, undefined, messages), runId: null },
          { ...codexFeedbackMessage(submission, "assistant", messages), runId: null },
        ],
  );
  const needsChatViewWorkEntries =
    timelineAnchorMessageId !== null || anchoredTimelineMessages.length > 0;
  // ThreadTimeline derives the full work log. ChatView reads work rows, which every tool call
  // replaces, only for scroll anchoring and feedback placement; otherwise it keeps user messages
  // and question cards (for answer folding).
  const workRowsRef = needsChatViewWorkEntries ? routeThreadDetailRef : null;
  const serverWorkRows = useQuietThreadVisibleTurnItems(workRowsRef);
  const serverWorkNodes = useThreadNodes(workRowsRef);
  const timelineEntriesInput = {
    anchoredMessages: [...pendingMessages, ...anchoredTimelineMessages],
    locale,
    ...(serverProjection === null ? {} : { attempts: serverProjection.attempts }),
  };
  const serverTimelineRows = needsChatViewWorkEntries
    ? serverWorkRows.filter(isCompleteTurnItemRow)
    : serverConversationRows;
  const [projectTimelineEntries] = useState(createTimelineEntriesProjector);
  const serverTimelineEntries = projectTimelineEntries(
    {
      ...timelineEntriesInput,
      ...(serverProjection === null ? {} : { nodes: serverWorkNodes }),
      visibleTurnItems: serverTimelineRows,
    },
    activeThreadKey,
  );
  const draftTimelineEntries = pendingMessages.map(
    (message) =>
      ({
        id: message.id,
        kind: "message",
        createdAt: message.createdAt,
        message,
      }) as const,
  );
  const timelineEntries = isServerThread ? serverTimelineEntries : draftTimelineEntries;
  const readPromptHistory = createPromptHistoryReader({
    threadRef: isServerThread ? routeThreadDetailRef : null,
    entries: timelineEntries,
    renderedRows: serverConversationRows,
  });
  const timelineMessages = timelineEntries.flatMap((entry) =>
    entry.kind === "message" ? [entry.message] : [],
  );
  const displayedTimelineKey = activeThreadKey ?? routeThreadKey;
  const displayedThreadRef = parseScopedThreadKey(displayedTimelineKey);
  const {
    worktreeSetup,
    isPreparingWorktree,
    blocksSend: worktreeSetupBlocksSend,
    retryableRunIds: retryableWorkspacePreparationRunIds,
    begin: beginWorktreeSetup,
    cancel: cancelWorktreeSetup,
    skipScript: onSkipScriptStable,
    retryPreparation: onRetryWorkspacePreparationStable,
    openSetupTerminal: onOpenWorktreeSetupTerminal,
  } = useWorktreeSetup({
    routeThreadRef,
    ownerKey: draftId ?? routeThreadKey,
    activeThread,
    threadRef: activeThreadRef,
    threadDetailRef: routeThreadDetailRef,
    runs: serverProjection?.runs ?? EMPTY_RUNS,
    activityRun: activeActivityRun,
    sendQueuesBehindSetup,
    userMessages: timelineMessages.filter((message) => message.role === "user"),
  });
  const onCancelWorktreeSetupStable = useStableCallback(() => void cancelWorktreeSetup());
  const [dockedDraftHeroThreadKey, setDockedDraftHeroThreadKey] = useState<string | null>(null);
  if (isLocalDraftThread && !draftThread?.promotedTo && dockedDraftHeroThreadKey !== null) {
    setDockedDraftHeroThreadKey(null);
  }
  const draftHeroDockRequested =
    activeThreadKey !== null && dockedDraftHeroThreadKey === activeThreadKey;
  const isDraftHeroState = resolveDraftHeroState({
    isLocalDraftThread,
    hasTimelineEntries: draftTimelineEntries.length > 0,
    isWorking,
    draftHeroDockRequested,
    hasWorktreeSetupCard: worktreeSetup !== null,
  });
  const {
    transitionGroupRef: draftHeroTransitionGroupRef,
    composerAnchorRef: draftHeroComposerAnchorRef,
    captureLayout: captureDraftHeroLayout,
  } = useDraftHeroLayoutTransition(
    isDraftHeroState,
    panelAnimationsActive,
    panelAnimationDurationMs,
  );
  const turnDiffSummaries = useThreadCheckpointSummaries(routeThreadDetailRef);
  // The revert dialog reads only checkpoints, which keep their identity through tool updates.
  const checkpoints = serverProjection?.checkpoints;
  const checkpointScopes = serverProjection?.checkpointScopes;
  const availableRevertTurnCounts = deriveAvailableRevertTurnCounts(serverProjection);
  const threadStartCheckpointAvailable = useThreadStructureValue(
    routeThreadDetailRef,
    serverThreadHistory.hasMoreHistory
      ? selectThreadStartCheckpointInPagedHistory
      : selectThreadStartCheckpointInFullHistory,
  );

  const gitStatusCwd = activeThread?.worktreePath ?? gitCwd;
  const gitStatusAtom =
    gitStatusCwd === null
      ? null
      : vcsEnvironment.status({
          environmentId,
          input: { cwd: gitStatusCwd },
        });
  // The mutation id changes with each finished tool; its readers subscribe to it themselves.
  const workspaceVisit = useWorkspaceVisit({
    threadKey: activeThreadKey,
    detailRef: routeThreadDetailRef,
    // A running thread can change the workspace after this visit's reads began.
    unloaded:
      routeThreadDetailRef !== null &&
      threadStatus !== "live" &&
      threadStatus !== "deleted" &&
      !threadRuntimeIsUnsettled(serverThreadShell?.runtime),
  });
  const threadWorkspace = { detailRef: routeThreadDetailRef, visit: workspaceVisit };
  const gitStatusQuery = {
    data: useThreadChatGitStatus(environmentId, gitStatusCwd, threadWorkspace),
    refresh: useEnvironmentQueryRefresh(gitStatusAtom).refresh,
  };
  // A checkout, reset or pull changes files without a workspace mutation, so Files also keys on
  // Git's HEAD commit, or on its branch from a server that does not send the commit.
  const filesHead = gitStatusQuery.data?.headSha ?? gitStatusQuery.data?.refName ?? null;
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const backgroundThread = use(BackgroundThreadContext);
  const scriptKeybindings =
    environmentById.get(environmentId)?.serverConfig?.keybindings ?? DEFAULT_RESOLVED_KEYBINDINGS;
  const openInEnvironmentId = activeThread?.environmentId ?? environmentId;
  const availableEditors =
    environmentById.get(openInEnvironmentId)?.serverConfig?.availableEditors ?? [];
  const hostEnvironmentId = useAtomValue(hostEnvironmentIdAtom);
  const remoteOpenState = useRemoteOpenState(openInEnvironmentId);
  const showOpenInPicker = shouldShowOpenInPicker({
    activeProjectName: activeProject?.title,
    activeThreadEnvironmentId: openInEnvironmentId,
    primaryEnvironmentId: primaryEnvironment?.environmentId ?? null,
    hostEnvironmentId,
    remoteOpenMode: remoteOpenState.mode,
  });
  useOpenFavoriteEditorShortcut({
    enabled: showOpenInPicker && !backgroundThread,
    environmentId: openInEnvironmentId,
    availableEditors,
    openInCwd: gitCwd,
  });
  const manualCompactionProviderAvailable = hasAvailableCompactionProvider({
    providers: providerInstanceEntries,
    driverKind: selectedProvider,
    instanceId: activeProviderInstanceId,
    lockedInstanceId: lockedProvider
      ? (activeRuntime?.providerInstanceId ?? activeThread?.modelSelection.instanceId ?? null)
      : null,
  });
  const [dismissedFallbackWindow, setDismissedFallbackWindow] = useLocalStorage(
    `supaterm:fallback-notice-dismissed:${environmentId}`,
    null,
    DismissedFallbackWindowSchema,
  );
  const providerStatusDismissalKey = getProviderStatusDismissalKey(
    providerEnvironmentId,
    activeProviderStatus,
  );
  const providerStatusDismissed = useProviderStatusBannerDismissed(providerStatusDismissalKey);
  const visibleProviderStatus = shouldShowProviderStatusBanner(
    activeProviderStatus,
    providerStatusDismissed,
  )
    ? activeProviderStatus
    : null;
  const hasTimelineTopBanner = Boolean(timelineThreadError) || visibleProviderStatus !== null;
  const activeProjectCwd = activeProject?.workspaceRoot ?? null;
  const activeThreadWorktreePath = activeThread?.worktreePath ?? null;
  const activeWorkspaceRoot = activeThreadWorktreePath ?? activeProjectCwd ?? undefined;
  const activeTerminalLaunchContext =
    terminalUiLaunchContext?.threadId === activeThreadId ? terminalUiLaunchContext : null;
  const liveIsGitRepo = gitStatusQuery.data?.isRepo;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- records live git repo status in the session cache read while the status query is unavailable
  useEffect(() => {
    if (gitStatusCwd !== null && liveIsGitRepo !== undefined) {
      rememberCheckoutIsRepo(environmentId, gitStatusCwd, liveIsGitRepo);
    }
  }, [environmentId, gitStatusCwd, liveIsGitRepo]);
  const knownIsGitRepo = liveIsGitRepo ?? recallCheckoutIsRepo(environmentId, gitStatusCwd);
  const isGitRepo = knownIsGitRepo ?? true;
  // A plain folder holding tracked repositories has turn diffs without being a Git repository.
  const diffAvailable =
    isGitRepo ||
    (activeProject?.trackedFolders?.length ?? 0) > 0 ||
    turnDiffSummaries.some((summary) => summary.repositories !== undefined);
  const worktreeRepositoryChoices = useWorktreeRepositoryChoices(activeProject, {
    revalidateOnReturn: isLocalDraftThread,
  });
  const workspaceModesOffered = offersWorkspaceModes({
    isScratchProject: activeProjectIsScratch,
    isGitRepo,
    tracksGitRepositories: worktreeRepositoryChoices.tracksGitRepositories,
  });
  // A provider-native subagent cannot take messages: a status bar replaces the
  // composer and its strips. Its approvals and questions are asked on the
  // top-level parent thread.
  const showProviderSubagentBar = isProviderSubagent;
  const composerMounted = !showProviderSubagentBar;
  const providerSubagentModels = selectedProviderEntry?.models ?? EMPTY_PROVIDER_MODELS;
  // Providers can report a dated id or alias (claude-haiku-4-5-20251001).
  const providerSubagentModelSlug = selectedProviderEntry
    ? resolveSelectableModel(
        selectedProviderEntry.driverKind,
        activeThread?.modelSelection.model,
        providerSubagentModels,
      )
    : null;
  const providerSubagentCatalogModel = providerSubagentModels.find(
    (model) => model.slug === providerSubagentModelSlug,
  );
  const providerSubagentModelLabel = providerSubagentCatalogModel
    ? getTriggerDisplayModelName(providerSubagentCatalogModel, selectedProviderEntry?.driverKind)
    : formatModelSlugName(activeThread?.modelSelection.model ?? "");
  const providerSubagentEffortLabel =
    activeThread === undefined
      ? null
      : formatModelSelectionEffort(
          activeThread.modelSelection,
          providerSubagentModels,
          reportedModelSelection,
        );
  const showDraftProjectPicker = isDraftHeroState && !showProviderSubagentBar && !isSideChat;
  const mountComposerModelStrip =
    routeKind === "server" && !showDraftProjectPicker && !showProviderSubagentBar;
  const showComposerModelStrip = mountComposerModelStrip && restingComposerControlsVisible;
  const terminalShortcutLabelOptions = {
    context: {
      terminalFocus: true,
      terminalOpen: Boolean(terminalUiState.terminalOpen),
    },
  };
  const toggleTerminalShortcutLabel = shortcutLabelForCommand(
    keybindings,
    "terminal.toggle",
    terminalShortcutLabelOptions,
  );
  const splitTerminalShortcutLabel = shortcutLabelForCommand(
    keybindings,
    "terminal.split",
    terminalShortcutLabelOptions,
  );
  const splitTerminalVerticalShortcutLabel = shortcutLabelForCommand(
    keybindings,
    "terminal.splitVertical",
    terminalShortcutLabelOptions,
  );
  const newTerminalShortcutLabel = shortcutLabelForCommand(
    keybindings,
    "terminal.new",
    terminalShortcutLabelOptions,
  );
  const closeTerminalShortcutLabel = shortcutLabelForCommand(
    keybindings,
    "terminal.close",
    terminalShortcutLabelOptions,
  );

  const {
    needsLoadBalancing,
    loadBalancing,
    refreshBeforeSend,
    onAutoEnvironmentStable,
    autoEnvironmentLabel,
    isEnvironmentChanging,
    readPendingEnvironmentChange,
    onEnvironmentChangeStable,
  } = useDraftEnvironmentRouting({
    draftId: draftId ?? null,
    draftThread,
    envLocked: machineLocked,
    automaticEnvironment,
    logicalProjectEnvironments,
    environmentById,
    providersByEnvironment,
    loadBalancingSettings,
    referencedThreadContexts,
    activeProviderInstanceId,
    selectedProvider,
    composerHasAttachments,
    activeProjectKey,
    activeProjectIsScratch,
    projectGroupingSettings,
    sendInFlightRef,
  });

  const {
    focusComposer: focusComposerStable,
    restoreComposerFocus,
    scheduleComposerFocus: scheduleComposerFocusStable,
  } = useComposerFocus(composerRef, isPaneInputOwner);
  const canInterruptRunningThread =
    canOperateThread && deriveCanInterruptRunningThread(activeThread !== undefined, activeRuntime);
  const onInterrupt = async () => {
    if (
      !activeThread ||
      !readEnvironmentScope(activeThread.environmentId, AuthOrchestrationOperateScope)
    )
      return;
    const result = await interruptThreadTurn({
      environmentId,
      input: { threadId: activeThread.id },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      setThreadError(
        activeThread.id,
        thrownErrorMessage(error, messages) ?? gt`Failed to interrupt the current turn.`,
      );
    }
  };
  const onInterruptStable = useStableCallback(onInterrupt);
  const insertArtifactTemplate = (template: CodexArtifactTemplate) => {
    const composer = composerRef.current;
    if (!composer) return;

    const currentDraft = composer.getSendContext().prompt;
    const prompt = codexArtifactTemplatePromptToAppend(currentDraft, template);
    if (prompt !== null && !composer.insertTextAtEnd(prompt, { ensureLeadingBoundary: true })) {
      toastManager.add({
        type: "error",
        title: gt`Unable to add to chat`,
        description: gt`The composer is busy; try again once it is ready.`,
      });
      return;
    }
    scheduleComposerFocusStable();
  };
  const insertArtifactTemplateStable = useStableCallback(insertArtifactTemplate);

  const sendAppMessage = async (text: string) => {
    if (!isServerThread || activeThreadId === null) {
      throw new Error(gt`Messages from apps need a started thread.`);
    }
    await enqueueThreadOutboxTurns([
      {
        environmentId,
        input: {
          threadId: activeThreadId,
          message: { messageId: newMessageId(), role: "user", text, attachments: [] },
          runtimeMode,
          dispatchMode: "queue",
          createdAt: new Date().toISOString(),
        },
      },
    ]);
  };
  const sendAppMessageStable = useStableCallback(sendAppMessage);
  const queuedRunsControlRef = useRef<QueuedRunsControlHandle>(null);
  const threadOutboxControlRef = useRef<ThreadOutboxControlHandle>(null);
  // Outbox messages have not reached the server yet, so they are newer than any queued run.
  const editLatestQueuedMessage = (repeat: boolean) =>
    !queuedRunEdit.isEditing &&
    !queuedRunEdit.outbox.isEditing &&
    (threadOutboxControlRef.current?.editLatest(repeat) === true ||
      (routeKind !== "draft" && queuedRunsControlRef.current?.editLatest(repeat) === true));
  const editLatestQueuedMessageStable = useStableCallback(editLatestQueuedMessage);
  const cancelQueuedMessageEdit = () =>
    queuedRunEdit.outbox.isEditing ? queuedRunEdit.outbox.cancelEdit() : queuedRunEdit.cancelEdit();
  const cancelQueuedMessageEditStable = useStableCallback(cancelQueuedMessageEdit);
  const steerNextQueuedMessage = (repeat = false) =>
    routeKind !== "draft" &&
    (queueMoving || queuedRunsControlRef.current?.steerNext(repeat) === true);
  const steerNextQueuedMessageStable = useStableCallback(steerNextQueuedMessage);
  const {
    shortcuts: terminalShortcuts,
    activatePanelTerminalStable,
    addTerminalContextToDraftStable,
    addTerminalSurfaceStable,
    closePanelTerminalStable,
    lastInvokedScriptByProjectId,
    runProjectScriptStable,
    runShellCommandStable,
    setTerminalOpenStable,
    splitPanelTerminalStable,
    splitPanelTerminalVerticalStable,
    toggleTerminalVisibilityStable,
  } = useChatTerminalActions({
    environmentId,
    composerRef,
    terminalUiState,
    activeThread,
    activeThreadId,
    activeThreadRef,
    activeProject,
    activeRightPanelSurface,
    runningTerminalIds,
    activeServerOrderedTerminalIds,
    activeTerminalLabelsById,
    activeTerminalHasRunningSubprocessById,
    panelTerminalIds,
    canReuseTerminal,
    gitCwd,
    setTerminalUiLaunchContext,
    setThreadError,
  });

  const {
    saveProjectScript: saveProjectScriptStable,
    updateProjectScript: updateProjectScriptStable,
    deleteProjectScript: deleteProjectScriptStable,
  } = useProjectScriptEditing({
    environmentId,
    project: activeProject,
    settings,
    fileActions: activeProjectActions.file,
  });
  const runProjectAction = (script: ProjectScript) =>
    runProjectScriptStable(script, { readToRun: () => readProjectActionToRun(script) });
  const runProjectActionStable = useStableCallback(runProjectAction);

  const {
    getModelDisabledReason,
    handleRuntimeModeChangeStable,
    onEnvModeChangeStable,
    onProviderModelSelectStable,
    onStartFromOriginChange,
    openProviderSetupStable,
  } = useComposerSelection({
    environmentId,
    composerDraftTarget,
    draftThread,
    activeThread,
    activeRuntime,
    activeProjectSettings,
    settings,
    providerStatuses,
    lockedProvider,
    supportsProviderSwitchingViaHandoff,
    providerSwitchAwaitsWorktree: threadProviderSwitchAwaitsWorktree(serverProjection),
    multipleModelSelections,
    runtimeMode,
    isLocalDraftThread,
    scheduleComposerFocus: scheduleComposerFocusStable,
  });
  const canOperatePreview = useEnvironmentScope(
    activeThreadRef?.environmentId ?? null,
    AuthPreviewOperateScope,
  );
  const shownPreviewMiniPlayer =
    activeThreadRef &&
    activePreviewMiniPlayer &&
    previewMiniPlayerVisible &&
    (activePreviewMiniPlayer.source.kind === "device" || canOperatePreview)
      ? activePreviewMiniPlayer
      : null;
  const canvasPreview = useThreadPreviewCanvasSource(activeThreadRef, shownPreviewMiniPlayer);
  const threadPanelInlineOpen = useThreadDetailsOpen();
  // Selects only the mode, so canvas resizes rerender the chat view only when the
  // card switches presentation.
  const threadPanelPresentation = useStore(
    chatCanvasStore,
    (state) =>
      resolveChatCanvasModel({
        measurements: selectCanvasMeasurements(state, rightPanelOpen),
        detailsCardMeasurement: state.detailsCardMeasurement,
        threadRef: activeThreadRef,
        preview: canvasPreview,
        detailsCardInlineOpen: threadPanelInlineOpen,
      }).detailsCardMode,
  );
  const threadPanelPopoverOpen = useRightPanelStore((state) =>
    selectThreadPanelPopoverOpen(state.threadPanelPopoverOpenByThreadKey, activeThreadRef),
  );
  const threadPanelOpen =
    threadPanelPresentation === "inline" ? threadPanelInlineOpen : threadPanelPopoverOpen;
  const visiblePullRequests = visibleThreadPullRequests(
    (activeThreadShell ?? activeThread)?.pullRequests ?? [],
  );
  const visiblePullRequestCount = visiblePullRequests.length;
  const pullRequestsSurfaceAvailable = isServerThread && visiblePullRequestCount > 0;
  const linkedItemsSurfaceAvailable =
    pullRequestsSurfaceAvailable ||
    (isServerThread && (activeThreadShell?.issues?.length ?? 0) > 0);
  // Device state streams only where device support is on; elsewhere no device can run.
  const { state: deviceState } = useDeviceState(
    serverConfig?.settings?.enableDeviceSupport === true
      ? (activeThreadRef?.environmentId ?? null)
      : null,
  );
  const activeThreadDeviceRunning =
    activeThreadRef !== null &&
    deviceState.sessions.some((session) => session.threadId === activeThreadRef.threadId);
  const { eligible: projectedSubagents, rolledBackOnlyChildThreadIds } =
    partitionProjectionSubagents(serverProjection);
  const pendingSubagentTasks = (activeThreadShell?.pendingBackgroundTasks ?? []).flatMap((task) =>
    task.kind === "subagent" ? [task] : [],
  );
  const subagentsOwnerRef = isServerThread ? activeThreadRef : null;
  const rawChildSubagentShells = useDescendantSubagentShells(subagentsOwnerRef);
  const excludedChildIds = useExcludedSubagentIds(subagentsOwnerRef);
  const childSubagentShells = filterNonRolledBackSubagentShells(
    rawChildSubagentShells,
    rolledBackOnlyChildThreadIds,
  );
  const reopenedRemoteTasks = useReopenedRemoteTasks(subagentsOwnerRef);
  const hasActiveSubagents = hasActiveFamilySubagents({
    projectedSubagents,
    pendingSubagentTasks,
    runningSubagentCount: activeThreadShell?.runningSubagentCount ?? 0,
    childSubagentShells,
    reopenedRemoteTaskIds: reopenedRemoteTasks,
  });
  const subagentsSurfaceAvailable =
    isServerThread &&
    activeThreadId !== null &&
    (pendingSubagentTasks.length > 0 ||
      (activeThreadShell?.runningSubagentCount ?? 0) > 0 ||
      hasAnyThreadSubagents({
        currentThreadId: activeThreadId,
        projection: serverProjection,
        shells: childSubagentShells,
        excludedChildIds,
      }));
  const workflowAgents = useWorkflowAgentCounts(isServerThread ? activeThreadRef : null);
  // Built only from hook outputs that keep their identity, so the compiler reuses the map and
  // timeline rows skip a render each time this view does.
  let subagentRequests: ReadonlyMap<ThreadId, "approval" | "user_input"> | undefined;
  if (rawChildSubagentShells.length > 0) {
    const runs = serverProjection?.runs;
    const subagents = serverProjection?.subagents;
    const rolledBack = partitionProjectionSubagents(
      runs && subagents ? { runs, subagents } : null,
    ).rolledBackOnlyChildThreadIds;
    const next = new Map<ThreadId, "approval" | "user_input">();
    for (const shell of filterNonRolledBackSubagentShells(rawChildSubagentShells, rolledBack)) {
      const request = subagentRequest(shell);
      if (request) next.set(shell.id, request);
    }
    if (next.size > 0) subagentRequests = next;
  }
  const subagentsTabStatus = [...(subagentRequests?.values() ?? [])].includes("approval")
    ? ("approval" as const)
    : subagentRequests !== undefined
      ? ("user_input" as const)
      : hasActiveSubagents
        ? ("running" as const)
        : null;
  const proactiveSubagents = isServerThread
    ? deriveProactiveSubagentsKey({
        subagents: projectedSubagents,
        childSubagentShells,
        reopenedRemoteTaskIds: reopenedRemoteTasks,
      })
    : { key: null, activeKey: null };
  // The thread's own change request, placed against the project it belongs to. Without a
  // project there is nothing to resolve it against, so the caller falls back to the browser.
  const activeProjectRepository = sourceControlClients.repositorySelector(
    activeProject?.repositoryIdentity,
  );
  const {
    linked: linkedThreadPullRequest,
    linkedKey: linkedThreadPullRequestKey,
    hasDetail: hasLinkedPullRequestDetail,
  } = useThreadLinkedPullRequest({
    serverThreadRef: isServerThread ? activeThreadRef : null,
    environmentId: activeThreadRef?.environmentId ?? null,
    persisted: isServerThread
      ? (activeThreadShell?.linkedPullRequest ?? activeThread?.linkedPullRequest ?? null)
      : (activeThread?.linkedPullRequest ?? null),
    pullRequests: activeThreadShell?.pullRequests,
    branchPullRequest: activeThreadShell?.branchPullRequest,
    projectId: activeProject?.id ?? null,
    projectRepository: activeProjectRepository,
    threadBranch: activeThread?.branch ?? null,
    gitStatus: gitStatusQuery.data ?? null,
  });
  const proactivePullRequestsKey = pullRequestsSurfaceAvailable
    ? JSON.stringify(
        visiblePullRequests.map((link) => [link.host, link.repository, link.number]).sort(),
      )
    : linkedThreadPullRequestKey;
  const activeRunningTurnId = activeRuntime?.activeRunId ?? null;
  useProactivePanels({
    threadRef: isServerThread ? activeThreadRef : null,
    enabled: settings.proactivePanelsEnabled && !tools.sheet,
    settingsHydrated: clientSettingsHydrated,
    threadDetailLoading,
    runningTurnId: activeRunningTurnId,
    latestRun: activeLatestRun,
    latestRunSettled,
    turnDiffSummaries,
    isGitRepo: gitStatusQuery.data?.isRepo,
    linkedPullRequest: linkedThreadPullRequest,
    hasLinkedPullRequestDetail,
    pullRequestsKey: proactivePullRequestsKey,
    pullRequestsCapabilityKnown,
    supportsPullRequests,
    pullRequestsSurfaceAvailable,
    visiblePullRequestCount,
    subagentsKey: proactiveSubagents.key,
    activeSubagentsKey: proactiveSubagents.activeKey,
    hasActiveSubagents,
    onDiffPanelOpen,
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- consumes a pending maximize request from the right panel store once the panel can maximize
  useEffect(() => {
    if (!canMaximizeRightPanel || !activeThreadRef) return;
    if (useRightPanelStore.getState().consumeMaximizeRequest(activeThreadRef))
      useRightPanelStore.getState().setMaximized(activeThreadRef, true);
  }, [canMaximizeRightPanel, activeThreadRef]);
  const {
    closeSurface: closeRightPanelSurfaceStable,
    closeSelectedSurfaces: closeSelectedRightPanelSurfaces,
    closeOtherSurfaces: closeOtherRightPanelSurfacesStable,
    closeSurfacesToRight: closeRightPanelSurfacesToRightStable,
    closeAllSurfaces: closeAllRightPanelSurfacesStable,
    closeSurfacesNow: closeRightPanelSurfacesNow,
  } = useRightPanelSurfaceClose({
    threadRef: activeThreadRef,
    terminalLabelsById: activeTerminalLabelsById,
    terminalHasRunningSubprocessById: activeTerminalHasRunningSubprocessById,
  });
  const closeRightPanelSurfaceNow = useStableCallback((surface: RightPanelSurface) =>
    closeRightPanelSurfacesNow([surface]),
  );
  const persistThreadSettingsForNextTurn = async (input: {
    threadId: ThreadId;
    createdAt: string;
    branch?: string;
    runtimeMode: RuntimeMode;
  }): Promise<AtomCommandResult<void, unknown>> => {
    if (!serverThread) {
      return AsyncResult.success(undefined);
    }

    let result: AtomCommandResult<void, unknown> = AsyncResult.success(undefined);
    const metadataUpdate = resolveThreadMetadataUpdateForNextTurn({
      currentModelSelection: serverThread.modelSelection,
      currentBranch: serverThread.branch,
      ...(input.branch ? { nextBranch: input.branch } : {}),
    });
    if (metadataUpdate) {
      result = mapAtomCommandResult(
        await updateThreadMetadata({
          environmentId,
          input: {
            threadId: input.threadId,
            ...metadataUpdate,
          },
        }),
        () => undefined,
      );
      if (result._tag === "Failure") {
        return result;
      }
    }

    if (input.runtimeMode !== serverThread.runtimeMode) {
      result = mapAtomCommandResult(
        await setThreadRuntimeMode({
          environmentId,
          input: {
            threadId: input.threadId,
            runtimeMode: input.runtimeMode,
            createdAt: input.createdAt,
          },
        }),
        () => undefined,
      );
    }
    return result;
  };

  const threadFindEnabled = isServerThread && serverConfig?.threadFind === true;
  const isThreadFindActive = useThreadFindOpen(activeThreadRef, threadFindEnabled);
  const {
    shortcuts: timelineFollowShortcuts,
    showScrollToBottom,
    timelineLiveFollowEnabled,
    userScrolledAway,
    onConversationTap,
    isTimelineAtLogicalEndStable,
    onComposerPageScrollKeyDownStable,
    onComposerPageScrollKeyUpStable,
    onComposerPageScrollReleaseStable,
    scrollToEnd,
    onTimelineAnchorReadyStable,
    onTimelineAnchorSizeChangedStable,
    onToolOutputCollapsedAtEndStable,
    onTimelineFooterGrowStable,
    onIsAtEndChangeStable,
    anchorNewTurn,
    attachTimelineViewport,
    attachComposerOverlay: attachFollowComposerOverlay,
  } = useTimelineFollow({
    legendListRef,
    composerRef,
    loadOldestHistory: serverThreadHistory.hasMoreHistory ? loadOldestTimelineHistory : undefined,
    composerTimelineInset,
    routeThreadKey,
    activeThreadKey,
    isServerThread,
    detailLoaded: serverProjection !== null,
    conversationRows: serverConversationRows,
    workRows: serverWorkRows,
    threadStatus,
    activeActivityRun,
    activeRunningTurnId,
    timelineEntries,
    timelineAnchorMessageId,
    hasPendingTurns,
    setTimelineAnchor,
    liveFollowPaused: isThreadFindActive,
  });
  const attachComposerOverlayElement = (overlay: HTMLDivElement | null) => {
    setComposerOverlayElement(overlay);
    attachFollowComposerOverlay(overlay);
  };

  useFocusComposerOnThreadOpen(
    activeThreadRef,
    workspaceLayoutElement,
    true,
    terminalUiState.terminalOpen,
    isCoarsePointer ? ignoreComposerFocus : restoreComposerFocus,
    isPaneInputOwner,
  );

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- window focus listener that refocuses the composer after the window regains focus on a fine pointer
  useEffect(() => {
    if (!activeThread?.id || terminalUiState.terminalOpen || isMobileViewport || isCoarsePointer)
      return;
    let frame: number | null = null;
    let focusedOnBlur = ownerDocument.activeElement;
    const onWindowBlur = () => {
      focusedOnBlur = ownerDocument.activeElement;
    };
    const onWindowFocus = () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      // The element that held focus receives it again after the window's own event, and the
      // composer ignores that same frame so a restored focus does not lift a scroll-collapsed
      // composer. Wait one more frame so this focus counts as a request to expand it.
      frame = window.requestAnimationFrame(() => {
        frame = window.requestAnimationFrame(() => {
          frame = null;
          if (ownerDocument.fullscreenElement) return;

          if (ownerDocument.querySelector("[data-mcp-app-fullscreen]") !== null) return;
          if (!isPaneInputOwner()) return;
          const active = ownerDocument.activeElement;
          if (active !== focusedOnBlur && active?.matches(":focus-visible")) return;
          if (
            shouldRefocusComposerOnWindowFocus(
              ownerDocument.activeElement,
              ownerDocument.getSelection(),
            )
          )
            focusComposerStable();
        });
      });
    };
    ownerWindow.addEventListener("blur", onWindowBlur);
    ownerWindow.addEventListener("focus", onWindowFocus);
    return () => {
      ownerWindow.removeEventListener("blur", onWindowBlur);
      ownerWindow.removeEventListener("focus", onWindowFocus);
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
  }, [
    activeThread?.id,
    focusComposerStable,
    isCoarsePointer,
    isMobileViewport,
    isPaneInputOwner,
    ownerDocument,
    ownerWindow,
    terminalUiState.terminalOpen,
  ]);

  const activeWorktreePath = activeThread?.worktreePath ?? null;
  const envMode: DraftThreadEnvMode = resolveEffectiveEnvMode({
    activeWorktreePath,
    hasServerThread: isServerThread,
    draftThreadEnvMode: isLocalDraftThread ? draftThread?.envMode : undefined,
    preparingWorktree: isPreparingWorktree,
  });
  const selectedThreadBranch = activeThread?.branch ?? null;
  const startFromOrigin = isLocalDraftThread && (draftThread?.startFromOrigin ?? false);
  const rememberedWorktreeRepositories = useRememberedWorktreeRepositories(activeProject ?? null);
  const sendEnvMode = resolveSendEnvMode({
    requestedEnvMode: envMode,
    isGitRepo,
    tracksGitRepositories: worktreeRepositoryChoices.tracksGitRepositories,
  });
  const isSelectingWorktreeBase =
    !activeWorktreePath && (sendEnvMode === "worktree" || multipleModelSelections !== null);
  const { checkoutIntoDraft, canPrepare: canPreparePullRequest } = usePullRequestHandoffs({
    environmentId: activeProject?.environmentId ?? environmentId,
    detail: activeProject
      ? { projectId: activeProject.id, workspaceRoot: activeProject.workspaceRoot }
      : null,
  });
  const pendingDraftCheckout = usePendingDraftCheckout(draftId ?? undefined);
  const checkoutPullRequestStable = useStableCallback(
    (reference: string, provider: SourceControlProviderKind | undefined) => {
      if (!draftId || !activeThread) return;
      void checkoutIntoDraft({
        reference,
        provider,
        draft: { draftId, threadId: activeThread.id },
      });
    },
  );
  const pullRequestCheckoutProps =
    canCheckoutPullRequestIntoThread && canPreparePullRequest && canOperateThread
      ? { onCheckoutPullRequestRequest: checkoutPullRequestStable }
      : {};
  // Keep the default lookup unfiltered: searching the picker must not change
  // the base branch submitted by an otherwise untouched draft.
  const worktreeBaseRefs = usePaginatedBranches({
    environmentId,
    cwd: isSelectingWorktreeBase && !selectedThreadBranch ? gitStatusCwd : null,
  });
  const worktreeBaseRefsLoading =
    worktreeBaseRefs.isRefreshing ||
    (worktreeBaseRefs.data === null && worktreeBaseRefs.error === null);
  const activeThreadBranch = isSelectingWorktreeBase
    ? resolveWorktreeBaseBranch({
        selectedBranch: selectedThreadBranch,
        refs: worktreeBaseRefs.refs,
        refsLoading: worktreeBaseRefsLoading,
      })
    : selectedThreadBranch;
  const worktreeBaseRefsSettled = worktreeBaseRefs.data !== null && !worktreeBaseRefs.isRefreshing;
  const prepareWorktreeOnEdit = useStableCallback(() => {
    if (!isLocalDraftThread || sendEnvMode !== "worktree" || activeWorktreePath) return;
    createWorktreeWhileTyping(
      appAtomRegistry,
      vcsEnvironment,
      serverConfig,
      activeProject,
      activeThreadBranch,
      startFromOrigin,
    );
  });
  // Only a new thread's draft holds a choice; anything else leaves it to the server's default.
  const worktreeRepositories = resolveWorktreeRepositorySelection(
    {
      choices: worktreeRepositoryChoices.choices,
      chosen: isLocalDraftThread
        ? (draftThread?.worktreeRepositories ?? rememberedWorktreeRepositories)
        : undefined,
    },
    messages,
  ).strategyRepositories;
  const localCheckoutBranchMismatch = isServerThread
    ? resolveLocalCheckoutBranchMismatch({
        effectiveEnvMode: envMode,
        activeWorktreePath,
        activeThreadBranch,
        currentGitBranch: gitStatusQuery.data?.refName ?? null,
      })
    : null;
  const publishComposerOverlayHeight = (height: number) => {
    const nextHeight = Math.ceil(height);
    if (nextHeight <= 0) return;
    const isResting = overlayComposerIsResting({
      composerMounted,
      composerReportedResting: composerRestingRef.current,
    });
    const modelStrip = composerOverlayElement?.querySelector<HTMLElement>(
      '[data-composer-model-strip="true"]',
    );
    const restingOnlyHeight =
      modelStrip && isResting
        ? Math.max(
            0,
            modelStrip.offsetHeight + Number.parseFloat(getComputedStyle(modelStrip).marginTop),
          )
        : 0;
    const nextInset = resolveComposerTimelineInset({
      currentInset: composerTimelineInsetRef.current,
      overlayHeight: height,
      isResting,
      restingOnlyHeight,
    });
    if (composerTimelineInsetRef.current !== nextInset) {
      composerTimelineInsetRef.current = nextInset;
      setComposerTimelineInset(nextInset);
    }
    // The terminal drawer and empty placeholder lay out against the expanded composer, remembered
    // while the mobile strip is collapsed so they stay still as focus moves; a collapsed strip can
    // still grow, so the reservation follows it up. A hero overlay fills the pane, so only its
    // stack counts.
    const stack = composerOverlayElement?.querySelector<HTMLElement>(
      '[data-chat-composer-stack="true"]',
    );
    const expandedComposerHeight =
      isDraftHeroState && stack ? Math.ceil(stack.getBoundingClientRect().height) : nextInset;
    const mobileCollapsed = Boolean(
      stack?.querySelector('[data-chat-composer-mobile-collapsed="true"]'),
    );
    if (!mobileCollapsed) composerExpandedHeightRef.current = expandedComposerHeight;
    const reservedHeight = Math.max(composerExpandedHeightRef.current, expandedComposerHeight);
    if (composerReservedHeightRef.current !== reservedHeight) {
      composerReservedHeightRef.current = reservedHeight;
      setComposerReservedHeight(reservedHeight);
    }
    const mainSurface = composerOverlayElement?.querySelector<HTMLElement>(
      '[data-chat-composer-main-surface="true"]',
    );
    const button =
      composerOverlayElement?.parentElement?.querySelector<HTMLElement>("[data-scroll-to-end]");
    const clearance =
      composerOverlayElement && mainSurface && button
        ? resolveScrollToEndClearance({
            overlayHeight: nextHeight,
            mainSurfaceTop: mainSurface.getBoundingClientRect().top,
            button: button.getBoundingClientRect(),
            // A resting composer keeps its docked banners mounted but hidden.
            attachments: Array.from(
              composerOverlayElement.querySelectorAll<HTMLElement>(
                '[data-composer-banner-surface="attached"]',
              ),
            )
              .filter((element) => element.getClientRects().length > 0)
              .map((element) => element.getBoundingClientRect()),
          })
        : nextHeight;
    setScrollToEndClearance(clearance);
    setSideChatsHeight(
      composerOverlayElement?.querySelector<HTMLElement>('[data-composer-side-chats="true"]')
        ?.offsetHeight ?? 0,
    );
  };
  const publishComposerOverlayHeightStable = useStableCallback(publishComposerOverlayHeight);
  // The composer reports its resting flag from a layout effect, which runs
  // before this component's own layout effects and before any resize
  // observation, so every measurement below sees the flag for its layout.
  const onComposerRestingChange = (resting: boolean) => {
    composerRestingRef.current = resting;
  };
  const onComposerRestingChangeStable = useStableCallback(onComposerRestingChange);
  const composerTimelineInsetOwnerRef = useRef<{
    readonly threadKey: string | null;
    readonly overlay: HTMLDivElement;
    readonly composerMounted: boolean;
  } | null>(null);
  // A thread switch or a composer mount/unmount re-measures the overlay for the new timeline.
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- measures the composer overlay element before paint for a new thread or composer mount
  useLayoutEffect(() => {
    if (!composerOverlayElement) return;
    const owner = composerTimelineInsetOwnerRef.current;
    if (
      owner?.threadKey === activeThreadKey &&
      owner.overlay === composerOverlayElement &&
      owner.composerMounted === composerMounted
    )
      return;
    composerTimelineInsetOwnerRef.current = {
      threadKey: activeThreadKey,
      overlay: composerOverlayElement,
      composerMounted,
    };
    composerTimelineInsetRef.current = 0;
    composerReservedHeightRef.current = 0;
    composerExpandedHeightRef.current = 0;
    publishComposerOverlayHeightStable(composerOverlayElement.getBoundingClientRect().height);
  }, [
    activeThreadKey,
    composerMounted,
    composerOverlayElement,
    publishComposerOverlayHeightStable,
  ]);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- observes the composer overlay element's size before paint and publishes its height
  useLayoutEffect(() => {
    if (!composerOverlayElement) return;

    // A drawer or tray easing its height resizes the overlay every frame. Publishing only the
    // landed height keeps ChatView and the timeline to one render per resize; meanwhile a
    // growing composer briefly overlaps the timeline end and a shrinking one leaves a gap.
    let settling = false;
    let disposed = false;
    const updateHeight = () => {
      if (settling || disposed) return;
      if (runningSizeAnimation(composerOverlayElement, { subtree: true })) {
        settling = true;
        void animationsSettled(composerOverlayElement, { subtree: true }).then(() => {
          settling = false;
          updateHeight();
        });
        return;
      }
      publishComposerOverlayHeightStable(composerOverlayElement.getBoundingClientRect().height);
    };

    updateHeight();
    // The hero overlay fills the pane, so the composer's own growth only shows on its stack.
    const stack = isDraftHeroState
      ? composerOverlayElement.querySelector<HTMLElement>('[data-chat-composer-stack="true"]')
      : null;
    const stopObserving = observeResize(
      stack ? [composerOverlayElement, stack] : composerOverlayElement,
      updateHeight,
    );
    return () => {
      disposed = true;
      stopObserving();
    };
  }, [composerOverlayElement, isDraftHeroState, publishComposerOverlayHeightStable]);
  const measuredScrollToEndVisibleRef = useRef(showScrollToBottom);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- re-measures the composer overlay element before paint when the scroll-to-end button shows or hides
  useLayoutEffect(() => {
    if (!composerOverlayElement || measuredScrollToEndVisibleRef.current === showScrollToBottom) {
      return;
    }
    measuredScrollToEndVisibleRef.current = showScrollToBottom;
    publishComposerOverlayHeightStable(composerOverlayElement.getBoundingClientRect().height);
  }, [composerOverlayElement, publishComposerOverlayHeightStable, showScrollToBottom]);
  const readActiveThreadReferenceCopyTarget = useActiveCopyReferenceReader({
    panelRef: activeThreadRef,
    workspaceRoot: gitCwd ?? activeProjectCwd ?? null,
    thread:
      activeThreadRef === null || !isServerThread
        ? null
        : {
            threadRef: activeThreadRef,
            title: activeThread?.title ?? "",
            pullRequests: activeThread?.pullRequests,
            linkedPullRequestUrl: linkedThreadPullRequest?.url ?? null,
          },
  });
  const copyActiveThreadReference = () => {
    const target = readActiveThreadReferenceCopyTarget();
    if (target === null) return;
    void copyActiveReference(target, { notifySuccess: true });
  };
  const copyActiveThreadReferenceStable = useStableCallback(copyActiveThreadReference);
  const pullRequestPanelTarget = activeThread
    ? threadPullRequestPanelTarget({
        projectId: activeThread.projectId,
        pullRequests: visiblePullRequests,
        linkedPullRequest: linkedThreadPullRequest,
        branchPullRequest: activeThreadShell?.branchPullRequest ?? activeThread.branchPullRequest,
      })
    : null;
  const {
    shortcuts: rightPanelShortcuts,
    activateRightPanelSurfaceStable,
    addDeviceSurfaceStable,
    addDiffSurfaceStable,
    addFilesSurfaceStable,
    addPullRequestSurfaceStable,
    addPullRequestsSurfaceStable,
    addArtifactsSurfaceStable,
    addSubagentsSurfaceStable,
    closePreviewPanelStable,
    copyRightPanelFilePathStable,
    createBrowserSurface,
    createBrowserSurfaceStable,
    duplicateBrowserSurfaceStable,
    keepFileSurfaceStable,
    onOpenToolDiffStable,
    openChangesFromThreadPanelStable,
    openFileSurfaceStable,
    toggleRightPanelMaximizedStable,
    toggleRightPanelStable,
    toggleThreadPanelStable,
  } = useRightPanelActions({
    routeKind,
    activeThreadRef,
    activeProject,
    activeRightPanelSurface,
    serverSettings: serverConfig?.settings ?? null,
    pullRequestPanelTarget,
    threadPanelPresentation,
    isServerThread,
    diffAvailable,
    browserAvailable,
    canOperatePreview,
    diffOpen,
    previewPanelOpen,
    rightPanelOpen,
    canMaximizeRightPanel,
    rightPanelMaximized,
    supportsPullRequests,
    pullRequestsSurfaceAvailable: linkedItemsSurfaceAvailable,
    subagentsSurfaceAvailable,
    gitCwd,
    activeProjectCwd,
    onDiffPanelOpen,
  });
  const startPanelSideChat = useStableCallback(() => {
    if (sideChat.openDraft() && !activeRightPanelSurface) closePreviewPanelStable();
  });
  const pullRequestSurfaceAvailable = supportsPullRequests && pullRequestPanelTarget !== null;
  const {
    shortcuts: threadLifecycleShortcuts,
    activeBranchMismatchKey,
    attentionNow,
    workNow,
    childInputNow,
    childThreadInputs,
    goalNow,
    handleSwitchCheckoutToThreadStable,
    isRestoringThreadBranch,
    onOpenRelatedThreadStable,
    sendStandaloneCommand,
    setBranchMismatchDismissTick,
    showBranchMismatchBanner,
    threadStatusLine,
  } = useThreadLifecycle({
    environmentId,
    routeThreadKey,
    currentRouteThreadKeyRef,
    canOperateThread,
    clientSettingsHydrated,
    activeThread,
    activeThreadId,
    activeThreadRef,
    threadDetailRef: routeThreadDetailRef,
    activeThreadKey,
    activeThreadShell,
    isServerThread,
    threadDriver: lockedProvider,
    activeLatestRun,
    limitRecoveryHoldsSnooze,
    activeProjectCwd,
    serverConfig,
    runtimeMode,
    isWorking,
    // A waiting run is checkpoint drain; Stop there reaches its background work.
    runIsLive: (isWorking && activeRuntime?.status !== "waiting") || phase === "connecting",
    pendingBackgroundTasks,
    turnItems: backgroundWorkTurnItems,
    activePendingApproval,
    activePendingUserInput,
    localCheckoutBranchMismatch,
    gitStatusQuery,
    composerRef,
    composerDraftTarget,
    sendInFlightRef,
    setThreadError,
    clearUsageLimitsFor,
    focusComposer: focusComposerStable,
    scrollToEnd,
  });
  const originLink = (() => {
    if (origin === null) return null;
    if (origin.kind === "workflow") {
      const { environmentId: env, runId: run, workflow, step } = origin.run;
      const title = `${workflow} · ${step}`;
      return {
        title,
        description: gt`Open workflow run: ${{ title }}`,
        open: (): void => void navigate({ to: "/workflows", search: { env, run } }),
      };
    }
    const { ref } = origin;
    const isSource = origin.kind === "fork" || origin.kind === "launched";
    const title =
      originTitle || origin.title?.trim() || (isSource ? gt`Source thread` : gt`Parent thread`);
    return {
      title,
      description:
        origin.kind === "fork"
          ? gt`Forked from ${{ title }}`
          : origin.kind === "launched"
            ? gt`Started by ${{ title }}`
            : gt`Open parent thread: ${{ title }}`,
      open: (): void => void onOpenRelatedThreadStable(ref.threadId, ref.environmentId),
    };
  })();
  const openOriginStable = useStableCallback(() => originLink?.open());
  const showCaptainActivityStable = useStableCallback(() =>
    useCaptainActivityStore.getState().setShown(routeThreadKey, true),
  );
  const askAboutThreadStable = useStableCallback((threadRef: ScopedThreadRef, title: string) => {
    if (activeThreadRef === null) return;
    useComposerDraftStore
      .getState()
      .addReferenceContexts(composerDraftTarget, [threadContextRecord(threadRef, title)], {
        insertAtCaret: false,
      });
    focusComposerStable();
  });
  const openSideThread = useOpenSideThread();
  const openCaptainThreadStable = useStableCallback((threadRef: ScopedThreadRef) => {
    if (activeThreadRef === null) return;
    openSideThread({
      threadRef,
      intent: "panel",
      pair: { parentRef: activeThreadRef, childRef: threadRef },
    });
  });
  const askCaptainStable = useStableCallback(() => {
    if (runningCaptain === null || activeThread === undefined) return;
    useComposerDraftStore
      .getState()
      .addReferenceContexts(
        scopeThreadRef(runningCaptain.environmentId, runningCaptain.id),
        [threadContextRecord(scopeThreadRef(environmentId, activeThread.id), activeThread.title)],
        { insertAtCaret: false },
      );
    onOpenRelatedThreadStable(runningCaptain.id, runningCaptain.environmentId);
  });
  // A fork names its source where it branched off, and a launch in its first message.
  const timelineOriginLink =
    originLink !== null && (origin?.kind === "side-chat" || origin?.kind === "subagent")
      ? {
          threadId: origin.ref.threadId,
          title: originLink.title,
          sideChat: origin.kind === "side-chat",
          ...(originEnvironmentId === null
            ? {}
            : {
                remote: {
                  environmentLabel: originEnvironmentLabel ?? activeThread?.linkOrigin?.label ?? "",
                  open: openOriginStable,
                },
              }),
        }
      : null;
  const activeThreadHasCompactableConversation = hasCompactableConversation({
    visibleTurnItems: serverConversationRows,
    hasMoreHistory: serverThreadHistory.hasMoreHistory,
    latestUserMessageAt: serverThread?.latestUserMessageAt ?? null,
  });
  const freshSessionAvailable =
    activeMessageCount > 0 && serverConfig?.environment.capabilities.freshContext === true;
  const freshSessionArmed = useFreshSessionArmed(routeThreadKey);
  const pendingHandoffSelection =
    (composerModelSelectionApplies ? composerSelectedModelSelection : null) ??
    composerThreadModelSelection;
  const pendingHandoffSelectionUsable = providerInstanceEntries.some(
    (entry) =>
      entry.instanceId === pendingHandoffSelection?.instanceId &&
      entry.enabled &&
      entry.isAvailable,
  );
  // The active provider thread stays the previous provider's until the new one's run starts, which
  // is after the pending handoff is committed.
  const contextWindowIsSelectedProviders =
    activeProviderThread === undefined ||
    !pendingHandoffSelectionUsable ||
    pendingHandoffSelection == null ||
    canContinueConversation(
      activeProviderThread.providerInstanceId,
      pendingHandoffSelection.instanceId,
      providerStatuses,
    );
  const compactThreadUnavailable =
    !canOperateThread ||
    !activeThread ||
    !activeThreadHasCompactableConversation ||
    !activeProject ||
    !isServerThread ||
    !manualCompactionProviderAvailable ||
    isRevertingCheckpoint ||
    threadDetailLoading ||
    isPreparingWorktree ||
    activeEnvironmentUnavailable ||
    feedbackUploading ||
    pendingApprovals.length > 0 ||
    pendingUserInputs.length > 0;
  // A typed /compact queues behind a running turn, so only the immediate compaction waits for idle.
  const compactDisabled = compactThreadUnavailable || isWorking || missingWorkspace !== null;
  const compactDisabledReason = compactDisabled
    ? !canOperateThread
      ? gt`This connection cannot change threads.`
      : missingWorkspace !== null
        ? gt`Workspace folder missing`
        : !activeProject
          ? gt`Choose a project before compacting`
          : !manualCompactionProviderAvailable
            ? gt`Compaction is unavailable for this provider`
            : gt`Compacting is unavailable right now`
    : null;
  // While a question, approval or queued edit owns the composer, its text belongs to that, not the next send.
  const composerTakesCommands =
    activePendingApproval === null &&
    pendingUserInputs.length === 0 &&
    !queuedRunEdit.isEditing &&
    !queuedRunEdit.outbox.isEditing;
  const freshSessionCommandAvailable = freshSessionAvailable && composerTakesCommands;
  const composerDraftTargetKey = composerTargetKey(composerDraftTarget);
  const composerSendHeld = useComposerSendHeld(composerDraftTargetKey);
  const cancelHeldSendStable = useStableCallback(() => {
    cancelHeldComposerSend(composerDraftTargetKey);
    focusComposerStable();
  });
  const armFreshSessionStable = useStableCallback(() => armFreshSession(routeThreadKey));
  const captainsEnabled = serverConfig?.settings.captainsEnabled === true;
  const startsAsCaptain = isLocalDraftThread && captainsEnabled && draftThread?.captain === true;
  const captainCommandAvailable =
    composerTakesCommands &&
    (isLocalDraftThread
      ? captainsEnabled && !startsAsCaptain && sideChatParentRef === null
      : activeThreadShell !== null &&
        captainMenuState(activeThreadShell, captainsEnabled) === false);
  const setThreadCaptain = useSetThreadCaptain();
  const moveToCaptain = useMoveToCaptain();
  const becomeCaptainStable = useStableCallback(async () => {
    if (isLocalDraftThread) {
      setDraftThreadContext(composerDraftTarget, { captain: true });
      return true;
    }
    return activeThreadRef !== null && (await setThreadCaptain(activeThreadRef, true));
  });
  const feedbackBannerItems = feedbackSubmissions.flatMap((submission) => {
    const item = feedbackBannerItem(
      submission,
      () => {
        setFeedbackSubmissionsByThreadKey((current) => ({
          ...current,
          [routeThreadKey]: (current[routeThreadKey] ?? []).filter(
            (entry) => entry.id !== submission.id,
          ),
        }));
      },
      messages,
    );
    return item ? [item] : [];
  });
  const limitRecoveryBanner = useUsageLimitRecoveryBannerItem(
    limitRecoveryRun !== null && activeThreadShell !== null
      ? {
          runId: limitRecoveryRun.runId,
          errorCode: serverRuntime?.lastErrorCode ?? null,
          resetAt: limitRecoveryResetAt,
          isRetry: limitRecoveryResetAt !== (activeThreadShell.runtime?.usageLimitResetAt ?? null),
          stoppedAt:
            limitRecoveryRun.completedAt ??
            limitRecoveryRun.requestedAt ??
            activeThreadShell.updatedAt,
          done: activeThreadShell.doneOverride === "done",
          requestPending: pendingApprovals.length > 0 || pendingUserInputs.length > 0,
          recovery: activeThreadShell.limitRecovery ?? null,
          snoozedUntil: activeThreadShell.snoozedUntil,
          timestampFormat,
          onChange: async (limitRecovery) => {
            const result = await updateThreadMetadata({
              environmentId,
              input: { threadId: activeThreadShell.id, limitRecovery },
            });
            if (result._tag === "Failure") throw squashAtomCommandFailure(result);
          },
        }
      : null,
    messages,
  );
  const threadHandoffBannerItem = useThreadHandoffBannerItem(activeThreadShell);
  const composerBannerItems = ((): ComposerBannerStackItem[] => {
    const codexCliNotice = useCodexCliNotice({
      environmentId,
      provider: activeProviderStatus,
      config: serverConfig,
      onOpenProviderSetup: (instanceId) =>
        void navigate({ to: "/settings/providers", search: { environmentId, instanceId } }),
    });
    const handoffItems = threadHandoffBannerItem === null ? [] : [threadHandoffBannerItem];
    const fallbackSelection = draftFallback?.selection;
    const defaultSelection =
      draftDefaultModelSelection ??
      resolveProjectDefaultProviderModelSelection(
        providerStatuses,
        settings,
        draftThread?.projectId ?? null,
      );
    const fallback =
      !isServerThread &&
      multipleModelSelections === null &&
      !composerModelSelectionExplicit &&
      draftFallback?.fallback &&
      (!composerSelectedModelSelection ||
        (composerSelectedModelSelection.instanceId === fallbackSelection?.instanceId &&
          composerSelectedModelSelection.model === fallbackSelection?.model))
        ? draftFallback.fallback
        : null;
    const fallbackWindow = fallback
      ? `${fallback.provider.instanceId}:${fallback.resetsAt ?? ""}`
      : null;
    const fallbackItems: ComposerBannerStackItem[] =
      fallback &&
      fallbackSelection &&
      defaultSelection &&
      fallbackWindow !== dismissedFallbackWindow
        ? [
            modelFallbackBannerItem(
              {
                fallbackModelName:
                  providerStatuses
                    .find((provider) => provider.instanceId === fallbackSelection.instanceId)
                    ?.models.find((model) => model.slug === fallbackSelection.model)?.name ??
                  fallbackSelection.model,
                defaultProviderName: fallback.provider.displayName ?? fallback.provider.driver,
                defaultModelName:
                  fallback.provider.models.find((model) => model.slug === defaultSelection.model)
                    ?.name ?? defaultSelection.model,
                resetsAt: fallback.resetsAt,
                timestampFormat,
                onUseDefault: () =>
                  onProviderModelSelectStable(defaultSelection.instanceId, defaultSelection.model),
                onDismiss: () => setDismissedFallbackWindow(fallbackWindow),
              },
              messages,
            ),
          ]
        : [];
    const limitRecoveryItems = limitRecoveryBanner === null ? [] : [limitRecoveryBanner];
    const codexCliItems =
      codexCliNotice === null || limitRecoveryBanner !== null || activePendingApproval !== null
        ? []
        : [codexCliNotice];
    const extensionStatusBanner = extensionStatusBannerItem(
      deriveProviderExtensionStatuses(serverProjection),
    );
    const extensionStatusItems = extensionStatusBanner === null ? [] : [extensionStatusBanner];
    const usageLimitsItems = usageLimitsBanner === null ? [] : [usageLimitsBanner];
    const projectCloneItems = projectCloneBannerItem === null ? [] : [projectCloneBannerItem];
    // An approval's feedback goes to that approval; the armed session waits for the next message.
    const freshSessionItems =
      freshSessionAvailable && freshSessionArmed && activePendingApproval === null
        ? [freshSessionBannerItem(() => disarmFreshSession(routeThreadKey), messages)]
        : [];
    const captainDraftItems = startsAsCaptain
      ? [
          captainDraftBannerItem(
            () => setDraftThreadContext(composerDraftTarget, { captain: false }),
            messages,
          ),
        ]
      : [];
    const heldSendItems = composerSendHeld
      ? [
          heldComposerSendBannerItem(
            { draftTarget: composerDraftTarget, onCancel: cancelHeldSendStable },
            messages,
          ),
        ]
      : [];
    if (!localCheckoutBranchMismatch || !showBranchMismatchBanner || !activeBranchMismatchKey) {
      return [
        ...codexCliItems,
        ...feedbackBannerItems,
        ...fallbackItems,
        ...limitRecoveryItems,
        ...extensionStatusItems,
        ...usageLimitsItems,
        ...projectCloneItems,
        ...freshSessionItems,
        ...captainDraftItems,
        ...heldSendItems,
        ...systemComposerBannerItems,
        ...handoffItems,
      ];
    }
    return [
      ...codexCliItems,
      ...feedbackBannerItems,
      ...fallbackItems,
      ...limitRecoveryItems,
      ...extensionStatusItems,
      ...usageLimitsItems,
      ...projectCloneItems,
      ...freshSessionItems,
      ...captainDraftItems,
      ...heldSendItems,
      ...systemComposerBannerItems,
      ...handoffItems,
      branchMismatchBannerItem(
        {
          mismatchKey: activeBranchMismatchKey,
          mismatch: localCheckoutBranchMismatch,
          restoreDisabled: !canWriteSourceControl || isRestoringThreadBranch,
          restoring: isRestoringThreadBranch,
          hasWorkingTreeChanges: gitStatusQuery.data?.hasWorkingTreeChanges === true,
          onRestore: () => void handleSwitchCheckoutToThreadStable(),
          onDismiss: () => {
            dismissBranchMismatchForSession(activeBranchMismatchKey);
            setBranchMismatchDismissTick((tick) => tick + 1);
          },
        },
        messages,
      ),
    ];
  })();

  const [terminalLaunchContextInputs, setTerminalLaunchContextInputs] = useState({
    activeThreadId,
    activeProjectCwd,
    activeThreadWorktreePath,
    terminalOpen: terminalUiState.terminalOpen,
  });
  const terminalLaunchThreadChanged = terminalLaunchContextInputs.activeThreadId !== activeThreadId;
  const terminalLaunchCheckoutChanged =
    terminalLaunchThreadChanged ||
    terminalLaunchContextInputs.activeProjectCwd !== activeProjectCwd ||
    terminalLaunchContextInputs.activeThreadWorktreePath !== activeThreadWorktreePath;
  const terminalLaunchVisibilityChanged =
    terminalLaunchThreadChanged ||
    terminalLaunchContextInputs.terminalOpen !== terminalUiState.terminalOpen;
  if (terminalLaunchCheckoutChanged || terminalLaunchVisibilityChanged) {
    setTerminalLaunchContextInputs({
      activeThreadId,
      activeProjectCwd,
      activeThreadWorktreePath,
      terminalOpen: terminalUiState.terminalOpen,
    });
    if (terminalLaunchThreadChanged) {
      setTerminalUiLaunchContext((current) =>
        !activeThreadId || current?.threadId !== activeThreadId ? null : current,
      );
    }
    if (terminalLaunchCheckoutChanged && activeThreadId && activeProjectCwd) {
      setTerminalUiLaunchContext((current) => {
        if (!current || current.threadId !== activeThreadId) {
          return current;
        }
        const settledCwd = projectScriptCwd({
          project: { cwd: activeProjectCwd },
          worktreePath: activeThreadWorktreePath,
        });
        if (
          settledCwd === current.cwd &&
          (activeThreadWorktreePath ?? null) === current.worktreePath
        ) {
          return null;
        }
        return current;
      });
    }
    if (terminalLaunchVisibilityChanged && !terminalUiState.terminalOpen) {
      setTerminalUiLaunchContext((current) =>
        current?.threadId === activeThreadId ? null : current,
      );
    }
  }

  const {
    shortcuts: timelineRewindShortcuts,
    forkSource,
    forkAvailable,
    forkDisabled,
    onConfirmRevertStable,
    onForkFromRunStable,
    onRevertTimelineTurnStable,
  } = useTimelineRewind({
    environmentId,
    routeThreadRef,
    routeThreadKey,
    currentRouteThreadKeyRef,
    serverProjection,
    activeThread,
    isServerThread,
    timelineMessages,
    phase,
    isRevertingCheckpoint,
    threadDetailLoading,
    supportsConversationRollback,
    activeEnvironmentUnavailable,
    activeEnvironmentUnavailableLabel,
    promptRef,
    composerRef,
    composerDraftTarget,
    setThreadError,
    focusComposer: focusComposerStable,
    sideChat: isSideChat,
  });
  // A fork in flight keeps `/fork` recognized so a repeat is absorbed, not sent to the agent.
  const forkEnabled = isServerThread && forkAvailable && !forkDisabled && composerTakesCommands;
  const forkTargetAtom = environmentThreadDetails.latestForkTargetAtom(
    forkEnabled ? routeThreadDetailRef : null,
  );
  const canStillFork = useStableCallback(
    (draftKey: string) => forkEnabled && composerDraftTargetKey === draftKey,
  );
  const forkTarget = useAtomValue(forkTargetAtom);
  const forkLatest = useStableCallback(async (consumeCommand: () => boolean) => {
    const target = await resolveLatestForkTarget(
      appAtomRegistry,
      forkTargetAtom,
      threadEnvironment.loadEarlierHistory,
    );
    if (currentRouteThreadKeyRef.current !== routeThreadKey) return;
    if (!target || !canStillFork(composerDraftTargetKey)) {
      toastManager.add({ type: "info", title: messages(FORK_UNAVAILABLE) });
    } else if (consumeCommand()) await onForkFromRunStable(target);
  });
  const onForkLatest = forkTarget ? forkLatest : undefined;
  const turnRunning = phase === "running" || (deferredSteering && phase === "connecting");
  const isComposerEmpty = (prompt: string, dictating = false) =>
    composerShortcutEmpty({
      editingQueuedMessage: queuedRunEdit.isEditing || queuedRunEdit.outbox.isEditing,
      pendingQuestion: pendingUserInputs.length > 0,
      hasNonPromptContent: composerDraftHasNonPromptContent(
        useComposerDraftStore.getState().getComposerDraft(composerDraftTarget),
      ),
      preparingImages: countPreparingComposerImages(composerDraftTargetKey) > 0,
      pendingDraftWork: pendingDraftWork.has(composerDraftTargetKey),
      dictating,
      prompt,
    });
  const getShortcutContext = (target?: EventTarget | null) => {
    // Each window has its own focus: a thread pop-out's terminal and panel are in its window.
    const activeElement = ownerDocument.activeElement;
    const eventTarget = target === undefined ? activeElement : target;
    return {
      terminalFocus: getTerminalFocusOwner(activeElement) !== null,
      terminalOpen: Boolean(terminalUiState.terminalOpen),
      previewFocus: isPreviewFocused(ownerDocument),
      previewOpen: previewPanelOpen,
      rightPanelOpen,
      editableFocus: isEditableFocused(eventTarget),
      textSelected: hasTextSelection(ownerDocument),
      modelPickerOpen: composerRef.current?.isModelPickerOpen() ?? false,
      composerFocus: activeElement?.getAttribute("data-testid") === "composer-editor",
      draftThreadRoute: routeKind === "draft",
      turnRunning,
      // A queued-message edit, question answer, active dictation, or resolving attachment owns the composer.
      composerEmpty: isComposerEmpty(promptRef.current, composerRef.current?.isVoiceInputActive()),
      composerRequiresModifier: composerRequiresModifier(settings.sendShortcut, promptRef.current),
      paneClosable:
        splitPaneId !== null &&
        (!activeRightPanelSurface || !activeElement?.closest('[data-workspace-area="panel"]')),
      isWeb: !isElectron,
      isDesktop: isElectron,
    };
  };
  const getShortcutContextStable = useStableCallback(getShortcutContext);
  const retainedSkillMentions = useAtomValue(serverEnvironment.skillMentionsAtom(environmentId));
  const timelineSkills = activeProviderStatus
    ? resolveProviderMentionSkillsForCwd(activeProviderStatus, gitCwd, retainedSkillMentions)
    : EMPTY_PROVIDER_SKILLS;
  const openThreadFindStable = useStableCallback((threadRef: ScopedThreadRef) => {
    if (threadFindEnabled && scopedThreadKey(threadRef) === activeThreadKey) {
      openThreadFind(activeThreadKey);
    }
  });

  const respondToActiveApproval = (decision: "accept" | "decline", repeat: boolean) => {
    const approval = timelineShortcutsRef.current?.firstPendingApproval();
    if (!approval || approval.responseCapability !== "live") return false;
    if (approval.options && !approval.options.some((option) => option.decision === decision)) {
      return false;
    }
    if (repeat || respondingRequestIds.includes(approval.requestId)) return;
    void onRespondToApprovalStable(approval.requestId, decision);
  };

  const rightPanelTabsRef = useRef<RightPanelTabsHandle>(null);
  const closeActiveRightPanelSurfaceStable = useStableCallback(() => {
    if (rightPanelTabsRef.current?.closeSelectedTabs()) return;
    if (activeRightPanelSurface) closeRightPanelSurfaceStable(activeRightPanelSurface);
  });

  const findStepRef = useChatShortcuts({
    enabled: activeThreadId !== null && !backgroundThread,
    isInputOwner: isPaneInputOwner,
    keybindings,
    scriptKeybindings,
    getShortcutContext: getShortcutContextStable,
    threadFindActive: isThreadFindActive,
    threadFindKey: threadFindEnabled ? activeThreadKey : null,
    composerRef,
    branchToolbarRef,
    composerShortcutAvailability: {
      draftProjectControls: showDraftProjectPicker,
      branchPicker: workspaceModesOffered && showDraftProjectPicker,
    },
    closeThreadFind: () => {
      if (activeThreadKey !== null) closeThreadFind(activeThreadKey);
      focusComposerStable();
    },
    commands: {
      ...terminalShortcuts,
      ...rightPanelShortcuts,
      ...threadLifecycleShortcuts,
      ...timelineRewindShortcuts,
      ...timelineFollowShortcuts,
      "pane.close": ({ repeat }) => {
        if (splitPaneId === null) return false;
        if (!repeat) useChatPaneStore.getState().close(splitPaneId);
      },
      "pane.closeOthers": () => {
        if (splitPaneId === null) return false;
        useChatPaneStore.getState().closeOthers(splitPaneId);
      },
      ...(poppedOut ? {} : PANE_NAVIGATION_COMMANDS),
      "chat.citeSelection": ({ event }) =>
        timelineShortcutsRef.current?.citeSelection(event) ?? false,
      "rightPanel.close": ({ repeat }) => {
        if (!activeRightPanelSurface) return false;
        if (!repeat) closeActiveRightPanelSurfaceStable();
      },
      "thread.copyReference": ({ repeat }) => {
        if (!repeat) copyActiveThreadReferenceStable();
      },
      "thread.sideChat": ({ repeat }) => {
        if (!sideChat.available) return false;
        if (!repeat) sideChat.openDraft();
      },
      "conversation.previousTurn": ({ repeat }) =>
        timelineShortcutsRef.current?.step(-1, repeat) ?? false,
      "conversation.nextTurn": ({ repeat }) =>
        timelineShortcutsRef.current?.step(1, repeat) ?? false,
      "chat.find": () => {
        if (!isServerThread || serverConfig?.threadFind !== true || activeThreadKey === null)
          return false;
        openThreadFind(activeThreadKey);
      },
      "composer.cycleHost": ({ repeat }) => {
        if (!canChangeEnvironment) return false;
        if (repeat) return;
        const currentId = readPendingEnvironmentChange()?.environmentId ?? environmentId;
        const index = logicalProjectEnvironments.findIndex(
          (env) => env.environmentId === currentId,
        );
        const next = logicalProjectEnvironments[(index + 1) % logicalProjectEnvironments.length];
        if (next) onEnvironmentChangeStable(next.environmentId);
      },
      "thread.steerQueuedMessage": ({ repeat, event }) => {
        if (event !== null) {
          if (event.isComposing || event.keyCode === 229) return false;
          // Frozen dictation blurs the composer to the page; keep Ctrl+Enter free for dictation submit on non-Mac.
          if (
            (composerRef.current?.isVoiceInputActive() || hasPresentedActiveVoiceInput()) &&
            event.key === "Enter" &&
            event.ctrlKey &&
            !event.metaKey &&
            !event.shiftKey &&
            !event.altKey &&
            !isMacPlatform(navigator.platform)
          ) {
            return false;
          }
        }
        return steerNextQueuedMessage(repeat);
      },
      "thread.editQueuedMessage": ({ repeat }) =>
        composerRef.current?.isCaretAtStart() === true && editLatestQueuedMessage(repeat),
      "thread.stop": ({ repeat, event }) => {
        // Stop reaches every thread a captain runs, so there it is a button, not a stray Escape.
        if (!canInterruptRunningThread || activeCaptain !== null) return false;
        if (
          event?.key === "Escape" &&
          (composerRef.current?.isVoiceInputActive() || hasPresentedActiveVoiceInput())
        )
          return false;
        if (!repeat && composerRef.current?.requestStop() !== true) void onInterruptStable();
      },
      "thread.approve": ({ repeat }) => respondToActiveApproval("accept", repeat),
      "thread.decline": ({ repeat }) => respondToActiveApproval("decline", repeat),
      "composer.submit": ({ repeat }) => {
        if (!composerRef.current) return false;
        if (!repeat) composerRef.current.submit();
      },
      "composer.toggleFastMode": ({ repeat }) => {
        if (repeat) return;
        const level = composerRef.current?.toggleFastMode() ?? null;
        if (level === null) return false;
        toastManager.add({
          id: "fast-mode-toggle",
          title: messages(SPEED_TOGGLE_LABELS[level]),
          timeout: 1500,
        });
      },
    },
    fallback: (command) => {
      const scriptId = projectScriptIdFromCommand(command);
      if (!scriptId || !activeProject || !canOperateTerminal) return undefined;
      const script = activeProjectScripts.find((entry) => entry.id === scriptId);
      return script ? () => void runProjectActionStable(script) : undefined;
    },
  });

  usePasteToFocusComposer(activeThreadId, composerRef);

  const onCompactContext = () => {
    if (compactDisabled) return;
    void sendStandaloneCommand("/compact", gt`Failed to compact context.`);
  };

  const { onResume, isResuming } = useComposerResume({
    environmentId,
    routeThreadKey,
    currentRouteThreadKeyRef,
    activeThread,
    resumableRunId,
    hasHeldQueuedRuns,
    canResume: canResume && missingWorkspace === null,
    isRevertingCheckpoint,
    threadDetailLoading,
    activeEnvironmentUnavailable,
    runtimeMode,
    localCheckoutBranchMismatch,
    composerRef,
    persistThreadSettingsForNextTurn,
    clearUsageLimitsFor,
    scrollToEnd,
    setThreadError,
  });
  const { onSend, prepareVoiceSend, awaitingLayout } = useComposerSend({
    environmentId,
    workspaceMissing: missingWorkspace !== null,
    routeThreadKey,
    currentRouteThreadKeyRef,
    draftId,
    activeThread,
    activeThreadKey,
    activeThreadBranch,
    activeProject,
    activeProjectIsScratch,
    isServerThread,
    isLocalDraftThread,
    isGitRepo,
    knownIsGitRepo,
    phase,
    runtimeMode,
    sendEnvMode,
    worktreeRepositories,
    startFromOrigin,
    worktreeBaseRefsSettled,
    localCheckoutBranchMismatch,
    logicalProjectEnvironments,
    providerInstanceEntries,
    composerRef,
    composerDraftTarget,
    promptRef,
    feedbackUploadsInFlightRef,
    queuedRunEdit,
    isRevertingCheckpoint,
    threadDetailLoading,
    activeEnvironmentUnavailable,
    sendQueuesBehindSetup,
    deferredSteering,
    isDraftHeroState,
    panelAnimationsActive,
    panelAnimationDurationMs,
    freshSessionAvailable: freshSessionCommandAvailable,
    onBecomeCaptain: captainCommandAvailable ? becomeCaptainStable : undefined,
    onForkLatest,
    usageLimitsKey,
    usageLimitsOffered,
    openUsageLimits,
    clearUsageLimitsFor,
    needsLoadBalancing,
    loadBalancing,
    refreshBeforeSend,
    readPendingEnvironmentChange,
    pendingApprovals,
    respondingRequestIds,
    activePendingUserInput,
    onAdvanceActivePendingUserInput,
    onRespondToApproval: onRespondToApprovalStable,
    beginWorktreeSetup,
    captureDraftHeroLayout,
    setDockedDraftHeroThreadKey,
    setFeedbackSubmissionsByThreadKey,
    setThreadError,
    anchorNewTurn,
    handleNewThreadInActiveProject,
    onSideChat: sideChat.available ? sideChat.send : undefined,
    sideChatDisabledReason,
    sideChatDraftParentRef: isServerThread ? null : sideChatParentRef,
  });

  const skipWorktree = useSkipWorktree({
    thread: serverThread,
    prompt:
      canOperateThread && serverProjection !== null
        ? skippableWorktreePrompt(serverProjection)
        : null,
    currentRouteThreadKeyRef,
    cancelWorktreeSetup,
    setThreadError,
  });
  const onSkipWorktreeStable = useStableCallback(() => void skipWorktree?.());
  const onComposerSendStable = useStableCallback(onSend);
  const onComposerPrepareVoiceSendStable = useStableCallback(prepareVoiceSend);
  const sendPreviewAnnotation = (
    annotation: PreviewAnnotationPayload,
    image: ComposerImageAttachment | null,
  ) => {
    void onSend(undefined, "auto", "foreground", { annotation, image });
  };
  const sendPreviewAnnotationStable = useStableCallback(sendPreviewAnnotation);
  const onComposerResumeStable = useStableCallback(onResume);
  const onComposerCompactContextStable = useStableCallback(onCompactContext);
  // Rebuilt on every item update but only read from key handlers, so the composer can skip those.
  const readPromptHistoryStable = useStableCallback(readPromptHistory);
  const onExpandTimelineImage = (preview: ExpandedImagePreview) => {
    openExpandedImagePreview(routeThreadKey, preview, true);
  };
  const onExpandTimelineImageStable = useStableCallback(onExpandTimelineImage);
  const onExpandDraftImage = useStableCallback((preview: ExpandedImagePreview) => {
    openExpandedImagePreview(routeThreadKey, preview);
  });
  const canAttachPreviewFile =
    canOperateThread &&
    supportsAttachmentUploads &&
    !isProviderSubagent &&
    activeThreadRef !== null;
  const onAttachPreviewFile = useStableCallback(async (readFile: () => Promise<File>) => {
    const composer = composerRef.current;
    if (!canAttachPreviewFile || !composer?.acceptsNewAttachments) return;
    const draftKey = composer.getAttachmentTargetKey();
    // Claims the clicked draft so it cannot be sent or stashed while the file is read.
    pendingDraftWork.begin(draftKey);
    let staged = false;
    const attach = async () => {
      const file = await readFile();
      if (
        currentRouteThreadKeyRef.current !== routeThreadKey ||
        composerRef.current?.getAttachmentTargetKey() !== draftKey ||
        !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
      )
        return;
      const staging = composerRef.current?.attachFilesToThread(routeThreadRef, [file], {
        focus: false,
        reservedDraftKey: draftKey,
      });
      if (staging) {
        staged = await staging;
        return;
      }
      toastManager.add({
        type: "error",
        title: gt`Unable to add to chat`,
        description: gt`The chat isn't ready to accept input right now.`,
      });
    };
    // A .finally() call, since the React Compiler cannot compile try/finally.
    await attach()
      .catch((error: unknown) => {
        if (
          currentRouteThreadKeyRef.current !== routeThreadKey ||
          composerRef.current?.getAttachmentTargetKey() !== draftKey
        )
          return;
        toastManager.add({
          type: "error",
          title: gt`Unable to add to chat`,
          description: thrownErrorMessage(error, messages) ?? gt`The attachment is unavailable.`,
        });
      })
      .finally(() => {
        if (!staged) invalidatePendingSubmit(draftKey);
        pendingDraftWork.end(draftKey);
      });
  });
  const queuedRunCount = queuedRuns.length;
  const queueShortcutContext = useComposerDraftStore(
    useShallow((store) => {
      if (queuedRunCount === 0) return null;
      const prompt = store.getComposerDraft(composerDraftTarget)?.prompt ?? "";
      return {
        ...composerShortcutContext({
          isDraftThread: false,
          isRunning: turnRunning,
          requiresModifier: composerRequiresModifier(settings.sendShortcut, prompt),
        }),
        composerEmpty: isComposerEmpty(prompt),
      };
    }),
  );
  const steerShortcut = queueShortcutContext
    ? (effectiveShortcutsForCommand(keybindings, "thread.steerQueuedMessage", {
        context: queueShortcutContext,
      })[0] ?? null)
    : null;
  const [queueExits, setQueueExits] = useState(0);
  const trackQueueExit = (exit: Promise<boolean>) => {
    setQueueExits((count) => count + 1);
    void exit.finally(() => setQueueExits((count) => count - 1));
  };
  const outboxControl =
    hasPendingTurns || queueExits > 0 ? (
      <ThreadOutboxControl
        ref={threadOutboxControlRef}
        key={`outbox:${routeThreadKey}`}
        scope={routeThreadKey}
        transcribingId={transcribing?.id}
        committedIds={serverOutboxIds}
        onDiscard={trackQueueExit}
        inlineIds={new Set(pendingMessages.map((message) => message.id))}
        environmentId={environmentId}
        threadRef={routeThreadRef}
        editingMessageId={queuedRunEdit.outbox.editingMessageId}
        onEditMessage={queuedRunEdit.outbox.beginEdit}
        onCancelEdit={queuedRunEdit.outbox.cancelEdit}
      />
    ) : null;
  const queuedRunsControl =
    isServerThread && activeThread ? (
      <QueuedRunsControl
        key={`queue:${routeThreadKey}`}
        ref={queuedRunsControlRef}
        canOperateThread={canOperateThread}
        steerShortcut={steerShortcut}
        editShortcutLabel={shortcutLabelForCommand(keybindings, "thread.editQueuedMessage", {
          context: { composerFocus: true },
        })}
        environmentId={activeThread.environmentId}
        threadId={activeThread.id}
        deferredSteering={deferredSteering}
        editingRunId={queuedRunEdit.editingRunId}
        isSavingEdit={queuedRunEdit.isSaving}
        workspaceMissing={missingWorkspace !== null}
        editBlockedReason={queuedRunEditBlockedReason(
          {
            openQuestionCount: pendingUserInputs.length,
            // The edited message's own row offers Cancel instead of Edit.
            otherEditOpen: queuedRunEdit.isEditing,
          },
          messages,
        )}
        onEditQueuedRun={queuedRunEdit.beginEdit}
        onCancelEdit={queuedRunEdit.cancelEdit}
        onDiscard={trackQueueExit}
        timestampFormat={timestampFormat}
        onOpenThread={onOpenRelatedThreadStable}
        onImageExpand={onExpandDraftImage}
      />
    ) : null;
  const shownThreadSyncPhase = activeEnvironmentUnavailable ? null : delayedThreadSyncPhase;
  const shownWorkNow = captainView === null ? workNow : null;
  const hasThreadNow = attentionNow !== null || shownWorkNow !== null || goalNow !== null;
  const threadOwesWorkStable = useStableCallback(
    () =>
      queuedRunCount > 0 ||
      webThreadOutbox
        .getSnapshot()
        .some((entry) => entry.scope === routeThreadKey && entry.status !== "delivered") ||
      backgroundWorkHoldsCompletion(pendingBackgroundTasks),
  );
  const reading =
    isMobileViewport &&
    userScrolledAway &&
    showScrollToBottom &&
    (activeCaptain === null
      ? childThreadInputs.length === 0
      : !activeCaptainCounts.asks && activeCaptainCounts.needsYou === 0);
  const scrollToEndSummary =
    [
      childInputNow?.waitingLabel ?? null,
      queuedRunCount === 0
        ? null
        : gt`${plural(
            { count: queuedRunCount },
            {
              one: gtPart`${{ count: queuedRunCount }} queued`,
              other: gtPart`${{ count: queuedRunCount }} queued`,
            },
          )}`,
    ]
      .filter((part) => part !== null)
      .join(" · ") || null;
  // The end of the timeline holds the thread's present and next turns: what it is doing now,
  // its lifecycle status, then your queued messages.
  const timelineFooter =
    !hasThreadNow &&
    threadStatusLine === null &&
    queuedRunCount === 0 &&
    queueExits === 0 &&
    outboxControl === null &&
    missingWorkspace === null ? null : (
      <>
        <ThreadNow
          key={routeThreadKey}
          attention={attentionNow}
          work={shownWorkNow}
          goal={goalNow}
        />
        {threadStatusLine}
        {queuedRunsControl}
        {outboxControl}
        {missingWorkspace !== null && activeThreadRef !== null ? (
          <MissingWorkspaceWarning
            thread={activeThreadRef}
            {...missingWorkspace}
            checking={workspaceRecovery.isPending}
            onCheck={workspaceRecovery.refresh}
          />
        ) : null}
      </>
    );

  const pendingSidebarFileDrops = useSidebarPendingFileDropStore((state) => state.pending);
  const consumePendingFileDrop = useSidebarPendingFileDropStore(
    (state) => state.consumePendingFileDrop,
  );
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- hands pending sidebar file drops to the composer's imperative API once it mounts
  useEffect(() => {
    if (pendingSidebarFileDrops.length === 0) return;
    if (
      !pendingSidebarFileDrops.some((drop) =>
        isSameFileDropTarget(composerDraftTarget, drop.target),
      )
    ) {
      return;
    }
    if (!activeThread) return;
    if (!composerRef.current) {
      const raf = window.requestAnimationFrame(() => {
        if (!composerRef.current) return;
        const files = consumePendingFileDrop(composerDraftTarget);
        if (files !== null) composerRef.current?.addDroppedFiles(files);
      });
      return () => window.cancelAnimationFrame(raf);
    }
    const files = consumePendingFileDrop(composerDraftTarget);
    if (files !== null) composerRef.current.addDroppedFiles(files);
  }, [
    activeThread,
    composerDraftTarget,
    composerRef,
    consumePendingFileDrop,
    pendingSidebarFileDrops,
  ]);

  const handleUnreadyDroppedImages = () => {
    if (activeThreadId) {
      setThreadError(
        activeThreadId,
        messages(msg("The pasted image has not finished copying. Paste again in a moment.")),
      );
    }
  };
  const handleUnreadyDroppedImagesStable = useStableCallback(handleUnreadyDroppedImages);
  if (!activeThread) {
    return <NoActiveThreadState />;
  }

  const renderToolContent = (surface: RightPanelSurface, visible: boolean) =>
    activeThreadRef ? (
      <ThreadRightPanelSurfaceContent
        surface={surface}
        activeSurfaceId={activeRightPanelSurface?.id ?? null}
        threadRef={activeThreadRef}
        serverThreadRef={routeKind === "server" ? routeThreadRef : null}
        environmentId={activeThread.environmentId}
        visible={rightPanelOpen && visible}
        composerDraftTarget={composerDraftTarget}
        keybindings={keybindings}
        previewScripts={activeProject ? activeProjectScripts : undefined}
        workspace={threadWorkspace}
        filesHead={filesHead}
        getShortcutContext={getShortcutContextStable}
        onSendAnnotation={sendPreviewAnnotationStable}
        onCloseSurface={closeRightPanelSurfaceNow}
        onBackToSubagents={
          activeCaptain !== null
            ? // The captain's own list is the thread details, which closing the panel uncovers.
              toggleRightPanelStable
            : subagentsSurfaceAvailable
              ? addSubagentsSurfaceStable
              : undefined
        }
        terminal={{
          launchContext: activeTerminalLaunchContext ?? null,
          keybindings,
          onAddTerminalContext: addTerminalContextToDraftStable,
          onSplitTerminal: splitPanelTerminalStable,
          onSplitTerminalVertical: splitPanelTerminalVerticalStable,
          onNewTerminal: addTerminalSurfaceStable,
          onActiveTerminalChange: activatePanelTerminalStable,
          onCloseTerminal: closePanelTerminalStable,
          splitShortcutLabel: splitTerminalShortcutLabel ?? undefined,
          splitVerticalShortcutLabel: splitTerminalVerticalShortcutLabel ?? undefined,
          newShortcutLabel: newTerminalShortcutLabel ?? undefined,
          closeShortcutLabel: closeTerminalShortcutLabel ?? undefined,
        }}
        pullRequest={{
          capabilityKnown: pullRequestsCapabilityKnown,
          supported: supportsPullRequests,
          projectId: activeThread.projectId,
          pullRequests: visiblePullRequests,
          linkedPullRequest: linkedThreadPullRequest,
          branchPullRequest: activeThreadShell?.branchPullRequest ?? activeThread.branchPullRequest,
          onBack:
            pullRequestsSurfaceAvailable && visiblePullRequestCount > 1
              ? addPullRequestsSurfaceStable
              : undefined,
        }}
        issuesSupported={serverConfig?.environment.capabilities.issues === true}
        files={{
          projectName: activeProject?.title ?? null,
          workspaceRoot: activeWorkspaceRoot,
          availableEditors,
          pendingSurfaceIds: pendingFileSurfaceIds,
          onOpenFile: openFileSurfaceStable,
          onAttachFile: canAttachPreviewFile ? onAttachPreviewFile : undefined,
          onPendingChange: handleFilePendingChangeStable,
        }}
      />
    ) : null;
  const panelToggleControlProps = {
    showThreadPanelControl: routeKind === "server",
    terminalAvailable: activeProject !== null,
    terminalOpen: terminalUiState.terminalOpen,
    terminalShortcutLabel: shortcutLabelForCommand(keybindings, "terminal.toggle"),
    threadPanelOpen,
    threadPanelPresentation,
    threadPanelPopoverHandle,
    threadPanelShortcutLabel: shortcutLabelForCommand(keybindings, "threadPanel.toggle"),
    threadPanelHasAttention: activeEnvironmentUnavailableState !== null,
    rightPanelAvailable: activeProject !== null,
    rightPanelOpen,
    rightPanelDeviceRunning: activeThreadDeviceRunning,
    rightPanelShortcutLabel: shortcutLabelForCommand(keybindings, "rightPanel.toggle"),
    onToggleTerminal: toggleTerminalVisibilityStable,
    onToggleThreadPanel: toggleThreadPanelStable,
    onToggleRightPanel: toggleRightPanelStable,
  } satisfies PanelLayoutControlsProps;
  const rightPanelMaximizeShortcutLabel = shortcutLabelForCommand(
    keybindings,
    "rightPanel.toggleMaximized",
  );
  const panelTogglesInMenu =
    splitPaneId !== null || (isMobileViewport && paneScope !== null && !poppedOut);
  const paneActions =
    paneScope && !poppedOut ? (
      <ChatPaneActions
        paneId={paneScope.paneId}
        shortcuts={{ paneClosable: splitPaneId !== null }}
        panelMenu={panelTogglesInMenu ? <PanelMenuItems {...panelToggleControlProps} /> : null}
        attention={
          panelTogglesInMenu &&
          panelToggleControlProps.showThreadPanelControl &&
          panelToggleControlProps.threadPanelHasAttention
        }
      />
    ) : null;
  const toolsToggle = (
    <PanelLayoutControls
      {...panelToggleControlProps}
      showThreadPanelControl={false}
      showTerminalControl={false}
    />
  );
  const workspaceFileDropHost: WorkspaceFileDropHost = {
    setDragActive: setIsWorkspaceFileDragActive,
    onUnreadyImages: handleUnreadyDroppedImagesStable,
    addFiles: (files) => composerRef.current?.addDroppedFiles(files),
    addFolders: (folders) => composerRef.current?.addDroppedFolders(folders),
  };
  const composerContextStrip = showDraftProjectPicker ? (
    <BranchToolbar
      forceNewWorktree={multipleModelSelections !== null}
      ref={branchToolbarRef}
      projectId={activeThread.projectId}
      worktreePath={activeThread.worktreePath}
      isServerThread={isServerThread}
      environmentId={activeThread.environmentId}
      threadId={activeThread.id}
      showGitControls={workspaceModesOffered}
      showBranchControls={isGitRepo}
      showEnvironmentIndicator={showComposerEnvironmentIndicator}
      canAddToMachine={canAddProjectToMachine}
      {...(routeKind === "draft" && draftId ? { draftId } : {})}
      onEnvModeChange={onEnvModeChangeStable}
      startFromOrigin={startFromOrigin}
      onStartFromOriginChange={onStartFromOriginChange}
      envMode={envMode}
      activeThreadBranchOverride={activeThreadBranch}
      envLocked={workspaceLocked}
      machineLocked={machineLocked}
      onComposerFocusRequest={scheduleComposerFocusStable}
      {...pullRequestCheckoutProps}
      {...(hasMultipleEnvironments && !isSideChat
        ? { onEnvironmentChange: onEnvironmentChangeStable }
        : {})}
      autoEnvironmentLabel={autoEnvironmentLabel}
      onAutoEnvironment={
        draftId &&
        !machineLocked &&
        canAutoBalanceEnvironments &&
        loadBalancingSettings.loadBalancingEnabled
          ? onAutoEnvironmentStable
          : undefined
      }
      availableEnvironments={logicalProjectEnvironments}
      composerControlsHostRef={setRestingComposerControlsHost}
      projectPicker={
        <DraftProjectPicker
          draftId={draftId}
          activeProjectRef={activeProjectRef}
          activeProjectTitle={activeProject?.title ?? null}
          isSendInFlight={isSendInFlightStable}
        />
      }
    />
  ) : null;

  const rightPanelProps = {
    open: rightPanelOpen,
    threadKey: activeThreadKey,
    maximized: rightPanelMaximized,
    keybindings,
    getShortcutContext: getShortcutContextStable,
    layoutControls: <TooltipProvider>{toolsToggle}</TooltipProvider>,
    workspace: {
      threadKey: activeThreadKey!,
      layout: renderedRightPanelState?.layout,
      onToggleMaximized: toggleRightPanelMaximizedStable,
      maximizeShortcut: rightPanelMaximizeShortcutLabel,
      renderContent: renderToolContent,
    },
    sheetOpen: rightPanelOpen,
    host: tools.host,
    focused: ownsPaneInput,
    sheetAnimationDurationMs: panelAnimationsActive ? panelAnimationDurationMs : 0,
    onClose: closePreviewPanelStable,
    surfaces: renderedRightPanelSurfaces,
    selectionScope: activeThreadKey,
    environmentId: activeThreadRef?.environmentId ?? null,
    activeSurfaceId: renderedRightPanelSurface?.id ?? null,
    pendingSurfaceIds: pendingFileSurfaceIds,
    terminalLabelsById: activeTerminalLabelsById,
    onActivate: activateRightPanelSurfaceStable,
    onKeepFile: keepFileSurfaceStable,
    onCloseSurface: closeRightPanelSurfaceStable,
    onCloseSelectedSurfaces: closeSelectedRightPanelSurfaces,
    onRenameDevice: (surfaceId: string, title: string) => {
      if (activeThreadRef)
        useRightPanelStore
          .getState()
          .renameDevice(
            activeThreadRef,
            surfaceId,
            title,
            messages(msg({ context: "a simulator or emulator" })`Device`),
          );
    },
    onCloseOtherSurfaces: closeOtherRightPanelSurfacesStable,
    onCloseSurfacesToRight: closeRightPanelSurfacesToRightStable,
    onCloseAllSurfaces: closeAllRightPanelSurfacesStable,
    onCopyFilePath: copyRightPanelFilePathStable,
    onAddBrowser: () => createBrowserSurface(),
    onAddBrowserInProfile: createBrowserSurfaceStable,
    onDuplicateBrowser: duplicateBrowserSurfaceStable,
    onAddTerminal: addTerminalSurfaceStable,
    onAddDiff: addDiffSurfaceStable,
    onAddFiles: addFilesSurfaceStable,
    onAddPullRequest: addPullRequestSurfaceStable,
    onAddPullRequests: addPullRequestsSurfaceStable,
    onAddDevice: addDeviceSurfaceStable,
    sideChat: { onClick: startPanelSideChat, disabledReason: sideChatDisabledReason },
    onAddArtifacts: isServerThread ? addArtifactsSurfaceStable : undefined,
    onAddSubagents: isServerThread ? addSubagentsSurfaceStable : undefined,
    browserAvailable: canOperatePreview && browserAvailable,
    terminalAvailable: activeProject !== null && canOperateTerminal,
    diffAvailable,
    filesAvailable: activeProject !== null,
    pullRequestAvailable: pullRequestSurfaceAvailable,
    pullRequestsAvailable: linkedItemsSurfaceAvailable,
    deviceAvailable: activeThreadRef !== null,
    deviceRunning: activeThreadDeviceRunning,
    subagentsAvailable: subagentsSurfaceAvailable,
    subagentsStatus: subagentsTabStatus,
  };
  // The details fragment's compiler cache depends on these values instead of the whole thread.
  const {
    environmentId: detailsEnvironmentId,
    id: detailsThreadId,
    projectId: detailsProjectId,
    worktreePath: detailsWorktreePath,
  } = activeThread;
  const detailsTaskList = findLatestTaskList(serverProjection);
  const content = (
    <div
      ref={setWorkspaceLayoutElement}
      data-reference-workspace={activeWorkspaceRoot}
      className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden bg-background"
    >
      <DeviceSetupDialogHost threadKey={activeThreadKey} threadRef={activeThreadRef} />
      {ownsPaneInput && !rightPanelOpen ? (
        <ChatToolsToggle>
          <TooltipProvider>{toolsToggle}</TooltipProvider>
        </ChatToolsToggle>
      ) : null}
      <div
        data-chat-column
        data-chat-column-maximized-away={rightPanelMaximized ? "true" : "false"}
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-x-clip bg-background"
        onMouseUp={preventMiddleClickPasteOutsideEditable}
      >
        <header
          ref={threadPanelPopoverAnchorRef}
          data-chat-header
          className={cn(
            "relative bg-background [[data-panel-animations=true]_&]:motion-safe:transition-[padding-left] [[data-panel-animations=true]_&]:motion-safe:duration-(--panel-animation-duration) [[data-panel-animations=true]_&]:motion-safe:ease-drawer",
            isElectron
              ? cn(
                  "drag-region flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center px-3 sm:px-5",
                  reserveTitleBarControlInset &&
                    !inlineRightPanelOwnsTitleBar &&
                    "wco:pr-(--workspace-native-controls-inset)",
                )
              : "flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center pl-(--workspace-gutter-start) pr-(--workspace-gutter-end)",
            (splitPaneId !== null || !inlineRightPanelOwnsTitleBar) &&
              (inlineRightPanelOwnsTitleBar
                ? "pr-3 sm:pr-3"
                : "pr-(--workspace-controls-right) sm:pr-(--workspace-controls-right)"),
            COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
          )}
        >
          <TooltipProvider>
            {splitPaneId ? (
              <ChatPaneHeaderControls paneId={splitPaneId} title={activeThread.title} />
            ) : null}
            <ChatHeader
              activeThreadEnvironmentId={activeThread.environmentId}
              activeThreadId={activeThread.id}
              isServerThread={isServerThread}
              activeThreadTitle={activeThread.title}
              activeThreadLinkOrigin={
                activeThread.linkOrigin == null
                  ? null
                  : (originEnvironmentLabel ?? activeThread.linkOrigin.label)
              }
              activeProject={activeProject ?? null}
              originTitle={originLink?.title ?? null}
              originDescription={originLink?.description ?? null}
              onOpenOrigin={openOriginStable}
              originThreadEnvironmentId={originRef?.environmentId}
              originThreadId={originRef?.threadId}
              onNewThreadInProject={poppedOut ? undefined : handleNewThreadInActiveProjectStable}
              {...(activeDraftLogicalProjectKey
                ? { onOpenProjectSettings: handleOpenDraftProjectSettingsStable }
                : {})}
              {...(threadFindEnabled ? { onFindInThread: openThreadFindStable } : {})}
              trailing={
                isServerThread && activeThreadRef && sideChatParentRef ? (
                  <SideChatHeaderActions
                    threadRef={activeThreadRef}
                    parentRef={sideChatParentRef}
                  />
                ) : null
              }
            />
            <div ref={setPinnedMessagesSlot} className="me-1 flex shrink-0 empty:hidden" />
            {panelTogglesInMenu ? null : (
              <PanelLayoutControls {...panelToggleControlProps} showRightPanelControl={false} />
            )}
            {paneActions}
            {paneScope?.topRight !== false ? <ChatToolsToggleSlot /> : null}
          </TooltipProvider>
        </header>

        <div className="relative flex min-h-0 min-w-0 flex-1">
          <ThreadFindCanvas
            findOptions={{
              skills: timelineSkills,
              progressive: serverConfig?.threadFindProgressive === true,
              serverSkills: serverConfig?.threadFindServerSkills === true,
              providerInstanceId: activeProviderInstanceId,
              thread: activeThreadRef,
              enabled: threadFindEnabled,
              skipCaptainWork: captainView !== null,
            }}
            store={chatCanvasStore}
            rightPanelOpen={rightPanelOpen}
            threadRef={activeThreadRef}
            preview={canvasPreview}
            findBarOpen={isThreadFindActive}
            composerOverlayElement={isDraftHeroState ? null : composerOverlayElement}
            laneCentered={isDraftHeroState && canvasPreview === null}
            data-chat-workspace-drop-target="true"
            onDragEnter={(event) =>
              makeWorkspaceFileDropHandlers(workspaceFileDropHost).onDragEnter(event)
            }
            onDragOver={(event) =>
              makeWorkspaceFileDropHandlers(workspaceFileDropHost).onDragOver(event)
            }
            onDragLeave={(event) =>
              makeWorkspaceFileDropHandlers(workspaceFileDropHost).onDragLeave(event)
            }
            onDrop={(event) => makeWorkspaceFileDropHandlers(workspaceFileDropHost).onDrop(event)}
          >
            <WorkspaceDropOverlay active={isWorkspaceFileDragActive} />
            <div
              {...conversationArea}
              onPointerDownCapture={(event) => {
                if (!event.isPrimary || event.button !== 0) return;
                lockSelectionDuringTimelineDrag(composerOverlayElement, ownerWindow);
              }}
              onClick={isMobileViewport ? onConversationTap : undefined}
              className="relative flex min-h-0 flex-1 flex-col bg-background"
            >
              <ChatBannerLane
                environmentId={activeThread.environmentId}
                routeThreadKey={routeThreadKey}
                providerStatus={visibleProviderStatus}
                providerStatusDismissalKey={providerStatusDismissalKey}
                onOpenProviderSetup={openProviderSetupStable}
                threadId={activeThread.id}
                threadError={
                  workspaceError && threadErrorIsServerRuntimeError ? null : timelineThreadError
                }
                threadErrorClass={
                  threadErrorIsServerRuntimeError ? (serverRuntime?.lastErrorClass ?? null) : null
                }
                threadErrorCode={
                  threadErrorIsServerRuntimeError ? (serverRuntime?.lastErrorCode ?? null) : null
                }
                threadErrorBannerKey={threadErrorBannerKey}
                setThreadError={setThreadError}
                setThreadErrorBannerDismissTick={setThreadErrorBannerDismissTick}
              >
                <ThreadFind stepRef={findStepRef} onClose={focusComposerStable} />
              </ChatBannerLane>
              <ThreadWorkspaceMutationIdProvider workspace={threadWorkspace}>
                <ThreadTimeline
                  pendingApprovals={pendingApprovals}
                  heldApprovalRequestIds={heldApprovalRequestIds}
                  respondingRequestIds={respondingRequestIds}
                  onRespondToApproval={onRespondToApprovalStable}
                  canOperateThread={canOperateThread}
                  threadDetailRef={routeThreadDetailRef}
                  entriesInput={timelineEntriesInput}
                  draftEntries={isServerThread ? null : draftTimelineEntries}
                  activeThreadKey={activeThreadKey}
                  syncing={threadSyncPhase !== null}
                  detailLoading={threadDetailLoading}
                  captain={captainView}
                  captainWorking={isWorking}
                  captainSending={pendingMessages.length > 0}
                  captainCounts={activeCaptainCounts}
                  onShowCaptainActivity={showCaptainActivityStable}
                  citationRequest={citationRequest}
                  citationHistory={citationHistory}
                  onCiteAssistantText={citeAssistantTextStable}
                  {...(sideChat.available
                    ? { onAskAssistantTextInSideChat: askInSideChatStable }
                    : {})}
                  onReplyToResponse={replyToResponseStable}
                  {...(activeProject
                    ? {
                        onRunShellCommand: runShellCommandStable,
                      }
                    : {})}
                  isWorking={isWorking && captainView === null}
                  runlessWorkActive={runlessWorkStartedAt !== null && captainView === null}
                  isCompacting={isCompacting && captainView === null}
                  compactionStartedAt={compactionStartedAt}
                  awaitingUser={
                    activePendingApproval !== null
                      ? "approval"
                      : activePendingUserInput !== null ||
                          activeThreadShell?.hasPendingUserInput === true
                        ? "input"
                        : null
                  }
                  awaitingRequestId={
                    activePendingApproval?.requestId ?? activePendingUserInput?.requestId ?? null
                  }
                  announcedRun={announcedRun(activeActivityRun, serverProjection?.runs ?? [])}
                  detailBehindShell={isDetailBehindShell(
                    activeLatestRun,
                    activeThreadShell?.latestRun ?? null,
                  )}
                  announceTurnStatus={!isProviderSubagent}
                  activeTurnStartedAt={activeWorkStartedAt}
                  providerStartingLabel={
                    activeActivityRun?.providerStartingLabelMsg
                      ? messages(activeActivityRun.providerStartingLabelMsg)
                      : null
                  }
                  providerStarting={
                    activeActivityRun?.providerStartingLabelMsg
                      ? (activeActivityRun.providerStarting ?? null)
                      : null
                  }
                  worktreeSetup={worktreeSetup}
                  {...(canOperateThread && !canInterruptRunningThread
                    ? { onCancelWorktreeSetup: onCancelWorktreeSetupStable }
                    : {})}
                  retryableWorkspacePreparationRunIds={retryableWorkspacePreparationRunIds}
                  onRetryWorkspacePreparation={onRetryWorkspacePreparationStable}
                  {...(skipWorktree ? { onSkipWorktree: onSkipWorktreeStable } : {})}
                  {...(canOperateThread ? { onSkipScript: onSkipScriptStable } : {})}
                  {...(onOpenWorktreeSetupTerminal ? { onOpenWorktreeSetupTerminal } : {})}
                  isPreparingWorktree={isPreparingWorktree}
                  footer={timelineFooter}
                  footerStatus={
                    shownThreadSyncPhase === null ? null : (
                      <ThreadSyncStatus phase={shownThreadSyncPhase} loadError={threadLoadError} />
                    )
                  }
                  listRef={legendListRef}
                  shortcutsRef={timelineShortcutsRef}
                  runs={serverProjection?.runs ?? []}
                  latestRun={activeActivityRun}
                  runningRunId={activeRunningTurnId}
                  turnDiffSummaries={turnDiffSummaries}
                  activeThreadEnvironmentId={
                    displayedThreadRef?.environmentId ?? activeThread.environmentId
                  }
                  routeThreadKey={displayedTimelineKey}
                  displayThreadKey={displayedTimelineKey}
                  onOpenToolDiff={onOpenToolDiffStable}
                  onOpenThread={onOpenRelatedThreadStable}
                  workflowAgents={workflowAgents}
                  parentThreadLink={timelineOriginLink}
                  workflowOpening={workflowOpening}
                  onForkFromRun={onForkFromRunStable}
                  subagentRequests={subagentRequests}
                  supportsConversationRollback={supportsConversationRollback}
                  threadStartCheckpointAvailable={threadStartCheckpointAvailable}
                  availableRevertTurnCounts={availableRevertTurnCounts}
                  onRevertToTurnCount={onRevertTimelineTurnStable}
                  onUseArtifactTemplate={insertArtifactTemplateStable}
                  onSendAppMessage={sendAppMessageStable}
                  isRevertingCheckpoint={isRevertingCheckpoint}
                  onImageExpand={onExpandTimelineImageStable}
                  onFileOpen={openFileAttachmentStable}
                  onFileDownload={downloadFileAttachmentStable}
                  markdownCwd={gitCwd ?? undefined}
                  resolvedTheme={resolvedTheme}
                  timestampFormat={timestampFormat}
                  workspaceRoot={activeWorkspaceRoot}
                  projectRoot={activeProjectCwd}
                  skills={timelineSkills}
                  anchorMessageId={timelineAnchorMessageId}
                  onAnchorReady={onTimelineAnchorReadyStable}
                  onAnchorSizeChanged={onTimelineAnchorSizeChangedStable}
                  contentInsetEndAdjustment={composerTimelineInset}
                  emptyPlaceholderInset={composerReservedHeight}
                  liveFollowEnabled={timelineLiveFollowEnabled}
                  onIsAtEndChange={onIsAtEndChangeStable}
                  onContentOverflowChange={setTimelineOverflows}
                  onToolOutputCollapsedAtEnd={onToolOutputCollapsedAtEndStable}
                  onViewportAttach={attachTimelineViewport}
                  onFooterGrow={onTimelineFooterGrowStable}
                  hideEmptyPlaceholder={isDraftHeroState}
                  loading={!isDraftHeroState && threadDetailLoading && !hasPendingTurns}
                  topFadeEnabled={!hasTimelineTopBanner}
                  {...(threadHistoryControls === undefined
                    ? {}
                    : { historyControls: threadHistoryControls })}
                  pinnedMessages={pinnedMessages}
                  {...(canOperateThread
                    ? { onTogglePinnedMessage: togglePinnedMessageStable }
                    : {})}
                  pinNavigation={{
                    onJump: jumpToPinnedMessageStable,
                    onUnpin: canOperateThread ? unpinMessageStable : undefined,
                    headerSlot: pinnedMessagesSlot,
                  }}
                  messageJump={threadPinJump}
                  onMessageJumpFailed={reportPinnedMessageJumpFailureStable}
                />
              </ThreadWorkspaceMutationIdProvider>

              <span role="status" className="sr-only">
                {shownRewind}
              </span>
              <ScrollToEndPill
                key={routeThreadKey}
                show={showScrollToBottom}
                bottom={scrollToEndClearance + 4}
                loweredBy={reading ? sideChatsHeight : 0}
                summary={scrollToEndSummary}
                composerOverlay={composerOverlayElement}
                onScrollToEnd={() => {
                  composerRef.current?.restoreAfterTimelineReachedEnd();
                  scrollToEnd(true);
                }}
              />
            </div>

            <div
              {...workspaceAreaProps(
                "composer",
                2,
                showProviderSubagentBar ? gt`Subagent` : undefined,
              )}
              ref={attachComposerOverlayElement}
              inert={isRevertingCheckpoint}
              data-chat-composer-overlay="true"
              className={cn(
                TIMELINE_SELECTION_DRAG_LOCK_CLASS,
                isDraftHeroState
                  ? "pointer-events-none absolute inset-0 z-20 flex flex-col before:basis-[max(0px,calc(50%-5rem))] *:shrink-0 [@media(max-height:34rem)]:before:basis-[max(0px,calc(100%-12rem))]"
                  : cn(
                      "pointer-events-none absolute inset-x-0 bottom-0 z-20 pt-1.5 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-0 before:-z-10 before:h-(--composer-floor) before:bg-background after:pointer-events-none after:absolute after:inset-x-0 after:bottom-(--composer-floor) after:-z-10 after:h-14 after:bg-linear-to-t after:from-background after:to-transparent sm:pt-2",
                      showComposerModelStrip
                        ? "[--composer-floor:calc(env(safe-area-inset-bottom)+3.25rem)]"
                        : "[--composer-floor:calc(env(safe-area-inset-bottom)+1rem)] sm:[--composer-floor:calc(env(safe-area-inset-bottom)+1.25rem)]",
                    ),
              )}
            >
              <div ref={draftHeroTransitionGroupRef} className="chat-composer-lane w-full">
                <div
                  data-chat-composer-stack="true"
                  className="relative z-10 mx-auto w-full max-w-(--chat-content-max-width)"
                >
                  <div
                    ref={draftHeroComposerAnchorRef}
                    className={cn(
                      "relative z-10 *:pointer-events-auto",
                      // Only while the transition runs: the name stops the glass inside from blurring.
                      forceExpandedMobileComposer &&
                        "in-data-[mobile-composer-route-transition=true]:[view-transition-name:supaterm-mobile-composer]",
                    )}
                  >
                    {activeCaptain !== null && activeThreadRef !== null ? (
                      <CaptainRequests
                        threadRef={activeThreadRef}
                        onOpenThread={openCaptainThreadStable}
                        onAskCaptain={askAboutThreadStable}
                        quietKeys={activePendingUserInput !== null}
                      />
                    ) : (
                      <ChildThreadApprovals
                        threadRef={activeThreadRef}
                        onOpenThread={onOpenRelatedThreadStable}
                      />
                    )}
                    {isServerThread && !isSideChat && activeThreadRef ? (
                      <div
                        data-composer-side-chats="true"
                        inert={reading}
                        className={cn(
                          "flow-root transition-opacity duration-200 ease-drawer motion-reduce:transition-none",
                          reading && "opacity-0",
                        )}
                      >
                        <ThreadSideChatsRow threadRef={activeThreadRef} />
                      </div>
                    ) : null}
                    <ComposerSurface.Shell bottomStrip={showComposerModelStrip}>
                      <ComposerSurface.Host
                        inert={queuedRunEdit.isSaving}
                        aria-busy={queuedRunEdit.isSaving}
                      >
                        <div className="relative z-10">
                          {showProviderSubagentBar ? (
                            <ProviderSubagentBar
                              provider={selectedProviderEntry ?? null}
                              showInstanceBadge={
                                selectedProviderEntry !== undefined &&
                                shouldShowInstanceBadge(
                                  selectedProviderEntry,
                                  providerInstanceEntries,
                                )
                              }
                              modelLabel={providerSubagentModelLabel}
                              effortLabel={providerSubagentEffortLabel}
                              environmentId={environmentId}
                              status={providerSubagentStatus}
                              onOpenParent={originLink === null ? null : openOriginStable}
                              actions={
                                selectedProviderEntry?.driverKind === "antigravity" ? (
                                  <NativeChildWorkDialog
                                    environmentId={environmentId}
                                    threadId={threadId}
                                  />
                                ) : null
                              }
                            />
                          ) : null}
                          {runningCaptain !== null && composerMounted ? (
                            <CaptainWorkerBar
                              captainTitle={runningCaptain.title}
                              onAsk={askCaptainStable}
                              onRemove={
                                canOperateThread &&
                                activeThread !== undefined &&
                                canRemoveFromCaptain(activeThread.source, runningCaptain.id)
                                  ? () =>
                                      void moveToCaptain(
                                        [scopeThreadRef(environmentId, threadId)],
                                        {
                                          from: scopeThreadRef(
                                            runningCaptain.environmentId,
                                            runningCaptain.id,
                                          ),
                                        },
                                      )
                                  : undefined
                              }
                            />
                          ) : null}
                          {!composerMounted ? null : (
                            <ChatComposer
                              onPromptEdit={prepareWorktreeOnEdit}
                              canOperateThread={canOperateThread}
                              canQueueMessage={canQueueMessage}
                              reportedModelSelection={reportedModelSelection}
                              multipleModelSelections={
                                queuedRunEdit.outbox.isEditing ? null : multipleModelSelections
                              }
                              supportsMultipleModels={serverConfig != null && !isSideChat}
                              onMultipleModelSelectionsChange={setMultipleModelSelectionsStable}
                              composerRef={composerRef}
                              composerDraftTarget={composerDraftTarget}
                              environmentId={environmentId}
                              attachmentUploadsCapabilityKnown={attachmentUploadsCapabilityKnown}
                              supportsAttachmentUploads={supportsAttachmentUploads}
                              supportsQuestionAttachments={supportsQuestionAttachments}
                              maxFileAttachmentBytes={maxFileAttachmentBytes}
                              indirectUploadRoute={indirectRoute}
                              routeKind={routeKind}
                              routeThreadRef={routeThreadRef}
                              draftId={draftId}
                              activeThreadId={activeThreadId}
                              activeThread={activeThread}
                              activeThreadShell={activeThreadShell}
                              activeThreadRuns={serverProjection?.runs ?? EMPTY_RUNS}
                              readPromptHistory={readPromptHistoryStable}
                              isLocalDraftThread={isLocalDraftThread}
                              forceExpandedOnMobile={
                                forceExpandedMobileComposer && isDraftHeroState
                              }
                              projectSelectionRequired={
                                isLocalDraftThread && activeProject === null
                              }
                              // A captain always takes the next message, whatever it is doing.
                              phase={
                                activeCaptain !== null && phase === "running" ? "ready" : phase
                              }
                              deferredSteering={deferredSteering}
                              canSteer={canSteer}
                              canInterrupt={canInterruptRunningThread && activeCaptain === null}
                              isSendBusy={awaitingLayout || queuedRunEdit.isSaving || isResuming}
                              canResume={canResume && missingWorkspace === null}
                              isRevertingCheckpoint={isRevertingCheckpoint}
                              rewindStatus={shownRewind}
                              sendDisabledReason={
                                !canQueueMessage
                                  ? gt`This connection cannot change threads.`
                                  : ((missingWorkspace && !queuedRunEdit.isEditing
                                      ? gt`Workspace folder missing`
                                      : null) ??
                                    threadHandoffSendBlockReason(activeThreadShell, messages) ??
                                    (queuedRunEdit.outbox.isEditing
                                      ? null
                                      : isEnvironmentChanging
                                        ? gt`Preparing machine`
                                        : rewindStatus !== null
                                          ? rewindStatus
                                          : feedbackUploading
                                            ? gt`Sending feedback`
                                            : threadDetailLoading && !activeEnvironmentUnavailable
                                              ? gt`Messages loading`
                                              : worktreeSetupBlocksSend
                                                ? gt`Preparing worktree`
                                                : pendingDraftCheckout
                                                  ? gt`Waiting for the checkout`
                                                  : projectCloneSendBlockReason))
                              }
                              isPreparingWorktree={isPreparingWorktree && !sendQueuesBehindSetup}
                              attachedContextStrip={composerContextStrip}
                              bannerItems={
                                isDraftHeroState || composerBannerItems.length === 0
                                  ? EMPTY_COMPOSER_BANNER_ITEMS
                                  : composerBannerItems
                              }
                              onUsageLimitsCommand={
                                usageLimitsOffered && usageLimitsKey !== null
                                  ? openUsageLimits
                                  : undefined
                              }
                              sideChatAvailable={sideChat.available}
                              onFreshSession={
                                freshSessionCommandAvailable ? armFreshSessionStable : undefined
                              }
                              onForkLatest={onForkLatest}
                              onBecomeCaptain={
                                captainCommandAvailable ? becomeCaptainStable : undefined
                              }
                              environmentUnavailable={activeEnvironmentUnavailableState}
                              activePendingApproval={
                                queuedRunEdit.outbox.isEditing ? null : activePendingApproval
                              }
                              pendingApprovals={
                                queuedRunEdit.outbox.isEditing ? [] : pendingApprovals
                              }
                              onHeldRequestIdsChange={onHeldRequestIdsChange}
                              pendingUserInputs={
                                queuedRunEdit.outbox.isEditing ? [] : pendingUserInputs
                              }
                              supportsQuestionAutoDismiss={supportsQuestionAutoDismiss}
                              onQuestionAttachment={onQuestionAttachment}
                              activePendingIsResponding={activePendingIsResponding}
                              respondingRequestIds={respondingRequestIds}
                              runtimeMode={runtimeMode}
                              lockedProvider={lockedProvider}
                              providerStatuses={providerStatuses as ServerProvider[]}
                              providerCatalogKnown={serverConfig !== null}
                              activeProjectDefaultModelSelection={
                                activeProjectDefaultModelSelection
                              }
                              activeThreadModelSelection={activeThread?.modelSelection}
                              activeProjectId={activeProject?.id ?? null}
                              compactThreadUnavailable={compactThreadUnavailable}
                              compactDisabled={compactDisabled}
                              resolvedTheme={resolvedTheme}
                              settings={settings}
                              keybindings={keybindings}
                              scriptKeybindings={scriptKeybindings}
                              getShortcutContext={getShortcutContextStable}
                              terminalOpen={Boolean(terminalUiState.terminalOpen)}
                              gitCwd={gitCwd}
                              pullRequestProjectId={
                                supportsPullRequests ? (activeProject?.id ?? null) : null
                              }
                              pullRequestRepository={
                                supportsPullRequests ? activeProjectRepository : null
                              }
                              threadPullRequests={(activeThreadShell ?? activeThread)?.pullRequests}
                              restingControlsHost={restingComposerControlsHost}
                              restingControlsHaveLeadingContext={showDraftProjectPicker}
                              onRestingControlsVisibilityChange={setRestingComposerControlsVisible}
                              getTimelineScrollableNode={getTimelineScrollableNodeStable}
                              isTimelineAtLogicalEnd={isTimelineAtLogicalEndStable}
                              timelineOverflows={timelineOverflows}
                              onComposerOverlayHeightChange={publishComposerOverlayHeightStable}
                              onRestingChange={onComposerRestingChangeStable}
                              promptRef={promptRef}
                              composerImagesRef={composerImagesRef}
                              composerFilesRef={composerFilesRef}
                              composerTerminalContextsRef={composerTerminalContextsRef}
                              onPageScrollKeyDown={onComposerPageScrollKeyDownStable}
                              onPageScrollKeyUp={onComposerPageScrollKeyUpStable}
                              onPageScrollRelease={onComposerPageScrollReleaseStable}
                              onCompactContext={onComposerCompactContextStable}
                              onSend={onComposerSendStable}
                              onPrepareVoiceSend={onComposerPrepareVoiceSendStable}
                              onSteerNextQueuedMessage={steerNextQueuedMessageStable}
                              threadOwesWork={threadOwesWorkStable}
                              onResume={onComposerResumeStable}
                              onInterrupt={onInterruptStable}
                              onSelectActivePendingUserInputOption={
                                onSelectActivePendingUserInputOptionStable
                              }
                              onAdvanceActivePendingUserInput={
                                onAdvanceActivePendingUserInputStable
                              }
                              onDismissActivePendingUserInput={onDismissUserInputStable}
                              onPreviousActivePendingUserInputQuestion={
                                onPreviousActivePendingUserInputQuestionStable
                              }
                              onChangeActivePendingUserInputCustomAnswer={
                                onChangeActivePendingUserInputCustomAnswer
                              }
                              onProviderModelSelect={onProviderModelSelectStable}
                              onOpenProviderSetup={openProviderSetupStable}
                              getModelDisabledReason={getModelDisabledReason}
                              handleRuntimeModeChange={handleRuntimeModeChangeStable}
                              focusComposer={focusComposerStable}
                              scheduleComposerFocus={scheduleComposerFocusStable}
                              setThreadError={setThreadError}
                              onExpandImage={onExpandDraftImage}
                              onFileOpen={openFileAttachmentStable}
                              editingQueuedAttachments={queuedRunEdit.editingAttachments}
                              removedEditingQueuedAttachments={
                                queuedRunEdit.removedEditingAttachments
                              }
                              onRemoveEditingQueuedAttachment={
                                queuedRunEdit.removeEditingAttachment
                              }
                              onRestoreEditingQueuedAttachment={
                                queuedRunEdit.restoreEditingAttachment
                              }
                              canMoveEditingQueuedMessageToStash={
                                !queueMoving && queuedRunEdit.canMoveEditToStash
                              }
                              onMoveEditingQueuedMessageToStash={queuedRunEdit.removeEditedRun}
                              onEditLatestQueuedMessage={editLatestQueuedMessageStable}
                              onCancelQueuedMessageEdit={cancelQueuedMessageEditStable}
                            />
                          )}
                        </div>
                      </ComposerSurface.Host>
                      <div className="min-h-0">
                        <div
                          data-terminal-open={terminalUiState.terminalOpen ? "true" : undefined}
                          className="relative z-0"
                        >
                          {mountComposerModelStrip ? (
                            <ComposerSurface.ContextStrip
                              data-composer-model-strip="true"
                              aria-hidden={showComposerModelStrip ? undefined : true}
                              inert={showComposerModelStrip ? undefined : true}
                              className={cn(
                                "group-data-model-strip-transition/composer-surface:before:backdrop-blur-(--glass-blur) group-data-model-strip-transition/composer-surface:before:bg-(--chat-composer-glass-surface)/(--glass-opacity)",

                                !showComposerModelStrip &&
                                  "pointer-events-none invisible absolute inset-x-0 top-full",
                              )}
                            >
                              <div
                                ref={setRestingComposerControlsHost}
                                className="min-w-0 flex-1"
                              />
                            </ComposerSurface.ContextStrip>
                          ) : null}
                        </div>
                      </div>
                    </ComposerSurface.Shell>
                    {isDraftHeroState && composerBannerItems.length > 0 ? (
                      // Out of flow, like the headline, so a notice never moves the centered composer.
                      // Short windows keep the notice in flow so it can use the space above.
                      <div className="absolute inset-x-0 top-full flex flex-col gap-1 [@media(max-height:34rem)]:static [@media(max-height:34rem)]:pt-4">
                        <ComposerBannerStack items={composerBannerItems} detached />
                      </div>
                    ) : null}
                    <div
                      aria-hidden
                      className="h-[calc(env(safe-area-inset-bottom)+1rem)] sm:h-[calc(env(safe-area-inset-bottom)+1.25rem)]"
                    />
                  </div>
                </div>
              </div>
            </div>

            {canOperatePreview && activeThreadRef && activeEnvironmentServerBrowser ? (
              <PreviewSessionSync threadRef={activeThreadRef} />
            ) : null}
            {activeThreadRef && shownPreviewMiniPlayer ? (
              <ThreadPreviewMiniPlayerHost
                key={`${activeThreadKey}:${previewMiniPlayerSourceKey(shownPreviewMiniPlayer.source)}`}
                threadRef={activeThreadRef}
                miniPlayer={shownPreviewMiniPlayer}
              />
            ) : null}

            {routeKind === "server" && activeCaptain !== null && activeThreadRef !== null ? (
              <ThreadDetailsCard
                threadRef={activeThreadRef}
                anchor={threadPanelPopoverAnchorRef}
                handle={threadPanelPopoverHandle}
                contentKey="captain"
              >
                {() => <CaptainThreadsPanel key={routeThreadKey} threadRef={activeThreadRef} />}
              </ThreadDetailsCard>
            ) : routeKind === "server" ? (
              <ThreadDetailsPanelHost
                anchor={threadPanelPopoverAnchorRef}
                handle={threadPanelPopoverHandle}
                forceNewWorktree={multipleModelSelections !== null}
                environmentId={detailsEnvironmentId}
                threadId={detailsThreadId}
                projectId={detailsProjectId}
                worktreePath={detailsWorktreePath}
                isServerThread={isServerThread}
                sideChat={isSideChat}
                {...(draftId ? { draftId } : {})}
                composerDraftTarget={composerDraftTarget}
                activeProjectName={activeProject?.title}
                activeProjectActions={activeProject ? activeProjectActions : undefined}
                onProjectActionsMenuOpen={refreshProjectActions}
                preferredScriptId={
                  activeProject ? (lastInvokedScriptByProjectId[activeProject.id] ?? null) : null
                }
                keybindings={keybindings}
                availableEditors={availableEditors}
                showOpenInPicker={showOpenInPicker}
                openInShortcutEnabled={
                  !(
                    rightPanelOpen &&
                    renderedRightPanelSurface?.kind === "file" &&
                    renderedRightPanelSurface.attachment === undefined
                  )
                }
                gitCwd={gitCwd}
                workspace={threadWorkspace}
                isGitRepo={isGitRepo}
                offersWorkspaceModes={workspaceModesOffered}
                envLocked={workspaceLocked}
                machineLocked={machineLocked}
                availableEnvironments={logicalProjectEnvironments}
                autoEnvironmentLabel={autoEnvironmentLabel}
                onAutoEnvironment={
                  draftId &&
                  !machineLocked &&
                  canAutoBalanceEnvironments &&
                  loadBalancingSettings.loadBalancingEnabled
                    ? onAutoEnvironmentStable
                    : undefined
                }
                {...(canChangeEnvironment
                  ? { onEnvironmentChange: onEnvironmentChangeStable }
                  : {})}
                onEnvModeChange={onEnvModeChangeStable}
                envMode={envMode}
                activeThreadBranchOverride={activeThreadBranch}
                startFromOrigin={startFromOrigin}
                onStartFromOriginChange={onStartFromOriginChange}
                {...pullRequestCheckoutProps}
                onComposerFocusRequest={scheduleComposerFocusStable}
                onOpenChanges={openChangesFromThreadPanelStable}
                onRunProjectScript={runProjectActionStable}
                onAddProjectScript={saveProjectScriptStable}
                onUpdateProjectScript={updateProjectScriptStable}
                onDeleteProjectScript={deleteProjectScriptStable}
                contextWindow={
                  contextWindowIsSelectedProviders && activeContextWindow
                    ? {
                        usage: activeContextWindow,
                        modelDisplayName: providerSubagentModelLabel,
                        ...(manualCompactionProviderAvailable
                          ? { onCompact: onCompactContext }
                          : {}),
                        compactDisabled,
                        compactDisabledReason,
                      }
                    : null
                }
                forkSource={forkSource}
                forkDisabled={forkDisabled}
                onForkFromRun={onForkFromRunStable}
                taskList={detailsTaskList}
                usage={{
                  model: activeUsageModel,
                  sources: serverConfig?.usageLimitSources ?? EMPTY_USAGE_LIMIT_SOURCES,
                  providerInstanceId: activeProviderInstanceId,
                  providers: providerStatuses,
                }}
              />
            ) : null}
          </ThreadFindCanvas>
        </div>

        <ChatTerminalDrawers
          activeThreadKey={activeThreadKey}
          activeTerminalOpen={Boolean(terminalUiState.terminalOpen)}
          composerHeight={composerReservedHeight}
          launchContext={activeTerminalLaunchContext ?? null}
          onTerminalOpenChange={setTerminalOpenStable}
          toggleShortcutLabel={toggleTerminalShortcutLabel ?? undefined}
          splitShortcutLabel={splitTerminalShortcutLabel ?? undefined}
          splitVerticalShortcutLabel={splitTerminalVerticalShortcutLabel ?? undefined}
          newShortcutLabel={newTerminalShortcutLabel ?? undefined}
          closeShortcutLabel={closeTerminalShortcutLabel ?? undefined}
          keybindings={keybindings}
          onAddTerminalContext={addTerminalContextToDraftStable}
        />
        {activeThreadRef ? <RightPanelTerminalReconciler threadRef={activeThreadRef} /> : null}
      </div>
      {rightPanelPresent && activeThreadRef && (!tools.sheet || ownsPaneInput) ? (
        <ChatRightPanel
          key={activeThreadKey}
          threadRef={activeThreadRef}
          ref={rightPanelTabsRef}
          sheet={tools.sheet}
          {...rightPanelProps}
        />
      ) : null}

      <RevertConfirmHost
        threadKey={routeThreadKey}
        environmentId={environmentId}
        taskFolderPath={activeThreadWorktreePath}
        projection={checkpoints && checkpointScopes ? { checkpoints, checkpointScopes } : null}
        worktreePath={activeThread?.worktreePath ?? null}
        onConfirm={onConfirmRevertStable}
      />
      {activeThreadRef ? (
        <ThreadFilePreviewDialogHost
          threadRef={activeThreadRef}
          workspaceRoot={activeWorkspaceRoot}
          projectName={activeProject?.title ?? null}
          composerDraftTarget={composerDraftTarget}
          keybindings={keybindings}
          availableEditors={availableEditors}
          pendingSurfaceIds={pendingFileSurfaceIds}
          onPendingChange={handleFilePendingChangeStable}
          workspace={threadWorkspace}
          filesHead={filesHead}
        />
      ) : null}
      <ThreadVisitWatermark threadRef={routeThreadRef} />
      <ExpandedImageDialogHost
        threadKey={routeThreadKey}
        onAttachFile={canAttachPreviewFile ? onAttachPreviewFile : undefined}
      />
    </div>
  );
  return (
    <FileMetadataThreadProvider
      threadRef={activeThreadRef}
      cwd={activeWorkspaceRoot}
      checkpoints={serverProjection?.checkpoints}
      checkpointScopes={serverProjection?.checkpointScopes}
    >
      <DiffCommentSessionContext value={diffCommentSession}>{content}</DiffCommentSessionContext>
    </FileMetadataThreadProvider>
  );
}

// Chromium on Linux pastes PRIMARY into the focused editable unless the middle mouseup is cancelled.
function preventMiddleClickPasteOutsideEditable(event: ReactMouseEvent) {
  if (event.button !== 1 || isEditableFocused(event.target)) return;
  event.preventDefault();
}

function PreviewSessionSync(props: { readonly threadRef: ScopedThreadRef }) {
  usePreviewSession(props.threadRef);
  return null;
}
