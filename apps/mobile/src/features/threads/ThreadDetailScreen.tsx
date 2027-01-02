import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { McpServerIconsProvider } from "./McpServerIconsContext";
import nativePush from "@supaterm/mobile-push";
import { threadHandoffClosesComposer } from "@supaterm/client-runtime/state/peerLinks";
import { ThreadHandoffCard } from "./ThreadHandoffCard";

import { leadingBoundary } from "@supaterm/client-runtime/composer-editor/inline-context-references";
import { ChildThreadApprovals } from "./ChildThreadApprovals";
import { useScreenReaderEnabled } from "../../lib/useScreenReaderEnabled";
import { useOpenThreadInspector } from "./thread-inspector-navigation";
import { useSidebarWorkspaceTabs } from "../layout/workspace/useSystemWorkspaceTabBar";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { useSuppressWorkspaceTabBar } from "../layout/workspace/tabBarSuppression";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Dialog from "../../components/ui/Dialog";
import { pendingThreadCreationLabel } from "@supaterm/client-runtime/pending-thread-creation";
import {
  captainCounts,
  type CaptainCounts,
  type CaptainRequest,
  captainMenuState,
  canRemoveFromCaptain,
  captainStatus,
  captainStatusText,
  selectCaptainConversation,
} from "@supaterm/client-runtime/state/captain";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import { useSelectedThreadComposerMetadata } from "../../state/use-thread-detail";
import { useAtomMount, useAtomValue } from "@effect/atom-react";
import {
  mobilePreferencesAtom,
  openThreadsAtLastUserMessageAtom,
  toolCallVisibilityAtom,
} from "../../state/preferences";
import { parseThreadKey, threadKey } from "@supaterm/client-runtime/state/entities";
import { createThreadVisitTracker } from "@supaterm/client-runtime/state/thread-visits";
import { useChildThreadInputs, useEnvironmentServerConfig } from "../../state/entities";
import { MissingWorkspaceCard } from "./ThreadWorkspaceSheet";
import type { useMissingWorkspace } from "./useThreadWorkspace";
import { UsageLimitRecoveryCard } from "./UsageLimitRecoveryCard";
import { useFocusEffect, useIsFocused, useNavigation } from "@react-navigation/native";
import { isAppActive, subscribeAppState, useAppActive } from "../../lib/appState";
import {
  effectiveSnoozed,
  isThreadWokeUnseen,
  snoozeRemainingLabel,
  threadWokeAt,
} from "@supaterm/client-runtime/state/thread-snooze";
import type { WorktreeSetupCardProps } from "./worktree-setup-state";
import type { ComposerTextPaste } from "../../native/SupatermComposerEditor.types";
import { type EnvironmentConnectionPhase } from "@supaterm/client-runtime/connection";
import type { ThreadStructureVisibleTurnItem } from "@supaterm/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import { cutOffRun } from "@supaterm/client-runtime/state/thread-history-merge";
import { queuedRunEditBlockedReason } from "@supaterm/client-runtime/queued-run-edit";
import {
  childThreadInputsTitle,
  type CodexFeedbackSubmission,
  type EnvironmentThreadStatus,
} from "@supaterm/client-runtime/state/threads";
import { useKeyboardScrollToEnd } from "@legendapp/list/keyboard";
import { resolveProviderMentionSkillsForCwd } from "@supaterm/client-runtime/providerSkills";
import type { LegendListRef } from "@legendapp/list/react-native";
import { NativeLayoutObserver } from "../../native/NativeLayoutObserver";
import {
  deriveBottomControlInsets,
  deriveContentSideInsets,
  type NativeLayoutMetrics,
} from "../../lib/reserved-regions";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import type {
  EnvironmentId,
  MessageId,
  RuntimeRequestId,
  RunId,
} from "@supaterm/contracts/baseSchemas";
import type { RepositoryIdentity, ScopedThreadRef } from "@supaterm/contracts/environment";
import type { ModelSelection } from "@supaterm/contracts/modelSelection";
import {
  isProviderNativeSubagentThread,
  type OrchestrationV2ProviderSession,
} from "@supaterm/contracts/orchestrationV2";
import type { UsageLimitsReport } from "@supaterm/contracts/providerUsageLimits";
import type { ServerConfig as SupatermServerConfig } from "@supaterm/contracts/server";
import {
  codexArtifactTemplatePromptToAppend,
  type CodexArtifactTemplate,
} from "@supaterm/shared/codexArtifactTemplates";
import {
  declinePendingApprovals,
  sendApprovalFeedback,
  type ApprovalResponder,
  type ThreadUserInputQuestion,
} from "@supaterm/client-runtime/state/thread-requests";
import { useDeadlinePassed } from "../../lib/clock";
import {
  BACKGROUND_WORK_STOP_RETRY_AFTER_MS,
  type BackgroundWorkStopRequest,
  isBackgroundWorkStopPending,
  threadLimitRecoveryOwnsSnooze,
  splitPendingBackgroundWork,
  presentProviderGoal,
  providerGoalControls,
} from "@supaterm/client-runtime/state/thread-execution";
import {
  formatModelSelectionEffort,
  type ProviderSubagentStatus,
} from "@supaterm/client-runtime/state/thread-execution";
import { formatModelSlugName, resolveSelectableModel } from "@supaterm/shared/model";
import type { QueuedRunEdit } from "../../state/queued-run-edit";
import type { FollowUpBehavior } from "../../lib/followUpBehavior";
import type { ActiveTurnComposerAction } from "@supaterm/client-runtime/state/composer-dispatch";
import * as Haptics from "expo-haptics";
import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import {
  AppState,
  Keyboard,
  Platform,
  useWindowDimensions,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from "react-native";
import {
  KeyboardController,
  KeyboardStickyView,
  useKeyboardState,
  useReanimatedKeyboardAnimation,
} from "react-native-keyboard-controller";
import Animated, {
  Easing,
  FadeInDown,
  FadeOut,
  ReduceMotion,
  measure,
  useAnimatedRef,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnUI } from "react-native-worklets";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { useAdaptiveWorkspaceLayout } from "../layout/AdaptiveWorkspaceLayout";
import {
  useWorkspaceContentWidth,
  WorkspaceSettledContentWidthContext,
  useWorkspaceSettledContentWidth,
} from "../layout/workspace-content-width";
import { useNativeWorkspaceColumnsSupported } from "../../native/NativeWorkspaceColumns";
import {
  useDeviceType,
  useDuoBottomBarInset,
  useNativeColumnLayoutMetrics,
  useNativeLayoutMetrics,
} from "../../native/native-layout-metrics";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { collectProviderUsageLimits } from "@supaterm/shared/usageLimits";
import type { ComposerEditorHandle } from "../../components/ComposerEditor";
import type { StatusTone } from "../connection/connectionTone";
import {
  getComposerDraftSnapshot,
  setFreshSessionPending,
  updateComposerDraftSettings,
  useComposerDraftSettings,
} from "../../state/use-composer-drafts";
import type { MarkdownTextSelection } from "../../native/SelectableMarkdownText";
import { annotateAssistantText } from "./annotateAssistantText";
import type { AttachPreviewFile } from "../../lib/mediaActionsSource";
import type { ComposerMediaSource } from "../../lib/composerImages";
import { RenderErrorBoundary, RenderFailureView } from "../../components/RenderErrorBoundary";
import {
  ANDROID_READING_MAX_WIDTH,
  CHAT_CONTENT_MAX_WIDTH,
  type LayoutVariant,
} from "../../lib/layout";
import { editPendingThreadMessage } from "../../state/edit-pending-thread-message";
import { environmentCatalog } from "../../connection/catalog";
import { useThreadDevicePreviewCount } from "../../state/device";
import { ThreadBrowserFloat } from "../browser/ThreadBrowserFloat";
import { previewEnvironment, useThreadServerBrowserTabCount } from "../../state/preview";
import { useHtmlRenderTheme } from "./HtmlRenderWebView";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useStableCallback } from "../../lib/useStableCallback";
import {
  clearThreadComposerError,
  threadComposerErrorsAtom,
} from "../../state/thread-composer-error";
import {
  captainRequestThreadsAtom,
  environmentThreadDetails,
  environmentThreadShells,
  captainRequestsAtom,
  runningCaptainAtom,
  threadActiveAgentCountAtom,
  threadEnvironment,
} from "../../state/threads";
import { acknowledgedThreadMessagesAtom } from "../../state/acknowledged-thread-messages";
import { pendingThreadCreationMessage } from "../../state/pending-thread-creation";
import {
  useQuietThreadStructure,
  useQuietVisibleTurnItemsValue,
  useTimelineVisibleTurnItems,
} from "../../state/use-thread-detail";
import {
  appendAcceptedThreadMessages,
  retainPendingCreationAttachments,
  selectPendingAcknowledgedMessages,
} from "./pending-thread-feed";
import { appAtomRegistry } from "../../state/atom-registry";
import { threadStreamHaptics } from "./threadStreamHaptics";
import { useAtomCommand } from "../../state/use-atom-command";
import { orchestrationEnvironment } from "../../state/orchestration";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScopeDenied } from "../../state/session";
import type { RunStopPresentation } from "@supaterm/client-runtime/state/thread-execution";
import type { PendingUserInputDraftAnswer } from "@supaterm/client-runtime/state/pending-user-input";
import {
  threadFeedRunIsInProgress,
  buildThreadFeed,
  createThreadFeedCache,
  type PendingApproval,
  type PendingUserInput,
  type ThreadFeedEntry,
  type ThreadFeedLatestRun,
} from "../../lib/threadActivity";
import { PendingApprovalCard } from "./PendingApprovalCard";
import { ComposerErrorNotice } from "./ComposerErrorNotice";
import { ManagedRuntimeModeNotice } from "./ManagedRuntimeModeNotice";
import { setCaptainActivityShown, useCaptainActivityShown } from "./captainActivity";
import { CaptainDraftNotice } from "./CaptainDraftNotice";
import { CaptainRequests } from "./CaptainRequests";
import { CaptainUndoToast } from "./CaptainUndoToast";
import { CaptainWorkerBar } from "./CaptainWorkerBar";
import { CodexCliNotice } from "./CodexCliNotice";
import { FreshSessionNotice } from "./FreshSessionNotice";
import { useForkThread } from "./useForkThread";
import { moveThreadToCaptain, setThreadCaptain } from "./threadCaptainActions";
import { ComposerFeedback } from "./ComposerFeedback";
import { ComposerUsageLimits } from "./ComposerUsageLimits";
import { PendingUserInputCard } from "./PendingUserInputCard";
import { ProviderSubagentBar } from "./ProviderSubagentBar";
import { ThreadCreationFailedCard } from "./ThreadCreationFailedCard";
import {
  FLOATING_WORKING_CONTROL_COVERAGE,
  FloatingWorkingControl,
} from "./floating-working-control";
import {
  connectionFloatingStatus,
  type FloatingStatusAction,
  type FloatingWorkingStatus,
} from "./floating-working-status";
import { ThreadGoalSheet } from "./ThreadGoalSheet";
import type { ThreadStatusLineModel } from "./thread-context-divider";
import { useConnectionStatusVisibility } from "../../connection/useConnectionStatusVisibility";
import {
  derivePendingUserInputMaxHeight,
  ESTIMATED_KEYBOARD_HEIGHT,
  USER_INPUT_TOGGLE_DURATION_MS,
} from "./pendingUserInputLayout";
import {
  COMPOSER_LAYOUT_TRANSITION,
  COMPOSER_TRANSITION_DURATION_MS,
} from "../../components/composerLayoutTransition";
import {
  COMPOSER_COLLAPSED_CHROME,
  COMPOSER_EXPANDED_CHROME,
  THREAD_COMPOSER_BOTTOM_GUTTER,
  ThreadComposer,
} from "./ThreadComposer";
import { ComposerPopoverHost } from "./ComposerPopoverHost";
import { useNextPromptSuggestion } from "./useNextPromptSuggestion";
import { ThreadFeed, type ThreadFeedHistoryControls, type ThreadFeedPins } from "./ThreadFeed";
import type { MessageJump, MessageJumpHandlers } from "@supaterm/client-runtime/message-jump";
import { WorkspaceMutationIdProvider } from "./WorkspaceMutationIdProvider";
import { useThreadHasSubagents } from "./ThreadAgentsSheet";
import { ComposerQueuedEditBanner } from "./ComposerQueuedEdit";
import { SideChatActionsRow } from "./SideChatActionsRow";
import { ThreadGuestShareBar } from "./ThreadGuestShareBar";
import { ThreadSideChatsRow } from "./ThreadSideChatsRow";
import type { ThreadContentPresentation } from "./threadContentPresentation";
import { resolveThreadFeedSubmissionAnchor } from "./thread-feed-scroll-position";
import { useOpenLinkedThread } from "./useOpenLinkedThread";
import { useGlobalVoiceInput } from "../voice-input/VoiceInputProvider";
import type { VoiceMessageRecording } from "../voice-input/voiceInputSession";
import { useGT, useMessages, useLocale, plural, part } from "gt-react-native";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { threadOpens } from "../../state/threadOpens";
import { reviewPrompt } from "../app-store/reviewPrompt";

export interface ThreadDetailScreenProps {
  readonly draftMode?: {
    /** viewportHeight excludes the composer so draft chrome can resize it without feedback. */
    readonly content: (
      headerInset: number,
      bottomInset: number,
      viewportHeight: number,
    ) => React.ReactNode;
    readonly controls: (viewportHeight: number) => React.ReactNode;
    readonly editorRef: React.RefObject<ComposerEditorHandle | null>;
    readonly sendBlockedReason: string | null;
    readonly interactionLocked: boolean;
  };
  readonly worktreeSetup?: WorktreeSetupCardProps | null;
  readonly canOperateThread: boolean;
  readonly selectedThread: EnvironmentThreadShell;
  readonly onOpenAgentsInspector?: () => void;
  readonly contentPresentation: ThreadContentPresentation;
  /** The thread's cached messages are checking in; see `ThreadFeedProps.syncing`. */
  readonly syncing?: boolean;
  readonly screenTone: StatusTone;
  readonly connectionError: string | null;
  readonly environmentLabel: string | null;
  readonly feedbackSubmissions: ReadonlyArray<CodexFeedbackSubmission>;
  readonly onDismissFeedback: (id: MessageId) => void;
  readonly pendingCreationMessage?: QueuedThreadMessage | null;
  readonly selectedThreadFeed?: ReadonlyArray<ThreadFeedEntry>;
  readonly activityRun: ThreadFeedLatestRun | null;
  readonly activeWorkStartedAt: string | null;
  readonly runlessWorkActive?: boolean;
  readonly providerSubagentStatus?: ProviderSubagentStatus | null;
  readonly extensionStatuses?: NonNullable<OrchestrationV2ProviderSession["extensionStatuses"]>;
  readonly isCompacting: boolean;
  readonly creationState:
    | {
        readonly kind: "preparing";
        readonly preparingWorktree: boolean;
        readonly serverOwned: boolean;
      }
    | { readonly kind: "failed"; readonly reason: string; readonly onEditTask: () => void }
    | { readonly kind: "held" }
    | null;
  readonly activePendingApproval: PendingApproval | null;
  readonly activePendingApprovals: ReadonlyArray<PendingApproval>;
  readonly respondingApprovalId: RuntimeRequestId | null;
  readonly activePendingUserInput: PendingUserInput | null;
  readonly activePendingUserInputDrafts: Record<string, PendingUserInputDraftAnswer>;
  readonly activePendingUserInputAnswers: Record<string, string | ReadonlyArray<string>> | null;
  readonly respondingUserInputId: RuntimeRequestId | null;
  readonly connectionStateLabel: EnvironmentConnectionPhase;
  readonly threadSyncStatus?: EnvironmentThreadStatus;
  readonly historyControls?: ThreadFeedHistoryControls;
  readonly pins?: ThreadFeedPins;
  readonly messageJump?: MessageJump | null;
  readonly onMessageJumpFailed?: MessageJumpHandlers["fail"];
  readonly activeThreadBusy: boolean;
  readonly canStopThread: boolean;
  readonly queuedRunEdit: QueuedRunEdit | null;
  readonly composerDraftKey: string | null;
  readonly followUpBehavior: FollowUpBehavior;
  readonly canSteerActiveTurn: boolean;
  readonly isSavingQueuedEdit: boolean;
  readonly onCancelQueuedRunEdit: () => void;
  readonly onRemoveQueuedEditAttachment: (attachmentId: string) => void;
  readonly environmentId: EnvironmentId;
  readonly projectWorkspaceRoot: string | null;
  readonly threadCwd: string | null;
  readonly repositoryIdentity?: RepositoryIdentity | null;
  readonly selectedThreadQueueCount: number;
  readonly sendsAwaitingRun?: boolean;
  readonly queuedMessages: ReadonlyArray<QueuedThreadMessage>;
  readonly dispatchingMessageId: MessageId | null;
  readonly serverConfig: SupatermServerConfig | null;
  readonly layoutVariant?: LayoutVariant;
  readonly usesAutomaticContentInsets?: boolean;
  readonly onHeaderMaterialVisibilityChange?: (visible: boolean) => void;
  readonly onOpenConnectionEditor: () => void;
  readonly onChangeDraftMessage: (value: string) => void;
  readonly onPickDraftMedia: (source: ComposerMediaSource) => Promise<void>;
  readonly onPickDraftFiles: () => Promise<void>;
  readonly onNativePasteImages: (uris: ReadonlyArray<string>) => Promise<boolean>;
  readonly onAttachPreviewFile?: AttachPreviewFile;
  readonly onNativePasteText: (paste: ComposerTextPaste) => Promise<boolean>;
  readonly onRemoveDraftImage: (imageId: string) => void;
  readonly onStopThread: () => void;
  readonly onResumeQueue: (() => Promise<void>) | null;
  readonly missingWorkspace?: ReturnType<typeof useMissingWorkspace>;
  readonly onSendMessage: (
    followUp?: ActiveTurnComposerAction,
    beforeDispatch?: (
      text: string,
      hasAttachmentsOrContext: boolean,
    ) => Promise<boolean | "responded">,
    onWillEnqueue?: () => void,
  ) => Promise<MessageId | null>;
  /** Queues a recording from an empty draft as the message. */
  readonly onSendVoiceMessage?: (recording: VoiceMessageRecording) => Promise<MessageId | null>;
  /** Queues a standalone text command, such as `/goal clear`, without touching the draft. */
  readonly onSendCommand: (text: string) => Promise<MessageId | null>;
  readonly onReconnectEnvironment: () => void;
  readonly canSwitchThreadProvider: boolean;
  readonly onUpdateThreadModelSelection: (modelSelection: ModelSelection) => void;
  readonly onRespondToApproval: ApprovalResponder;
  readonly onSelectUserInputOption: (
    requestId: RuntimeRequestId,
    question: ThreadUserInputQuestion,
    value: string,
  ) => void;
  readonly onChangeUserInputCustomAnswer: (
    requestId: RuntimeRequestId,
    questionId: string,
    customAnswer: string,
  ) => void;
  readonly onPauseUserInputTimer: (requestId: RuntimeRequestId) => void;
  readonly onSubmitUserInput: () => Promise<unknown>;
  readonly onDismissUserInput: () => Promise<unknown>;
  readonly showContent?: boolean;
}

/** Signals what changes while the thread is on screen: a send failing, the
 * agent asking for input, and the turn finishing or failing. A user stop
 * stays silent, and so does state that only arrives while the thread loads. */
function useThreadOutcomeHaptics(state: {
  readonly threadKey: string;
  readonly live: boolean;
  readonly run: ThreadFeedLatestRun | null;
  readonly pendingRequestId: string | null;
  readonly composerError: string | null;
}) {
  const { threadKey, live, run, pendingRequestId, composerError } = state;
  const previousRef = useRef({ threadKey, hydrated: live, run, pendingRequestId, composerError });

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- plays haptics for send failures, input requests and turn outcomes that change while the thread is live
  useEffect(() => {
    const previous = previousRef.current;
    const sameThread = previous.threadKey === threadKey;
    const hydrated = live || (sameThread && previous.hydrated);
    previousRef.current = { threadKey, hydrated, run, pendingRequestId, composerError };
    if (!sameThread || !previous.hydrated) return;

    if (previous.composerError === null && composerError !== null) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      return;
    }
    if (previous.pendingRequestId === null && pendingRequestId !== null) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      return;
    }

    if (
      run === null ||
      run.completedAt === null ||
      previous.run?.runId !== run.runId ||
      !threadFeedRunIsInProgress(previous.run)
    ) {
      return;
    }
    if (run.status === "completed") {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } else if (run.status === "failed") {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    }
  }, [threadKey, live, run, pendingRequestId, composerError]);
}

// iOS questions overlay the controls; Android questions stack with child approvals.
const ComposerPanels = Platform.OS === "android" ? Animated.ScrollView : Animated.View;

// A child, so focus and app state changes do not re-render the thread body.
// The native stack keeps covered screens mounted, so gate on focus too.
function ThreadViewEffects(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly visitRef: ScopedThreadRef | null;
  readonly hidesTabBar: boolean;
}) {
  const screenIsFocused = useIsFocused();
  useSuppressWorkspaceTabBar(screenIsFocused && props.hidesTabBar);
  const appIsActive = useAppActive();
  const threadRef = screenIsFocused && appIsActive ? props.threadRef : null;
  const config = useEnvironmentServerConfig(threadRef?.environmentId ?? null);
  const theme = useHtmlRenderTheme();
  const environmentId = threadRef?.environmentId;
  const threadId = threadRef?.threadId;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- register each visible pane with the native notification delegates
  useEffect(() => {
    if (!nativePush || !environmentId || !threadId) return;
    const module = nativePush;
    module.setThreadVisible(environmentId, threadId, true);
    return () => module.setThreadVisible(environmentId, threadId, false);
  }, [environmentId, threadId]);
  useAtomMount(threadStreamHaptics(threadRef));
  // The tracker follows focus and the app state itself, so returning is not a new open.
  const navigation = useNavigation();
  const [threadVisitTracker] = useState(() => createScreenVisitTracker(navigation));
  useAtomMount(threadVisitTracker(props.visitRef));
  useAtomMount(
    previewEnvironment.htmlPreviewTheme(
      config?.environment.capabilities.htmlPreviewTheme === true ? threadRef : null,
      theme,
    ),
  );
  return null;
}

/**
 * Hands the feed the screen width measured for a native column; elsewhere keeps the inherited one.
 * Always the same element, so the feed below is not remounted when the width arrives.
 */
function ColumnWidth(props: { readonly width: number | null; readonly children: React.ReactNode }) {
  const inherited = useWorkspaceSettledContentWidth();
  return (
    <WorkspaceSettledContentWidthContext value={props.width ?? inherited}>
      {props.children}
    </WorkspaceSettledContentWidthContext>
  );
}
const USAGE_LIMITS_PANEL_GAP = 12;
const COMMAND_MENU_HEADER_GAP = 2;
const FEED_END_GAP = 12;
const USAGE_LIMITS_PANEL_MIN_HEIGHT = 44;

const READING_TIMING = {
  duration: 220,
  easing: Easing.bezier(0.32, 0.72, 0, 1),
  reduceMotion: ReduceMotion.System,
};

const USER_INPUT_TOGGLE_TIMING = {
  duration: USER_INPUT_TOGGLE_DURATION_MS,
  easing: Easing.out(Easing.cubic),
};

// A scheduled wake can happen without a newer server update, so the tracker
// is told when one takes effect. The shell's updatedAt ticks while a run
// streams; the tracker follows it outside React.
const wakeAwareVisitShell = Atom.family((key: string) => {
  const ref = parseThreadKey(key);
  return Atom.make((get) => {
    const shell = get(environmentThreadShells.threadShellAtom(ref));
    if (shell === null) return null;
    const nowMs = Date.now();
    const wokeAt = threadWokeAt(shell, { now: new Date(nowMs).toISOString() });
    const wakeAtMs = shell.snoozedUntil == null ? NaN : Date.parse(shell.snoozedUntil);
    if (wokeAt === null && wakeAtMs > nowMs) {
      const timer = setTimeout(
        () => get.refreshSelf(),
        Math.min(wakeAtMs - nowMs + 50, 2_147_483_647),
      );
      get.addFinalizer(() => clearTimeout(timer));
    }
    return { ...shell, wokeAt };
  }).pipe(Atom.withLabel(`mobile-thread-visit-shell:${key}`));
});

// A result that lands in the background or under another screen is still unread, and its phone
// alert must go out.
function createScreenVisitTracker(screen: {
  readonly isFocused: () => boolean;
  readonly addListener: (type: "focus" | "blur", listener: () => void) => () => void;
}) {
  return createThreadVisitTracker({
    threadOpens,
    threadShellAtom: (ref) => wakeAwareVisitShell(threadKey(ref)),
    sessionGenerationAtom: environmentCatalog.sessionGenerationAtom,
    visit: threadEnvironment.visit,
    viewingAtom: Atom.make((get) => {
      const isViewed = () => screen.isFocused() && isAppActive();
      const update = () => get.setSelf(isViewed());
      get.addFinalizer(subscribeAppState(update));
      get.addFinalizer(screen.addListener("focus", update));
      get.addFinalizer(screen.addListener("blur", update));
      return isViewed();
    }).pipe(Atom.withLabel("mobile:thread-viewed")),
  });
}

// Android's default long-press timeout, when a TextView starts its selection.
const ANDROID_LONG_PRESS_MS = 400;
const NO_WORKFLOW_AGENTS_ATOM = Atom.make(undefined);
const NO_CAPTAIN_REQUESTS_ATOM = Atom.make<ReadonlyArray<CaptainRequest>>([]);
const NO_RUNNING_CAPTAIN_ATOM = Atom.make<EnvironmentThreadShell | null>(null);
const NO_REQUEST_THREADS_ATOM = Atom.make<ReadonlyArray<EnvironmentThreadShell>>([]);
const NO_RUN_STOP_ATOM = Atom.make<RunStopPresentation | null>(null).pipe(
  Atom.withLabel("mobile-thread-run-stop:empty"),
);

// Past the composer's height animation.
const COMPOSER_HEIGHT_SETTLE_MS = COMPOSER_TRANSITION_DURATION_MS + 40;

const NOT_CATCHING_UP_ATOM = Atom.make(false).pipe(
  Atom.withLabel("mobile-thread-catching-up:empty"),
);
const EMPTY_TIMELINE_SEQUENCE_ATOM = Atom.make(0).pipe(
  Atom.withLabel("mobile-thread-timeline-sequence:empty"),
);

const selectHasUserMessage = (rows: ReadonlyArray<ThreadStructureVisibleTurnItem>) =>
  rows.some(({ item }) => item.type === "user_message");

const selectHasCompactableMessage = (rows: ReadonlyArray<ThreadStructureVisibleTurnItem>) =>
  rows.some(
    ({ item }) =>
      item.type === "user_message" &&
      ((item.attachments?.length ?? 0) > 0 || item.text.trim().toLowerCase() !== "/compact"),
  );

/**
 * Isolated sibling that owns `isolatedTimelineVisibleTurnItemsAtom` and `buildThreadFeed` so
 * tool updates stay inside the timeline instead of cascading through `ThreadDetailScreen`,
 * its header, or `ThreadComposer`, while streamed assistant and reasoning deltas stay inside
 * their individual rows.
 */
function ThreadTimelineFeed(
  props: Omit<ComponentProps<typeof ThreadFeed>, "feed"> & {
    readonly feed: ReadonlyArray<ThreadFeedEntry> | undefined;
    readonly pendingCreationMessage: QueuedThreadMessage | null;
    readonly captainWorking: boolean;
    readonly captainCounts: CaptainCounts;
  },
) {
  const { pendingCreationMessage, captainWorking, captainCounts: counts, ...feedProps } = props;
  const gt = useGT();
  const resolve = useMessages();
  const locale = useLocale();
  const timelineVisibleTurnItems = useTimelineVisibleTurnItems(
    props.feed === undefined ? feedProps.detailRef : null,
  );
  const structure = useQuietThreadStructure(feedProps.detailRef);
  const acknowledgedMessages = useAtomValue(acknowledgedThreadMessagesAtom);
  const threadKey = scopedThreadKey(feedProps.environmentId, feedProps.threadId);
  const hasAcknowledgedForThread = acknowledgedMessages.some(
    (entry) =>
      entry.environmentId === feedProps.environmentId && entry.threadId === feedProps.threadId,
  );
  const sequence = useAtomValue(
    feedProps.detailRef === null || !hasAcknowledgedForThread
      ? EMPTY_TIMELINE_SEQUENCE_ATOM
      : environmentThreadDetails.sequenceAtom(feedProps.detailRef),
  );
  const [feedCache] = useState(createThreadFeedCache);
  const activityShown = useCaptainActivityShown(threadKey);
  const isCaptain = structure?.projection.thread.captain != null;
  const captainRequests = useAtomValue(
    isCaptain && feedProps.detailRef !== null
      ? captainRequestsAtom(feedProps.detailRef)
      : NO_CAPTAIN_REQUESTS_ATOM,
  );
  if (props.feed !== undefined)
    return (
      <McpServerIconsProvider environmentId={feedProps.environmentId}>
        <ThreadFeed {...feedProps} feed={props.feed} />
      </McpServerIconsProvider>
    );
  const projectedMessages = structure?.projection.messages;
  const pendingCreation =
    pendingCreationMessage !== null &&
    !projectedMessages?.some((message) => message.id === pendingCreationMessage.messageId)
      ? [pendingThreadCreationMessage(pendingCreationMessage)]
      : [];
  const captain = activityShown ? null : (structure?.projection.thread.captain ?? null);
  const shownTurnItems = selectCaptainConversation(timelineVisibleTurnItems, captain);
  const baseFeed = buildThreadFeed(shownTurnItems, {
    anchoredMessages: pendingCreation,
    attempts: structure?.projection.attempts,
    nodes: structure?.projection.nodes,
    cache: feedCache,
    resolve,
    locale,
  });
  const pendingAcknowledgments = selectPendingAcknowledgedMessages(acknowledgedMessages, {
    threadKey,
    queuedMessages: feedProps.queuedMessages.filter((message) => message.creation === undefined),
    sequence,
    projectedMessages,
  });
  const feed = appendAcceptedThreadMessages(
    retainPendingCreationAttachments(
      baseFeed,
      pendingCreation.length > 0 ? pendingCreationMessage : null,
      feedProps.queuedMessages.some(
        (message) => message.messageId === pendingCreationMessage?.messageId,
      ),
    ),
    pendingAcknowledgments,
    pendingCreation.length > 0 ? pendingCreationMessage : null,
  );
  const status =
    captain === null
      ? null
      : captainStatus(
          {
            rows: timelineVisibleTurnItems,
            shown: shownTurnItems,
            sending: pendingAcknowledgments.length > 0 && captainWorking,
            working: captainWorking,
            counts,
            requests: captainRequests,
          },
          resolve,
        );
  const needsYou = status?.kind === "threads" && status.needsYou;
  const { onOpenAgents, statusLines = [] } = feedProps;
  // The line that stops its threads already stands for them, so the captain's words go there.
  const threadsLine =
    captain === null ? undefined : statusLines.find((line) => line.key === "background");
  const ownLines = statusLines.map((line) =>
    line !== threadsLine
      ? line
      : {
          ...line,
          ...(onOpenAgents ? { onOpen: onOpenAgents } : {}),
          ...(status?.kind === "threads"
            ? { label: status.label, accessibilityLabel: status.label, attention: needsYou }
            : {}),
        },
  );
  return (
    <McpServerIconsProvider environmentId={feedProps.environmentId}>
      <ThreadFeed
        {...feedProps}
        {...(captain === null
          ? {}
          : {
              // Its turns are hidden, so the line below stands in for the feed's own working row.
              activeWorkStartedAt: null,
              runlessWorkActive: false,
              onOpenAgents: undefined,
            })}
        statusLines={ownLines}
        {...(status === null || (status.kind === "threads" && threadsLine !== undefined)
          ? {}
          : {
              statusLines: [
                {
                  key: "captain",
                  icon:
                    status.kind === "unanswered"
                      ? ("exclamationmark.circle" as const)
                      : needsYou
                        ? ("questionmark.circle.fill" as const)
                        : ("circle.dashed" as const),
                  label: captainStatusText(status, resolve),
                  active: status.kind === "working",
                  attention: needsYou,
                  ...(feedProps.onOpenAgents ? { onOpen: feedProps.onOpenAgents } : {}),
                  ...(status.kind === "unanswered"
                    ? {
                        action: {
                          label: gt`Show its activity`,
                          accessibilityLabel: gt`Show captain activity`,
                          disabled: false,
                          onPress: () => setCaptainActivityShown(threadKey, true),
                        },
                      }
                    : {}),
                },
                ...ownLines,
              ],
            })}
        feed={feed}
        cutOffRun={cutOffRun(
          feedProps.historyControls?.hasMoreHistory ? timelineVisibleTurnItems[0]?.item : undefined,
          structure?.projection.runs ?? [],
        )}
      />
    </McpServerIconsProvider>
  );
}

// Anchors, follow state and pending scrolls belong to one thread, so the body
// remounts when the thread changes.
export function ThreadDetailScreen(props: ThreadDetailScreenProps) {
  const [statusRequests, setStatusRequests] = useState<
    Record<string, BackgroundWorkStopRequest | undefined>
  >({});
  return (
    <ThreadDetailBody
      key={scopedThreadKey(props.environmentId, props.selectedThread.id)}
      {...props}
      statusRequests={statusRequests}
      setStatusRequests={setStatusRequests}
    />
  );
}

function ThreadDetailBody(
  props: ThreadDetailScreenProps & {
    statusRequests: Record<string, BackgroundWorkStopRequest | undefined>;
    setStatusRequests: React.Dispatch<
      React.SetStateAction<Record<string, BackgroundWorkStopRequest | undefined>>
    >;
  },
) {
  const messages = useMessages();
  const formattingLocale = useFormattingLocale();
  const resolveMessage = useMessages();
  const gt = useGT();
  const selectedThreadDetailRef: ScopedThreadRef | null = props.draftMode
    ? null
    : { environmentId: props.environmentId, threadId: props.selectedThread.id };
  const usesNativeWorkspaceColumns = useNativeWorkspaceColumnsSupported();
  const deviceType = useDeviceType();
  const workspace = useWorkspaceTabs();
  const sidebarSearchActive =
    deviceType === "duo-unfolded" &&
    workspace?.state.tabs[workspace.state.selectedTab].searchMode === "active";
  // Keep the last input owner through keyboard dismissal, so closing sidebar
  // search cannot briefly lift the composer into the keyboard's closing frame.
  const [composerOwnsKeyboard, setComposerOwnsKeyboard] = useState(false);
  if (sidebarSearchActive && composerOwnsKeyboard) setComposerOwnsKeyboard(false);
  const navigation = useNavigation();
  const { layout } = useAdaptiveWorkspaceLayout();
  const selectDetail = useSelectWorkspaceDetail();
  const openLinkedThread = useOpenLinkedThread();
  const openInspector = useOpenThreadInspector();
  const { session: voiceInputSession } = useGlobalVoiceInput();
  const { reportedModelSelection, queuedCount } = useSelectedThreadComposerMetadata();
  const deviceSupportEnabled =
    !props.draftMode && props.serverConfig?.settings.enableDeviceSupport === true;
  const devicePreviewCount = useThreadDevicePreviewCount({
    environmentId: props.environmentId,
    threadId: props.selectedThread.id,
    enabled: deviceSupportEnabled,
  });
  const openDevicePreview = () => {
    Keyboard.dismiss();
    if (
      openInspector(
        { environmentId: props.environmentId, threadId: props.selectedThread.id },
        { type: "device", environmentId: props.environmentId, threadId: props.selectedThread.id },
      )
    )
      return;
    navigation.navigate("ThreadDevicePreview", {
      environmentId: props.environmentId,
      threadId: props.selectedThread.id,
    });
  };
  const serverBrowserEnabled = !props.draftMode && props.serverConfig != null;
  const browserTabCount = useThreadServerBrowserTabCount({
    environmentId: props.environmentId,
    threadId: props.selectedThread.id,
    enabled: serverBrowserEnabled,
  });
  const openBrowserPreview = (tabId?: string) => {
    Keyboard.dismiss();
    navigation.navigate("ThreadBrowserPreview", {
      environmentId: props.environmentId,
      threadId: props.selectedThread.id,
      ...(tabId === undefined ? {} : { tabId }),
    });
  };
  const insets = useSafeAreaInsets();
  const isKeyboardVisible = useKeyboardState((state) => state.isVisible);
  const liveKeyboardHeight = useKeyboardState((state) => state.height);
  // Android can swallow IME hide callbacks when backgrounded mid-hide, freezing the keyboard's
  // height and visibility open. An input that kept focus is exempt, since Android restores its
  // keyboard and no event would lift the quarantine; so Back then Home mid-hide still strands it.
  const [keyboardStateSuspect, setKeyboardStateSuspect] = useState(false);
  const ownedInputFocusedRef = useRef(false);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- subscribes to AppState on Android to mark keyboard state suspect when the app resumes
  useEffect(() => {
    if (Platform.OS !== "android") {
      return;
    }
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        setKeyboardStateSuspect(!ownedInputFocusedRef.current);
      }
    });
    return () => {
      subscription.remove();
    };
  }, []);
  const [observedKeyboardState, setObservedKeyboardState] = useState({
    isKeyboardVisible,
    liveKeyboardHeight,
  });
  if (
    observedKeyboardState.isKeyboardVisible !== isKeyboardVisible ||
    observedKeyboardState.liveKeyboardHeight !== liveKeyboardHeight
  ) {
    setObservedKeyboardState({
      isKeyboardVisible,
      liveKeyboardHeight,
    });
    setKeyboardStateSuspect(false);
  }
  const handleOwnedInputFocusChange = (focused: boolean) => {
    ownedInputFocusedRef.current = focused;
    if (focused) {
      if (deviceType === "duo-folded" || deviceType === "duo-unfolded")
        setComposerOwnsKeyboard(true);
      setKeyboardStateSuspect(false);
    }
  };
  const windowHeight = useWindowDimensions().height;
  const navigationHeaderHeight = useBarOverlap();
  const [screenMetrics, setScreenMetrics] = useState<NativeLayoutMetrics | null>(null);
  const columnMetrics = useNativeColumnLayoutMetrics();
  const windowMetrics = useNativeLayoutMetrics();
  const nativeMetrics = usesNativeWorkspaceColumns ? columnMetrics : screenMetrics;
  const controlInsets = deriveBottomControlInsets(nativeMetrics);
  const selectedThreadKey = scopedThreadKey(props.environmentId, props.selectedThread.id);
  const childThreadInputs = useChildThreadInputs({
    environmentId: props.environmentId,
    threadId: props.selectedThread.id,
  });
  const composerError = messages(
    useAtomValue(threadComposerErrorsAtom)[selectedThreadKey]?.message ?? null,
  );
  const toolCallVisibility = useAtomValue(toolCallVisibilityAtom);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const foldBackgroundUpdates =
    AsyncResult.isSuccess(preferences) && preferences.value.foldBackgroundUpdates === true;
  const openAtLastUserMessage = useAtomValue(openThreadsAtLastUserMessageAtom);
  const hasSubagents = useThreadHasSubagents(selectedThreadDetailRef);
  const forkThread = useForkThread();
  const activeAgentCount = useAtomValue(threadActiveAgentCountAtom(selectedThreadDetailRef));
  const workflowAgents = useAtomValue(
    selectedThreadDetailRef === null
      ? NO_WORKFLOW_AGENTS_ATOM
      : environmentThreadDetails.workflowAgentCountsAtom(selectedThreadDetailRef),
  );
  const defaultComposerEditorRef = useRef<ComposerEditorHandle>(null);
  const composerEditorRef = props.draftMode?.editorRef ?? defaultComposerEditorRef;
  const isProviderSubagent = isProviderNativeSubagentThread(props.selectedThread.source);
  const runningCaptain = useAtomValue(
    selectedThreadDetailRef === null
      ? NO_RUNNING_CAPTAIN_ATOM
      : runningCaptainAtom(selectedThreadDetailRef),
  );
  const isCaptain = props.selectedThread.captain != null;
  const captainRequestThreads = useAtomValue(
    isCaptain && selectedThreadDetailRef !== null
      ? captainRequestThreadsAtom(selectedThreadDetailRef)
      : NO_REQUEST_THREADS_ATOM,
  );
  const selectedCaptainCounts = captainCounts(props.selectedThread, captainRequestThreads);
  const nextPromptSuggestion = useNextPromptSuggestion({
    environmentId: props.environmentId,
    threadId: props.draftMode ? null : props.selectedThread.id,
    enabled: props.serverConfig?.settings.promptSuggestionsEnabled === true,
    latestRun: props.selectedThread.latestRun,
  });
  const suggestedPrompt =
    props.canOperateThread &&
    props.sendsAwaitingRun !== true &&
    props.activePendingApproval === null &&
    props.activePendingUserInput === null
      ? nextPromptSuggestion
      : null;
  const editingRunId = props.queuedRunEdit?.runId ?? null;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- focuses the composer editor on the next animation frame when a queued run edit starts
  useEffect(() => {
    if (editingRunId === null) return;
    const frame = requestAnimationFrame(() => composerEditorRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [composerEditorRef, editingRunId]);
  const listRef = useRef<LegendListRef>(null);
  const feedTouchStartRef = useRef<{ pageX: number; pageY: number; timestamp: number } | null>(
    null,
  );
  const feedLongPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Aborted when the screen hides or unmounts; a hidden Activity pane keeps its state but re-runs
  // effects when shown, so each show arms a fresh scope.
  const threadScope = useRef(new AbortController());
  const [composerExpanded, setComposerExpanded] = useState(false);
  const [composerMenu, setComposerMenu] = useState<"command" | "effort" | null>(null);
  const [anchorMessageId, setAnchorMessageId] = useState<MessageId | null>(null);
  const [sendingWithKeyboard, setSendingWithKeyboard] = useState(false);
  if (sendingWithKeyboard && !isKeyboardVisible) setSendingWithKeyboard(false);
  const [isAtEnd, setIsAtEnd] = useState(true);
  const [userScrolled, setUserScrolled] = useState(false);
  const handleIsAtEndChange = (isAtEnd: boolean) => {
    setIsAtEnd(isAtEnd);
    if (isAtEnd) setUserScrolled(false);
  };
  const liveComposerHeight = useSharedValue(0);
  const [composerHeight, setComposerHeight] = useState<number | null>(null);
  // The composer animates its height and reports a layout every frame. The feed follows those
  // frames on the UI thread through measureComposerOverlay; this is only an estimate, so committing
  // each frame would re-render the whole screen for the length of the animation.
  const composerHeightSettle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleComposerHeightChange = (height: number) => {
    liveComposerHeight.set(height);
    setComposerHeight((current) => current ?? height);
    if (composerHeightSettle.current !== null) clearTimeout(composerHeightSettle.current);
    composerHeightSettle.current = setTimeout(() => {
      composerHeightSettle.current = null;
      setComposerHeight(height);
    }, COMPOSER_HEIGHT_SETTLE_MS);
  };
  // Keep the bottom padding fixed while the keyboard animates. Changing it at
  // keyboardDidHide makes the composer land low, then jump back above the safe area.
  const bottomBarInset = useDuoBottomBarInset();
  const hasSidebarTabBar = useSidebarWorkspaceTabs() === "picker";
  // A pushed screen temporarily inherits the outgoing tab bar's safe area.
  // Use the window edge so hiding that bar cannot move the composer mid-push.
  const bottomSafeArea =
    Platform.OS === "ios" ? (windowMetrics?.safeArea.bottom ?? insets.bottom) : insets.bottom;
  // The pill already adds its own gutter; iPad and Duo align its edge with the native bar.
  const alignedBottomInset =
    bottomBarInset ??
    (Platform.OS === "ios" && Platform.isPad
      ? Math.max(bottomSafeArea, 12) - (layout.usesSplitView ? 5 : 0)
      : undefined);
  // The Duo's floating sidebar pill ends three points below the composer's usual gutter.
  const composerBottomInset = Math.max(
    0,
    (alignedBottomInset !== undefined
      ? alignedBottomInset - THREAD_COMPOSER_BOTTOM_GUTTER
      : Math.max(bottomSafeArea, 12)) - (hasSidebarTabBar ? 3 : 0),
  );
  const composerKeyboardOffset = composerBottomInset;
  const contentPresentationKind = props.contentPresentation.kind;
  const clientCreation =
    props.creationState?.kind === "held" ||
    (props.creationState?.kind === "preparing" && !props.creationState.serverOwned)
      ? props.creationState
      : null;
  const preparingWorktreeInFeed =
    props.creationState?.kind === "preparing" &&
    props.creationState.preparingWorktree &&
    !props.worktreeSetup &&
    props.connectionStateLabel === "connected";
  const interruptThreadTurn = useAtomCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });
  const unsnoozeThread = useAtomCommand(threadEnvironment.unsnooze, { reportFailure: false });
  const reopenThread = useAtomCommand(threadEnvironment.reopen, { reportFailure: false });
  const canTriageThread = !useEnvironmentScopeDenied(
    props.environmentId,
    AuthOrchestrationOperateScope,
  );
  const visitThread = useAtomCommand(threadEnvironment.visit, { reportFailure: false });
  const latestRun = props.selectedThread.latestRun;
  const settledRun = props.selectedThread.pendingBackgroundTasks.length === 0 ? latestRun : null;
  useFocusEffect(useCallback(() => reviewPrompt.threadShown(settledRun), [settledRun]));
  const anyRunStop = useAtomValue(
    selectedThreadDetailRef === null
      ? NO_RUN_STOP_ATOM
      : environmentThreadDetails.runStopAtom(selectedThreadDetailRef),
  );
  // A background Stop matters only while that work is still pending.
  const runStop =
    anyRunStop?.background && props.selectedThread.pendingBackgroundTasks.length === 0
      ? null
      : anyRunStop;
  const forceStopThread = useAtomCommand(orchestrationEnvironment.forceStopThread, {
    reportFailure: false,
  });
  const canForceStop =
    useAtomValue(orchestrationEnvironment.forceStopThread.permissionAtom(props.environmentId)) &&
    props.serverConfig?.environment.capabilities.threadForceStop === true;
  const [forceStoppingKey, setForceStoppingKey] = useState<string | null>(null);
  // The run that ignored Stop, so a confirmation left open cannot hit a newer run.
  const forceStop = async (runId: RunId | undefined) => {
    const threadKey = selectedThreadKey;
    setForceStoppingKey(threadKey);
    const result = await forceStopThread({
      environmentId: props.environmentId,
      input:
        runId === undefined
          ? { threadId: props.selectedThread.id }
          : { threadId: props.selectedThread.id, runId },
    });
    setForceStoppingKey((current) => (current === threadKey ? null : current));
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) Dialog.alert(gt`Could not force stop the agent`);
      return;
    }
    const others = result.value.sharedWithThreadIds.length;
    if (result.value.outcome === "releasing") {
      Dialog.alert(gt`Turn stopped; the agent is still shutting down`);
    }
    if (result.value.outcome === "shared") {
      Dialog.alert(
        gt`Turn stopped; the agent process kept running`,
        gt`${plural(
          { count: others },
          {
            "=0": "It is shared with other working threads. Stop those to free it.",
            one: part`It is shared with ${{ count: others }} working thread. Stop that thread to free it.`,
            other: part`It is shared with ${{ count: others }} working threads. Stop those to free it.`,
          },
        )}`,
      );
    }
  };
  const statusRequest = props.statusRequests[selectedThreadKey] ?? null;
  const statusPending = isBackgroundWorkStopPending(
    statusRequest,
    selectedThreadKey,
    props.selectedThread.pendingBackgroundTasks,
    useDeadlinePassed(statusRequest?.retryAt ?? null),
  );
  const [lifecycleNow, setLifecycleNow] = useState(() => new Date().toISOString());
  useFocusEffect(
    useCallback(() => {
      setLifecycleNow(new Date().toISOString());
      const timer = setInterval(() => setLifecycleNow(new Date().toISOString()), 60_000);
      return () => clearInterval(timer);
    }, []),
  );
  const snoozed = effectiveSnoozed(props.selectedThread, { now: lifecycleNow });
  const snoozedUntil = props.selectedThread.snoozedUntil ?? null;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- arms a timer that refreshes the lifecycle clock when the thread's snooze expires
  useEffect(() => {
    if (!snoozed || snoozedUntil === null) return;
    const timer = setTimeout(
      () => setLifecycleNow(new Date().toISOString()),
      Math.min(Math.max(0, Date.parse(snoozedUntil) - Date.now()) + 50, 2_147_483_647),
    );
    return () => clearTimeout(timer);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Re-arm if timer clamping fires before the wake time.
  }, [snoozed, snoozedUntil, lifecycleNow]);
  // The usage-limit recovery card shows this snooze and its Wake now.
  const lifecycleSnoozed =
    snoozed && !threadLimitRecoveryOwnsSnooze(props.selectedThread, Date.parse(lifecycleNow));
  const done = props.selectedThread.doneOverride === "done";
  const wokeAt = threadWokeAt(props.selectedThread, { now: lifecycleNow });
  const woke = isThreadWokeUnseen({
    wokeAt,
    done,
    lastVisitedAt: props.selectedThread.lastVisitedAt,
    latestRunCompletedAt: props.selectedThread.latestRun?.completedAt ?? null,
  });
  const runStatusAction = async (action: "stop" | "wake" | "reopen" | "dismiss") => {
    const permitted =
      action === "wake" || action === "reopen" ? canTriageThread : props.canOperateThread;
    if (statusPending || !permitted) return;
    const request: BackgroundWorkStopRequest = {
      threadKey: selectedThreadKey,
      taskIds:
        action === "stop"
          ? props.selectedThread.pendingBackgroundTasks.map((task) => task.taskId)
          : [],
      retryAt: null,
    };
    props.setStatusRequests((current) => ({ ...current, [request.threadKey]: request }));
    const target = {
      environmentId: props.environmentId,
      input: { threadId: props.selectedThread.id },
    };
    const result =
      action === "stop"
        ? await interruptThreadTurn(target)
        : action === "wake"
          ? await unsnoozeThread({ ...target, input: { ...target.input, reason: "user" } })
          : action === "reopen"
            ? await reopenThread({ ...target, input: { ...target.input, reason: "user" } })
            : await visitThread({
                ...target,
                input: { ...target.input, visitedAt: wokeAt ?? lifecycleNow },
              });
    props.setStatusRequests((current) =>
      current[request.threadKey] !== request
        ? current
        : {
            ...current,
            [request.threadKey]:
              action === "stop" && result._tag !== "Failure"
                ? { ...request, retryAt: Date.now() + BACKGROUND_WORK_STOP_RETRY_AFTER_MS }
                : undefined,
          },
    );
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(
        gt`Could not update thread`,
        errorDisplayMessage(error, messages) ?? gt`Try again.`,
      );
    }
  };
  const showConnectionStatus = useConnectionStatusVisibility(
    selectedThreadKey,
    props.connectionStateLabel !== "connected",
    props.connectionStateLabel === "error" ||
      props.connectionStateLabel === "unsupported" ||
      props.connectionStateLabel === "available",
  );
  const [goalCommandPending, setGoalCommandPending] = useState(false);
  const [goalSheetThreadKey, setGoalSheetThreadKey] = useState<string | null>(null);
  const runGoalCommand = async (command: string) => {
    if (goalCommandPending || !props.canOperateThread) return;
    setGoalCommandPending(true);
    // No `finally`: React Compiler cannot lower it.
    try {
      await props.onSendCommand(command);
    } catch (error) {
      Dialog.alert(
        gt`Could not update goal`,
        error instanceof Error ? error.message : gt`Try again.`,
      );
    }
    setGoalCommandPending(false);
  };
  const tasks = props.selectedThread.pendingBackgroundTasks;
  const { userAction, background } = splitPendingBackgroundWork(
    tasks,
    messages,
    props.selectedThread.pullRequests,
  );
  const extensionStatus = props.extensionStatuses?.length
    ? {
        label: `Pi · ${props.extensionStatuses.map((status) => status.text).join(" · ")}`,
        onPress: () =>
          Dialog.alert("Pi", props.extensionStatuses?.map((status) => status.text).join("\n\n")),
      }
    : null;
  // One Stop interrupts the whole run, so only one line offers it.
  const workLine = (
    key: "user-action" | "background",
    work: typeof background,
    showStop: boolean,
  ): ThreadStatusLineModel | null => {
    if (work === null || contentPresentationKind !== "ready") return null;
    return {
      key,
      icon:
        key === "user-action"
          ? "user.exclamation"
          : work.items.every((item) => item.pullRequest)
            ? PullRequestGlyph.pullRequest
            : work.items.some((item) => item.kind === "subagent")
              ? "circle.dashed"
              : "terminal",
      label: work.title,
      accessibilityLabel:
        key === "user-action" || work.items.length === 1
          ? work.title
          : `${work.title}: ${work.items.map((item) => item.label).join(", ")}`,
      onOpen: () => {
        Keyboard.dismiss();
        navigation.navigate("ThreadBackgroundWork", {
          environmentId: props.environmentId,
          threadId: props.selectedThread.id,
        });
      },
      action: showStop
        ? {
            label: statusPending ? gt`Stopping...` : gt({ context: "verb, button" })`Stop`,
            accessibilityLabel: gt`Stop background work`,
            disabled: !props.canOperateThread || statusPending,
            onPress: () => void runStatusAction("stop"),
          }
        : undefined,
    };
  };
  const backgroundLine = workLine("background", background, true);
  const userActionLine = workLine("user-action", userAction, backgroundLine === null);
  const lifecycleLine = ((): ThreadStatusLineModel | null => {
    if (contentPresentationKind !== "ready" || !(lifecycleSnoozed || done || woke)) return null;
    const actionLabel = lifecycleSnoozed
      ? gt`Wake now`
      : done
        ? gt({ context: "verb, thread action" })`Reopen`
        : gt`Dismiss`;
    return {
      key: "lifecycle",
      icon: done && !lifecycleSnoozed ? "checkmark.circle" : "alarm",
      label: lifecycleSnoozed
        ? (snoozeRemainingLabel(snoozedUntil, { now: lifecycleNow }, messages) ??
          gt({ context: "thread state" })`Snoozed`)
        : done
          ? gt({ context: "thread state" })`Done`
          : gt`Woke from snooze`,
      action: {
        label: statusPending
          ? lifecycleSnoozed
            ? gt`Waking...`
            : done
              ? gt`Reopening...`
              : gt`Dismissing...`
          : actionLabel,
        accessibilityLabel: actionLabel,
        disabled:
          !(lifecycleSnoozed || done ? canTriageThread : props.canOperateThread) || statusPending,
        onPress: () =>
          void runStatusAction(lifecycleSnoozed ? "wake" : done ? "reopen" : "dismiss"),
      },
    };
  })();
  const statusLines = [userActionLine, backgroundLine, lifecycleLine].filter(
    (line) => line !== null,
  );
  const goalPresentation =
    props.selectedThread.goal !== null
      ? presentProviderGoal(
          props.selectedThread.goal,
          props.activeThreadBusy,
          messages,
          formattingLocale,
        )
      : null;
  const goalControls =
    props.selectedThread.goal !== null
      ? providerGoalControls({
          goal: props.selectedThread.goal,
          driver: props.serverConfig?.providers.find(
            (provider) => provider.instanceId === props.selectedThread.modelSelection.instanceId,
          )?.driver,
          busy: props.activeThreadBusy,
        })
      : null;
  const goalActionsDisabled = !props.canOperateThread || goalCommandPending;
  const canClearGoal = goalControls?.canClear ?? false;
  const canResumeGoal = goalControls?.canResume ?? false;
  if (
    goalSheetThreadKey !== null &&
    (goalPresentation === null || goalSheetThreadKey !== selectedThreadKey)
  ) {
    setGoalSheetThreadKey(null);
  }
  const goalSheetOpen = goalSheetThreadKey === selectedThreadKey && goalPresentation !== null;
  const deriveFloatingStatus = (ready: boolean): FloatingWorkingStatus | null => {
    const connectionStatus = connectionFloatingStatus(
      {
        connectionError: props.connectionError,
        connectionState: props.connectionStateLabel,
        environmentLabel: props.environmentLabel,
        onReconnect: props.onReconnectEnvironment,
      },
      messages,
    );
    if (connectionStatus !== null && showConnectionStatus && !props.draftMode) {
      return connectionStatus;
    }
    // Before the request check: an agent stuck on an approval may also ignore Stop.
    if (runStop !== null && ready) {
      const unresponsive = runStop.state === "unresponsive";
      return {
        kind: "stop",
        unresponsive,
        label: unresponsive ? gt`Not responding to Stop` : gt`Stopping…`,
        action:
          unresponsive && canForceStop
            ? {
                label:
                  forceStoppingKey === selectedThreadKey ? gt`Force stopping...` : gt`Force stop`,
                accessibilityLabel: gt`Force stop the agent`,
                disabled: forceStoppingKey === selectedThreadKey,
                onPress: () =>
                  Dialog.confirm({
                    title: gt`Force stop the agent?`,
                    message: gt`It has not answered Stop. Force stop ends the turn and kills the agent's processes, unless other working threads share them.`,
                    confirmText: gt`Force stop`,
                    destructive: true,
                    onConfirm: () => void forceStop(runStop.runId),
                  }),
              }
            : null,
      };
    }
    if (props.activePendingApproval !== null || props.activePendingUserInput !== null) {
      return null;
    }
    if (props.creationState?.kind === "preparing") {
      if (
        props.worktreeSetup ||
        preparingWorktreeInFeed ||
        props.queuedMessages.some((message) => message.creation !== undefined)
      )
        return null;
      return {
        kind: "preparing",
        label: pendingThreadCreationLabel(
          {
            connected: props.connectionStateLabel === "connected",
            preparingWorktree: props.creationState.preparingWorktree,
          },
          resolveMessage,
        ),
      };
    }
    if (props.creationState?.kind === "failed") {
      return null;
    }
    if (!ready) return null;
    const childInput = childThreadInputs[0];
    // A captain's card above the composer already shows what its threads ask.
    if (childInput && !isCaptain) {
      return {
        kind: "child-input",
        label: childThreadInputsTitle(childThreadInputs, messages),
        accessibilityLabel: childInput.hasPendingApprovals
          ? gt`Open approval from ${{ title: childInput.title }}`
          : gt`Open question from ${{ title: childInput.title }}`,
        onPress: () => {
          Keyboard.dismiss();
          openLinkedThread({ environmentId: props.environmentId, threadId: childInput.id });
        },
      };
    }
    if (goalPresentation !== null) {
      const goalAction = (
        label: string,
        accessibilityLabel: string,
        command: string,
      ): FloatingStatusAction => ({
        label,
        accessibilityLabel,
        disabled: goalActionsDisabled,
        onPress: () => void runGoalCommand(command),
      });
      const goalActions = [
        ...(canResumeGoal ? [goalAction(gt`Resume`, gt`Resume goal`, "/goal resume")] : []),
        ...(canClearGoal ? [goalAction(gt`Clear`, gt`Clear goal`, "/goal clear")] : []),
      ];
      return {
        kind: "goal",
        label: goalPresentation.title,
        usage: goalPresentation.usage,
        objective: goalPresentation.objective,
        accessibilityLabel:
          goalPresentation.usage === null
            ? `${goalPresentation.title}: ${goalPresentation.objective}`
            : `${goalPresentation.title}, ${goalPresentation.usage}: ${goalPresentation.objective}`,
        onPress: () => {
          Keyboard.dismiss();
          setGoalSheetThreadKey(selectedThreadKey);
        },
        actions: goalActions,
      };
    }
    if (extensionStatus !== null) {
      return { kind: "extension", ...extensionStatus };
    }
    return null;
  };
  const floatingStatus = deriveFloatingStatus(contentPresentationKind === "ready");
  const showWorkingControl = floatingStatus !== null;
  // The pill appears once messages load. Reserving its room while they load lets the feed lay
  // out once; room that appears mid-load moves the end the feed is settling toward. A pending
  // request hides the pill once loaded, so a shell that reports one reserves nothing.
  const reservesStatusRoom =
    contentPresentationKind === "loading" &&
    !props.selectedThread.hasPendingApprovals &&
    !props.selectedThread.hasPendingUserInput &&
    deriveFloatingStatus(true) !== null;
  const showFloatingStatus =
    showWorkingControl ||
    reservesStatusRoom ||
    queuedCount > 0 ||
    devicePreviewCount > 0 ||
    browserTabCount > 0;
  const selectedThreadFeed = props.selectedThreadFeed;
  const rowsRef = selectedThreadFeed === undefined ? selectedThreadDetailRef : null;
  // Read only for a jump, so a plain open does not render again when its sync answers.
  const catchingUp = useAtomValue(
    !props.messageJump || selectedThreadDetailRef === null
      ? NOT_CATCHING_UP_ATOM
      : environmentThreadDetails.catchingUpAtom(selectedThreadDetailRef),
  );
  const rowsHaveUserMessage = useQuietVisibleTurnItemsValue(rowsRef, selectHasUserMessage);
  const hasUserMessage =
    selectedThreadFeed === undefined
      ? props.pendingCreationMessage != null || rowsHaveUserMessage
      : selectedThreadFeed.some(
          (entry) => entry.type === "message" && entry.message.role === "user",
        );
  // A queued-run edit, question or approval owns the composer, and its send carries no fresh session.
  const composerTakesCommands =
    props.canOperateThread &&
    props.queuedRunEdit === null &&
    props.activePendingApproval === null &&
    props.activePendingUserInput === null;
  const captainsEnabled = props.serverConfig?.settings.captainsEnabled === true;
  const captainDraftKey =
    props.draftMode && captainsEnabled ? (props.composerDraftKey ?? null) : null;
  const startsAsCaptain = useComposerDraftSettings(captainDraftKey).captain === true;
  const becomeCaptain =
    captainDraftKey !== null
      ? startsAsCaptain
        ? undefined
        : () => updateComposerDraftSettings(captainDraftKey, { captain: true })
      : composerTakesCommands &&
          !props.draftMode &&
          props.creationState === null &&
          captainMenuState(props.selectedThread, captainsEnabled) === false
        ? () => void setThreadCaptain(props.selectedThread, true, messages)
        : undefined;
  const freshSessionAvailable =
    !props.draftMode &&
    composerTakesCommands &&
    props.selectedThread.latestRun != null &&
    props.serverConfig?.environment.capabilities.freshContext === true;
  const forkTarget = useAtomValue(
    environmentThreadDetails.latestForkTargetAtom(
      composerTakesCommands ? selectedThreadDetailRef : null,
    ),
  );
  const forkCommandRef = forkTarget ? selectedThreadDetailRef : null;
  const forkDraftKey = props.composerDraftKey ?? selectedThreadKey;
  const canStillFork = useStableCallback(
    (draftKey: string) =>
      composerTakesCommands && selectedThreadDetailRef !== null && forkDraftKey === draftKey,
  );
  const rowsHaveCompactableMessage = useQuietVisibleTurnItemsValue(
    rowsRef,
    selectHasCompactableMessage,
  );
  const hasCompactableConversation =
    (selectedThreadFeed !== undefined
      ? selectedThreadFeed.some(
          (entry) =>
            entry.type === "message" &&
            entry.message.role === "user" &&
            ((entry.message.attachments?.length ?? 0) > 0 ||
              entry.message.text.trim().toLowerCase() !== "/compact"),
        )
      : rowsHaveCompactableMessage) ||
    (props.historyControls?.hasMoreHistory === true &&
      props.selectedThread.latestUserMessageAt !== null);
  const composerChrome = composerExpanded
    ? COMPOSER_EXPANDED_CHROME
    : COMPOSER_COLLAPSED_CHROME +
      (!isProviderSubagent && ((Platform.OS === "ios" && Platform.isPad) || hasSidebarTabBar)
        ? 14
        : 0);
  const composerOverlapHeight = composerHeight ?? composerChrome + composerBottomInset;
  // The last collapse toggle; it only applies to the request it was made on.
  const [userInputToggle, setUserInputToggle] = useState<{
    readonly requestId: RuntimeRequestId;
    readonly collapsed: boolean;
  } | null>(null);
  const activeUserInputRequestId = props.activePendingUserInput?.requestId ?? null;
  const questionInFlow = Platform.OS === "android" && activeUserInputRequestId !== null;
  const composerSlotHidden =
    activeUserInputRequestId !== null ||
    props.creationState?.kind === "failed" ||
    threadHandoffClosesComposer(props.selectedThread.handoff);
  const pendingMessageEditBlocked =
    composerSlotHidden ||
    queuedRunEditBlockedReason(
      { openQuestionCount: activeUserInputRequestId === null ? 0 : 1 },
      messages,
    ) !== null;
  const [usageLimitsPanel, setUsageLimitsPanel] = useState<{
    readonly key: string;
    readonly threadKey: string;
    readonly now: number;
  } | null>(null);
  // A pending approval or question is part of the key: once it is answered,
  // from this client or any other, the agent resumes and spends quota.
  const usageLimitsKey = [
    selectedThreadKey,
    props.selectedThread.modelSelection.instanceId,
    props.selectedThread.modelSelection.model,
    props.selectedThread.latestRun?.runId ?? "",
    props.activePendingApproval?.requestId ?? props.activePendingUserInput?.requestId ?? "",
  ].join(":");
  if (usageLimitsPanel !== null && usageLimitsPanel.key !== usageLimitsKey) {
    setUsageLimitsPanel(null);
  }
  const usageLimitsReport =
    usageLimitsPanel !== null && usageLimitsPanel.key === usageLimitsKey
      ? collectProviderUsageLimits(
          props.selectedThread.modelSelection.instanceId,
          props.serverConfig?.providers ?? [],
          props.serverConfig?.usageLimitSources ?? [],
          usageLimitsPanel.now,
          props.selectedThread.modelSelection.model,
        )
      : null;
  const showUsageLimits = (report: UsageLimitsReport | null) =>
    setUsageLimitsPanel(
      report === null
        ? null
        : {
            key: usageLimitsKey,
            threadKey: selectedThreadKey,
            now: Date.parse(report.createdAt),
          },
    );
  const dismissUsageLimits = () => setUsageLimitsPanel(null);
  // A send may resolve after navigating away, so only the originating
  // thread's panel is cleared; a panel opened elsewhere in the meantime stays.
  const clearUsageLimitsFor = (threadKey: string) =>
    setUsageLimitsPanel((current) =>
      current !== null && current.threadKey === threadKey ? null : current,
    );
  const userInputToggled =
    userInputToggle !== null && userInputToggle.requestId === activeUserInputRequestId;
  const userInputCollapsed = userInputToggled && userInputToggle.collapsed;
  // A height React sets from keyboard state lags the sticky translation by a Yoga pass and
  // flashes over the nav header on the way up, so the usage panel reserves the keyboard instead.
  const [lastKnownKeyboardHeight, setLastKnownKeyboardHeight] = useState(0);
  if (liveKeyboardHeight > 0 && liveKeyboardHeight !== lastKnownKeyboardHeight) {
    setLastKnownKeyboardHeight(liveKeyboardHeight);
  }
  const reservedKeyboardHeight =
    lastKnownKeyboardHeight > 0 ? lastKnownKeyboardHeight : ESTIMATED_KEYBOARD_HEIGHT;
  // Waiting for a visibility render misses the first keyboard frames.
  const keyboardStickyEnabled =
    Platform.OS === "ios"
      ? deviceType !== "duo-unfolded" || (composerOwnsKeyboard && !sidebarSearchActive)
      : !keyboardStateSuspect;
  const estimatedOverlayHeight = composerOverlapHeight;
  const contentInsetEndAdjustment = useSharedValue(estimatedOverlayHeight);
  const composerOverlayRef = useAnimatedRef<Animated.View>();
  // Android lays the screen out below its opaque header and reports a zero
  // header height, so the window height overstates the room by the header.
  const [screenHeight, setScreenHeight] = useState<number | null>(null);
  const [screenWidth, setScreenWidth] = useState<number | null>(null);
  const handleScreenLayout = (event: LayoutChangeEvent) => {
    setScreenHeight(event.nativeEvent.layout.height);
    const width = Math.round(event.nativeEvent.layout.width);
    setScreenWidth((current) =>
      current !== null && Math.abs(current - width) <= 1 ? current : width,
    );
  };
  const screenAreaHeight = screenHeight ?? windowHeight;
  const { height: keyboardTranslation, progress: keyboardProgress } =
    useReanimatedKeyboardAnimation();
  const [settingsKeyboard, setSettingsKeyboard] = useState<{ height: number; lift: number } | null>(
    null,
  );
  const handleSettingsKeyboardHold = (held: boolean) => {
    if (!held) {
      setSettingsKeyboard(null);
      return;
    }
    const height = -keyboardTranslation.get();
    setSettingsKeyboard({
      height,
      lift: keyboardStickyEnabled ? height - keyboardProgress.get() * composerKeyboardOffset : 0,
    });
  };
  const draftKeyboardHeight = settingsKeyboard?.height ?? liveKeyboardHeight;
  const draftViewportHeight = screenAreaHeight - navigationHeaderHeight - draftKeyboardHeight;
  const composerLift =
    settingsKeyboard?.lift ??
    (keyboardStickyEnabled && isKeyboardVisible ? liveKeyboardHeight - composerKeyboardOffset : 0);
  const commandMenuViewportHeight =
    screenAreaHeight -
    navigationHeaderHeight -
    COMMAND_MENU_HEADER_GAP -
    controlInsets.bottom -
    composerLift;
  const commandMenuRoom =
    commandMenuViewportHeight - composerBottomInset - COMPOSER_EXPANDED_CHROME;
  const [draftControlsHeight, setDraftControlsHeight] = useState(0);
  const draftRoom = props.draftMode ? commandMenuRoom - draftControlsHeight : null;
  const commandMenuMaxHeight = useDerivedValue(() => {
    const keyboardOffset = settingsKeyboard
      ? -settingsKeyboard.lift
      : keyboardStickyEnabled
        ? keyboardTranslation.value + keyboardProgress.value * composerKeyboardOffset
        : 0;
    return Math.max(
      0,
      screenAreaHeight +
        keyboardOffset -
        navigationHeaderHeight -
        COMMAND_MENU_HEADER_GAP -
        controlInsets.bottom -
        Math.max(liveComposerHeight.value, composerChrome + composerBottomInset),
    );
  });
  // The question card reads the keyboard frame on the UI thread, in the same frame the sticky
  // view translates, so it gets the full height while the keyboard is closed and never crosses
  // the header while the keyboard moves.
  const measureComposerOverlay = () => {
    "worklet";
    const overlay = measure(composerOverlayRef);
    if (overlay !== null) contentInsetEndAdjustment.set(overlay.height);
  };
  useAnimatedReaction(
    () => keyboardTranslation.get(),
    (height, previous) => {
      if (!questionInFlow && previous !== null && height !== previous) measureComposerOverlay();
    },
    [questionInFlow],
  );
  // An in-flow question shares the room above it with the floating control.
  const inFlowControlReserve =
    questionInFlow && showFloatingStatus ? FLOATING_WORKING_CONTROL_COVERAGE : 0;
  const pendingUserInputMaxHeight = useDerivedValue(() =>
    derivePendingUserInputMaxHeight({
      windowHeight: screenAreaHeight,
      keyboardHeight:
        settingsKeyboard?.height ?? (keyboardStickyEnabled ? -keyboardTranslation.value : 0),
      navigationHeaderHeight,
      composerOverlapHeight: composerBottomInset + inFlowControlReserve,
      // Reserved even while no control shows: resizing when scroll-to-end appears could loop.
      growthReserve:
        activeUserInputRequestId !== null
          ? FLOATING_WORKING_CONTROL_COVERAGE - inFlowControlReserve + controlInsets.bottom
          : null,
    }),
  );
  // A question pads itself clear of the bottom inset, below the card's own height limit.
  const questionBottomInset = activeUserInputRequestId !== null ? composerBottomInset : 0;
  const composerPanelsHeightStyle = useAnimatedStyle(() => ({
    maxHeight: pendingUserInputMaxHeight.value + questionBottomInset,
    flexGrow: 0,
  }));
  // Questions overlay the composer on iOS; an approval sits above it, so it gives up its height.
  const approvalHeightStyle = useAnimatedStyle(() => ({
    maxHeight: derivePendingUserInputMaxHeight({
      windowHeight: screenAreaHeight,
      keyboardHeight:
        settingsKeyboard?.height ?? (keyboardStickyEnabled ? -keyboardTranslation.value : 0),
      navigationHeaderHeight,
      composerOverlapHeight,
      growthReserve: null,
    }),
    flexGrow: 0,
  }));
  // The usage panel stacks with the composer and any approval card, so it gets
  // whatever room they leave below the header. Measured only while it is open
  // so typing in the composer does not re-render the screen.
  const usageLimitsOpen = usageLimitsReport !== null && activeUserInputRequestId === null;
  const showScrollToEndButton = !props.draftMode && contentPresentationKind === "ready" && !isAtEnd;
  const screenReaderEnabled = useScreenReaderEnabled();
  const reading =
    userScrolled &&
    !screenReaderEnabled &&
    showScrollToEndButton &&
    !composerExpanded &&
    composerMenu === null &&
    !isKeyboardVisible &&
    !composerSlotHidden &&
    props.activePendingApproval === null &&
    (isCaptain
      ? !selectedCaptainCounts.asks && selectedCaptainCounts.needsYou === 0
      : childThreadInputs.length === 0) &&
    props.queuedRunEdit === null &&
    composerError === null &&
    !usageLimitsOpen &&
    props.creationState == null &&
    runStop?.state !== "unresponsive";
  const readingProgress = useDerivedValue<number>(
    () => withTiming(reading ? 1 : 0, READING_TIMING),
    [reading],
  );
  const composerPanelsHeight = useSharedValue(0);
  const suggestionHeight = useSharedValue(0);
  const readingFadeStyle = useAnimatedStyle(() => ({ opacity: 1 - readingProgress.value }));
  const composerBackdropStyle = useAnimatedStyle(() => ({
    top: readingProgress.value * suggestionHeight.value,
  }));
  const readingAccess = {
    pointerEvents: reading ? "none" : "auto",
    accessibilityElementsHidden: reading,
    importantForAccessibility: reading ? "no-hide-descendants" : "auto",
  } as const;
  const [usageLimitsLayout, setUsageLimitsLayout] = useState({ overlay: 0, panel: 0 });
  const handleComposerOverlayLayout = (event: LayoutChangeEvent) => {
    if (!questionInFlow) scheduleOnUI(measureComposerOverlay);
    if (!usageLimitsOpen) return;
    const overlay = event.nativeEvent.layout.height;
    setUsageLimitsLayout((current) =>
      current.overlay === overlay ? current : { ...current, overlay },
    );
  };
  const handleUsageLimitsLayout = (event: LayoutChangeEvent) => {
    const panel = event.nativeEvent.layout.height;
    setUsageLimitsLayout((current) => (current.panel === panel ? current : { ...current, panel }));
  };
  const overlayBesideUsageLimits =
    usageLimitsLayout.overlay > 0
      ? usageLimitsLayout.overlay - usageLimitsLayout.panel
      : composerOverlapHeight;
  // The floor keeps the close row on screen when the stack below leaves no room at all.
  const usageLimitsMaxHeight = Math.max(
    USAGE_LIMITS_PANEL_MIN_HEIGHT,
    Math.min(
      Math.round(screenAreaHeight * 0.4),
      screenAreaHeight -
        navigationHeaderHeight -
        reservedKeyboardHeight -
        overlayBesideUsageLimits -
        USAGE_LIMITS_PANEL_GAP * 2,
    ),
  );
  // A toggle animates the card; a new request starts expanded at once.
  const userInputMotion = !userInputToggled
    ? "fresh"
    : userInputCollapsed
      ? "collapsed"
      : "expanded";
  const userInputCardProgress = useDerivedValue<number>(
    () =>
      userInputMotion === "fresh"
        ? 1
        : withTiming(userInputMotion === "collapsed" ? 0 : 1, USER_INPUT_TOGGLE_TIMING),
    [userInputMotion],
  );
  // Collapsing the inset is instant: the sinking card still covers the strip
  // being revealed, and animating the inset downward drifted the short-content
  // end anchor.
  const userInputInsetProgress = useDerivedValue<number>(() => {
    if (userInputMotion === "collapsed") return 0;
    return userInputMotion === "fresh" ? 1 : withTiming(1, USER_INPUT_TOGGLE_TIMING);
  }, [userInputMotion]);
  const userInputCardCoverage = useSharedValue(0);
  // The control already sits above every panel row, so it lifts only by how far the iOS card rises past the top of the panels.
  const userInputPanelsTop = useSharedValue(0);
  const userInputCardTop = useSharedValue(0);
  const composerPopoverHeight = useSharedValue(0);
  const { freeze, scrollMessageToEnd } = useKeyboardScrollToEnd({ listRef });
  // LegendList keys scroll-to-end coordination by the identity of its freeze value.
  const pickerFreeze = useSharedValue(true);
  const reduceMotion = useReducedMotion();
  const floatingCoverageTarget = showFloatingStatus ? FLOATING_WORKING_CONTROL_COVERAGE : 0;
  const floatingControlCoverage = useSharedValue(floatingCoverageTarget);
  useAnimatedReaction(
    () => floatingCoverageTarget,
    (target, previous) => {
      // The first run applies its target without animating; animating would move the feed's end.
      // The target can change after the first render but before this first run.
      if (previous === null) {
        floatingControlCoverage.set(target);
        return;
      }
      floatingControlCoverage.set(
        withTiming(target, { duration: 180, reduceMotion: ReduceMotion.System }),
      );
    },
    [floatingCoverageTarget],
  );
  const userInputCoverageApplies = Platform.OS === "ios" && activeUserInputRequestId !== null;
  const questionStatusSpace = useAnimatedStyle(() => ({ height: floatingControlCoverage.value }));
  const contentBottomInset = questionInFlow
    ? 0
    : estimatedOverlayHeight + Math.max(FEED_END_GAP, floatingCoverageTarget);
  const combinedContentInsetEndAdjustment = useSharedValue(contentBottomInset);
  useAnimatedReaction(
    () =>
      questionInFlow
        ? 0
        : contentInsetEndAdjustment.value +
          // The feed's last row keeps a gap above the composer; the status row grows from it.
          Math.max(FEED_END_GAP, floatingControlCoverage.value) +
          (userInputCoverageApplies
            ? userInputInsetProgress.value * userInputCardCoverage.value
            : 0),
    (value) => {
      combinedContentInsetEndAdjustment.set(value);
    },
    [questionInFlow, userInputCoverageApplies],
  );
  const composerPopoverLift = useDerivedValue(() =>
    withTiming(
      !composerSlotHidden && composerPopoverHeight.value > 0 ? composerPopoverHeight.value + 8 : 0,
      { duration: 180, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.System },
    ),
  );
  const floatingControlLift = useDerivedValue(
    () =>
      Math.max(
        userInputCoverageApplies
          ? userInputCardProgress.value * userInputCardCoverage.value -
              userInputPanelsTop.value -
              userInputCardTop.value
          : 0,
        composerPopoverLift.value,
      ) -
      readingProgress.value * (composerPanelsHeight.value + suggestionHeight.value),
    [userInputCoverageApplies],
  );
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- arms a fresh thread scope when shown, then aborts it and clears its timers when the screen hides or unmounts
  useEffect(() => {
    if (threadScope.current.signal.aborted) threadScope.current = new AbortController();
    const scope = threadScope.current;
    return () => {
      scope.abort();
      if (composerHeightSettle.current !== null) clearTimeout(composerHeightSettle.current);
    };
  }, []);
  const handleToggleUserInputCollapsed = () => {
    if (activeUserInputRequestId === null) {
      return;
    }
    if (userInputCollapsed) {
      setUserInputToggle({ requestId: activeUserInputRequestId, collapsed: false });
    } else {
      Keyboard.dismiss();
      setUserInputToggle({ requestId: activeUserInputRequestId, collapsed: true });
    }
  };
  const showContent = props.showContent ?? true;
  const layoutVariant = props.layoutVariant ?? "compact";
  const isSplitLayout = layoutVariant !== "compact";
  const contentMaxWidth =
    Platform.OS === "android"
      ? ANDROID_READING_MAX_WIDTH
      : isSplitLayout
        ? CHAT_CONTENT_MAX_WIDTH
        : undefined;
  const providerSubagentProvider = props.serverConfig?.providers.find(
    (provider) => provider.instanceId === props.selectedThread.modelSelection.instanceId,
  );
  const providerSubagentModelSlug = providerSubagentProvider
    ? resolveSelectableModel(
        providerSubagentProvider.driver,
        props.selectedThread.modelSelection.model,
        providerSubagentProvider.models,
      )
    : null;
  const providerSubagentCatalogModel = providerSubagentProvider?.models.find(
    (model) => model.slug === providerSubagentModelSlug,
  );
  const workspaceContentWidth = useWorkspaceContentWidth();
  // Clearing animated width can retain the unfolded width after Android resumes folded.
  const composerWidthStyle = useAnimatedStyle(() =>
    isSplitLayout && workspaceContentWidth !== null
      ? {
          width: Math.max(
            0,
            workspaceContentWidth.value - controlInsets.left - controlInsets.right,
          ),
          right: undefined,
        }
      : { width: "auto", right: controlInsets.right },
  );
  // A native column resizes the screen before JS hears of it. The feed and the composer take the
  // measured width in one render, so they change size together rather than the composer first.
  const columnWidth = usesNativeWorkspaceColumns && isSplitLayout ? screenWidth : null;
  const columnComposerWidthStyle =
    columnWidth === null
      ? null
      : { width: Math.max(0, columnWidth - controlInsets.left - controlInsets.right) };
  const selectedInstanceId = props.selectedThread.modelSelection.instanceId;
  useThreadOutcomeHaptics({
    threadKey: selectedThreadKey,
    live: props.threadSyncStatus === "live",
    run: props.activityRun,
    pendingRequestId:
      props.activePendingApproval?.requestId ?? props.activePendingUserInput?.requestId ?? null,
    composerError,
  });
  const retainedSkillMentions = useAtomValue(
    serverEnvironment.skillMentionsAtom(props.environmentId),
  );
  const selectedProviderSkills = (() => {
    const provider = props.serverConfig?.providers.find(
      (candidate) => candidate.instanceId === selectedInstanceId,
    );
    return provider
      ? resolveProviderMentionSkillsForCwd(
          provider,
          props.threadCwd ?? props.projectWorkspaceRoot,
          retainedSkillMentions,
        )
      : [];
  })();

  const currentPendingApprovals = () =>
    selectedThreadDetailRef === null
      ? []
      : (appAtomRegistry.get(environmentThreadDetails.pendingRequestsAtom(selectedThreadDetailRef))
          ?.approvals ?? []);
  const { onSendMessage } = props;
  const handleSendMessage = async (
    followUp?: ActiveTurnComposerAction,
    stillSendable?: () => boolean,
  ) => {
    const scope = threadScope.current.signal;
    const targetThreadKey = selectedThreadKey;
    // Runs only once the send path has validated the draft and is about to deliver it, so an
    // empty submit, a queued-message edit, or `/feedback` leaves approvals alone.
    const approvalsToDecline = props.activePendingApprovals;
    const declineBeforeDispatch =
      approvalsToDecline.length > 0 && props.activePendingUserInput === null
        ? async (text: string, hasAttachmentsOrContext: boolean) => {
            if (scope.aborted || stillSendable?.() === false || props.respondingApprovalId !== null)
              return false;
            const feedbackTarget = approvalsToDecline[0];
            if (feedbackTarget?.supportsFeedback) {
              if (hasAttachmentsOrContext) {
                Dialog.alert(
                  gt`Approval feedback`,
                  gt`Send approval feedback without attachments or added context.`,
                );
                return false;
              }
              return (await sendApprovalFeedback(feedbackTarget, text, props.onRespondToApproval))
                ? ("responded" as const)
                : false;
            }
            return (
              props.respondingApprovalId === null &&
              (await declinePendingApprovals(approvalsToDecline, props.onRespondToApproval)) &&
              !scope.aborted &&
              // A draft edited or pasted into during the decline isn't what the user sent.
              stillSendable?.() !== false &&
              // An approval that arrived during the decline would block the redirect; the draft
              // stays so the next send declines it too.
              !currentPendingApprovals().some(
                (approval) =>
                  !approvalsToDecline.some((declined) => declined.requestId === approval.requestId),
              )
            );
          }
        : undefined;
    let dismissingKeyboard = false;
    const messageId = await onSendMessage(followUp, declineBeforeDispatch, () => {
      if (
        scope.aborted ||
        Platform.OS !== "ios" ||
        !hasUserMessage ||
        !isAtEnd ||
        !KeyboardController.isVisible()
      )
        return;
      setSendingWithKeyboard(true);
      dismissingKeyboard = true;
    });
    if (messageId === null || scope.aborted) {
      return messageId;
    }
    revealSubmittedMessage(scope, targetThreadKey, messageId, hasUserMessage, dismissingKeyboard);
    return messageId;
  };
  const { onSendVoiceMessage } = props;
  // Declining approvals to redirect the agent is the text send path's job.
  const handleSendVoiceMessage =
    onSendVoiceMessage && clientCreation === null && props.activePendingApprovals.length === 0
      ? async (recording: VoiceMessageRecording) => {
          const scope = threadScope.current.signal;
          const targetThreadKey = selectedThreadKey;
          const messageId = await onSendVoiceMessage(recording);
          if (messageId === null) throw new Error("The recording was not queued.");
          if (!scope.aborted) {
            revealSubmittedMessage(scope, targetThreadKey, messageId, hasUserMessage);
          }
        }
      : undefined;
  const revealSubmittedMessage = (
    scope: AbortSignal,
    targetThreadKey: string,
    messageId: MessageId,
    hasUserMessage: boolean,
    dismissingKeyboard = false,
  ) => {
    clearUsageLimitsFor(targetThreadKey);

    const nextAnchorMessageId = resolveThreadFeedSubmissionAnchor({
      currentAnchorMessageId: anchorMessageId,
      submittedMessageId: messageId,
      hasStartedTurn: props.selectedThread.latestRun !== null,
      hasUserMessage,
      queuedMessageCount: props.selectedThreadQueueCount,
      deliveryDeferred: props.connectionStateLabel !== "connected",
    });
    setAnchorMessageId(nextAnchorMessageId);
    if (!dismissingKeyboard) composerEditorRef.current?.blur();
    const followSubmission =
      contentPresentationKind === "ready" &&
      (dismissingKeyboard || nextAnchorMessageId === messageId);
    if (dismissingKeyboard || followSubmission) {
      // Commit the optimistic row before UIKit chooses the closing scroll offset.
      requestAnimationFrame(() => {
        if (scope.aborted) return;
        // Scrolling freezes the keyboard inset, so wait until dismissal has removed it.
        void KeyboardController.dismiss()
          .then(() => {
            if (!followSubmission || scope.aborted) return;
            return scrollMessageToEnd({ animated: !reduceMotion, closeKeyboard: false });
          })
          .catch(() => {
            if (!scope.aborted) freeze.set(false);
          });
      });
    }
  };

  const handleEditPendingMessage = async (message: QueuedThreadMessage) => {
    if (pendingMessageEditBlocked) return;
    const scope = threadScope.current.signal;
    if (message.creation) {
      selectDetail({
        name: "Thread",
        params: {
          draft: {
            environmentId: String(message.environmentId),
            projectId: String(message.creation.projectId),
            pendingTaskId: String(message.messageId),
          },
        },
      });
      return;
    }
    const edited = await settlePromise(() => editPendingThreadMessage(message));
    if (AsyncResult.isFailure(edited)) {
      const error = squashAtomCommandFailure(edited);
      Dialog.alert(
        gt`Could not edit message`,
        errorDisplayMessage(error, messages) ?? gt`Please try again.`,
      );
      return;
    }
    if (
      edited.value &&
      !scope.aborted &&
      selectedThreadKey === scopedThreadKey(message.environmentId, message.threadId)
    ) {
      composerEditorRef.current?.focus();
    }
  };

  const collapseComposer = () => {
    composerEditorRef.current?.blur();
  };

  const handleUseArtifactTemplate = useStableCallback((template: CodexArtifactTemplate) => {
    const draftMessage =
      props.composerDraftKey === null ? "" : getComposerDraftSnapshot(props.composerDraftKey).text;
    const prompt = codexArtifactTemplatePromptToAppend(draftMessage, template);
    const nextDraft =
      prompt === null
        ? draftMessage
        : `${draftMessage}${leadingBoundary(draftMessage, draftMessage.length)}${prompt}`;
    if (nextDraft !== draftMessage) props.onChangeDraftMessage(nextDraft);
    requestAnimationFrame(() => {
      composerEditorRef.current?.focus();
      composerEditorRef.current?.setSelection({ start: nextDraft.length, end: nextDraft.length });
    });
  });

  // A queued edit's save has already read its draft, so a quote added now is lost.
  const annotationDraftKey =
    isProviderSubagent || props.draftMode || props.isSavingQueuedEdit
      ? null
      : props.composerDraftKey;
  const handleAnnotateAssistantText = useStableCallback(
    (messageId: MessageId, selection: MarkdownTextSelection) => {
      if (annotationDraftKey === null) return;
      annotateAssistantText({
        source: {
          environmentId: props.environmentId,
          threadId: props.selectedThread.id,
          messageId,
        },
        draftKey: annotationDraftKey,
        selection,
        locale: formattingLocale,
      });
    },
  );

  const handleScrollToEnd = () => {
    void Haptics.selectionAsync();
    void scrollMessageToEnd({ animated: !reduceMotion, closeKeyboard: false }).catch(() => {
      freeze.set(false);
    });
  };

  const { themeAppearance } = useAppearancePreferences();
  const isDarkMode = themeAppearance === "dark";

  const clearFeedLongPress = () => {
    if (feedLongPressTimerRef.current !== null) clearTimeout(feedLongPressTimerRef.current);
    feedLongPressTimerRef.current = null;
  };

  // Android drops a text selection once its row scrolls away and is recycled, so a long press
  // releases end following as a scroll would. cancelScroll alone re-arms following after a pause
  // in output; the held anchor keeps the row still until a scroll or scroll to end releases it.
  const releaseEndFollowForSelection = () => {
    clearFeedLongPress();
    const list = listRef.current;
    list?.cancelScroll();
    list?.anchorVisibleContent();
  };

  const handleFeedTouchStart = (event: GestureResponderEvent) => {
    feedTouchStartRef.current = {
      pageX: event.nativeEvent.pageX,
      pageY: event.nativeEvent.pageY,
      timestamp: event.nativeEvent.timestamp,
    };
    clearFeedLongPress();
    if (Platform.OS === "android") {
      feedLongPressTimerRef.current = setTimeout(
        releaseEndFollowForSelection,
        ANDROID_LONG_PRESS_MS,
      );
    }
  };

  const handleFeedTouchMove = (event: GestureResponderEvent) => {
    const start = feedTouchStartRef.current;
    if (!start) {
      return;
    }
    const deltaX = event.nativeEvent.pageX - start.pageX;
    const deltaY = event.nativeEvent.pageY - start.pageY;
    if (Math.hypot(deltaX, deltaY) > 8) {
      feedTouchStartRef.current = null;
      clearFeedLongPress();
    }
  };

  const handleFeedTouchEnd = (event: GestureResponderEvent) => {
    const start = feedTouchStartRef.current;
    // A busy JS thread can deliver the release before the timer runs; native timestamps still tell.
    if (
      feedLongPressTimerRef.current !== null &&
      start &&
      event.nativeEvent.timestamp - start.timestamp >= ANDROID_LONG_PRESS_MS
    ) {
      releaseEndFollowForSelection();
    }
    clearFeedLongPress();
    if (start) {
      collapseComposer();
      setUserScrolled(false);
    }
    feedTouchStartRef.current = null;
  };

  const handleFeedTouchCancel = () => {
    clearFeedLongPress();
    feedTouchStartRef.current = null;
  };

  return (
    <View
      className="flex-1"
      onLayout={handleScreenLayout}
      // Keep the editor mounted when the overlay hides this subtree from screen readers.
      collapsable={false}
      accessibilityElementsHidden={composerMenu === "effort"}
      importantForAccessibility={composerMenu === "effort" ? "no-hide-descendants" : "auto"}
    >
      <ThreadViewEffects
        threadRef={selectedThreadDetailRef}
        // Showing the thread counts as viewing it, before its live shell arrives too.
        visitRef={
          showContent && !props.draftMode
            ? { environmentId: props.environmentId, threadId: props.selectedThread.id }
            : null
        }
        hidesTabBar={reading && !layout.usesSplitView}
      />
      {!usesNativeWorkspaceColumns ? <NativeLayoutObserver onChange={setScreenMetrics} /> : null}
      {props.draftMode ? (
        props.draftMode.content(
          navigationHeaderHeight,
          draftKeyboardHeight + estimatedOverlayHeight + 24,
          draftViewportHeight,
        )
      ) : showContent ? (
        <View
          style={{ flex: 1 }}
          onTouchStart={handleFeedTouchStart}
          onTouchMove={handleFeedTouchMove}
          onTouchEnd={handleFeedTouchEnd}
          onTouchCancel={handleFeedTouchCancel}
        >
          <View
            pointerEvents="none"
            className={
              Platform.OS === "android"
                ? "absolute inset-0 bg-thread-canvas"
                : "absolute inset-0 bg-screen"
            }
          />
          <RenderErrorBoundary
            key={selectedThreadKey}
            resetKeys={[props.threadCwd]}
            renderFallback={(fallback) => (
              <RenderFailureView
                {...fallback}
                title={gt`The conversation couldn't be displayed`}
                bottomInset={estimatedOverlayHeight}
              />
            )}
          >
            <WorkspaceMutationIdProvider threadRef={selectedThreadDetailRef}>
              <ColumnWidth width={columnWidth}>
                <ThreadTimelineFeed
                  detailRef={selectedThreadDetailRef}
                  pendingCreationMessage={props.pendingCreationMessage ?? null}
                  toolCallVisibility={toolCallVisibility}
                  foldBackgroundUpdates={foldBackgroundUpdates}
                  windowsHost={props.serverConfig?.environment.platform.os === "windows"}
                  environmentId={props.environmentId}
                  threadId={props.selectedThread.id}
                  workspaceRoot={props.threadCwd}
                  repositoryIdentity={props.repositoryIdentity}
                  feed={props.selectedThreadFeed}
                  childThreadInputs={childThreadInputs}
                  activeAgentCount={activeAgentCount}
                  workflowAgents={workflowAgents}
                  onOpenAgents={
                    hasSubagents
                      ? () => {
                          Keyboard.dismiss();
                          if (props.onOpenAgentsInspector) {
                            props.onOpenAgentsInspector();
                            return;
                          }
                          navigation.navigate("ThreadAgents", {
                            environmentId: props.environmentId,
                            threadId: props.selectedThread.id,
                          });
                        }
                      : undefined
                  }
                  statusLines={statusLines}
                  footer={
                    props.missingWorkspace ? (
                      <MissingWorkspaceCard
                        thread={props.selectedThread}
                        workspace={props.missingWorkspace}
                      />
                    ) : null
                  }
                  worktreeSetup={props.worktreeSetup}
                  preparingWorktree={preparingWorktreeInFeed}
                  queuedMessages={props.queuedMessages}
                  creatingThread={clientCreation !== null}
                  dispatchingMessageId={props.dispatchingMessageId}
                  // A native subagent has no composer to edit a pending message in;
                  // Cancel on the edit banner would discard it.
                  onEditPendingMessage={
                    isProviderSubagent || pendingMessageEditBlocked
                      ? null
                      : handleEditPendingMessage
                  }
                  contentPresentation={props.contentPresentation}
                  syncing={props.syncing}
                  threadTitle={props.selectedThread.title}
                  latestRun={props.activityRun}
                  activeWorkStartedAt={props.activeWorkStartedAt}
                  runlessWorkActive={props.runlessWorkActive ?? false}
                  listRef={listRef}
                  freeze={settingsKeyboard === null ? freeze : pickerFreeze}
                  anchorMessageId={anchorMessageId}
                  openAtLastUserMessage={openAtLastUserMessage}
                  contentInsetEndAdjustment={combinedContentInsetEndAdjustment}
                  keyboardOffset={composerKeyboardOffset}
                  sendingWithKeyboard={sendingWithKeyboard}
                  fitShortFeedToViewport={questionInFlow && !isKeyboardVisible}
                  contentBottomInset={contentBottomInset}
                  contentMaxWidth={contentMaxWidth}
                  historyControls={props.historyControls}
                  {...(props.pins ? { pins: props.pins } : {})}
                  messageJump={props.messageJump ?? null}
                  catchingUp={catchingUp}
                  {...(props.onMessageJumpFailed
                    ? { onMessageJumpFailed: props.onMessageJumpFailed }
                    : {})}
                  contentSideInsets={deriveContentSideInsets(nativeMetrics)}
                  layoutVariant={layoutVariant}
                  usesAutomaticContentInsets={props.usesAutomaticContentInsets}
                  onHeaderMaterialVisibilityChange={props.onHeaderMaterialVisibilityChange}
                  onIsAtEndChange={handleIsAtEndChange}
                  onUserScrollChange={setUserScrolled}
                  skills={selectedProviderSkills}
                  onAttachPreviewFile={
                    props.canOperateThread &&
                    !isProviderSubagent &&
                    !composerSlotHidden &&
                    !props.isSavingQueuedEdit &&
                    props.composerDraftKey !== null
                      ? props.onAttachPreviewFile
                      : undefined
                  }
                  onUseArtifactTemplate={handleUseArtifactTemplate}
                  onAnnotateAssistantText={
                    annotationDraftKey === null ? undefined : handleAnnotateAssistantText
                  }
                  annotationDraftKey={annotationDraftKey ?? undefined}
                  captainWorking={props.activeThreadBusy || props.activeWorkStartedAt !== null}
                  captainCounts={selectedCaptainCounts}
                />
              </ColumnWidth>
            </WorkspaceMutationIdProvider>
          </RenderErrorBoundary>
        </View>
      ) : (
        <View className="flex-1" />
      )}

      {showContent ? (
        <ThreadBrowserFloat
          key={selectedThreadKey}
          environmentId={props.environmentId}
          threadId={props.selectedThread.id}
          enabled={serverBrowserEnabled}
          top={navigationHeaderHeight + 8}
          onOpen={openBrowserPreview}
        />
      ) : null}

      {showContent ? (
        <KeyboardStickyView
          enabled={keyboardStickyEnabled && settingsKeyboard === null}
          pointerEvents="box-none"
          style={
            questionInFlow
              ? {
                  marginLeft: controlInsets.left,
                  marginRight: controlInsets.right,
                  marginBottom: controlInsets.bottom,
                }
              : { position: "absolute", bottom: 0, left: 0, right: 0, top: 0 }
          }
          offset={{
            closed: settingsKeyboard === null ? 0 : -settingsKeyboard.lift,
            opened: composerKeyboardOffset,
          }}
        >
          <ComposerPopoverHost
            hidden={composerSlotHidden}
            popoverHeight={composerPopoverHeight}
            inFlow={questionInFlow}
          >
            {/* The fixed sticky host gives this bottom-anchored child a stable
              coordinate space. Its top and height can then animate together
              instead of the auto-sized host jumping to Yoga's destination. */}
            <Animated.View
              layout={COMPOSER_LAYOUT_TRANSITION}
              pointerEvents="box-none"
              style={
                questionInFlow
                  ? (columnComposerWidthStyle ?? (isSplitLayout ? composerWidthStyle : undefined))
                  : columnComposerWidthStyle
                    ? [
                        {
                          position: "absolute",
                          bottom: controlInsets.bottom,
                          left: controlInsets.left,
                          paddingTop: FLOATING_WORKING_CONTROL_COVERAGE,
                        },
                        columnComposerWidthStyle,
                      ]
                    : [
                        {
                          position: "absolute",
                          bottom: controlInsets.bottom,
                          left: controlInsets.left,
                          right: controlInsets.right,
                          paddingTop: FLOATING_WORKING_CONTROL_COVERAGE,
                        },
                        composerWidthStyle,
                      ]
              }
            >
              {/* Android clips accessibility bounds to the parent, so the floating control's
                space stays inside this host, or TalkBack cannot reach the pill. */}
              {questionInFlow ? (
                <Animated.View pointerEvents="none" style={questionStatusSpace} />
              ) : null}
              {/* No paddingTop here: the overlay's measured height becomes the
                list's bottom inset, so any padding above the pill/composer
                pushes the resting content floor up by the same amount. */}
              <Animated.View
                ref={composerOverlayRef}
                onLayout={handleComposerOverlayLayout}
                pointerEvents="box-none"
                className="w-full"
              >
                <View
                  pointerEvents="box-none"
                  className="w-full self-center"
                  style={{ maxWidth: contentMaxWidth }}
                >
                  <FloatingWorkingControl
                    colorScheme={isDarkMode ? "dark" : "light"}
                    status={
                      reading && floatingStatus?.kind !== "connection" ? null : floatingStatus
                    }
                    extensionStatus={
                      !reading && floatingStatus !== null && floatingStatus.kind === "goal"
                        ? extensionStatus
                        : null
                    }
                    lift={floatingControlLift}
                    // Composer menus open over the pill's slot.
                    hidden={composerMenu !== null}
                    devicePreview={
                      !reading && devicePreviewCount > 0
                        ? { count: devicePreviewCount, onPress: openDevicePreview }
                        : null
                    }
                    browserPreview={
                      !reading && browserTabCount > 0
                        ? { count: browserTabCount, onPress: () => openBrowserPreview() }
                        : null
                    }
                    showScrollToEnd={showScrollToEndButton}
                    onScrollToEnd={handleScrollToEnd}
                    queuedCount={reading ? 0 : queuedCount}
                    onOpenQueue={() => {
                      Keyboard.dismiss();
                      navigation.navigate("ThreadQueue", {
                        environmentId: props.environmentId,
                        threadId: props.selectedThread.id,
                      });
                    }}
                  />
                  <ComposerPanels
                    {...readingAccess}
                    className="w-full"
                    style={[
                      Platform.OS === "android" ? composerPanelsHeightStyle : undefined,
                      readingFadeStyle,
                    ]}
                    onLayout={(event) => composerPanelsHeight.set(event.nativeEvent.layout.height)}
                    keyboardShouldPersistTaps="always"
                    nestedScrollEnabled
                  >
                    {props.queuedRunEdit !== null ? (
                      <Animated.View
                        className="shrink-0"
                        entering={FadeInDown.duration(180)}
                        exiting={FadeOut.duration(120)}
                      >
                        <ComposerQueuedEditBanner
                          saving={props.isSavingQueuedEdit}
                          onCancel={() => {
                            voiceInputSession.cancel(props.composerDraftKey);
                            props.onCancelQueuedRunEdit();
                          }}
                        />
                      </Animated.View>
                    ) : null}
                    <View
                      style={
                        threadHandoffClosesComposer(props.selectedThread.handoff)
                          ? { paddingBottom: composerBottomInset }
                          : undefined
                      }
                    >
                      <ThreadHandoffCard thread={props.selectedThread} />
                    </View>
                    <UsageLimitRecoveryCard
                      key={props.selectedThread.latestRun?.runId}
                      thread={props.selectedThread}
                      environmentId={props.environmentId}
                    />
                    {!isCaptain ? (
                      <ChildThreadApprovals
                        threadRef={selectedThreadDetailRef}
                        maxHeight={pendingUserInputMaxHeight}
                      />
                    ) : selectedThreadDetailRef !== null &&
                      props.activePendingUserInput === null ? (
                      // The captain's own question takes the composer's place, so its threads' wait.
                      <CaptainRequests
                        threadRef={selectedThreadDetailRef}
                        maxHeight={pendingUserInputMaxHeight}
                        onInputFocusChange={handleOwnedInputFocusChange}
                      />
                    ) : null}
                    <ThreadGuestShareBar
                      threadRef={selectedThreadDetailRef}
                      canOperateThread={props.canOperateThread}
                    />
                    {props.draftMode ? null : props.selectedThread.lineage.sideChat === true &&
                      props.selectedThread.lineage.parentThreadId !== null ? (
                      <SideChatActionsRow
                        thread={props.selectedThread}
                        parentThreadId={props.selectedThread.lineage.parentThreadId}
                      />
                    ) : (
                      <ThreadSideChatsRow
                        environmentId={props.environmentId}
                        threadId={props.selectedThread.id}
                      />
                    )}
                    {props.feedbackSubmissions.map((submission) => (
                      <ComposerFeedback
                        key={submission.id}
                        submission={submission}
                        onDismiss={() => props.onDismissFeedback(submission.id)}
                      />
                    ))}
                    {providerSubagentProvider?.driver === "codex" &&
                    props.serverConfig &&
                    !props.draftMode &&
                    !props.activePendingApproval &&
                    !props.activePendingUserInput &&
                    !usageLimitsReport &&
                    !freshSessionAvailable ? (
                      <CodexCliNotice
                        environmentId={props.environmentId}
                        provider={providerSubagentProvider}
                        config={props.serverConfig}
                      />
                    ) : null}
                    {freshSessionAvailable ? (
                      <FreshSessionNotice threadKey={selectedThreadKey} />
                    ) : null}
                    {captainDraftKey !== null && startsAsCaptain ? (
                      <CaptainDraftNotice draftKey={captainDraftKey} />
                    ) : null}
                    {props.canOperateThread && !props.draftMode ? (
                      <ManagedRuntimeModeNotice
                        threadKey={selectedThreadKey}
                        threadRuntimeMode={props.selectedThread.runtimeMode}
                        supportedRuntimeModes={providerSubagentProvider?.supportedRuntimeModes}
                        policy={props.serverConfig?.managedPolicy}
                      />
                    ) : null}
                    {composerError !== null ? (
                      <ComposerErrorNotice
                        message={composerError}
                        onDismiss={() => clearThreadComposerError(selectedThreadKey)}
                      />
                    ) : null}
                    {usageLimitsReport && activeUserInputRequestId === null ? (
                      <Animated.View
                        className="shrink-0 px-4"
                        style={{ paddingBottom: USAGE_LIMITS_PANEL_GAP }}
                        onLayout={handleUsageLimitsLayout}
                        entering={FadeInDown.duration(220)}
                        exiting={FadeOut.duration(140)}
                      >
                        <ComposerUsageLimits
                          report={usageLimitsReport}
                          environmentId={props.environmentId}
                          maxHeight={usageLimitsMaxHeight}
                          onClose={dismissUsageLimits}
                        />
                      </Animated.View>
                    ) : null}
                    {props.creationState?.kind === "failed" ? (
                      <Animated.View
                        className="shrink-0 px-4"
                        style={{ paddingBottom: composerBottomInset }}
                        entering={FadeInDown.duration(220)}
                        exiting={FadeOut.duration(140)}
                      >
                        <ThreadCreationFailedCard
                          reason={props.creationState.reason}
                          onEditTask={props.creationState.onEditTask}
                        />
                      </Animated.View>
                    ) : null}
                    {props.activePendingApproval || props.activePendingUserInput ? (
                      <Animated.View
                        className="shrink-0 gap-3 px-4 pb-3"
                        style={
                          activeUserInputRequestId !== null
                            ? { paddingBottom: composerBottomInset }
                            : undefined
                        }
                        onLayout={
                          Platform.OS === "ios"
                            ? (event) => userInputPanelsTop.set(event.nativeEvent.layout.y)
                            : undefined
                        }
                        entering={FadeInDown.duration(220)}
                        exiting={FadeOut.duration(140)}
                      >
                        {props.activePendingApproval ? (
                          <Animated.ScrollView
                            key={props.activePendingApproval.requestId}
                            style={approvalHeightStyle}
                            keyboardShouldPersistTaps="handled"
                            nestedScrollEnabled
                          >
                            <PendingApprovalCard
                              environmentId={props.environmentId}
                              canOperateThread={props.canOperateThread}
                              approval={props.activePendingApproval}
                              respondingApprovalId={props.respondingApprovalId}
                              onRespond={props.onRespondToApproval}
                            />
                          </Animated.ScrollView>
                        ) : null}
                        {props.activePendingUserInput ? (
                          <PendingUserInputCard
                            environmentId={props.environmentId}
                            threadId={props.selectedThread.id}
                            workspaceRoot={props.threadCwd}
                            canOperateThread={props.canOperateThread}
                            pendingUserInput={props.activePendingUserInput}
                            maxHeight={pendingUserInputMaxHeight}
                            collapsed={userInputCollapsed}
                            onToggleCollapsed={handleToggleUserInputCollapsed}
                            onStopThread={props.onStopThread}
                            cardProgress={userInputCardProgress}
                            cardCoverage={userInputCardCoverage}
                            onLayout={
                              Platform.OS === "ios"
                                ? (event) => userInputCardTop.set(event.nativeEvent.layout.y)
                                : undefined
                            }
                            onInputFocusChange={handleOwnedInputFocusChange}
                            drafts={props.activePendingUserInputDrafts}
                            answers={props.activePendingUserInputAnswers}
                            respondingUserInputId={props.respondingUserInputId}
                            onSelectOption={props.onSelectUserInputOption}
                            onChangeCustomAnswer={props.onChangeUserInputCustomAnswer}
                            onPauseTimer={props.onPauseUserInputTimer}
                            onSubmit={props.onSubmitUserInput}
                            onDismiss={props.onDismissUserInput}
                            supportsQuestionAutoDismiss={
                              props.serverConfig?.settings.autoDismissQuestions !== false &&
                              props.serverConfig != null
                            }
                          />
                        ) : null}
                      </Animated.View>
                    ) : null}
                    {runningCaptain !== null && !isProviderSubagent && !composerSlotHidden ? (
                      <CaptainWorkerBar
                        captainTitle={runningCaptain.title}
                        onRemove={
                          props.canOperateThread &&
                          canRemoveFromCaptain(props.selectedThread.source, runningCaptain.id)
                            ? () =>
                                void moveThreadToCaptain(
                                  props.selectedThread,
                                  {
                                    from: {
                                      environmentId: runningCaptain.environmentId,
                                      threadId: runningCaptain.id,
                                    },
                                  },
                                  messages,
                                )
                            : undefined
                        }
                        onOpenCaptain={() =>
                          openLinkedThread({
                            environmentId: String(runningCaptain.environmentId),
                            threadId: String(runningCaptain.id),
                          })
                        }
                      />
                    ) : null}
                  </ComposerPanels>
                </View>

                <View
                  pointerEvents="box-none"
                  style={composerSlotHidden ? { display: "none" } : undefined}
                >
                  {isProviderSubagent ? (
                    <View
                      className="self-center px-3 pt-1.5"
                      style={{
                        width: "100%",
                        maxWidth: contentMaxWidth,
                        paddingBottom: composerBottomInset + 6,
                      }}
                    >
                      <ProviderSubagentBar
                        provider={providerSubagentProvider ?? null}
                        modelLabel={
                          providerSubagentCatalogModel?.name ??
                          formatModelSlugName(props.selectedThread.modelSelection.model)
                        }
                        effortLabel={formatModelSelectionEffort(
                          props.selectedThread.modelSelection,
                          providerSubagentProvider?.models,
                          reportedModelSelection,
                        )}
                        environmentId={props.environmentId}
                        status={props.providerSubagentStatus ?? null}
                        inspect={
                          providerSubagentProvider?.driver === "antigravity"
                            ? {
                                environmentId: props.environmentId,
                                threadId: props.selectedThread.id,
                              }
                            : null
                        }
                        onOpenParent={
                          props.selectedThread.lineage.parentThreadId === null
                            ? null
                            : () =>
                                openLinkedThread({
                                  environmentId: String(props.environmentId),
                                  threadId: String(props.selectedThread.lineage.parentThreadId),
                                })
                        }
                      />
                    </View>
                  ) : (
                    <>
                      {props.draftMode ? (
                        <View
                          onLayout={(event) =>
                            setDraftControlsHeight(event.nativeEvent.layout.height)
                          }
                        >
                          {props.draftMode.controls(draftViewportHeight)}
                        </View>
                      ) : null}
                      <ThreadComposer
                        commandMenuMaxHeight={commandMenuMaxHeight}
                        commandMenuRoom={commandMenuRoom}
                        draftRoom={draftRoom}
                        isDraft={Boolean(props.draftMode)}
                        canOperateThread={props.canOperateThread}
                        reportedModelSelection={reportedModelSelection}
                        editorRef={composerEditorRef}
                        placeholder={
                          props.activePendingApproval
                            ? props.activePendingApproval.supportsFeedback
                              ? gt`Send feedback to decline this request`
                              : gt`Send a message to decline and redirect the agent`
                            : (suggestedPrompt?.text ?? gt`Ask anything`)
                        }
                        suggestedPrompt={suggestedPrompt}
                        suggestionSlot={{
                          ...readingAccess,
                          style: readingFadeStyle,
                          onLayout: (event) =>
                            suggestionHeight.set(event.nativeEvent.layout.height),
                        }}
                        backdropStyle={composerBackdropStyle}
                        contentMaxWidth={contentMaxWidth}
                        connectionState={props.connectionStateLabel}
                        environmentLabel={props.environmentLabel}
                        selectedThread={props.selectedThread}
                        hasCompactableConversation={
                          hasCompactableConversation && !props.isCompacting
                        }
                        {...(freshSessionAvailable
                          ? {
                              onFreshSession: () => setFreshSessionPending(selectedThreadKey, true),
                            }
                          : {})}
                        handlesFork={composerTakesCommands}
                        {...(forkCommandRef === null
                          ? {}
                          : {
                              onForkLatest: (consumeCommand) =>
                                forkThread(forkCommandRef, props.selectedThread.title, {
                                  isCurrent: () => canStillFork(forkDraftKey),
                                  consume: consumeCommand,
                                }),
                            })}
                        onBecomeCaptain={becomeCaptain}
                        serverConfig={props.serverConfig}
                        queueCount={props.selectedThreadQueueCount}
                        activeThreadBusy={props.activeThreadBusy}
                        approvalsToDecline={
                          props.activePendingUserInput === null
                            ? props.activePendingApprovals
                            : undefined
                        }
                        canStopThread={props.canStopThread}
                        environmentId={props.environmentId}
                        projectCwd={props.threadCwd ?? props.projectWorkspaceRoot}
                        awaitingCreation={clientCreation !== null}
                        sendBlockedReason={
                          props.draftMode
                            ? props.draftMode.sendBlockedReason
                            : props.missingWorkspace && props.queuedRunEdit === null
                              ? gt`Workspace folder missing`
                              : null
                        }
                        interactionLocked={props.draftMode?.interactionLocked}
                        draftKey={props.composerDraftKey ?? undefined}
                        followUpBehavior={
                          props.activePendingApprovals.length > 0 &&
                          props.activePendingUserInput === null
                            ? "steer"
                            : props.followUpBehavior
                        }
                        canSteerActiveTurn={props.canSteerActiveTurn}
                        hidden={composerSlotHidden}
                        queuedEdit={
                          props.queuedRunEdit === null
                            ? null
                            : {
                                edit: props.queuedRunEdit,
                                saving: props.isSavingQueuedEdit,
                                onRemoveExistingAttachment: props.onRemoveQueuedEditAttachment,
                              }
                        }
                        bottomInset={composerBottomInset}
                        onChangeDraftMessage={props.onChangeDraftMessage}
                        onPickDraftMedia={props.onPickDraftMedia}
                        onPickDraftFiles={props.onPickDraftFiles}
                        onNativePasteImages={props.onNativePasteImages}
                        onNativePasteText={props.onNativePasteText}
                        onRemoveDraftImage={props.onRemoveDraftImage}
                        onStopThread={props.onStopThread}
                        onResumeQueue={props.onResumeQueue}
                        onSendMessage={handleSendMessage}
                        onSendVoiceMessage={handleSendVoiceMessage}
                        onShowUsageLimits={showUsageLimits}
                        canSwitchProvider={props.canSwitchThreadProvider}
                        onUpdateModelSelection={props.onUpdateThreadModelSelection}
                        onExpandedChange={setComposerExpanded}
                        onSettingsKeyboardHold={handleSettingsKeyboardHold}
                        onHeightChange={handleComposerHeightChange}
                        onEditorFocusChange={handleOwnedInputFocusChange}
                        onComposerMenuChange={setComposerMenu}
                      />
                    </>
                  )}
                </View>
              </Animated.View>
            </Animated.View>
          </ComposerPopoverHost>
        </KeyboardStickyView>
      ) : null}
      {goalSheetOpen ? (
        <ThreadGoalSheet
          presentation={goalPresentation}
          actionsDisabled={goalActionsDisabled}
          onClose={() => setGoalSheetThreadKey(null)}
          {...(canResumeGoal ? { onResume: () => void runGoalCommand("/goal resume") } : {})}
          {...(canClearGoal ? { onClear: () => void runGoalCommand("/goal clear") } : {})}
        />
      ) : null}
      <CaptainUndoToast bottom={composerOverlapHeight + 12} besideList={isSplitLayout} />
    </View>
  );
}
