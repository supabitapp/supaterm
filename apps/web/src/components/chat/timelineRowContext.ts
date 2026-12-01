import type { SideThreadOpenIntent } from "@supaterm/client-runtime/side-thread";
import type { ToolCallDiffTarget } from "../../diffPanelStore";
import type { ThreadRunSummary } from "@supaterm/client-runtime/state/models";
import type { WorkGroupScrollAnchor, MessagesTimelineRow } from "./MessagesTimeline.logic";
import type {
  ScopedThreadRef,
  ServerProviderSkill,
  EnvironmentId,
  MessageId,
  RunId,
  OrchestrationV2TurnItem,
  ThreadId,
  RunAttemptId,
  ResponseContextRecord,
  TurnItemId,
  WorktreeSetupSnapshot,
  ProviderApprovalDecision,
  RuntimeRequestId,
} from "@supaterm/contracts";
import type { WorkflowOpening } from "@supaterm/client-runtime/state/subagentRuntime";
import { type MouseEvent, type ReactNode, createContext, useEffect, useRef } from "react";
import type { LegendListRef } from "@legendapp/list/react";
import type { CodexArtifactTemplate } from "@supaterm/shared/codexArtifactTemplates";
import type { ChatFileAttachment } from "../../types";
import type { ExpandedImageItem, ExpandedImagePreview } from "./ExpandedImagePreview";
import type { AssistantCitationTarget } from "./AssistantCitationSource";
import type { TimestampFormat } from "@supaterm/contracts/settings";
import type { HandoffTimelineRun } from "./V2LifecycleRow";
import type { PinnableProjectedItem } from "./PinnedMessages";
import type { HtmlRenderSelectionReport } from "./HtmlRenderFrame";
import type { TurnItemDetailSource } from "../../state/queries";
import type { PendingApproval } from "../../session-logic";

export interface TimelineRowSharedState {
  pendingApprovals: ReadonlyMap<RuntimeRequestId, PendingApproval>;
  respondingRequestIds: ReadonlyArray<RuntimeRequestId>;
  canOperateThread: boolean;
  onRespondToApproval:
    | ((requestId: RuntimeRequestId, decision: ProviderApprovalDecision) => Promise<unknown>)
    | undefined;
  /**
   * Draws a published HTML visual. Unset, the row loads it from the environment; a linked
   * environment's thread has no way to ask for it.
   */
  renderHtmlRender: ((row: Extract<TimelineRow, { kind: "html-render" }>) => ReactNode) | undefined;
  /** Where expanded rows read an item's detail when not from the environment. */
  turnItemSource: TurnItemDetailSource | undefined;
  citationRequest: AssistantCitationTarget | null;
  /** Absent hides "Reply", as in the guest view. */
  onReplyToResponse: ((response: ResponseContextRecord) => boolean) | undefined;
  listRef: React.RefObject<LegendListRef | null>;
  timestampFormat: TimestampFormat;
  routeThreadKey: string;
  threadRef: ScopedThreadRef | null;
  markdownCwd: string | undefined;
  resolvedTheme: "light" | "dark";
  workspaceRoot: string | undefined;
  skills: ReadonlyArray<ServerProviderSkill>;
  runs: ReadonlyArray<HandoffTimelineRun>;
  activeThreadEnvironmentId: EnvironmentId;
  onRevertToTurnCount: (targetTurnCount: number, messageId: MessageId) => void;
  onUseArtifactTemplate: (template: CodexArtifactTemplate) => void;

  onSendAppMessage: ((text: string) => Promise<void>) | undefined;

  onAppFullscreenChange: (rowId: string, fullscreen: boolean) => void;
  /** A quote from a render cites `messageId`, the render's turn item id. */
  onHtmlRenderSelection: (messageId: MessageId, report: HtmlRenderSelectionReport) => void;
  onRunShellCommand: ((command: string) => void) | undefined;
  findActive: boolean;
  onImageExpand: (preview: ExpandedImagePreview) => void;
  displayThreadKey?: string;
  onOpenToolDiff: ((target: ToolCallDiffTarget) => void) | undefined;
  /** Null where this reader cannot open other threads, so no row offers to. */
  onOpenThread:
    | ((
        threadId: OrchestrationV2TurnItem["threadId"],
        environmentId?: EnvironmentId,
        intent?: SideThreadOpenIntent,
      ) => void)
    | null;
  workflowOpening: WorkflowOpening | null;
  /** Null where forking is not offered, as in a side chat. */
  onForkFromRun:
    | ((input: { readonly sourceThreadId: ThreadId; readonly runId: RunId }) => Promise<void>)
    | null;
  pinnedItemIds: ReadonlySet<TurnItemId>;
  onTogglePinnedMessage: ((projectedItem: PinnableProjectedItem, pinned: boolean) => void) | null;
  onToggleTurnFold: (runId: RunId) => void;
  onToggleAttemptFold: (attemptId: RunAttemptId) => void;
  onFileOpen: (attachment: ChatFileAttachment) => void;
  onFileDownload: (attachment: ChatFileAttachment) => void;
  openPullRequest: (event: MouseEvent<HTMLElement>, url: string) => void;
  onToggleWorkGroup: (groupId: string, anchorKey: string) => void;
  onToggleWorkEntry: (anchorKey: string, collapsed: boolean, entryId?: string) => void;
  onWorkEntryContentReady?: (anchorKey: string, entryId: string) => void;
  onCancelWorktreeSetup: (() => void) | null;
  retryableWorkspacePreparationRunIds: ReadonlySet<RunId>;
  onRetryWorkspacePreparation: ((runId: RunId) => void) | null;
  onWorktreeSetupWorkLocally: (() => void) | null;
  onOpenWorktreeSetupTerminal: ((terminalId: string) => void) | null;
  workGroupViewState: WorkGroupViewState;
}

export interface TimelineRowActivityState {
  isWorking: boolean;
  isCompacting: boolean;
  compactionStartedAt: string | null;
  isRevertingCheckpoint: boolean;
  awaitingUser: boolean;
  isPreparingWorktree: boolean;
  providerStartingLabel: string | null;
  providerStarting: NonNullable<ThreadRunSummary["providerStarting"]> | null;
  worktreeSetupLabel: "shown" | "exiting" | null;
  latestRunId: RunId | null;
  backgroundWorktreeSetup: WorktreeSetupSnapshot | null;
  liveAnswerPreview: string | null;
}

export const TimelineRowCtx = createContext<TimelineRowSharedState>(null!);

export const TimelineRowActivityCtx = createContext<TimelineRowActivityState>(null!);

export interface WorkGroupViewState {
  scrollPositions: Map<string, WorkGroupScrollAnchor>;
  expandedEntries: Set<string>;
}

/** One image the group's agent viewed; `item` is null until its URL resolves. */
export interface WorkGroupViewedImage {
  readonly path: string;
  readonly item: ExpandedImageItem | null;
}

export const WorkGroupViewCtx = createContext<{
  state: WorkGroupViewState;
  viewedImages: ReadonlyArray<WorkGroupViewedImage>;
  onToggleEntry: (entryId: string, collapsed: boolean) => void;
  onContentReady?: ((entryId: string) => void) | undefined;
} | null>(null);

export type TimelineWorkEntry = Extract<
  MessagesTimelineRow,
  { kind: "work" }
>["groupedEntries"][number];

export type TimelineRow = MessagesTimelineRow;

export function useInitialOutputReady(pending: boolean, onReady: (() => void) | undefined) {
  const notified = useRef(false);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- reveals a disclosure after its first async output commits
  useEffect(() => {
    if (!pending && !notified.current) {
      notified.current = true;
      onReady?.();
    }
  }, [pending, onReady]);
}
