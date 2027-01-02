import type { ProviderMentionSkill } from "@supaterm/client-runtime/providerSkills";
import type { SideThreadOpenIntent } from "@supaterm/client-runtime/side-thread";
import type { ToolCallDiffTarget } from "../../diffPanelStore";
import type { ThreadRunSummary } from "@supaterm/client-runtime/state/models";
import type { WorkGroupScrollAnchor, MessagesTimelineRow } from "./MessagesTimeline.logic";
import type {
  EnvironmentId,
  MessageId,
  RunId,
  ThreadId,
  RunAttemptId,
  TurnItemId,
  RuntimeRequestId,
} from "@supaterm/contracts/baseSchemas";
import type { ResponseContextRecord } from "@supaterm/contracts/composerContext";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { OrchestrationV2TurnItem } from "@supaterm/contracts/orchestrationV2";
import type { ProviderApprovalDecision } from "@supaterm/contracts/providerPolicy";
import type { WorkflowOpening } from "@supaterm/client-runtime/state/subagentRuntime";
import { type MouseEvent, type ReactNode, createContext } from "react";
import type { LegendListRef } from "@legendapp/list/react";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import type { CommandOutputView } from "@supaterm/client-runtime/state/command-output";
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

/**
 * Where an expanded row reads an item's detail and a command's output. The owner's rows read them
 * from the environment; the guest page reads them through its own routes.
 */
export interface TurnItemSource {
  readonly detail: TurnItemDetailSource;
  /** Unset where output does not stream: a command row then shows the output its detail holds. */
  readonly commandOutput?: (target: {
    readonly threadId: ThreadId;
    readonly itemId: TurnItemId;
  }) => Atom.Atom<AsyncResult.AsyncResult<CommandOutputView, unknown>>;
}

export interface TimelineRowSharedState {
  stale: boolean;
  pendingApprovals: ReadonlyMap<RuntimeRequestId, PendingApproval>;
  respondingRequestIds: ReadonlyArray<RuntimeRequestId>;
  /** A viewer's own answers by request: null once sent, or why the last one did not go through. */
  approvalAnswers?: ReadonlyMap<RuntimeRequestId, string | null> | undefined;
  canOperateThread: boolean;
  onRespondToApproval:
    | ((requestId: RuntimeRequestId, decision: ProviderApprovalDecision) => Promise<unknown>)
    | undefined;
  /**
   * Draws a published HTML visual. Unset, the row loads it from the environment; the guest page
   * loads it through its own route.
   */
  renderHtmlRender: ((row: Extract<TimelineRow, { kind: "html-render" }>) => ReactNode) | undefined;
  /** Loads an image file on the host that reply `itemId` shows, where no environment can. */
  hostImageUrl: ((path: string, itemId: string) => string | undefined) | undefined;
  /** Unset, expanded rows read detail and command output from the environment. */
  turnItemSource: TurnItemSource | undefined;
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
  /** The project's own folder, where `workspaceRoot` is the thread's worktree. */
  projectRoot: string | null;
  /** Bare commands on this host run in cmd or PowerShell. */
  windowsHost?: boolean;
  skills: ReadonlyArray<ProviderMentionSkill>;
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
  subagentRequests?: ReadonlyMap<ThreadId, "approval" | "user_input"> | undefined;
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
  onToggleWorkGroup: (groupId: string, anchorKey: string, resizingKey?: string) => void;
  onToggleWorkEntry: (anchorKey: string, collapsed: boolean) => void;
  onCancelWorktreeSetup: (() => void) | null;
  retryableWorkspacePreparationRunIds: ReadonlySet<RunId>;
  onRetryWorkspacePreparation: ((runId: RunId) => void) | null;
  onSkipWorktree: (() => void) | null;
  onSkipScript: (() => void) | null;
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
  liveAnswerPreview: string | null;
}

export const TimelineRowCtx = createContext<TimelineRowSharedState>(null!);

export const TimelineRowActivityCtx = createContext<TimelineRowActivityState>(null!);

/** Rows, and entries of expanded tool groups, that the current text selection covers. */
export const SelectedTimelineRowIdsCtx = createContext<ReadonlyArray<string>>([]);

export interface WorkGroupViewState {
  scrollPositions: Map<string, WorkGroupScrollAnchor>;
  expandedEntries: Set<string>;
  /** Worktree setup rows the reader opened or closed; the others keep their default. */
  openSetupRows: Map<string, boolean>;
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
} | null>(null);

export type TimelineWorkEntry = Extract<
  MessagesTimelineRow,
  { kind: "work" }
>["groupedEntries"][number];

export type TimelineRow = MessagesTimelineRow;
