import { SideThreadsOpenContext } from "../../hooks/useSideThreadTrigger";
import { deriveWorkflowAgentCounts } from "@supaterm/shared/orchestrationV2PendingBackgroundWork";
import type { LegendListRef } from "@legendapp/list/react";
import { resolveThreadWorkingStartedAt } from "@supaterm/client-runtime/state/models";
import {
  deriveRunlessWorkStartedAt,
  deriveThreadActivityRun,
  deriveThreadStructureRuntime,
} from "@supaterm/client-runtime/state/thread-execution";
import { createVisibleTurnItemsProjector } from "@supaterm/client-runtime/state/thread-requests";
import { EnvironmentId, type RunId } from "@supaterm/contracts/baseSchemas";
import type {
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2ThreadProjection,
} from "@supaterm/contracts/orchestrationV2";
import { useLocale } from "gt-react";
import { useRef, useState, type ReactNode } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { useTheme } from "~/hooks/useTheme";
import { useOwnerWindow } from "~/lib/ownerWindow";
import {
  lockSelectionDuringTimelineDrag,
  TIMELINE_SELECTION_DRAG_LOCK_CLASS,
} from "~/lib/timelineSelectionDragLock";
import { cn } from "~/lib/utils";
import { createTimelineEntriesProjector, derivePhase, type PendingApproval } from "~/session-logic";
import type { ChatFileAttachment } from "~/types";

import { deriveTimelineWorking } from "../ChatView.logic";
import type { ChatComposerHandle } from "./ChatComposer";
import type { ExpandedImagePreview } from "./ExpandedImagePreview";
import { MessagesTimeline, type MessagesTimelineHistoryControls } from "./MessagesTimeline";
import { ScrollToEndPill } from "./ScrollToEndPill";
import type { TimelineRow, TimelineRowSharedState, TurnItemSource } from "./timelineRowContext";
import { useTimelineFollow } from "./useTimelineFollow";

// The timeline needs an environment id to key its rows. No environment answers to this one, so a
// row that would ask the thread's environment for something gets nothing.
const NO_ENVIRONMENT_ID = EnvironmentId.make("none");
const NO_TURN_DIFFS: ReadonlyArray<never> = [];
const NO_ANCHORED_MESSAGES: ReadonlyArray<never> = [];
const ignore = () => {};

/** The approvals a viewer of a read-only timeline may answer, and how its answers go out. */
interface ReadOnlyTimelineApprovals {
  /** Keep the array's identity while its approvals are unchanged: every row reads it. */
  readonly pending: ReadonlyArray<PendingApproval>;
  readonly answers: NonNullable<TimelineRowSharedState["approvalAnswers"]>;
  readonly onRespond: NonNullable<TimelineRowSharedState["onRespondToApproval"]>;
}

/**
 * A thread's own timeline, built from its projection alone and read-only: every action that would
 * reach the thread's environment (fork, revert, reply, pins, diffs, files, other threads, shell)
 * is left out, so its control does not render. `approvals` alone adds one back for its caller.
 */
export function ReadOnlyThreadTimeline(props: {
  /** Keys the list. It holds no ":" so the timeline finds no environment thread behind it. */
  readonly threadKey: string;
  readonly projection: OrchestrationV2ThreadProjection;
  /** The projection is a kept copy that a stream still has to bring up to date. */
  readonly syncing?: boolean;
  /** The last read failed, so activity the projection still shows may be over. */
  readonly stale?: boolean;
  readonly historyControls: MessagesTimelineHistoryControls | undefined;
  /** The folder file paths are shown relative to. Unset, they show in full. */
  readonly workspaceRoot?: string | undefined;
  /** Where expanded rows read an item's detail. */
  readonly turnItemSource: TurnItemSource;
  /** Preview URLs for the messages' attachments, keyed by attachment id. */
  readonly attachmentUrls: (
    items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  ) => ReadonlyMap<string, string>;
  readonly onImageExpand: (preview: ExpandedImagePreview) => void;
  readonly onFileOpen: (file: ChatFileAttachment) => void;
  /** Unset, a reply's host images show as their alt text. */
  readonly hostImageUrl?: TimelineRowSharedState["hostImageUrl"];
  readonly renderHtmlRender: (row: Extract<TimelineRow, { kind: "html-render" }>) => ReactNode;
  readonly renderFooter?: (items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>) => ReactNode;
  /** Unset, a pending approval shows as a plain row with no buttons. */
  readonly approvals?: ReadOnlyTimelineApprovals | undefined;
  /** What stands below the timeline, where the composer would. */
  readonly children: (controls: {
    readonly scrollToEnd: () => void;
    /** The run a stop would interrupt, or null while the thread has none. */
    readonly activeRunId: RunId | null;
  }) => ReactNode;
}) {
  const { threadKey, projection, approvals } = props;
  const listRef = useRef<LegendListRef | null>(null);
  const composerRef = useRef<ChatComposerHandle | null>(null);
  const composerSlotRef = useRef<HTMLDivElement | null>(null);
  const ownerWindow = useOwnerWindow();
  const { resolvedTheme } = useTheme();
  // The rest is what ChatView derives from the same projection.
  const [projectVisibleTurnItems] = useState(() => createVisibleTurnItemsProjector());
  const locale = useLocale();
  const [projectTimelineEntries] = useState(createTimelineEntriesProjector);
  const items = projectVisibleTurnItems(projection);
  const entries = projectTimelineEntries(
    {
      locale,
      visibleTurnItems: items,
      anchoredMessages: NO_ANCHORED_MESSAGES,
      attachmentUrlById: props.attachmentUrls(items),
      attempts: projection.attempts,
      nodes: projection.nodes,
    },
    threadKey,
  );
  const activityRun = deriveThreadActivityRun(projection);
  const runtime = deriveThreadStructureRuntime(projection);
  const runlessWorkStartedAt = deriveRunlessWorkStartedAt(projection);
  const isWorking =
    !props.stale &&
    deriveTimelineWorking({
      phase: derivePhase(runtime),
      isCompacting: false,
      runlessWorkStartedAt,
    });
  const workStartedAt =
    resolveThreadWorkingStartedAt({ latestRun: activityRun, runtime }) ?? runlessWorkStartedAt;
  const runningRunId = runtime?.activeRunId ?? null;
  const follow = useTimelineFollow({
    legendListRef: listRef,
    composerRef,
    composerTimelineInset: 0,
    routeThreadKey: threadKey,
    activeThreadKey: threadKey,
    // Not a server thread: new turns follow the end instead of anchoring near the top.
    isServerThread: false,
    detailLoaded: false,
    conversationRows: [],
    workRows: [],
    threadStatus: "live",
    activeActivityRun: activityRun,
    activeRunningTurnId: runningRunId,
    timelineEntries: entries,
    timelineAnchorMessageId: null,
    setTimelineAnchor: ignore,
  });
  const scrollToEnd = useStableCallback(() => follow.scrollToEnd(true));
  return (
    <SideThreadsOpenContext value={false}>
      <div
        className="relative min-h-0 flex-1"
        onPointerDownCapture={(event) => {
          if (!event.isPrimary || event.button !== 0) return;
          lockSelectionDuringTimelineDrag(composerSlotRef.current, ownerWindow);
        }}
      >
        <MessagesTimeline
          listRef={listRef}
          timelineEntries={entries}
          isWorking={isWorking}
          syncing={props.syncing === true}
          stale={props.stale === true}
          activeTurnStartedAt={workStartedAt}
          latestRun={activityRun}
          runningRunId={runningRunId}
          turnDiffSummaries={NO_TURN_DIFFS}
          runs={projection.runs}
          workflowAgents={deriveWorkflowAgentCounts(projection.subagents)}
          routeThreadKey={threadKey}
          supportsConversationRollback={false}
          onRevertToTurnCount={ignore}
          isRevertingCheckpoint={false}
          onImageExpand={props.onImageExpand}
          onFileOpen={props.onFileOpen}
          onFileDownload={props.onFileOpen}
          hostImageUrl={props.hostImageUrl}
          renderHtmlRender={props.renderHtmlRender}
          turnItemSource={props.turnItemSource}
          historyControls={props.historyControls}
          activeThreadEnvironmentId={NO_ENVIRONMENT_ID}
          markdownCwd={undefined}
          resolvedTheme={resolvedTheme}
          timestampFormat="locale"
          workspaceRoot={props.workspaceRoot}
          anchorMessageId={null}
          onAnchorReady={ignore}
          onAnchorSizeChanged={ignore}
          contentInsetEndAdjustment={0}
          emptyPlaceholderInset={0}
          liveFollowEnabled={follow.timelineLiveFollowEnabled}
          onIsAtEndChange={follow.onIsAtEndChangeStable}
          onViewportAttach={follow.attachTimelineViewport}
          onFooterGrow={follow.onTimelineFooterGrowStable}
          footer={props.renderFooter?.(items) ?? null}
          {...(approvals === undefined
            ? {}
            : {
                pendingApprovals: approvals.pending,
                approvalAnswers: approvals.answers,
                onRespondToApproval: approvals.onRespond,
                canOperateThread: true,
              })}
        />
        <ScrollToEndPill
          show={follow.showScrollToBottom}
          bottom={4}
          summary={null}
          composerOverlay={null}
          onScrollToEnd={scrollToEnd}
        />
      </div>
      <div ref={composerSlotRef} className={cn("contents", TIMELINE_SELECTION_DRAG_LOCK_CLASS)}>
        {props.children({
          scrollToEnd,
          activeRunId: runningRunId,
        })}
      </div>
    </SideThreadsOpenContext>
  );
}
