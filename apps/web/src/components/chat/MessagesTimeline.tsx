import type { OrchestrationV2Run } from "@supaterm/contracts/orchestrationV2";
import { McpServerIconsProvider } from "./McpServerIconsContext";
import type { ProviderMentionSkill } from "@supaterm/client-runtime/providerSkills";
import type { SideThreadOpenIntent } from "@supaterm/client-runtime/side-thread";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import type { ToolCallDiffTarget } from "../../diffPanelStore";
import { AudioPreviewUnmountContext } from "../files/AudioPreview";
import { createPortal } from "react-dom";
import { createTimelineMinimapPosition, TimelineMinimap } from "./TimelineMinimap";
import {
  expandRunFold,
  INITIAL_RUN_FOLDS,
  runFoldsAfterLatestRunChange,
  toggleRunFold,
} from "@supaterm/client-runtime/work-log/run-folds";
import {
  type WorkGroupViewState,
  type TimelineRowSharedState,
  type TimelineRowActivityState,
  SelectedTimelineRowIdsCtx,
  TimelineRowCtx,
  TimelineRowActivityCtx,
  type TimelineRow,
} from "./timelineRowContext";
import { ActivityShimmerOverlay, TimelineRowTimestamp } from "./TimelineRowParts";
import {
  WorkGroupSection,
  LiveWorkEntryTimelineRow,
  WorkGroupToggleTimelineRow,
  ThinkingTimelineRow,
  WorkingTimelineRow,
  WorkDisclosure,
} from "./TimelineWorkGroupRows";
import { UserMessageRow } from "./TimelineUserMessageRow";
import {
  AssistantTimelineRow,
  AssistantMetaTimelineRow,
  HtmlRenderTimelineRow,
  SentMessageTimelineRow,
  McpAppTimelineRow,
} from "./TimelineAssistantRows";
import { CreatedThreadsTimelineRow } from "./CreatedThreadsRow";
import { V2EventTimelineRow } from "./TimelineV2EventRow";
import {
  useExitingWorktreeSetupRow,
  useIncrementalTimelineRows,
  useStableRows,
  useStableHandoffRuns,
} from "./useTimelineRows";
import { TimelineRowExit } from "./TimelineRowExit";
import { usePaneInputOwner } from "../../chatPanes/paneScope";
import {
  lastUserMessageRowIndex,
  resolveTimelineOpeningTarget,
  holdTimelineRowTarget,
  startTimelinePositionRestore,
  type TimelineRowTarget,
} from "./useTimelinePositionRestore";
import {
  attachTimelineViewport,
  nextListOpening,
  type TimelineListOpening,
  type TimelineViewport,
} from "./timelineViewport";
import { useThreadFindPositionReader } from "./useThreadFindPositionReader";
import { ThreadFindTimelineContext } from "./ThreadFindProvider";
import {
  type ThreadHistoryControls,
  createThreadHistoryPrefetcher,
  THREAD_HISTORY_PREFETCH_VIEWPORTS,
} from "@supaterm/client-runtime/thread-history-prefetch";
import { MarkdownFindContext } from "./markdownFindContext";
import { ChatCanvasTimelineContext } from "./ChatCanvasContext";
import { ThreadTimelineLoading } from "./ThreadTimelineLoading";
import { WorkLogBlock, WorkLogGroupContent, WorkLogRow } from "./WorkLog";
import { TimelinePendingApprovalRow } from "./TimelinePendingApprovalRow";
import { expandedWorkGroupIds, nextWorkGroupTransition } from "./workGroupDisclosure";
import { useWorkGroupDisclosures } from "./useWorkGroupDisclosures";
import type { AssistantCitation } from "@supaterm/contracts/assistantCitations";
import type {
  RunId,
  ThreadId,
  MessageId,
  EnvironmentId,
  RunAttemptId,
} from "@supaterm/contracts/baseSchemas";
import type {
  OrchestrationV2TurnItem,
  ThreadPinnedMessage,
} from "@supaterm/contracts/orchestrationV2";
import type { WorktreeSetupSnapshot } from "@supaterm/contracts/worktreeSetup";
import { deriveTimelineMinimapItems, type TimelineMinimapItem } from "./timelineMinimapItems";
import { parseScopedThreadKey } from "@supaterm/client-runtime/environment";
import { resolveWorkGroupScrollAnchor } from "@supaterm/client-runtime/work-log/scroll-anchor";
import type { WorkflowOpening } from "@supaterm/client-runtime/state/subagentRuntime";
import type { ThreadRunSummary } from "@supaterm/client-runtime/state/models";
import { observeResize } from "~/lib/observeResize";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { useTimelineResizePin } from "./useTimelineResizePin";
import { preserveReadingPosition } from "~/lib/preserveReadingPosition";
import { useStableCallback } from "~/hooks/useStableCallback";
import { resolveChatListAnchoredEndSpace } from "@supaterm/shared/chatList";
import { observeVisibleAnimation } from "../../lib/visibleAnimation";
import {
  type ReactNode,
  type Ref,
  type SyntheticEvent,
  useContext,
  useEffect,
  useEffectEvent,
  memo,
  useId,
  useState,
  useRef,
  useImperativeHandle,
  useLayoutEffect,
  use,
} from "react";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { DisclosureChevron } from "../ui/disclosure-chevron";
import { Skeleton } from "../ui/skeleton";
import { type LegendListRef, LegendList } from "@legendapp/list/react";
import type { PendingApproval, TimelineEntry } from "../../session-logic";
import type { CodexArtifactTemplate } from "@supaterm/shared/codexArtifactTemplates";
import type { ChatFileAttachment, TurnDiffSummary } from "../../types";
import {
  ArrowRightIcon,
  BotIcon,
  CircleAlertIcon,
  MessageSquareIcon,
  MessagesSquareIcon,
  ShrinkIcon,
} from "@supaterm/icons";

import type { ExpandedImagePreview } from "./ExpandedImagePreview";
import { ExpandedPreviewHostContext } from "./ExpandedPreviewDialog";
import {
  type RememberedTimelinePosition,
  readTimelinePosition,
  CHAT_TIMELINE_ANCHOR_OFFSET,
  timelineContentOverflowsViewport,
  rememberTimelinePosition,
} from "./timelineScrollAnchoring";
import {
  AssistantSelectionToolbar,
  type AssistantSelectionToolbarHandle,
} from "./AssistantSelectionToolbar";
import type { AssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";
import type { AssistantCitationRequest } from "./AssistantCitationSource";
import { useAssistantCitationTarget } from "./useAssistantCitationTarget";
import { resolveCitationPhase, type CitedHistory } from "./citationProcedure";
import {
  type TimelineLatestRun,
  resolveTimelineIsAtEnd,
  timelineEndBandCoversScrollRange,
  timelineRowSpanIndices,
  type MessagesTimelineRow,
  type MessagesTimelineRowsInput,
  timelineTurnFoldRunIdsByEntryId,
  liveAnswerPreview,
  workGroupDetailsRowId,
  resolveTimelineMinimapVisibleRange,
  isTimelineMinimapTurnVisible,
  resolveTimelineMinimapCurrentIndex,
  resolveTimelineTurnStep,
  TIMELINE_MINIMAP_MIN_ITEMS,
  TIMELINE_MINIMAP_TARGET_OFFSET,
  resolveTimelineMinimapHasPersistentGutter,
  resolveWorktreeSetupLabel,
  timelineRowHistoryEndOrdinal,
  timelineEntryRunId,
} from "./MessagesTimeline.logic";
import { CAPTAIN_ROLE_ITEM_PREFIX } from "@supaterm/shared/toolOutput";
import type { ThreadFindMatch } from "./threadFind";
import { useThreadFindNavigation } from "./useThreadFindNavigation";
import { useTimelineMessageJump } from "./useTimelineMessageJump";
import type { MessageJump, MessageJumpHandlers } from "@supaterm/client-runtime/message-jump";
import {
  type PinNavigation,
  type PinnableProjectedItem,
  PinnedMessagesMenu,
} from "./PinnedMessages";
import { TooltipProvider, TooltipScrollDismissArea } from "../ui/tooltip";
import { WorktreeSetupCard } from "./WorktreeSetupCard";
import { useOpenPrLink } from "~/lib/openPullRequestLink";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { FADE_IN_ON_MOUNT } from "~/lib/motion";
import { cn } from "~/lib/utils";
import type { TimestampFormat } from "@supaterm/contracts/settings";
import {
  waitForDisclosureSettle,
  type TimelineDisclosureToggle,
  TimelineDisclosureContext,
} from "./timelineDisclosure";
import { useSideThreadTrigger } from "../../hooks/useSideThreadTrigger";
import { TimelineSystemDivider } from "./TimelineSystemDivider";
import { ThreadActivityAnnouncer } from "./ThreadActivityAnnouncer";
import { useClientSettings } from "../../hooks/useSettings";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  historyGapSeamsByRow,
  threadErrorText,
  type ThreadHistoryGapSeam,
} from "@supaterm/client-runtime/state/threads";
import { useAtomValue } from "@effect/atom-react";
import { serverEnvironment } from "../../state/server";

const NOOP_USE_ARTIFACT_TEMPLATE = () => {};
const EMPTY_PENDING_APPROVALS: ReadonlyArray<PendingApproval> = [];
const EMPTY_RESPONDING_REQUEST_IDS: TimelineRowSharedState["respondingRequestIds"] = [];
const NOOP_OPEN_ATTACHMENT = (_attachment: ChatFileAttachment) => {};

function timelineListStateFor(identity: string): {
  readonly identity: string;
  readonly rememberedPosition: RememberedTimelinePosition | undefined;
  readonly workGroupViewState: WorkGroupViewState;
} {
  const rememberedPosition = readTimelinePosition(identity);
  return {
    identity,
    rememberedPosition,
    workGroupViewState: rememberedPosition?.disclosures?.workGroupState ?? {
      scrollPositions: new Map(),
      expandedEntries: new Set(),
      openSetupRows: new Map(),
    },
  };
}

const TIMELINE_LIST_HEADER = <div className="h-3 sm:h-4" />;
const TIMELINE_LIST_FADE_HEADER = (
  <div className="h-[var(--workspace-titlebar-scroll-fade-height)]" />
);
function TimelineListFooter({
  composerInset,
  onGrow,
  status,
  children,
}: {
  readonly composerInset: number;
  readonly onGrow: (() => void) | undefined;
  readonly status: ReactNode;
  readonly children?: ReactNode;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- reports growth of the footer's content, which the list does not follow
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content || !onGrow) return;
    let height = content.offsetHeight;
    return observeResize(content, () => {
      const next = content.offsetHeight;
      if (next > height) onGrow();
      height = next;
    });
  }, [onGrow]);
  return (
    <div>
      <div ref={contentRef}>{children}</div>
      <div className="relative min-h-4 overflow-clip">
        {status === null ? null : (
          <div className="pointer-events-none absolute inset-x-0 top-0">{status}</div>
        )}
        <div aria-hidden style={{ height: composerInset }} />
        <div aria-hidden className="h-3 sm:h-4" />
      </div>
    </div>
  );
}

const EMPTY_TIMELINE_SKILLS: ReadonlyArray<ProviderMentionSkill> = [];
const EMPTY_RUN_IDS: ReadonlySet<RunId> = new Set();
const EMPTY_PINNED_MESSAGES: ReadonlyArray<ThreadPinnedMessage> = [];
const NOOP_MESSAGE_JUMP_FAILED = () => {};
const EMPTY_TIMELINE_ENTRIES: ReadonlyArray<TimelineEntry> = [];
const CITED_HISTORY_LOADING: CitedHistory = { _tag: "loading" };

export type MessagesTimelineHistoryControls = Omit<ThreadHistoryControls, "onLoadEarlier"> & {
  readonly onLoadEarlier: (throughEntryId?: string, runId?: RunId | null) => void;
  readonly gaps?: ReadonlyArray<ThreadHistoryGapSeam>;
  readonly onLoadGap?: (seamItemId: string) => Promise<unknown>;
};

interface MessagesTimelineProps {
  pendingApprovals?: ReadonlyArray<PendingApproval>;
  heldApprovalRequestIds?: ReadonlySet<string> | undefined;
  respondingRequestIds?: TimelineRowSharedState["respondingRequestIds"];
  approvalAnswers?: TimelineRowSharedState["approvalAnswers"];
  canOperateThread?: boolean;
  onRespondToApproval?: TimelineRowSharedState["onRespondToApproval"];
  citationRequest?: AssistantCitationRequest | null;
  citationHistory?: CitedHistory;
  onCiteAssistantText?: (
    citation: AssistantCitation,
    sourceAnchor: AssistantCitationSourceAnchor | undefined,
  ) => boolean;
  onAskAssistantTextInSideChat?: (citation: AssistantCitation) => void;
  onReplyToResponse?: TimelineRowSharedState["onReplyToResponse"];
  isWorking: boolean;
  /** The thread is catching up from a cached copy, whose working state may be stale. */
  syncing?: boolean;
  /** The last read failed, so activity the projection still shows may be over. */
  stale?: boolean;
  runlessWorkActive?: boolean;
  activeTurnStartedAt?: string | null;
  /** Replaces "Thinking" while the active run's provider has not started a turn. */
  providerStartingLabel?: string | null;
  providerStarting?: NonNullable<ThreadRunSummary["providerStarting"]> | null;
  worktreeSetup?: WorktreeSetupSnapshot | null;
  /** Only for a setup the composer's Stop does not reach, such as a launch without a message. */
  onCancelWorktreeSetup?: () => void;
  retryableWorkspacePreparationRunIds?: ReadonlySet<RunId>;
  onRetryWorkspacePreparation?: (runId: RunId) => void;
  onSkipWorktree?: () => void;
  onSkipScript?: () => void;
  onOpenWorktreeSetupTerminal?: (terminalId: string) => void;
  isPreparingWorktree?: boolean;
  isCompacting?: boolean;
  compactionStartedAt?: string | null;

  awaitingUser?: "approval" | "input" | null;
  /** Which request is waiting, so a second one of the same kind is announced too. */
  awaitingRequestId?: string | null;
  footer?: ReactNode;
  /** A transient line in the timeline's existing end padding. */
  footerStatus?: ReactNode;

  listRef: React.RefObject<LegendListRef | null>;
  timelineEntries: ReadonlyArray<TimelineEntry>;
  latestRun: TimelineLatestRun | null;
  /** The run the screen reader announcer follows; see announcedRun. */
  announcedRun?: { readonly runId: RunId; readonly status: TimelineLatestRun["status"] } | null;
  /** See isDetailBehindShell. */
  detailBehindShell?: boolean;
  runningRunId?: RunId | null;
  turnDiffSummaries: ReadonlyArray<TurnDiffSummary>;
  routeThreadKey: string;
  displayThreadKey?: string;
  /** Off where another region already speaks the thread's status, like a subagent's bar. */
  announceTurnStatus?: boolean;
  onOpenToolDiff?: (target: ToolCallDiffTarget) => void;
  subagentRequests?: TimelineRowSharedState["subagentRequests"];
  workflowAgents?: MessagesTimelineRowsInput["workflowAgents"];
  onOpenThread?: (
    threadId: OrchestrationV2TurnItem["threadId"],
    environmentId?: EnvironmentId,
    intent?: SideThreadOpenIntent,
  ) => void;
  /** The thread this one is a subagent or side chat of. */
  parentThreadLink?: {
    readonly threadId: ThreadId;
    readonly title: string;
    readonly sideChat?: boolean;
    /** Set when the parent is in another environment; `open` is null while this client cannot reach it. */
    readonly remote?: {
      readonly environmentLabel: string;
      readonly open: (() => void) | null;
    };
  } | null;
  /** Set on a workflow coordinator's thread: its script message renders as this opening. */
  workflowOpening?: WorkflowOpening | null;
  onForkFromRun?: (input: {
    readonly sourceThreadId: ThreadId;
    readonly runId: RunId;
  }) => Promise<void>;
  supportsConversationRollback: boolean;
  threadStartCheckpointAvailable?: boolean;
  availableRevertTurnCounts?: ReadonlyMap<RunId | null, number> | undefined;
  onRevertToTurnCount: (targetTurnCount: number, messageId: MessageId) => void;
  onUseArtifactTemplate?: (template: CodexArtifactTemplate) => void;
  onSendAppMessage?: (text: string) => Promise<void>;
  onRunShellCommand?: (command: string) => void;
  isRevertingCheckpoint: boolean;
  onImageExpand: (preview: ExpandedImagePreview) => void;
  onFileOpen?: (attachment: ChatFileAttachment) => void;
  onFileDownload?: (attachment: ChatFileAttachment) => void;
  activeThreadEnvironmentId: EnvironmentId;
  markdownCwd: string | undefined;
  resolvedTheme: "light" | "dark";
  timestampFormat: TimestampFormat;
  workspaceRoot: string | undefined;
  projectRoot?: string | null;
  skills?: ReadonlyArray<ProviderMentionSkill>;
  runs: ReadonlyArray<OrchestrationV2Run>;
  anchorMessageId: MessageId | null;
  onAnchorReady: (messageId: MessageId, anchorIndex: number) => void;
  onAnchorSizeChanged: (messageId: MessageId, size: number) => void;
  contentInsetEndAdjustment: number;
  onIsAtEndChange: (isAtEnd: boolean) => void;
  /**
   * Off while the user is reading history; LegendList's own maintainScrollAtEnd
   * would otherwise re-pin regardless of ChatView's scroll-mode refs whenever
   * the user drifts near the bottom.
   */
  liveFollowEnabled: boolean;
  onContentOverflowChange?: (overflows: boolean) => void;
  onToolOutputCollapsedAtEnd?: () => void;
  /** Receives the list's viewport when it mounts; the returned cleanup runs when it goes away. */
  onViewportAttach?: (viewport: TimelineViewport) => () => void;
  onFooterGrow?: () => void;
  findOpen?: boolean;
  hideEmptyPlaceholder?: boolean;
  loading?: boolean;
  /** Composer space to center the empty state against; held steady through collapse. */
  emptyPlaceholderInset: number;
  topFadeEnabled?: boolean;
  historyControls?: MessagesTimelineHistoryControls | undefined;
  hostImageUrl?: TimelineRowSharedState["hostImageUrl"];
  renderHtmlRender?: TimelineRowSharedState["renderHtmlRender"];
  turnItemSource?: TimelineRowSharedState["turnItemSource"];
  pinnedMessages?: ReadonlyArray<ThreadPinnedMessage>;
  onTogglePinnedMessage?: (projectedItem: PinnableProjectedItem, pinned: boolean) => void;
  pinNavigation?: PinNavigation;
  messageJump?: MessageJump | null;
  onMessageJumpFailed?: MessageJumpHandlers["fail"];
  shortcutsRef?: Ref<TimelineShortcuts | null>;
  findExpanded?: boolean;
  findQuery?: string;
  activeFindMatch?: ThreadFindMatch | null;
  findNavigationId?: number;
}

export interface TimelineShortcuts {
  /** Returns `false` when the thread has no user messages to step between. */
  readonly step: (delta: -1 | 1, repeat: boolean) => boolean;
  readonly citeSelection: (event: KeyboardEvent | null) => boolean;
  /** The pending approval shown highest: inline rows first, then the footer. */
  readonly firstPendingApproval: () => PendingApproval | null;
}

export function MessagesTimeline({
  awaitingSync = false,
  ...props
}: MessagesTimelineProps & {
  /** The entries are a kept copy shown as live, which its sync has not confirmed yet. */
  readonly awaitingSync?: boolean;
}) {
  const find = useContext(ThreadFindTimelineContext);
  const findOpen = find?.findOpen ?? props.findOpen;
  const liveFollowEnabled = !findOpen && props.liveFollowEnabled;
  // Entries that replace a syncing copy as the sync ends are its catch-up, not live growth: a
  // followed end follows them instantly, as it does while syncing, until the list has laid them
  // out. Tracked here so a sync re-renders the timeline only for such a catch-up.
  const ownerWindow = useOwnerWindow();
  const syncing = props.syncing === true || awaitingSync;
  const listKey = props.displayThreadKey ?? props.routeThreadKey;
  const entries = props.timelineEntries;
  const [syncingCopy, setSyncingCopy] = useState(() => (syncing ? { listKey, entries } : null));
  const [catchingUp, setCatchingUp] = useState(false);
  if (
    syncing
      ? syncingCopy?.listKey !== listKey || syncingCopy.entries !== entries
      : syncingCopy !== null
  ) {
    setSyncingCopy(syncing ? { listKey, entries } : null);
    const caughtUp =
      !syncing &&
      syncingCopy?.listKey === listKey &&
      syncingCopy.entries !== entries &&
      props.isWorking &&
      liveFollowEnabled;
    if (caughtUp !== catchingUp) setCatchingUp(caughtUp);
  }
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- LegendList lays the catch-up rows out in its layout effects and reports nothing when their total size is unchanged; the next frame sees them laid out
  useLayoutEffect(() => {
    if (!catchingUp) return;
    const frame = ownerWindow.requestAnimationFrame(() => setCatchingUp(false));
    return () => ownerWindow.cancelAnimationFrame(frame);
  }, [catchingUp, ownerWindow]);
  return (
    <McpServerIconsProvider environmentId={props.activeThreadEnvironmentId}>
      <ConversationTimeline
        {...props}
        {...find}
        liveFollowEnabled={liveFollowEnabled}
        catchingUp={catchingUp}
      />
    </McpServerIconsProvider>
  );
}

const ConversationTimeline = memo(function ConversationTimeline({
  pendingApprovals = EMPTY_PENDING_APPROVALS,
  heldApprovalRequestIds,
  respondingRequestIds = EMPTY_RESPONDING_REQUEST_IDS,
  approvalAnswers,
  canOperateThread = false,
  onRespondToApproval,
  citationRequest = null,
  citationHistory = CITED_HISTORY_LOADING,
  onCiteAssistantText,
  onAskAssistantTextInSideChat,
  onReplyToResponse,
  isWorking,
  syncing = false,
  stale = false,
  catchingUp = false,
  runlessWorkActive = false,
  activeTurnStartedAt = null,
  providerStartingLabel = null,
  providerStarting = null,
  worktreeSetup = null,
  footer = null,
  footerStatus = null,
  onCancelWorktreeSetup,
  retryableWorkspacePreparationRunIds = EMPTY_RUN_IDS,
  onRetryWorkspacePreparation,
  onSkipWorktree,
  onSkipScript,
  onOpenWorktreeSetupTerminal,
  isPreparingWorktree = false,
  isCompacting = false,
  compactionStartedAt = null,
  awaitingUser = null,
  awaitingRequestId = null,
  listRef,
  timelineEntries,
  findOpen = false,
  findExpanded = false,
  findQuery = "",
  activeFindMatch = null,
  findNavigationId = 0,
  latestRun,
  announcedRun = null,
  detailBehindShell = false,
  runningRunId = null,
  turnDiffSummaries,
  routeThreadKey,
  displayThreadKey,
  announceTurnStatus = true,
  onOpenToolDiff,
  onOpenThread,
  subagentRequests,
  workflowAgents,
  parentThreadLink = null,
  workflowOpening = null,
  onForkFromRun,
  supportsConversationRollback,
  threadStartCheckpointAvailable = false,
  availableRevertTurnCounts,
  onRevertToTurnCount,
  onUseArtifactTemplate = NOOP_USE_ARTIFACT_TEMPLATE,
  onSendAppMessage,
  onRunShellCommand,
  isRevertingCheckpoint,
  onImageExpand,
  onFileOpen = NOOP_OPEN_ATTACHMENT,
  onFileDownload = NOOP_OPEN_ATTACHMENT,
  activeThreadEnvironmentId,
  markdownCwd,
  resolvedTheme,
  timestampFormat,
  workspaceRoot,
  projectRoot = null,
  skills = EMPTY_TIMELINE_SKILLS,
  runs: runsProp,
  anchorMessageId,
  onAnchorReady,
  onAnchorSizeChanged,
  contentInsetEndAdjustment: composerInsetEnd,
  onIsAtEndChange,
  onContentOverflowChange,
  liveFollowEnabled,
  onToolOutputCollapsedAtEnd,
  onViewportAttach,
  onFooterGrow,
  hideEmptyPlaceholder = false,
  loading = false,
  emptyPlaceholderInset,
  topFadeEnabled = false,
  historyControls,
  hostImageUrl,
  renderHtmlRender,
  turnItemSource,
  pinnedMessages = EMPTY_PINNED_MESSAGES,
  onTogglePinnedMessage,
  pinNavigation,
  messageJump = null,
  onMessageJumpFailed = NOOP_MESSAGE_JUMP_FAILED,
  shortcutsRef,
}: MessagesTimelineProps & { readonly catchingUp?: boolean }) {
  const m = useMessages();
  const windowsHost = useAtomValue(
    serverEnvironment.configValueAtom(activeThreadEnvironmentId),
    (config) => config?.environment.platform.os === "windows",
  );
  const gt = useGT();
  const canvas = use(ChatCanvasTimelineContext);
  const previewEndInset = canvas?.previewEndInset;
  const contentInsetEndAdjustment =
    previewEndInset == null ? composerInsetEnd : Math.max(composerInsetEnd, previewEndInset);
  const listIdentityKey = displayThreadKey ?? routeThreadKey;
  // Keys typed outside every list reach each pane's viewport; only the focused pane's reacts.
  const isPaneInputOwner = usePaneInputOwner();
  // LegendList keys its WeakMap size cache by keyExtractor; a per-mount instance lets
  // unmounted timelines and their detached DOM be collected.
  const [keyExtractor] = useState(createTimelineKeyExtractor);
  const openAtLastUserMessage = useClientSettings(
    (settings) => settings.openThreadsAtLastUserMessage,
  );
  // The remembered position is a snapshot taken when the list identity changes;
  // scrolling keeps rewriting the stored entry, which must not move the restore.
  // Find open at the opening is part of the snapshot: opening find later
  // announces its own navigation (threadFindStore's announceOpening).
  const [listState, setListState] = useState(() => ({
    ...timelineListStateFor(listIdentityKey),
    findOpenAtOpening: findOpen,
  }));
  const [runFolds, setRunFolds] = useState(
    () => listState.rememberedPosition?.disclosures?.runs ?? INITIAL_RUN_FOLDS,
  );
  const [expandedAttemptIds, setExpandedAttemptIds] = useState<ReadonlySet<RunAttemptId>>(
    () => listState.rememberedPosition?.disclosures?.attempts ?? new Set(),
  );
  // A list that opens on a thread with find open takes the opening step below,
  // so the restore runs and releases follow once for find.
  const [positionedThreadKey, setPositionedThreadKey] = useState<string | null>(() =>
    listState.rememberedPosition?.atEnd === false || openAtLastUserMessage || findOpen
      ? null
      : listIdentityKey,
  );
  const restoringThreadPosition = positionedThreadKey !== listIdentityKey;
  const [alignedThreadKey, setAlignedThreadKey] = useState<string | null>(null);
  const ownerWindow = useOwnerWindow();
  const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [settlingListIdentity, setSettlingListIdentity] = useState<string | null>(listIdentityKey);
  const [playingAudioRows, setPlayingAudioRows] = useState<ReadonlyMap<HTMLAudioElement, string>>(
    () => new Map(),
  );
  const [fullscreenAppRowId, setFullscreenAppRowId] = useState<string | null>(null);
  let paintedRunFolds = runFolds;
  let paintedExpandedAttemptIds = expandedAttemptIds;
  const identityChanged = listState.identity !== listIdentityKey;
  const { rememberedPosition, workGroupViewState } = identityChanged
    ? timelineListStateFor(listIdentityKey)
    : listState;
  if (identityChanged) {
    setPlayingAudioRows(new Map());
    setListState({
      identity: listIdentityKey,
      rememberedPosition,
      workGroupViewState,
      findOpenAtOpening: findOpen,
    });
    setPositionedThreadKey(null);
    setSettlingListIdentity(listIdentityKey);
    // A viewer pinned in another thread must not keep live follow off here,
    // nor when that thread comes back.
    setFullscreenAppRowId(null);
    paintedRunFolds = rememberedPosition?.disclosures?.runs ?? INITIAL_RUN_FOLDS;
    paintedExpandedAttemptIds = rememberedPosition?.disclosures?.attempts ?? new Set();
    setRunFolds(paintedRunFolds);
    setExpandedAttemptIds(paintedExpandedAttemptIds);
  }
  const [workGroupDisclosures, beginWorkGroupTransition] = useWorkGroupDisclosures(
    listIdentityKey,
    rememberedPosition?.disclosures?.workGroups,
  );
  const rememberedWorkGroupIds = expandedWorkGroupIds(workGroupDisclosures);
  const citationThreadRef = parseScopedThreadKey(routeThreadKey);
  const openPullRequest = useOpenPrLink(citationThreadRef ?? undefined);
  const expandCitedRun = (runId: RunId) => {
    setRunFolds((folds) => expandRunFold(folds, runId));
  };
  const [minimapStripMap] = useState(() => new Map<string, HTMLSpanElement>());
  const disclosureSettleRef = useRef<{
    readonly cancel: () => void;
    readonly followingEnd: boolean;
  } | null>(null);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- cancels the pending disclosure settle wait on unmount
  useEffect(() => () => disclosureSettleRef.current?.cancel(), []);
  const endFollowAllowedRef = useRef(false);
  const visibleMinimapStrips = useRef(new Set<HTMLSpanElement>());
  const normalizedFindQuery = findQuery.trim();
  const findActive = findExpanded;

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- clears the list identity settle flag two animation frames after the new list paints
  useEffect(() => {
    if (settlingListIdentity === null) return;
    let second: number | null = null;
    const first = ownerWindow.requestAnimationFrame(() => {
      second = ownerWindow.requestAnimationFrame(() => {
        setSettlingListIdentity((current) => (current === settlingListIdentity ? null : current));
      });
    });
    return () => {
      ownerWindow.cancelAnimationFrame(first);
      if (second !== null) ownerWindow.cancelAnimationFrame(second);
    };
  }, [ownerWindow, settlingListIdentity]);

  const measureTimelineRow = (key: string) => {
    const state = listRef.current?.getState();
    const index = state?.indexByKey(key);
    if (state === undefined || index === undefined) return null;
    return { size: state.sizeAtIndex(index), element: state.elementAtIndex(index) };
  };

  const preserveDisclosurePosition = useStableCallback(
    (
      anchorKey: string,
      collapsed = false,
      resizingKey: string = anchorKey,
      pauseLiveFollow = false,
    ) => {
      const pending = disclosureSettleRef.current;
      pending?.cancel();
      // Rows streamed in while the row resizes push the end away, so the toggle-time
      // position decides whether a close returns to the live edge.
      const followingEnd =
        pending?.followingEnd === true ||
        resolveTimelineIsAtEnd(listRef.current?.getState()) === true;
      const cancel = waitForDisclosureSettle(
        () => measureTimelineRow(resizingKey),
        () => {
          disclosureSettleRef.current = null;
          if (!collapsed) return;
          const list = listRef.current;
          let atEnd = resolveTimelineIsAtEnd(list?.getState()) === true;
          if (!atEnd && followingEnd && endFollowAllowedRef.current && list) {
            void list.scrollToEnd({ animated: false });
            atEnd = true;
          }
          if (atEnd) onToolOutputCollapsedAtEnd?.();
        },
      );
      disclosureSettleRef.current = { cancel, followingEnd };
      const list = listRef.current;
      // An anchor ends end-follow until the reader scrolls, so a streaming turn keeps the live end.
      if (!list || (!pauseLiveFollow && isWorking && list.getState().isFollowingEnd)) return;
      // A close at the live edge settles back at the end; an anchor would fight
      // the shrinking end on every frame of the way there.
      if (collapsed && followingEnd && endFollowAllowedRef.current) return;
      list.cancelScroll();
      list.anchorVisibleContent({ key: anchorKey });
    },
  );
  const onToggleWorkEntry = useStableCallback((anchorKey: string, collapsed: boolean) => {
    preserveDisclosurePosition(anchorKey, collapsed);
  });
  const onDisclosureToggle: TimelineDisclosureToggle = (target, closing) => {
    if (!(target instanceof Element)) return;
    const rowId = target.closest<HTMLElement>("[data-timeline-row-id]")?.dataset.timelineRowId;
    if (rowId !== undefined) preserveDisclosurePosition(rowId, closing);
  };

  const onToggleTurnFold = (runId: RunId) => {
    preserveDisclosurePosition(`turn-fold:${runId}`);
    setRunFolds((folds) => toggleRunFold(folds, runId));
  };
  const onToggleWorkGroup = (
    groupId: string,
    anchorKey: string,
    resizingKey = workGroupDetailsRowId(groupId),
  ) => {
    const transition = nextWorkGroupTransition(workGroupDisclosures.get(groupId));
    preserveDisclosurePosition(anchorKey, transition === "closing", resizingKey, true);
    beginWorkGroupTransition(groupId, transition);
  };
  const onToggleAttemptFold = (attemptId: RunAttemptId) => {
    preserveDisclosurePosition(`attempt-fold:${attemptId}`);
    setExpandedAttemptIds((existing) => {
      const next = new Set(existing);
      if (next.has(attemptId)) {
        next.delete(attemptId);
      } else {
        next.add(attemptId);
      }
      return next;
    });
  };

  const previousLatestRunRef = useRef({ identity: listIdentityKey, run: latestRun });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- folds the superseded run and opens an interrupted one when the server's latest run changes; the previous run is a ref
  useEffect(() => {
    const { identity, run: previous } = previousLatestRunRef.current;
    previousLatestRunRef.current = { identity: listIdentityKey, run: latestRun };
    if (identity !== listIdentityKey || !latestRun || previous?.runId === undefined) {
      return;
    }
    setRunFolds((folds) => runFoldsAfterLatestRunChange(folds, previous, latestRun));
  }, [latestRun, listIdentityKey]);

  // Find shows Zen as `hideAll`, but Zen ignores this toggle either way.
  const foldBackgroundUpdates = useClientSettings(
    (settings) => settings.foldBackgroundUpdates && settings.toolCallVisibility !== "zen",
  );
  const screenReaderAnnouncements = useClientSettings(
    (settings) => settings.screenReaderAnnouncements,
  );
  const preferredToolCallVisibility = useClientSettings((settings) => settings.toolCallVisibility);
  const toolCallVisibility =
    findOpen && preferredToolCallVisibility === "zen" ? "hideAll" : preferredToolCallVisibility;
  const foldLookupInput = {
    timelineEntries,
    latestRun,
    runningRunId,
    isWorking,
    runlessWorkActive,
    toolCallVisibility,
  };
  const findFoldRunIds = findActive ? timelineTurnFoldRunIdsByEntryId(foldLookupInput, m) : null;
  const activeFindRunId =
    findActive && activeFindMatch ? findFoldRunIds?.get(activeFindMatch.entryId) : undefined;
  const [expandedFindRunId, setExpandedFindRunId] = useState<RunId | undefined>();
  if (expandedFindRunId !== activeFindRunId) {
    setExpandedFindRunId(activeFindRunId);
    if (activeFindRunId) {
      setRunFolds((folds) => expandRunFold(folds, activeFindRunId));
    }
  }
  // A cited response folded inside a turn opens its fold once per activation;
  // the user can fold it again. Only a citation that can still land opens one.
  // The marker stops the O(entries) fold lookup once the entry is found, since
  // the href stays in the URL after the citation settles.
  const [citationExpandedFor, setCitationExpandedFor] = useState<string | null>(null);
  // Back/Forward can restore an earlier activation key, so the marker clears
  // between activations and a revisit opens the fold again.
  if (!citationRequest && citationExpandedFor !== null) setCitationExpandedFor(null);
  const citedEntry =
    citationRequest &&
    citationExpandedFor !== citationRequest.key &&
    citationHistory._tag !== "failed"
      ? timelineEntries.find(
          (entry) =>
            (entry.kind === "message" &&
              entry.message.role === "assistant" &&
              entry.message.id === citationRequest.citation.messageId) ||
            ((entry.kind === "html-render" || entry.kind === "sent-message") &&
              entry.id === citationRequest.citation.messageId),
        )
      : undefined;
  if (citationRequest && citedEntry) {
    const citedRunId = (findFoldRunIds ?? timelineTurnFoldRunIdsByEntryId(foldLookupInput, m)).get(
      citedEntry.id,
    );
    setCitationExpandedFor(citationRequest.key);
    if (citedRunId) {
      setRunFolds((folds) => expandRunFold(folds, citedRunId));
    }
    const citedAttempt = citedEntry.attempt;
    if (citedAttempt?.status === "superseded") {
      setExpandedAttemptIds((previous) =>
        previous.has(citedAttempt.id) ? previous : new Set(previous).add(citedAttempt.id),
      );
    }
  }
  const { expandedRunIds } = activeFindRunId
    ? expandRunFold(paintedRunFolds, activeFindRunId)
    : paintedRunFolds;

  const activeFindAttemptId = activeFindMatch
    ? timelineEntries.find((entry) => entry.id === activeFindMatch.entryId)?.attempt?.id
    : undefined;
  const [expandedFindAttemptId, setExpandedFindAttemptId] = useState<RunAttemptId | undefined>();
  if (expandedFindAttemptId !== activeFindAttemptId) {
    setExpandedFindAttemptId(activeFindAttemptId);
    if (activeFindAttemptId) {
      setExpandedAttemptIds((previous) =>
        previous.has(activeFindAttemptId) ? previous : new Set(previous).add(activeFindAttemptId),
      );
    }
  }
  const visibleExpandedAttemptIds =
    activeFindAttemptId && !paintedExpandedAttemptIds.has(activeFindAttemptId)
      ? new Set(paintedExpandedAttemptIds).add(activeFindAttemptId)
      : paintedExpandedAttemptIds;

  const isVisiblePendingApproval = (approval: PendingApproval) =>
    !heldApprovalRequestIds?.has(approval.requestId);
  const pendingApprovalRequestIds = new Set(
    pendingApprovals.filter(isVisiblePendingApproval).map((approval) => approval.requestId),
  );
  // The finished run the loaded history starts inside. A folded run's anchor is its start.
  const firstWork = timelineEntries.find((entry) => timelineEntryRunId(entry) !== null);
  const cutOffRunId =
    historyControls?.hasMoreHistory &&
    firstWork !== undefined &&
    !(firstWork.kind === "work" && firstWork.entry.projectedItem?.item.deferredWork)
      ? timelineEntryRunId(firstWork)
      : null;
  const cutOffRun = runsProp.find((run) => run.id === cutOffRunId && run.completedAt !== null);
  const rawRows = useIncrementalTimelineRows(`${listIdentityKey}\0${workspaceRoot ?? ""}`, {
    timelineEntries,
    pendingApprovalRequestIds,
    latestRun,
    cutOffRun,
    runningRunId,
    expandedRunIds,
    subagentRequests,
    workflowAgents,
    expandedAttemptIds: visibleExpandedAttemptIds,
    workGroupDisclosures,
    isWorking,
    stale,
    runlessWorkActive,
    activeTurnStartedAt,
    turnDiffSummaries,
    supportsConversationRollback,
    threadStartCheckpointAvailable,
    historyGaps: historyControls?.gaps?.length ? historyControls.gaps : undefined,
    availableRevertTurnCounts,
    worktreeSetup,
    toolCallVisibility,
    foldBackgroundUpdates,
    revealedMessageId: citationRequest?.citation.messageId ?? null,
    jumpMessageId: messageJump?.messageId ?? null,
  });
  const rows = useExitingWorktreeSetupRow(useStableRows(rawRows, listIdentityKey), listIdentityKey);
  // A long turn can page its user message out; that thread opens at the end like any other.
  const anchorLastUserMessage =
    openAtLastUserMessage &&
    rememberedPosition?.atEnd !== false &&
    lastUserMessageRowIndex(rows) >= 0;
  const opensAwayFromEnd = rememberedPosition?.atEnd === false || anchorLastUserMessage;
  const matchedApprovalRequestIds = new Set<string>();
  for (const row of pendingApprovalRequestIds.size > 0 ? rows : []) {
    const entries =
      row.kind === "work" ? row.groupedEntries : row.kind === "work-live" ? [row.entry] : [];
    for (const entry of entries) {
      const item = entry.projectedItem?.item;
      if (item?.type === "approval_request") matchedApprovalRequestIds.add(item.requestId);
    }
  }
  const unmatchedPendingApprovals = pendingApprovals.filter(
    (approval) =>
      isVisiblePendingApproval(approval) && !matchedApprovalRequestIds.has(approval.requestId),
  );
  // Run status/timestamps churn on every stream event; the shared row context
  // must not change with them or every timeline row re-renders per event.
  const runs = useStableHandoffRuns(runsProp);
  const pinnedItemIds = new Set(pinnedMessages.map((pin) => pin.itemId));
  const minimapItems = deriveTimelineMinimapItems(rows, timelineEntries, pinnedMessages);
  const minimapRowIndices = minimapItems.map((item) => item.rowIndex);

  const restoreRowIndex = restoringThreadPosition
    ? (resolveTimelineOpeningTarget(rows, rememberedPosition, anchorLastUserMessage)?.index ?? -1)
    : -1;
  const restoringAlwaysRender =
    restoringThreadPosition && restoreRowIndex >= 0 ? { indices: [restoreRowIndex] } : undefined;
  const empty =
    rows.length === 0 &&
    unmatchedPendingApprovals.length === 0 &&
    !isWorking &&
    parentThreadLink === null &&
    historyControls === undefined &&
    footer === null;
  const loadingTimeline = timelineEntries.length === 0 && loading;
  const [listOpening, setListOpening] = useState<TimelineListOpening>(() =>
    nextListOpening({ mounted: false }, !empty && !loadingTimeline, listIdentityKey),
  );
  const listMounted = loadingTimeline ? listOpening.mounted : !empty;
  const nextOpening = nextListOpening(listOpening, listMounted, listIdentityKey);
  if (nextOpening !== listOpening) setListOpening(nextOpening);
  const listOpenedOn = nextOpening.mounted ? nextOpening.identity : null;
  const viewportRef = useRef<TimelineViewport | null>(null);
  // The list can attach twice on a cold open; a restore holding the first viewport would
  // release follow where nothing listens.
  const [attachedViewport, setAttachedViewport] = useState<TimelineViewport | null>(null);
  const navigateTimeline = () => viewportRef.current?.navigate({ releasesFollow: true });
  const restoreReady = restoringThreadPosition && rows.length > 0;
  const reportLeftEnd = useStableCallback(() => onIsAtEndChange(false));
  // A find jump is the reader's navigation only once it leaves the end: a match in the end
  // band keeps following. The DOM is read because LegendList's scroll state lags a frame.
  const releaseFollowAfterFindJump = () => {
    const node = viewportRef.current?.scrollNode;
    const leftEnd =
      node !== undefined &&
      resolveTimelineIsAtEnd({
        contentLength: node.scrollHeight,
        scroll: node.scrollTop,
        scrollLength: node.clientHeight,
      }) === false;
    if (!leftEnd) return;
    navigateTimeline();
    reportLeftEnd();
  };
  const [heldOpeningTarget, setHeldOpeningTarget] = useState<{
    readonly identity: string;
    readonly target: TimelineRowTarget;
  } | null>(null);
  // Another thread, a sent message or a citation jump owns the position from then on.
  if (
    heldOpeningTarget &&
    (heldOpeningTarget.identity !== listIdentityKey ||
      anchorMessageId !== null ||
      citationRequest !== null)
  ) {
    setHeldOpeningTarget(null);
  }
  // Z: syncs LegendList's scroll position with which thread it shows. The list
  // is not keyed per thread and reports no "new data" event, and the restore
  // must land before paint, after LegendList's own layout effects applied the
  // new data. A citation request that arrives mid-restore takes over.
  const [minimapPosition] = useState(createTimelineMinimapPosition);
  const refreshMinimap = useStableCallback(() => {
    const state = listRef.current?.getState?.();
    if (restoringThreadPosition || state?.data !== rows) return;
    if (!state || minimapItems.length === 0) {
      return;
    }

    const firstBufferedIndex = state.startBuffered;
    const firstBufferedRow: HTMLElement | undefined =
      firstBufferedIndex == null ? undefined : state.elementAtIndex(firstBufferedIndex);
    const firstBufferedTop =
      firstBufferedIndex == null ? undefined : state.positionAtIndex(firstBufferedIndex);
    const viewport = listRef.current?.getScrollableNode() ?? undefined;
    // Cached row positions exclude the header and pending scroll adjustments.
    const scroll =
      firstBufferedRow && viewport && firstBufferedTop !== undefined
        ? firstBufferedTop +
          viewport.getBoundingClientRect().top -
          firstBufferedRow.getBoundingClientRect().top
        : state.scroll;
    const visibleRange = resolveTimelineMinimapVisibleRange({ ...state, scroll });
    // Long threads share a strip between items; it is in view if any of them is.
    const stripsInView = new Set<HTMLSpanElement>();
    for (const [index, item] of minimapItems.entries()) {
      const inView = isTimelineMinimapTurnVisible(
        item.rowIndex,
        minimapItems[index + 1]?.rowIndex,
        visibleRange.start,
        visibleRange.end,
      );
      if (!inView) continue;
      const strip = minimapStripMap.get(item.id);
      if (strip) stripsInView.add(strip);
    }
    for (const strip of visibleMinimapStrips.current) {
      if (!stripsInView.has(strip)) strip.dataset.inView = "false";
    }
    for (const strip of stripsInView) {
      if (strip.dataset.inView !== "true") strip.dataset.inView = "true";
    }
    visibleMinimapStrips.current = stripsInView;
    // Ignore rows ending within the offset minimap navigation leaves above its target, or
    // Next turn keeps retargeting the same row. 1px absorbs device-pixel scroll rounding.
    const currentInset = TIMELINE_MINIMAP_TARGET_OFFSET + 1;
    const currentRange = resolveTimelineMinimapVisibleRange({
      ...state,
      scroll: scroll + currentInset,
      scrollLength: state.scrollLength - currentInset,
    });
    const nextCurrentIndex = resolveTimelineMinimapCurrentIndex({
      visibleStart: currentRange.start,
      visibleEnd: currentRange.end,
      rowIndices: minimapRowIndices,
    });
    minimapPosition.setState({
      currentIndex: nextCurrentIndex,
      // The exact bottom, not the follow re-arm zone: Next can still scroll inside that zone.
      atEnd:
        viewport !== undefined &&
        viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 1,
    });
  });

  const minimapRefreshFrameRef = useRef<number | null>(null);
  const scheduleMinimapRefresh = useStableCallback(() => {
    if (minimapRefreshFrameRef.current !== null) return;
    // LegendList recycles row containers before React commits their positions.
    minimapRefreshFrameRef.current = ownerWindow.requestAnimationFrame(() => {
      minimapRefreshFrameRef.current = null;
      refreshMinimap();
    });
  });

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- the minimap skips refreshes until the restore commits, and the restore can land without a scroll event
  useLayoutEffect(() => {
    if (!restoringThreadPosition) scheduleMinimapRefresh();
  }, [restoringThreadPosition, scheduleMinimapRefresh]);

  const onTimelinePositioned = useStableCallback((threadKey: string) => {
    setPositionedThreadKey(threadKey);
    scheduleMinimapRefresh();
  });
  const { findOpenAtOpening } = identityChanged ? { findOpenAtOpening: findOpen } : listState;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- restores LegendList's scroll position for the shown thread before paint, after the list's own layout
  useLayoutEffect(() => {
    const list = listRef.current;
    const viewport = attachedViewport;
    if (!restoreReady || !list || !viewport) return;
    return startTimelinePositionRestore({
      list,
      viewport,
      listIdentityKey,
      listOpenedOn,
      rememberedPosition,
      anchorLastUserMessage,
      citationPending: citationRequest !== null,
      releaseForFind: findOpenAtOpening,
      onLeftEnd: reportLeftEnd,
      onAnchored: (target) => setHeldOpeningTarget({ identity: listIdentityKey, target }),
      onAligned: () => setAlignedThreadKey(listIdentityKey),
      onPositioned: onTimelinePositioned,
    });
  }, [
    anchorLastUserMessage,
    attachedViewport,
    citationRequest,
    findOpenAtOpening,
    listIdentityKey,
    listOpenedOn,
    listRef,
    onTimelinePositioned,
    rememberedPosition,
    reportLeftEnd,
    restoreReady,
  ]);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- keeps the opening user message in place as LegendList's rows resize after the restore
  useLayoutEffect(() => {
    const list = listRef.current;
    const viewport = attachedViewport;
    if (!heldOpeningTarget || heldOpeningTarget.identity !== listIdentityKey || !list || !viewport)
      return;
    return holdTimelineRowTarget({
      list,
      viewport,
      target: heldOpeningTarget.target,
      onDone: () => setHeldOpeningTarget(null),
    });
  }, [attachedViewport, heldOpeningTarget, listIdentityKey, listRef]);

  const [timelineViewportElement, setTimelineViewportElement] = useState<HTMLDivElement | null>(
    null,
  );
  const turnFoldRunIdOf = (entryId: string) =>
    (findFoldRunIds ?? timelineTurnFoldRunIdsByEntryId(foldLookupInput, m)).get(entryId);
  const [timelineScrollNode, setTimelineScrollNode] = useState<HTMLElement | null>(null);
  const {
    target: readyCitationRequest,
    positioning: citationPositioning,
    onListLoad: onCitationListLoad,
    alwaysRender: citationAlwaysRender,
  } = useAssistantCitationTarget({
    request: citationRequest,
    phase: citationRequest
      ? resolveCitationPhase({
          history: citationHistory,
          messageId: citationRequest.citation.messageId,
          entries: timelineEntries,
          rows,
        })
      : null,
    viewport: timelineViewportElement,
    onManualNavigation: navigateTimeline,
  });
  const [findListReady, setFindListReady] = useState(false);
  const [prefetchHistory] = useState(createThreadHistoryPrefetcher);
  const handleHistoryPrefetch = () => {
    const state = listRef.current?.getState();
    if (
      (rows.length > 0 && (!findListReady || restoringThreadPosition)) ||
      findActive ||
      citationPositioning ||
      state?.data !== rows
    )
      return;
    prefetchHistory(listIdentityKey, historyControls, state);
  };
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- schedules a frame that prefetches older thread history from LegendList's rendered state
  useEffect(() => {
    const frame = ownerWindow.requestAnimationFrame(handleHistoryPrefetch);
    return () => ownerWindow.cancelAnimationFrame(frame);
  }, [handleHistoryPrefetch, ownerWindow]);
  const handleListLoad = () => {
    onCitationListLoad();
    setFindListReady(true);
  };
  const onAppFullscreenChange = (rowId: string, fullscreen: boolean) => {
    setFullscreenAppRowId((current) => (fullscreen ? rowId : current === rowId ? null : current));
  };
  const selectionToolbarRef = useRef<AssistantSelectionToolbarHandle>(null);
  const onHtmlRenderSelection: TimelineRowSharedState["onHtmlRenderSelection"] = (
    messageId,
    report,
  ) => selectionToolbarRef.current?.reportRenderSelection(messageId, report);
  const selectedRowIds = useSelectedTimelineRowIds(timelineViewportElement);
  const alwaysRenderIndices = [
    ...(restoringAlwaysRender?.indices ?? []),
    ...timelineRowSpanIndices(rows, selectedRowIds),
  ];
  // Screen readers can only reach headings in the DOM. Keeping the first and
  // last messages mounted lets heading navigation wrap to either end.
  const firstMessageRow = rows.find(isMessageRow);
  const lastMessageRow = rows.findLast(isMessageRow);
  const alwaysRenderKeys = [
    ...(firstMessageRow ? [firstMessageRow.id] : []),
    ...(lastMessageRow && lastMessageRow !== firstMessageRow ? [lastMessageRow.id] : []),
    ...(citationAlwaysRender?.keys ?? []),
    ...(fullscreenAppRowId === null ? [] : [fullscreenAppRowId]),
    ...new Set(
      [...playingAudioRows].flatMap(([audio, rowId]) => (audio.isConnected ? [rowId] : [])),
    ),
  ];
  const alwaysRender =
    alwaysRenderIndices.length === 0 && alwaysRenderKeys.length === 0
      ? undefined
      : {
          ...(alwaysRenderIndices.length === 0 ? {} : { indices: alwaysRenderIndices }),
          ...(alwaysRenderKeys.length === 0 ? {} : { keys: alwaysRenderKeys }),
        };
  const [minimapGutter, setMinimapGutter] = useState<number | null>(null);
  const handleAnchorReady = (info: { anchorIndex: number | undefined }) => {
    if (anchorMessageId !== null && info.anchorIndex !== undefined) {
      onAnchorReady(anchorMessageId, info.anchorIndex);
    }
  };
  const handleAnchorSizeChanged = (size: number) => {
    if (anchorMessageId !== null) {
      onAnchorSizeChanged(anchorMessageId, size);
    }
  };
  // Rows that are not loaded may hold the thread's first message, so a message sent below them is
  // a follow-up. Remembered per message: loading that history later must not pin it after all.
  const [followUpAnchorId, setFollowUpAnchorId] = useState<MessageId | null>(null);
  const anchorIsFollowUp =
    anchorMessageId !== null &&
    (followUpAnchorId === anchorMessageId || historyControls?.hasMoreHistory === true);
  if (anchorIsFollowUp && followUpAnchorId !== anchorMessageId) {
    setFollowUpAnchorId(anchorMessageId);
  }
  const anchoredEndSpaceConfig = resolveChatListAnchoredEndSpace(
    rows,
    anchorIsFollowUp ? null : anchorMessageId,
    (row) => (row.kind === "message" && row.message.role === "user" ? row.message.id : null),
    { anchorOffset: CHAT_TIMELINE_ANCHOR_OFFSET },
  );
  const anchoredEndSpace = anchoredEndSpaceConfig
    ? {
        ...anchoredEndSpaceConfig,
        onReady: handleAnchorReady,
        onSizeChanged: handleAnchorSizeChanged,
      }
    : undefined;
  const maintainVisibleContentPosition = {
    data: true,
    size: true,
  };
  const measureContentOverflow = () =>
    timelineContentOverflowsViewport(listRef.current?.getState?.(), {
      composerInset: contentInsetEndAdjustment,
      anchorOffset: CHAT_TIMELINE_ANCHOR_OFFSET,
    });
  // LegendList lays rows out from layout effects, so a read on the next frame
  // sees the settled positions.
  const contentOverflowFrameRef = useRef<number | null>(null);
  const cancelContentOverflowFrame = () => {
    if (contentOverflowFrameRef.current !== null) {
      ownerWindow.cancelAnimationFrame(contentOverflowFrameRef.current);
      contentOverflowFrameRef.current = null;
    }
  };
  const reportContentOverflow = () => {
    if (!onContentOverflowChange || contentOverflowFrameRef.current !== null) return;
    contentOverflowFrameRef.current = ownerWindow.requestAnimationFrame(() => {
      contentOverflowFrameRef.current = null;
      onContentOverflowChange(measureContentOverflow());
    });
  };
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- cancels the pending content overflow measurement frame on cleanup
  useEffect(() => cancelContentOverflowFrame, [cancelContentOverflowFrame]);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- measures LegendList's content overflow before paint and reports it to the parent
  useLayoutEffect(() => {
    cancelContentOverflowFrame();
    onContentOverflowChange?.(measureContentOverflow());
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- rows.length and layout inputs trigger a re-measure; the effect reads them through the DOM
  }, [cancelContentOverflowFrame, measureContentOverflow, onContentOverflowChange, rows.length]);

  const handleScroll = () => {
    handleHistoryPrefetch();
    const state = listRef.current?.getState?.();
    if (restoringThreadPosition || state?.data !== rows) return;
    // A thread left scrolled up can reopen on an old copy too short to scroll. Its end is not
    // one the reader reached, so it must not re-arm follow or replace the remembered position.
    if (!(syncing && !liveFollowEnabled && timelineEndBandCoversScrollRange(state))) {
      const isAtEnd = resolveTimelineIsAtEnd(state);
      const position = state?.data?.length ? resolveWorkGroupScrollAnchor(state) : undefined;
      if (position && state && isAtEnd !== undefined) {
        const index = state.indexByKey(position.rowId);
        const row = index === undefined ? undefined : state.elementAtIndex(index);
        const element = listRef.current?.getScrollableNode();
        if (row && element) {
          rememberTimelinePosition(
            listIdentityKey,
            {
              ...position,
              offsetWithinRow:
                element.getBoundingClientRect().top - row.getBoundingClientRect().top,
              scrollOffset: element.scrollTop,
              atEnd: isAtEnd,
              disclosures: {
                runs: paintedRunFolds,
                workGroups: rememberedWorkGroupIds,
                attempts: paintedExpandedAttemptIds,
                workGroupState: workGroupViewState,
              },
            },
            liveFollowEnabled && !anchoredEndSpace,
          );
        }
      }
      if (isAtEnd !== undefined && !citationPositioning) {
        onIsAtEndChange(isAtEnd);
      }
    }
    reportContentOverflow();
    scheduleMinimapRefresh();
  };
  const handleScrollStable = useStableCallback(handleScroll);
  const citationPositioningIdentityRef = useRef<string | null>(null);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- citation positioning suppresses onIsAtEndChange during scroll, and settling emits no further scroll event
  useLayoutEffect(() => {
    if (citationPositioning) {
      citationPositioningIdentityRef.current = listIdentityKey;
      return;
    }
    const settledSameThread = citationPositioningIdentityRef.current === listIdentityKey;
    citationPositioningIdentityRef.current = null;
    if (settledSameThread) handleScrollStable();
  }, [citationPositioning, handleScrollStable, listIdentityKey]);

  const endFollowAllowed = !(
    citationPositioning ||
    (restoringThreadPosition && opensAwayFromEnd) ||
    anchoredEndSpace ||
    !liveFollowEnabled
  );
  const resizePin = useTimelineResizePin({
    listRef,
    rows,
    contentInsetEndAdjustment,
    enabled: endFollowAllowed && fullscreenAppRowId === null,
    smooth:
      isWorking &&
      !syncing &&
      !prefersReducedMotion &&
      settlingListIdentity === null &&
      !catchingUp,
  });
  const handleItemSizeChanged = useStableCallback(() => {
    reportContentOverflow();
    scheduleMinimapRefresh();
    resizePin.onItemResize();
  });

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- cancels the pending minimap refresh frame on unmount
  useEffect(
    () => () => {
      if (minimapRefreshFrameRef.current !== null) {
        ownerWindow.cancelAnimationFrame(minimapRefreshFrameRef.current);
        minimapRefreshFrameRef.current = null;
      }
    },
    [ownerWindow],
  );

  const savedLiveFollowEnabledRef = useRef(liveFollowEnabled);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- re-reads LegendList's scroll state before paint when live follow turns off
  useLayoutEffect(() => {
    const wasFollowing = savedLiveFollowEnabledRef.current;
    savedLiveFollowEnabledRef.current = liveFollowEnabled;
    if (wasFollowing && !liveFollowEnabled) handleScroll();
  }, [handleScroll, liveFollowEnabled]);

  const laneProbeRef = useRef<HTMLDivElement | null>(null);
  const measureTimelineGutter = (
    viewportElement: HTMLElement,
    observedLane?: HTMLElement | null,
  ) => {
    const lane =
      observedLane ??
      laneProbeRef.current ??
      viewportElement.querySelector<HTMLElement>("[data-timeline-root]");
    // ChatCanvas can shift the lane off center, so measure the gutter the minimap sits in.
    const sideGutter = lane
      ? lane.getBoundingClientRect().left - viewportElement.getBoundingClientRect().left
      : null;
    setMinimapGutter(sideGutter);
  };
  // Rows added, removed or rewrapped change the content size, which moves the
  // scroll position and the overflow.
  const handleContentSizeChanged = useStableCallback(() => handleScroll());
  // The content lane only moves or changes width with the viewport, the chat
  // width setting or the canvas insets (which resize its row frame), never with
  // streamed content; measuring per content frame would force a layout on every chunk.
  const measuredLaneWidthRef = useRef<string | null>(null);
  // A stable ref, so rows keep one observer across streamed renders.
  const observeLaneWidth = useStableCallback((lane: HTMLDivElement | null) => {
    laneProbeRef.current = lane;
    const frame = lane?.parentElement;
    if (!lane || !frame) return;
    return observeResize([frame, lane], () => {
      const laneWidth = lane.clientWidth;
      resizePin.onLaneWidthChange(laneWidth);
      const widths = `${frame.clientWidth}:${laneWidth}`;
      if (widths === measuredLaneWidthRef.current) return;
      measuredLaneWidthRef.current = widths;
      const viewportElement = lane.closest<HTMLElement>("[data-assistant-citation-viewport]");
      if (viewportElement) measureTimelineGutter(viewportElement, lane);
    });
  });
  const attachTimelineViewportElement = (viewportElement: HTMLDivElement | null) => {
    setTimelineViewportElement(viewportElement);
    if (!viewportElement) return;
    const stopObserving = observeResize(viewportElement, () => {
      measureTimelineGutter(viewportElement);
      reportContentOverflow();
      scheduleMinimapRefresh();
    });
    return () => {
      stopObserving();
      setTimelineViewportElement(null);
    };
  };

  // Built from props after the last hook so the compiler can memoize the row context; a map
  // made before a hook would rebuild it, and re-render every row, on each streamed update.
  const pendingApprovalsByRequestId = new Map(
    pendingApprovals
      .filter(isVisiblePendingApproval)
      .map((approval) => [approval.requestId, approval]),
  );
  const sharedState: TimelineRowSharedState = {
    stale,
    pendingApprovals: pendingApprovalsByRequestId,
    respondingRequestIds,
    approvalAnswers,
    canOperateThread,
    onRespondToApproval,
    hostImageUrl,
    renderHtmlRender,
    turnItemSource,
    citationRequest: readyCitationRequest,
    onReplyToResponse,
    listRef,
    timestampFormat,
    routeThreadKey,
    threadRef: citationThreadRef,
    markdownCwd,
    resolvedTheme,
    workspaceRoot,
    projectRoot,
    windowsHost,
    skills,
    runs,
    activeThreadEnvironmentId,
    onRevertToTurnCount,
    onRunShellCommand,
    findActive,
    onImageExpand,
    onFileOpen,
    onUseArtifactTemplate,
    onSendAppMessage,
    onAppFullscreenChange,
    onHtmlRenderSelection,
    onFileDownload,
    openPullRequest,
    onOpenToolDiff,
    onOpenThread: onOpenThread ?? null,
    subagentRequests,
    workflowOpening,
    onForkFromRun: onForkFromRun ?? null,
    pinnedItemIds,
    onTogglePinnedMessage: onTogglePinnedMessage ?? null,
    onToggleTurnFold,
    onToggleAttemptFold,
    onToggleWorkGroup,
    onToggleWorkEntry,
    onCancelWorktreeSetup: onCancelWorktreeSetup ?? null,
    retryableWorkspacePreparationRunIds,
    onRetryWorkspacePreparation: onRetryWorkspacePreparation ?? null,
    onSkipWorktree: onSkipWorktree ?? null,
    onSkipScript: onSkipScript ?? null,
    onOpenWorktreeSetupTerminal: onOpenWorktreeSetupTerminal ?? null,
    workGroupViewState,
  };
  const compactionAwaitingRow =
    isCompacting && !rows.some((row) => row.kind === "context-compaction" && row.active);
  const activityState: TimelineRowActivityState = {
    isWorking,
    isCompacting: compactionAwaitingRow,
    compactionStartedAt,
    isRevertingCheckpoint,
    awaitingUser: awaitingUser !== null,
    isPreparingWorktree,
    worktreeSetupLabel: resolveWorktreeSetupLabel(rows, isPreparingWorktree),
    providerStartingLabel,
    providerStarting,
    latestRunId: latestRun?.runId ?? null,
    liveAnswerPreview:
      isWorking && toolCallVisibility === "zen" ? liveAnswerPreview(timelineEntries) : null,
  };
  // Mounted in both the empty and filled timeline so a thread's first turn
  // starts from a baseline instead of a fresh, silent region.
  const activityAnnouncer = (
    <ThreadActivityAnnouncer
      threadKey={announceTurnStatus ? listIdentityKey : null}
      status={awaitingUser ?? (isWorking ? "working" : "idle")}
      requestId={awaitingRequestId}
      runId={announcedRun?.runId ?? null}
      runStatus={announcedRun?.status ?? null}
      detailBehind={detailBehindShell}
      level={screenReaderAnnouncements}
      entries={screenReaderAnnouncements === "status" ? EMPTY_TIMELINE_ENTRIES : timelineEntries}
      workspaceRoot={workspaceRoot}
      windowsHost={windowsHost}
    />
  );
  const sideThreadTrigger = useSideThreadTrigger();
  const parentAction = (() => {
    if (!parentThreadLink) return null;
    const { remote, threadId, sideChat } = parentThreadLink;
    if (remote) return remote.open && { onClick: remote.open };
    if (!onOpenThread) return null;
    return sideChat
      ? sideThreadTrigger((intent) => onOpenThread(threadId, undefined, intent))
      : { onClick: () => onOpenThread(threadId) };
  })();
  const listHeaderLeadingContent =
    parentThreadLink === null ? (
      topFadeEnabled ? (
        TIMELINE_LIST_FADE_HEADER
      ) : (
        TIMELINE_LIST_HEADER
      )
    ) : (
      <div className="messages-timeline-row-frame">
        <div className="chat-content-lane pt-1 sm:pt-2">
          <TimelineSystemDivider
            label={
              parentThreadLink.sideChat
                ? gt({
                    context: "divider label; the parent thread title follows as a link",
                  })`Context from`
                : gt({
                    context: "divider label; the parent thread title follows as a link",
                  })`Subagent of`
            }
            detail={
              parentThreadLink.remote === undefined ||
              parentThreadLink.remote.environmentLabel === ""
                ? parentThreadLink.title
                : gt`${{ title: parentThreadLink.title }} on ${{ environment: parentThreadLink.remote.environmentLabel }}`
            }
            icon={parentThreadLink.sideChat ? MessagesSquareIcon : BotIcon}
            {...(parentAction === null
              ? {}
              : { actionLabel: gt`Open parent thread`, action: parentAction })}
          />
        </div>
      </div>
    );
  const listHeader = (
    <>
      {parentThreadLink === null ? listHeaderLeadingContent : null}
      {historyControls ? <TimelineHistoryControl {...historyControls} /> : null}
      {parentThreadLink !== null ? listHeaderLeadingContent : null}
    </>
  );

  const registerTimeline = canvas?.registerTimeline;
  const shouldPreserveReadingPosition = useStableCallback(
    () =>
      !liveFollowEnabled &&
      !anchoredEndSpace &&
      !findActive &&
      !citationPositioning &&
      !restoringThreadPosition,
  );
  const setTimelineList = useStableCallback((list: LegendListRef | null) => {
    listRef.current = list;
    const scrollNode: HTMLElement | null = list?.getScrollableNode() ?? null;
    registerTimeline?.(scrollNode);
    setTimelineScrollNode(scrollNode);
    const viewport = scrollNode
      ? attachTimelineViewport(scrollNode, {
          isInputOwner: isPaneInputOwner,
          onFrameResize: (frame) => {
            const rowId =
              frame.closest<HTMLElement>("[data-timeline-row-id]")?.dataset.timelineRowId;
            if (rowId && list) {
              list.cancelScroll();
              list.anchorVisibleContent({ key: rowId });
            }
          },
        })
      : null;
    viewportRef.current = viewport;
    setAttachedViewport(viewport);
    const stopPreservingReadingPosition = scrollNode
      ? preserveReadingPosition(scrollNode, shouldPreserveReadingPosition)
      : undefined;
    const detachViewport = viewport ? onViewportAttach?.(viewport) : undefined;
    // LegendList lays rows out from layout effects; the next frame sees them settled.
    let contentSizeFrame: number | null = null;
    const scheduleContentSizeChanged = () => {
      if (contentSizeFrame !== null) return;
      contentSizeFrame = ownerWindow.requestAnimationFrame(() => {
        contentSizeFrame = null;
        handleContentSizeChanged();
      });
    };
    const stopListeningToContentSize = list
      ?.getState()
      .listen("totalSize", scheduleContentSizeChanged);
    scheduleContentSizeChanged();
    return () => {
      stopListeningToContentSize?.();
      stopPreservingReadingPosition?.();
      if (contentSizeFrame !== null) ownerWindow.cancelAnimationFrame(contentSizeFrame);
      detachViewport?.();
      viewport?.dispose();
      if (viewportRef.current === viewport) viewportRef.current = null;
      setAttachedViewport((current) => (current === viewport ? null : current));
      resizePin.reset();
      listRef.current = null;
      registerTimeline?.(null);
      setTimelineScrollNode(null);
    };
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- mirrors end-follow permission into a ref read by the disclosure settle callback
  useLayoutEffect(() => {
    endFollowAllowedRef.current = endFollowAllowed;
  }, [endFollowAllowed]);

  useThreadFindPositionReader({
    threadKey: listIdentityKey,
    navigate: navigateTimeline,
    timelineViewportElement,
    findFoldRunIds,
    timelineEntries,
    latestRun,
    runningRunId,
    isWorking,
    runlessWorkActive,
    toolCallVisibility,
    foldBackgroundUpdates,
    rows,
    contentInsetEndAdjustment,
  });

  useTimelineMessageJump({
    jump: messageJump,
    viewport: timelineViewportElement,
    prefersReducedMotion,
    entries: timelineEntries,
    rows,
    listReady: findListReady,
    historyControls,
    handlers: {
      start: navigateTimeline,
      scroll: (index) =>
        listRef.current?.scrollToIndex({
          index,
          animated: !prefersReducedMotion,
          viewOffset: TIMELINE_MINIMAP_TARGET_OFFSET,
          // LegendList shows the end of the last row unless told otherwise.
          viewPosition: 0,
        }),
      unfold: (messageId) => {
        const entry = timelineEntries.find(
          (candidate) => candidate.kind === "message" && candidate.message.id === messageId,
        );
        if (!entry) return;
        const runId = turnFoldRunIdOf(entry.id);
        if (runId) expandCitedRun(runId);
        const attemptId = entry.attempt?.id;
        if (attemptId) {
          setExpandedAttemptIds((previous) =>
            previous.has(attemptId) ? previous : new Set(previous).add(attemptId),
          );
        }
      },
      loadEarlier: (messageId) => historyControls?.onLoadEarlier(messageId),
      fail: onMessageJumpFailed,
    },
  });
  const activeFindDeferredTurnKey =
    activeFindMatch === null
      ? null
      : timelineEntries
          .flatMap((entry) => {
            if (entry.kind !== "work") return [];
            const deferredWork = entry.entry.projectedItem?.item.deferredWork;
            if (deferredWork?.deferredTurn !== true) return [];
            if (activeFindMatch.runId !== null && entry.entry.runId !== activeFindMatch.runId) {
              return [];
            }
            return [deferredWork.cursor];
          })
          .join("\n") || null;

  useThreadFindNavigation({
    // Find reveals its match only after the opening restore settles; both
    // scroll the list directly, so the restore would otherwise pull it back.
    listReady: findListReady && !restoringThreadPosition,
    historyControls,
    deferredTurnKey: activeFindDeferredTurnKey,
    entries: timelineEntries,
    container: timelineViewportElement,
    query: normalizedFindQuery,
    match: activeFindMatch,
    navigationId: findNavigationId,
    rowIndex: activeFindMatch ? rows.findIndex((row) => row.id === activeFindMatch.entryId) : -1,
    listRef,
    contentInsetEndAdjustment,
    onJump: releaseFollowAfterFindJump,
  });

  // Each row carries its own provider: LegendList moves rows one commit late, so a provider around
  // the list would re-render the outgoing thread's rows with the incoming thread's context.
  const onAudioPlaybackChange = (rowId: string, event: SyntheticEvent) => {
    const audio = event.target;
    if (!(audio instanceof HTMLAudioElement)) return;
    setPlayingAudioRows((current) => {
      const playing = !audio.paused && !audio.ended;
      if (playing === current.has(audio)) return current;
      const next = new Map(current);
      if (playing) next.set(audio, rowId);
      else next.delete(audio);
      return next;
    });
  };
  const onAudioUnmount = useStableCallback((audio: HTMLAudioElement) => {
    setPlayingAudioRows((current) => {
      if (!current.has(audio)) return current;
      const next = new Map(current);
      next.delete(audio);
      return next;
    });
  });
  const gapSeamsByRow = historyGapSeamsByRow(
    historyControls?.gaps,
    rows,
    timelineRowHistoryEndOrdinal,
    (row) => (row.kind === "turn-fold" && !row.expanded ? row.runId : undefined),
  );
  const gapRowsKey = gapSeamsByRow.size === 0 ? "" : JSON.stringify([...gapSeamsByRow]);
  // Rebuilt from its key, so a streamed row that moves no gap keeps renderItem and every row.
  const rowGaps = rowGapsFromKey(gapRowsKey);
  const onLoadGap = historyControls?.onLoadGap;
  const renderItem = ({ item }: { item: MessagesTimelineRow }) => (
    <TimelineRowCtx value={sharedState}>
      <TimelineHistoryGaps gaps={rowGaps} rowId={item.id} onLoad={onLoadGap} />
      <div
        className="messages-timeline-row-frame"
        onPlayCapture={(event) => onAudioPlaybackChange(item.id, event)}
        onPauseCapture={(event) => onAudioPlaybackChange(item.id, event)}
        onEndedCapture={(event) => onAudioPlaybackChange(item.id, event)}
      >
        <div
          // An HTML preview can run wider than this lane, which stays the chat column's width.
          className={cn("chat-content-lane", item.kind !== "html-render" && "overflow-x-clip")}
          data-timeline-root="true"
        >
          <AudioPreviewUnmountContext value={onAudioUnmount}>
            <TimelineRowPreviewHost rowId={item.id}>
              <TimelineRowContent row={item} />
            </TimelineRowPreviewHost>
          </AudioPreviewUnmountContext>
        </div>
      </div>
    </TimelineRowCtx>
  );
  const listExtraData = {
    identity: listIdentityKey,
    sharedState,
    gapRowsKey,
  };
  const timelineListFooter = (
    <TimelineListFooter
      composerInset={anchoredEndSpace ? 0 : contentInsetEndAdjustment}
      onGrow={onFooterGrow}
      status={footerStatus}
    >
      {/* Zero-height probe inside the scroll container observes width changes without firing on streamed line wraps. */}
      <div
        className="messages-timeline-row-frame pointer-events-none h-0 overflow-hidden"
        aria-hidden="true"
      >
        <div ref={observeLaneWidth} className="chat-content-lane h-0" />
      </div>
      <TimelineHistoryGaps gaps={rowGaps} rowId={null} onLoad={onLoadGap} />
      {footer}
      {unmatchedPendingApprovals.length > 0 ? (
        <TimelineRowCtx value={sharedState}>
          <div className="messages-timeline-row-frame">
            <div className="chat-content-lane overflow-x-clip" data-timeline-root="true">
              <WorkLogBlock>
                {unmatchedPendingApprovals.map((approval) => (
                  <div key={approval.requestId} className={FADE_IN_ON_MOUNT}>
                    <TimelinePendingApprovalRow approval={approval} />
                  </div>
                ))}
              </WorkLogBlock>
            </div>
          </div>
        </TimelineRowCtx>
      ) : null}
    </TimelineListFooter>
  );

  const scrollToMinimapTurn = (item: TimelineMinimapItem, animated = true) => {
    navigateTimeline();
    void listRef.current?.scrollToIndex({
      index: item.rowIndex,
      animated: animated && !prefersReducedMotion,
      viewOffset: TIMELINE_MINIMAP_TARGET_OFFSET,
    });
  };

  const heldTurnRef = useRef<{ listIdentityKey: string; itemId: string } | null>(null);
  useImperativeHandle(shortcutsRef, () => ({
    step: (delta: -1 | 1, repeat: boolean) => {
      if (minimapItems.length === 0) return false;
      if (!repeat) heldTurnRef.current = null;
      const held = heldTurnRef.current;
      const item = resolveTimelineTurnStep({
        items: minimapItems,
        currentIndex: minimapPosition.getState().currentIndex,
        heldItemId: held?.listIdentityKey === listIdentityKey ? held.itemId : null,
        delta,
      });
      if (!item) return true;
      heldTurnRef.current = { listIdentityKey, itemId: item.id };
      scrollToMinimapTurn(item, !repeat);
      return true;
    },
    citeSelection: (event) => selectionToolbarRef.current?.citeSelection(event) ?? false,
    firstPendingApproval: () => {
      for (const requestId of matchedApprovalRequestIds) {
        const approval = pendingApprovals.find(
          (pending) => pending.requestId === requestId && isVisiblePendingApproval(pending),
        );
        if (approval) return approval;
      }
      return unmatchedPendingApprovals[0] ?? null;
    },
  }));

  const pinsInMinimap =
    minimapGutter !== null &&
    resolveTimelineMinimapHasPersistentGutter(minimapGutter) &&
    minimapItems.length >= TIMELINE_MINIMAP_MIN_ITEMS;
  const pinsMenu =
    // Until the gutter is measured there is no telling where the list goes.
    pinNavigation && pinnedMessages.length > 0 && minimapGutter !== null ? (
      <PinnedMessagesMenu
        key={listIdentityKey}
        pins={pinnedMessages}
        lastJumpId={messageJump?.messageId}
        placement={pinsInMinimap ? "minimap" : "header"}
        timestampFormat={timestampFormat}
        onJump={pinNavigation.onJump}
        onUnpin={pinNavigation.onUnpin}
      />
    ) : null;

  if (loadingTimeline && !listMounted) {
    return <ThreadTimelineLoading bottomInset={contentInsetEndAdjustment} />;
  }

  if (!listMounted) {
    return (
      <>
        {activityAnnouncer}
        <div
          className="relative flex h-full min-h-0 items-center justify-center ps-(--chat-lane-inset-start) pe-(--chat-lane-inset-end)"
          data-thread-find-key={listIdentityKey}
          data-timeline-loading={hideEmptyPlaceholder ? "true" : undefined}
          style={{ paddingBottom: hideEmptyPlaceholder ? undefined : emptyPlaceholderInset }}
        >
          {footerStatus === null ? null : (
            <div className="chat-composer-lane pointer-events-none absolute inset-x-0 top-0">
              {listHeaderLeadingContent}
              {footerStatus}
            </div>
          )}
          {hideEmptyPlaceholder ? null : (
            <Empty size="compact">
              <EmptyMedia variant="icon">
                <MessageSquareIcon />
              </EmptyMedia>
              <EmptyHeader>
                <EmptyTitle>
                  <T>No messages yet</T>
                </EmptyTitle>
                <EmptyDescription>
                  <T>Send a message to start the conversation.</T>
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </div>
      </>
    );
  }

  return (
    <TooltipProvider>
      {activityAnnouncer}
      <MarkdownFindContext value={findActive}>
        <TimelineRowActivityCtx value={activityState}>
          <TimelineDisclosureContext value={onDisclosureToggle}>
            <TooltipScrollDismissArea
              ref={attachTimelineViewportElement}
              className="relative h-full min-h-0 @container-size"
              data-assistant-citation-viewport="true"
              data-thread-find-key={listIdentityKey}
              // Scopes the find ::highlight rules in index.css to a timeline that is searching.
              data-thread-find-highlights={findActive ? "" : undefined}
            >
              {onCiteAssistantText && citationThreadRef ? (
                <AssistantSelectionToolbar
                  ref={selectionToolbarRef}
                  isWorking={isWorking}
                  viewport={timelineViewportElement}
                  threadRef={citationThreadRef}
                  onCite={onCiteAssistantText}
                  {...(onAskAssistantTextInSideChat
                    ? { onAskInSideChat: onAskAssistantTextInSideChat }
                    : {})}
                />
              ) : null}
              <SelectedTimelineRowIdsCtx value={selectedRowIds}>
                <LegendList<MessagesTimelineRow>
                  ref={setTimelineList}
                  data={rows}
                  extraData={listExtraData}
                  keyExtractor={keyExtractor}
                  getItemType={getItemType}
                  renderItem={renderItem}
                  recycleItems={false}
                  estimatedItemSize={90}
                  initialScrollAtEnd={!findActive && citationRequest === null && !opensAwayFromEnd}
                  // Legend needs a data refresh to mount new pins without a scroll event.
                  dataVersion={`${readyCitationRequest?.key ?? listIdentityKey}:${alwaysRenderKeys.join(",")}`}
                  {...(alwaysRender ? { alwaysRender } : {})}
                  onLoad={handleListLoad}
                  {...(anchoredEndSpace ? { anchoredEndSpace } : {})}
                  contentInsetEndAdjustment={anchoredEndSpace ? contentInsetEndAdjustment : 0}
                  maintainScrollAtEnd={resizePin.maintainScrollAtEnd}
                  onLayout={resizePin.onViewportResize}
                  // A restore owns the scroll position until it lands. Anchoring would
                  // move it for the previous thread's header as the list swaps threads.
                  maintainVisibleContentPosition={
                    findActive || citationPositioning || restoringThreadPosition
                      ? false
                      : maintainVisibleContentPosition
                  }
                  maintainScrollAtEndThreshold={1}
                  onScroll={handleScroll}
                  onStartReached={handleHistoryPrefetch}
                  onStartReachedThreshold={THREAD_HISTORY_PREFETCH_VIEWPORTS}
                  onItemSizeChanged={handleItemSizeChanged}
                  onMetricsChange={scheduleMinimapRefresh}
                  // Keyboard scrolling only moves the focused element; F6 and clicks land here.
                  tabIndex={-1}
                  data-workspace-focus-default
                  // LegendList defaults this to true and writes inline overflowX: "auto", overriding overflow-x-hidden.
                  showsHorizontalScrollIndicator={false}
                  style={{ scrollPaddingBlockEnd: contentInsetEndAdjustment }}
                  className={cn(
                    "messages-timeline-scroll scrollbar-gutter-both h-full min-h-0 overflow-x-hidden overscroll-y-contain [overflow-anchor:none] scrollbar-corner-inset",
                    topFadeEnabled && "topbar-scroll-fade",
                    // Scrolling to an unmeasured row lands a frame late; don't paint the rows it passes.
                    restoringThreadPosition &&
                      anchorLastUserMessage &&
                      restoreRowIndex >= 0 &&
                      alignedThreadKey !== listIdentityKey &&
                      "invisible",
                  )}
                  ListHeaderComponent={listHeader}
                  ListFooterComponent={timelineListFooter}
                />
              </SelectedTimelineRowIdsCtx>
              {loadingTimeline ? (
                <div className="absolute inset-0">
                  <ThreadTimelineLoading bottomInset={contentInsetEndAdjustment} />
                </div>
              ) : null}
              {timelineScrollNode ? (
                <TimelineMinimap
                  environmentId={activeThreadEnvironmentId}
                  onMarksRegroup={scheduleMinimapRefresh}
                  items={minimapItems}
                  gutter={minimapGutter ?? 0}
                  position={minimapPosition}
                  stripMap={minimapStripMap}
                  timestampFormat={timestampFormat}
                  footer={pinsInMinimap ? pinsMenu : null}
                  onSelectPin={pinNavigation?.onJump}
                  scrollNode={timelineScrollNode}
                  onSelect={scrollToMinimapTurn}
                />
              ) : null}
              {pinNavigation?.headerSlot && !pinsInMinimap
                ? createPortal(pinsMenu, pinNavigation.headerSlot)
                : null}
            </TooltipScrollDismissArea>
          </TimelineDisclosureContext>
        </TimelineRowActivityCtx>
      </MarkdownFindContext>
    </TooltipProvider>
  );
});

function TimelineHistoryControl(props: MessagesTimelineHistoryControls) {
  const gt = useGT();
  const m = useMessages();
  if (!props.loading && props.error === null) {
    return null;
  }
  return (
    <div className="messages-timeline-row-frame">
      <div className="chat-content-lane flex flex-col gap-1.5 pb-2">
        {props.loading ? (
          <p role="status" className="py-1.5 text-center text-xs text-muted-foreground/60">
            <T>Loading earlier activity…</T>
          </p>
        ) : null}
        {!props.loading && props.hasMoreHistory ? (
          <TimelineHistoryDivider
            disabled={props.loading}
            aria-label={gt`Retry loading earlier activity`}
            onClick={() => props.onLoadEarlier()}
          >
            <T>Retry loading earlier activity</T>
          </TimelineHistoryDivider>
        ) : null}
        {props.error !== null ? (
          <p role="status" className="wrap-anywhere text-center text-muted-foreground text-xs">
            {threadErrorText(props.error, m)}
          </p>
        ) : null}
      </div>
    </div>
  );
}

const rowGapsFromKey = (key: string) =>
  new Map<string | null, ReadonlyArray<string>>(key === "" ? [] : JSON.parse(key));

/**
 * The gaps above a row, or after the last one for null. A component, because calling a local
 * function here, or `gaps.get()`, keeps the compiler from caching what every row reads.
 */
function TimelineHistoryGaps({
  gaps,
  rowId,
  onLoad,
}: {
  gaps: ReturnType<typeof rowGapsFromKey>;
  rowId: string | null;
  onLoad: MessagesTimelineHistoryControls["onLoadGap"];
}) {
  if (!onLoad) return null;
  return gaps
    .get(rowId)
    ?.map((seam) => <TimelineHistoryGap key={seam} onLoad={() => onLoad(seam)} />);
}

function TimelineHistoryGap({ onLoad }: { onLoad: () => Promise<unknown> }) {
  const gt = useGT();
  const [loading, setLoading] = useState(false);
  return (
    <div className="messages-timeline-row-frame">
      <div className="chat-content-lane pb-4">
        <TimelineHistoryDivider
          dashed
          disabled={loading}
          onClick={() => {
            setLoading(true);
            void onLoad().finally(() => setLoading(false));
          }}
        >
          {loading ? gt`Loading skipped items…` : gt`Load skipped items`}
        </TimelineHistoryDivider>
      </div>
    </div>
  );
}

function TimelineHistoryDivider({
  dashed = false,
  children,
  ...props
}: {
  readonly dashed?: boolean;
  readonly children: ReactNode;
  readonly disabled: boolean;
  readonly onClick: () => void;
  readonly "aria-label"?: string;
}) {
  const rule = cn(
    "h-px flex-1",
    dashed ? "border-border/70 border-t border-dashed" : "bg-border/70",
  );
  return (
    <button
      type="button"
      {...props}
      className="flex w-full cursor-pointer items-center gap-3 py-1.5 text-muted-foreground text-xs hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default"
    >
      <span aria-hidden="true" className={rule} />
      <span className="shrink-0">{children}</span>
      <span aria-hidden="true" className={rule} />
    </button>
  );
}

function isMessageRow(row: MessagesTimelineRow) {
  return row.kind === "message" && row.message.role !== "system";
}

// LegendList recycles a row's container once it leaves the draw buffer, which
// moves a native selection's ends onto other rows. Pin the selected rows, and the selected
// entries of an expanded tool group, which scrolls in a list of its own.
function useSelectedTimelineRowIds(viewport: HTMLElement | null) {
  const [rowIds, setRowIds] = useState<ReadonlyArray<string>>([]);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- subscribes to document selectionchange to track which timeline rows a native selection covers
  useEffect(() => {
    if (!viewport) return;
    // A thread pop-out shows the timeline in another window than the one running this code.
    const viewportDocument = viewport.ownerDocument;
    const update = () => {
      const selection = viewportDocument.getSelection();
      const range =
        selection && !selection.isCollapsed && selection.rangeCount > 0
          ? selection.getRangeAt(0)
          : null;
      const next: string[] = [];
      if (range?.intersectsNode(viewport)) {
        for (const row of viewport.querySelectorAll<HTMLElement>(
          "[data-timeline-row-id], [data-work-entry-id]",
        )) {
          const rowId = row.dataset.timelineRowId ?? row.dataset.workEntryId;
          if (rowId && range.intersectsNode(row)) next.push(rowId);
        }
      }
      setRowIds((current) =>
        current.length === next.length && current.every((id, i) => id === next[i]) ? current : next,
      );
    };
    viewportDocument.addEventListener("selectionchange", update);
    return () => {
      viewportDocument.removeEventListener("selectionchange", update);
      setRowIds([]);
    };
  }, [viewport]);
  return rowIds;
}

function createTimelineKeyExtractor() {
  return (item: MessagesTimelineRow) => item.id;
}

// LegendList estimates unmeasured rows from their type's average. Long messages of equal length
// can differ in height by orders of magnitude, so each gets its own type to avoid nested-update loops.
function getItemType(item: MessagesTimelineRow) {
  if (item.kind !== "message") return item.kind;
  const lengthBucket = Math.max(0, Math.floor(Math.log2(item.message.text.length / 1000)));
  return lengthBucket < 2
    ? `message:${item.message.role}:${lengthBucket}`
    : `message:${item.message.id}`;
}

const TimelineRowContent = memo(function TimelineRowContent({ row }: { row: TimelineRow }) {
  const usesWorkLogBlock =
    row.kind === "work" ||
    row.kind === "work-live" ||
    row.kind === "work-toggle" ||
    row.kind === "thinking" ||
    row.kind === "event";
  const isCaptainMarker = row.id.startsWith(CAPTAIN_ROLE_ITEM_PREFIX);

  return (
    <div
      className={cn(
        (usesWorkLogBlock && !isCaptainMarker) ||
          row.kind === "working" ||
          row.kind === "worktree-setup"
          ? undefined
          : row.kind === "turn-fold"
            ? "pb-1.5"
            : row.kind === "message" && row.groupedWithNext
              ? "pb-1"
              : (row.kind === "message" &&
                    row.message.role === "assistant" &&
                    !row.showAssistantMeta) ||
                  row.kind === "context-compaction" ||
                  row.kind === "attempt-fold" ||
                  row.kind === "html-render" ||
                  row.kind === "sent-message" ||
                  row.kind === "created-threads" ||
                  row.kind === "mcp-app"
                ? "pb-2"
                : "pb-4",
        (row.kind === "message" && row.message.role === "assistant") ||
          row.kind === "assistant-meta"
          ? "group/assistant"
          : null,
      )}
      data-timeline-row-id={row.id}
      data-timeline-row-kind={row.kind}
      data-message-id={
        row.kind === "message" || row.kind === "assistant-meta" ? row.message.id : undefined
      }
      data-message-role={row.kind === "message" ? row.message.role : undefined}
    >
      {row.kind === "work" && row.groupDisclosure !== null ? (
        <WorkLogGroupContent disclosure={row.groupDisclosure} continues={row.continuesWorkLog}>
          <WorkGroupSection
            anchorKey={row.id}
            groupedEntries={row.groupedEntries}
            isExpandedToolGroup
          />
        </WorkLogGroupContent>
      ) : usesWorkLogBlock ? (
        <WorkLogBlock continues={row.continuesWorkLog}>
          {row.kind === "work" ? (
            <WorkGroupSection
              anchorKey={row.id}
              groupedEntries={row.groupedEntries}
              isExpandedToolGroup={false}
              displayLabel={row.displayLabel}
            />
          ) : null}
          {row.kind === "work-live" ? <LiveWorkEntryTimelineRow row={row} /> : null}
          {row.kind === "work-toggle" ? <WorkGroupToggleTimelineRow row={row} /> : null}
          {row.kind === "thinking" ? <ThinkingTimelineRow row={row} /> : null}
          {row.kind === "event" ? <V2EventTimelineRow row={row} /> : null}
        </WorkLogBlock>
      ) : null}
      {row.kind === "turn-fold" ? <TurnFoldTimelineRow key={row.id} row={row} /> : null}
      {row.kind === "attempt-fold" ? <AttemptFoldTimelineRow row={row} /> : null}
      {row.kind === "context-compaction" ? <ContextCompactionTimelineRow row={row} /> : null}
      {row.kind === "message" && row.message.role === "user" ? <UserMessageRow row={row} /> : null}
      {row.kind === "message" && row.message.role === "assistant" ? (
        <AssistantTimelineRow row={row} />
      ) : null}
      {row.kind === "created-threads" ? <CreatedThreadsTimelineRow row={row} /> : null}
      {row.kind === "assistant-meta" ? <AssistantMetaTimelineRow row={row} /> : null}
      {row.kind === "html-render" ? <HtmlRenderTimelineRow row={row} /> : null}
      {row.kind === "sent-message" ? <SentMessageTimelineRow row={row} /> : null}
      {row.kind === "mcp-app" ? <McpAppTimelineRow row={row} /> : null}
      {row.kind === "working" ? <WorkingTimelineRow row={row} /> : null}
      {row.kind === "worktree-setup" ? <WorktreeSetupTimelineRow row={row} /> : null}
    </div>
  );
});

function WorktreeSetupTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "worktree-setup" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const terminalId = row.snapshot.setupScript?.terminalId ?? null;
  const openTerminal = ctx.onOpenWorktreeSetupTerminal;
  const onOpenTerminal = openTerminal && terminalId ? () => openTerminal(terminalId) : null;
  return (
    <TimelineRowExit exiting={row.exiting === true}>
      <div className="pb-2">
        <WorktreeSetupCard
          environmentId={ctx.activeThreadEnvironmentId}
          snapshot={row.snapshot}
          projectRoot={ctx.projectRoot}
          openRows={ctx.workGroupViewState.openSetupRows}
          embedded={row.embedded}
          onCancel={row.embedded ? null : ctx.onCancelWorktreeSetup}
          onSkipWorktree={row.embedded ? null : ctx.onSkipWorktree}
          onSkipScript={row.embedded ? null : ctx.onSkipScript}
          onOpenTerminal={onOpenTerminal}
          threadRef={ctx.threadRef}
        />
      </div>
    </TimelineRowExit>
  );
}

function ContextCompactionTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "context-compaction" }>;
}) {
  const gt = useGT();
  const label =
    row.title && row.compacted
      ? row.tokenCounts
        ? gt`${{ title: row.title }} ${{ before: row.tokenCounts.before }} → ${{ after: row.tokenCounts.after }} tokens`
        : row.title
      : row.label;
  const Icon = row.failed ? CircleAlertIcon : ShrinkIcon;
  const content = (
    <>
      {row.tokenCounts ? (
        <>
          {row.title ?? <T>Context compacted</T>}{" "}
          <span className="ml-1 text-muted-foreground text-xs tabular-nums">
            <T>
              (<Var>{row.tokenCounts.before}</Var>
              <ArrowRightIcon
                aria-hidden="true"
                className="mx-0.5 inline size-3 align-[-0.125em]"
              />
              <Var>{row.tokenCounts.after}</Var> tokens)
            </T>
          </span>
        </>
      ) : (
        label
      )}
      {row.failure ? (
        <span className="opacity-80">
          {" · "}
          <span className="select-text!">{row.failure}</span>
        </span>
      ) : null}
    </>
  );
  const renderRow = (highlighted: boolean) => (
    <WorkLogRow
      icon={
        <Icon
          aria-hidden
          className={cn(
            "block size-4 shrink-0 stroke-2",
            row.failed ? "text-destructive" : highlighted ? "text-foreground" : "text-icon-muted",
          )}
        />
      }
      label={
        <span className={cn(row.failed && "text-destructive", highlighted && "text-foreground")}>
          {content}
        </span>
      }
      wrapLabel
    />
  );
  return (
    <div
      role="separator"
      aria-label={row.failure ? `${label}: ${row.failure}` : label}
      className="py-1"
    >
      <div
        ref={row.active ? observeVisibleAnimation : undefined}
        className="relative w-fit max-w-full overflow-hidden"
      >
        {renderRow(false)}
        {row.active ? <ActivityShimmerOverlay>{renderRow(true)}</ActivityShimmerOverlay> : null}
      </div>
    </div>
  );
}

function useDeferredWorkLoading(
  row: { expanded: boolean; deferredWorkItemIds?: ReadonlyArray<string> },
  onToggle: () => void,
) {
  const gt = useGT();
  const ctx = use(TimelineRowCtx);
  const loadWork = useAtomCommand(threadEnvironment.loadEarlierHistory, { reportFailure: false });
  const ref = parseScopedThreadKey(ctx.routeThreadKey);
  const environmentId = ref?.environmentId;
  const threadId = ref?.threadId;
  const anchorsKey = row.deferredWorkItemIds?.join("\n") ?? "";
  const [failed, setFailed] = useState(false);
  const load = () => {
    if (!anchorsKey || environmentId === undefined || threadId === undefined) return;
    void Promise.all(
      anchorsKey
        .split("\n")
        .map((workAnchorId) => loadWork({ environmentId, input: { threadId, workAnchorId } })),
    ).then((results) =>
      setFailed(
        results.some((result) => result._tag === "Failure" || result.value._tag === "error"),
      ),
    );
  };
  const loadOnExpand = useEffectEvent(load);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- Restored expanded folds load their deferred server history on mount.
  useEffect(() => {
    if (row.expanded && anchorsKey && environmentId && threadId) loadOnExpand();
  }, [row.expanded, anchorsKey, environmentId, threadId]);
  const error = anchorsKey && failed ? gt`Couldn't load work. Click to retry.` : null;
  const loading = ref !== null && row.expanded && anchorsKey !== "" && !failed;
  const toggle = () => {
    setFailed(false);
    if (error && row.expanded) load();
    else onToggle();
  };

  return { loading, error, toggle };
}

function WorkHistorySkeleton() {
  const gt = useGT();
  return (
    <div role="status" aria-label={gt`Loading work history`} className="space-y-2 px-1 pb-1 pt-3">
      {[0, 1, 2].map((index) => (
        <div key={index} className="flex items-center gap-2" aria-hidden="true">
          <Skeleton className="size-3 shrink-0" />
          <Skeleton
            shape="pill"
            className={index === 0 ? "h-2.5 w-2/5" : index === 1 ? "h-2.5 w-3/5" : "h-2.5 w-1/3"}
          />
        </div>
      ))}
    </div>
  );
}

function TurnFoldTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "turn-fold" }> }) {
  const ctx = use(TimelineRowCtx);
  const { loading, error, toggle } = useDeferredWorkLoading(row, () =>
    ctx.onToggleTurnFold(row.runId),
  );

  return (
    <div className="group/timeline-row border-b border-border/60 pb-2 pe-0.5 pt-1">
      <div className="relative flex items-center gap-1">
        <WorkDisclosure
          expanded={row.expanded}
          loading={loading}
          onToggle={toggle}
          agents={ctx.stale ? undefined : row.agents}
          label={error ? `${row.label} · ${error}` : row.label}
        />
        <TimelineRowTimestamp
          createdAt={row.createdAt}
          timestampFormat={ctx.timestampFormat}
          className="ms-auto"
        />
      </div>
      {loading ? <WorkHistorySkeleton /> : null}
    </div>
  );
}

function AttemptFoldTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "attempt-fold" }> }) {
  const ctx = use(TimelineRowCtx);
  const { loading, error, toggle } = useDeferredWorkLoading(row, () =>
    ctx.onToggleAttemptFold(row.attemptId),
  );
  const reasonId = useId();
  return (
    <div className="border-b border-border/60 pb-1 pe-0.5">
      <button
        type="button"
        aria-expanded={row.expanded}
        data-superseded-attempt-id={row.attemptId}
        onClick={toggle}
        aria-busy={loading}
        aria-label={error ? undefined : row.label}
        aria-describedby={error ? undefined : reasonId}
        className="flex w-full cursor-pointer select-none flex-wrap items-center gap-x-2.5 rounded-md p-1 text-start text-sm leading-relaxed text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
      >
        <span className="flex min-w-0 items-center gap-1 wrap-anywhere">
          {row.label}
          {error ? ` · ${error}` : ""}
          <DisclosureChevron size="sm" open={row.expanded} />
        </span>
        {error ? null : (
          <span id={reasonId} className="min-w-0 wrap-anywhere text-xs text-muted-foreground">
            <T>Cut off by a steer</T>
          </span>
        )}
      </button>
      {loading ? <WorkHistorySkeleton /> : null}
    </div>
  );
}

function TimelineRowPreviewHost({ rowId, children }: { rowId: string; children: ReactNode }) {
  const { onAppFullscreenChange } = use(TimelineRowCtx);
  const reportOpen = (open: boolean) => onAppFullscreenChange(rowId, open);
  return <ExpandedPreviewHostContext value={reportOpen}>{children}</ExpandedPreviewHostContext>;
}
