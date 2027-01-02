import { formatWholeSecondsDuration } from "@supaterm/shared/orchestrationTimingCopy";
import { approvalTextParts } from "@supaterm/client-runtime/state/thread-requests";
import {
  dynamicToolTitle,
  formatSearchToolLabel,
  formatReadToolLabel,
} from "@supaterm/shared/toolActivityCopy";
import type * as Arr from "effect/Array";
import type { WorkflowAgentCounts } from "@supaterm/shared/orchestrationV2PendingBackgroundWork";
import * as DateTime from "effect/DateTime";
import {
  selectRetainedTurnFoldAssistantIds,
  selectSupersededTurnFoldUpdateIds,
  turnItemFoldReplyEntry,
  wakeFoldTargets,
  type TurnFoldReplyEntry,
} from "@supaterm/client-runtime/turn-fold-replies";
import {
  worktreeSetupIsSummary,
  worktreeSetupPlacement,
} from "@supaterm/client-runtime/worktree-setup";
import { resolveUserMessageGrouping, isSteerIntent } from "@supaterm/client-runtime/user-message";
import { agentRequestIsLogRow } from "@supaterm/client-runtime/agent-request";
import {
  isLiveSubagentTurnItem,
  changedWorkflowAgents,
  countLiveSubagentTurnItems,
  createSubagentWakeMatcher,
  isMonitorWake,
  waitingOnSubagentsLabel,
} from "@supaterm/client-runtime/state/subagentRuntime";
import * as Equal from "effect/Equal";
import { shallow } from "zustand/vanilla/shallow";
import { claudeResumeCompactionAge } from "@supaterm/shared/claudeCompaction";
import type { CutOffRun } from "@supaterm/client-runtime/state/thread-history-merge";
import type { HandoffTimelineRun } from "@supaterm/client-runtime/handoff";
import { renderCodexDirectivesForCopy } from "@supaterm/shared/codexMarkdownDirectives";
import {
  commandDisplayText,
  commandProgramName,
} from "@supaterm/client-runtime/work-log/command-label";
import { sliceThoughtPreviewSource } from "./TimelineWorkEntryRow.logic";
import {
  commandlessCommandLabel,
  workEntryCommandDescription,
  genericCommandStatusLabel,
  isCommandCompletion,
  liveActivityToolStatus,
  normalizeCompactToolLabel,
  resolveWorkEntryToolPresentation,
  summarizeToolGroup,
  toolGroupAction,
  workEntryFileAction,
  workEntryFileLabel,
  toolGroupSummaryKind,
  contextCompactionTokenCounts,
  latestRunningWork,
  liveThoughtLine,
  collapseWorkEntryWhitespace,
  workEntryHiddenByToolCallVisibility,
  type ToolGroupSummaryKind,
  workEntryIsFoldableTrailingActivity,
} from "@supaterm/client-runtime/work-log/presentation";
import {
  deriveRevertTurnCountByUserMessageId,
  isStreamingMessageTextUpdate,
  isStreamingTurnItemTextUpdate,
  timelineEntryIsPersistentResourceCard,
  workEntryDisplayIndicatesToolFailure,
  workEntryIndicatesToolSuccess,
  workEntryIndicatesToolNeutralStatus,
  workLogEntryIsToolLike,
  type TimelineEntry,
  type WorkLogEntry,
} from "../../session-logic";
import { type ChatMessage, type TurnDiffSummary } from "../../types";
import {
  type MessageId,
  type RunAttemptId,
  type RuntimeRequestId,
  type ThreadId,
  type TurnItemId,
  RunId,
} from "@supaterm/contracts/baseSchemas";
import {
  isCompactionCommandMessage,
  isOrchestrationV2WorkActive,
  type OrchestrationV2ThreadReference,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2TurnItem,
} from "@supaterm/contracts/orchestrationV2";
import type { WorktreeSetupSnapshot } from "@supaterm/contracts/worktreeSetup";
import type { ThreadRunSummary } from "@supaterm/client-runtime/state/shell";
import {
  historyGapSeamsByRow,
  type ThreadHistoryGapSeam,
} from "@supaterm/client-runtime/state/threads";
import type { ToolCallVisibility } from "@supaterm/contracts/settings";
import { resolveSupatermMcpToolDefinition } from "@supaterm/shared/supatermMcpToolPresentation";
import { compactDynamicToolOutput } from "@supaterm/shared/toolOutput";
import { htmlRenderReferencesEqual, type HtmlRenderReference } from "@supaterm/shared/htmlRender";
import { mcpAppReferencesEqual, type McpAppReference } from "@supaterm/shared/mcpApp";
import { formatWorkspaceRelativePath } from "../../filePathDisplay";
import { collectToolFilePaths } from "@supaterm/shared/toolActivity";
import { isHostPath } from "@supaterm/shared/path";
import {
  type WorkGroupDisclosure,
  type WorkGroupDisclosures,
  workGroupIsExpanded,
} from "./workGroupDisclosure";
import { msg, part, plural, type M, mSource } from "gt-react";
import { type MessageResolver } from "../../i18n/messages";

export function timelineEntryRunId(entry: TimelineEntry): RunId | null {
  if (entry.kind === "message") {
    return entry.message.role === "assistant" ? (entry.message.runId ?? null) : null;
  }
  if (entry.kind === "html-render" || entry.kind === "mcp-app" || entry.kind === "sent-message") {
    return entry.runId;
  }
  return entry.kind === "work" ? (entry.entry.runId ?? null) : null;
}

function workEntryIsActiveTurnActivity(entry: WorkLogEntry): boolean {
  return (
    entry.toolLifecycleStatus === "inProgress" ||
    (entry.toolLifecycleStatus === undefined &&
      (entry.sourceActivityKind === "task.progress" || workLogEntryIsToolLike(entry)))
  );
}

// Undefined leaves the label to the row, which knows the workspace root to shorten paths with.
function singleToolCallLabel(entry: WorkLogEntry, resolve: MessageResolver): string | undefined {
  if (entry.itemType === "reasoning")
    return collapseWorkEntryWhitespace(entry.detail ?? "") || resolve(msg("Thought"));
  const toolPresentation = resolveWorkEntryToolPresentation(entry, "completed", resolve);
  if (toolPresentation) return toolPresentation.displayName;
  const item = entry.structuredPayload;
  const title =
    item?.type === "dynamic_tool"
      ? dynamicToolTitle(item.toolName, item.input, item.title, resolve)
      : null;
  if (title) return title;
  if (entry.itemType === "web_search") return entry.toolTitle ?? resolve(msg("Web search"));
  return undefined;
}

function workEntryToolDataRecord(entry: WorkLogEntry): Record<string, unknown> | undefined {
  return entry.toolData !== null &&
    typeof entry.toolData === "object" &&
    !Array.isArray(entry.toolData)
    ? (entry.toolData as Record<string, unknown>)
    : undefined;
}

function workEntryReadRawPaths(entry: WorkLogEntry): readonly string[] {
  const fromChanged = entry.changedFiles ?? [];
  if (fromChanged.length > 0) return fromChanged;
  const structured = entry.structuredPayload;
  if (structured?.type === "dynamic_tool") {
    const structuredPaths = collectToolFilePaths({ input: structured.input });
    if (structuredPaths.length > 0) return structuredPaths;
  }
  return collectToolFilePaths(workEntryToolDataRecord(entry));
}

function workEntryReadPaths(entry: WorkLogEntry, workspaceRoot: string | undefined): string[] {
  return workEntryReadRawPaths(entry).map((filePath) =>
    formatWorkspaceRelativePath(filePath, workspaceRoot),
  );
}

export function workEntryDisplayLabel(
  entry: WorkLogEntry,
  workspaceRoot: string | undefined,
  resolve: MessageResolver = mSource,
) {
  return workEntryDisplay(entry, workspaceRoot, resolve).text;
}

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** The `path` inside `text`, whose `tail` counts its file name's graphemes so a middle cut keeps them. */
function workEntryPathLabel(
  text: string,
  path: string,
): { text: string; path: string; tail: number } {
  const cut = text.includes(path) ? path : text;
  const fileName = cut.slice(cut.lastIndexOf("/") + 1);
  return { text, path: cut, tail: Array.from(graphemeSegmenter.segment(fileName)).length };
}

const ABSOLUTE_PATH = /^(?:[/~]|[A-Za-z]:[\\/])/;

export function approvalFilePath(requestKind: string, detail: string | undefined): string | null {
  if (requestKind !== "file-change" && requestKind !== "file-read") return null;
  const text = detail?.trim();
  if (!text || text.includes("\n")) return null;
  if (/\s/.test(text) && !ABSOLUTE_PATH.test(text)) return null;
  const { parts, hiddenLength } = approvalTextParts(text);
  return hiddenLength === 0 && parts.every((part) => !part.named) ? text : null;
}

function approvalPathLabel(
  item: OrchestrationV2TurnItem | undefined,
  workspaceRoot: string | undefined,
  resolve: MessageResolver,
) {
  if (item?.type !== "approval_request") return null;
  const path = approvalFilePath(item.requestKind, item.prompt);
  if (path === null) return null;
  const relative = formatWorkspaceRelativePath(path, workspaceRoot);
  const text =
    item.status === "completed"
      ? resolve(msg`Approved ${{ path: relative }}`)
      : item.status === "cancelled"
        ? resolve(msg`Not approved · ${{ path: relative }}`)
        : relative;
  return workEntryPathLabel(text, relative);
}

export function workEntryDisplay(
  entry: WorkLogEntry,
  workspaceRoot: string | undefined,
  resolve: MessageResolver = mSource,
): { text: string; path?: string; tail?: number } {
  if (entry.itemType === "system_notice") return { text: entry.label };
  if (entry.itemType === "reasoning" || entry.tone === "thinking") {
    const thought = collapseWorkEntryWhitespace(entry.detail ?? "");
    return { text: thought || entry.label };
  }
  const toolPresentation = resolveWorkEntryToolPresentation(entry, undefined, resolve);
  if (toolPresentation) return { text: toolPresentation.displayName };
  if (entry.itemType === "command_execution") {
    const label = workEntryCommandDescription(entry, resolve);
    if (label) return { text: label };
  }
  if (entry.command?.trim()) return { text: commandDisplayText(entry.command) };
  const commandless = commandlessCommandLabel(
    entry,
    liveActivityToolStatus(entry.toolLifecycleStatus, false),
    resolve,
  );
  if (commandless) return { text: commandless };
  const action = toolGroupAction(entry);
  const isSearch = action === "file-search" || action === "code-search" || action === "search";
  if (isSearch) {
    const searchLabel =
      entry.itemType === "file_search"
        ? entry.label
        : formatSearchToolLabel(workEntryToolDataRecord(entry), resolve);
    if (searchLabel) return { text: searchLabel };
  }
  const readPaths = action === "read" ? workEntryReadPaths(entry, workspaceRoot) : [];
  if (action === "read" && readPaths[0]) {
    return workEntryPathLabel(
      formatReadToolLabel(readPaths[0], readPaths.length - 1, resolve),
      readPaths[0],
    );
  }
  const providerRetry =
    entry.projectedItem?.item.type === "error" && entry.projectedItem.item.retry !== undefined;
  const item = entry.structuredPayload;
  const title =
    item?.type === "dynamic_tool"
      ? dynamicToolTitle(item.toolName, item.input, item.title, resolve)
      : null;
  if (title) return { text: title };
  const compactDetail = entry.detail?.trim();
  const detailIsSearchOutput = isSearch && /[\r\n]/.test(compactDetail ?? "");
  if (compactDetail && !providerRetry && action !== "read" && !detailIsSearchOutput) {
    return (
      approvalPathLabel(entry.projectedItem?.item, workspaceRoot, resolve) ?? {
        text: compactDetail,
      }
    );
  }
  const [firstPath] = entry.changedFiles ?? [];
  if (firstPath) {
    const path = formatWorkspaceRelativePath(firstPath, workspaceRoot);
    return workEntryPathLabel(
      entry.changedFiles!.length === 1
        ? (workEntryFileLabel(entry, resolve, path) ?? path)
        : resolve(
            msg`${plural(
              { count: entry.changedFiles!.length - 1 },
              {
                one: part`${{ path }} +${{ count: entry.changedFiles!.length - 1 }} more`,
                other: part`${{ path }} +${{ count: entry.changedFiles!.length - 1 }} more`,
              },
            )}`,
          ),
      path,
    );
  }
  if (action === "read" && !entry.viewedImagePath) {
    return { text: resolve(msg("Read file")) };
  }
  const heading = normalizeCompactToolLabel(entry.toolTitle || entry.label);
  return { text: `${heading.charAt(0).toUpperCase()}${heading.slice(1)}` };
}

export function workEntryReadOutput(
  entry: Pick<
    WorkLogEntry,
    "changedFiles" | "detail" | "viewedImagePath" | "structuredPayload" | "toolData"
  >,
  workspaceRoot: string | undefined,
): string | null {
  const paths = [
    ...new Set(
      workEntryReadRawPaths(entry as WorkLogEntry)
        .map((path) => {
          const trimmed = path.trim().replaceAll("\\", "/");
          if (!workspaceRoot || isHostPath(trimmed)) {
            return trimmed;
          }
          const root = workspaceRoot.replaceAll("\\", "/").replace(/\/+$/, "");
          const relative = trimmed.replace(/^\.\//, "").replace(/^\/+/, "");
          return `${root}/${relative}`;
        })
        .filter((path) => path.length > 0),
    ),
  ];
  if (paths.length > 0) {
    return paths.join("\n");
  }
  return null;
}

export function liveWorkEntryLabel(
  entry: WorkLogEntry,
  workspaceRoot: string | undefined,
  active: boolean,
  resolve: MessageResolver = mSource,
  windowsHost = false,
) {
  const status = liveActivityToolStatus(entry.toolLifecycleStatus, active);
  if (entry.itemType === "reasoning") {
    return (
      collapseWorkEntryWhitespace(entry.detail ?? "") ||
      (status === "inProgress" ? resolve(msg("Thinking")) : resolve(msg("Thought")))
    );
  }
  const toolPresentation = resolveWorkEntryToolPresentation(
    { ...entry, toolLifecycleStatus: status },
    undefined,
    resolve,
  );
  if (toolPresentation) return toolPresentation.displayName;
  const description = workEntryCommandDescription(entry, resolve);
  if (description) return description;
  const command = entry.command?.trim();
  if (command) {
    const program = commandProgramName(command, windowsHost);
    if (program == null) {
      return genericCommandStatusLabel(status, resolve);
    }
    return resolve(
      status === "inProgress"
        ? msg`Running ${{ program }}`
        : status === "failed"
          ? msg`Failed ${{ program }}`
          : status === "declined"
            ? msg`Declined ${{ program }}`
            : status === "stopped"
              ? msg`Stopped ${{ program }}`
              : msg`Ran ${{ program }}`,
    );
  }
  return (
    commandlessCommandLabel(entry, status, resolve) ??
    workEntryDisplayLabel(entry, workspaceRoot, resolve)
  );
}

export function workEntryIsVisibleInGroup(
  entry: WorkLogEntry,
  expandedToolGroupEntry = false,
): boolean {
  if (entry.itemType === "reasoning") {
    return Boolean(
      entry.detail?.trim() ||
      (entry.projectedItem?.item.type === "reasoning" &&
        entry.projectedItem.item.textOmitted === true),
    );
  }
  return (
    (expandedToolGroupEntry &&
      (entry.toolLifecycleStatus === "inProgress" ||
        entry.sourceActivityKind === "task.progress")) ||
    entry.toolLifecycleStatus === "stopped" ||
    !workEntryIndicatesToolNeutralStatus(entry)
  );
}
const TIMELINE_MINIMAP_ITEM_SPACING = 8;
export const TIMELINE_MINIMAP_MIN_ITEMS = 2;
export const TIMELINE_MINIMAP_TARGET_OFFSET = 24;
// Relative to the timeline, not the viewport, so an open terminal shrinks the rail and
// endpoint previews (centered on their strip) still fit above and below it.
const TIMELINE_MINIMAP_MAX_HEIGHT_CSS = "max(4rem, calc(100% - 14.75rem))";
const TIMELINE_MINIMAP_PERSISTENT_GUTTER = 48;

export interface WorkGroupScrollAnchor {
  readonly entryId: string;
  readonly offset: number;
}

export function resolveWorkGroupScrollIndex(
  entries: ReadonlyArray<{ readonly id: string }>,
  anchor: WorkGroupScrollAnchor | undefined,
): { index: number; viewOffset: number } | undefined {
  if (!anchor) return undefined;
  const index = entries.findIndex((entry) => entry.id === anchor.entryId);
  return index < 0 ? undefined : { index, viewOffset: -anchor.offset };
}

export function shouldFollowWorkGroupAppend(
  previous: ReadonlyArray<{ readonly id: string }>,
  entries: ReadonlyArray<{ readonly id: string }>,
  distanceFromEnd: number,
): boolean {
  return (
    previous.length > 0 &&
    entries.length > previous.length &&
    distanceFromEnd <= 1 &&
    previous.every((entry, index) => entry.id === entries[index]?.id)
  );
}

interface TimelineEndState {
  readonly isAtEnd?: boolean;
  readonly isNearEnd?: boolean;
  readonly contentLength?: number;
  readonly scroll?: number;
  readonly scrollLength?: number;
}

/**
 * strict isAtEnd flickers false for a frame while streaming content grows under
 * the viewport, so follow re-arms within this distance of the real content
 * bottom instead.
 */
const TIMELINE_FOLLOW_REARM_THRESHOLD_PX = 40;

export function resolveTimelineIsAtEnd(
  state: TimelineEndState | undefined,
  pendingScrollPx = 0,
): boolean | undefined {
  if (!state) {
    return undefined;
  }
  const { contentLength, scroll, scrollLength } = state;
  if (contentLength === undefined || scroll === undefined || scrollLength === undefined) {
    return state.isAtEnd;
  }
  // The composer inset spacer and the viewport the composer hides cancel out, so this is the gap
  // above the composer. LegendList's isAtEnd is true anywhere in the composer-height band, so it
  // is only a fallback, never a short-circuit.
  return (
    contentLength - scroll - pendingScrollPx - scrollLength <= TIMELINE_FOLLOW_REARM_THRESHOLD_PX
  );
}

/** Every offset of a list this short is inside the end band: at the end wherever it is read. */
export function timelineEndBandCoversScrollRange(state: TimelineEndState): boolean {
  const { contentLength, scrollLength } = state;
  return (
    contentLength !== undefined &&
    scrollLength !== undefined &&
    contentLength - scrollLength <= TIMELINE_FOLLOW_REARM_THRESHOLD_PX
  );
}

export function resolveTimelineMinimapHeightStyle(itemCount: number): string {
  const naturalHeight = Math.max(1, (itemCount - 1) * TIMELINE_MINIMAP_ITEM_SPACING);
  return `min(${naturalHeight}px, ${TIMELINE_MINIMAP_MAX_HEIGHT_CSS})`;
}

export function resolveTimelineMinimapTopPercent(index: number, itemCount: number): number {
  if (itemCount <= 1) {
    return 0;
  }
  return (Math.max(0, Math.min(index, itemCount - 1)) / (itemCount - 1)) * 100;
}

// Strips are 2px tall; centers 4px apart or closer merge into one bar once layout
// rounds their positions.
const TIMELINE_MINIMAP_MIN_MARK_SPACING = 5;

/** Strips that fit the measured rail; past that, neighbouring items share one. */
export function resolveTimelineMinimapMarkCount(itemCount: number, railHeight: number): number {
  if (railHeight <= 0) return itemCount;
  const capacity = Math.floor(railHeight / TIMELINE_MINIMAP_MIN_MARK_SPACING) + 1;
  return Math.min(itemCount, Math.max(2, capacity));
}

/** The strip nearest the item's own position on the rail. */
export function resolveTimelineMinimapMarkIndex(
  itemIndex: number,
  itemCount: number,
  markCount: number,
): number {
  if (markCount >= itemCount) return itemIndex;
  return Math.round((itemIndex / (itemCount - 1)) * (markCount - 1));
}

export function resolveTimelineMinimapIndexFromPointer(input: {
  readonly itemCount: number;
  readonly railTop: number;
  readonly railHeight: number;
  readonly pointerY: number;
}): number | null {
  if (input.itemCount <= 0 || input.railHeight <= 0) {
    return null;
  }
  if (input.itemCount === 1) {
    return 0;
  }

  const progress = Math.max(0, Math.min(1, (input.pointerY - input.railTop) / input.railHeight));
  return Math.max(0, Math.min(input.itemCount - 1, Math.round(progress * (input.itemCount - 1))));
}

/** Recheck the rendered buffer: LegendList's unbuffered range can lag during scrolling. */
export function resolveTimelineMinimapVisibleRange(state: {
  readonly startBuffered: number | null | undefined;
  readonly endBuffered: number | null | undefined;
  readonly scroll: number;
  readonly scrollLength: number;
  readonly positionAtIndex: (index: number) => number | undefined;
  readonly sizeAtIndex: (index: number) => number | undefined;
}) {
  let start: number | null = null;
  let end: number | null = null;
  if (state.startBuffered == null || state.endBuffered == null || state.startBuffered < 0) {
    return { start, end };
  }
  const bottom = state.scroll + state.scrollLength;
  for (let index = state.startBuffered; index <= state.endBuffered; index += 1) {
    const top = state.positionAtIndex(index);
    const height = state.sizeAtIndex(index);
    if (
      top != null &&
      Number.isFinite(top) &&
      top < bottom &&
      top + Math.max(1, height != null && Number.isFinite(height) ? height : 1) > state.scroll
    ) {
      start ??= index;
      end = index;
    }
  }
  return { start, end };
}

/** A turn spans its user message up to the next one, so a long reply keeps its strip lit. */
export function isTimelineMinimapTurnVisible(
  turnStartRowIndex: number,
  nextTurnStartRowIndex: number | undefined,
  visibleStart: number | null | undefined,
  visibleEnd: number | null | undefined,
): boolean {
  return (
    visibleStart != null &&
    visibleEnd != null &&
    turnStartRowIndex <= visibleEnd &&
    (nextTurnStartRowIndex === undefined || nextTurnStartRowIndex > visibleStart)
  );
}

export function resolveTimelineMinimapCurrentIndex(input: {
  readonly visibleStart: number | null | undefined;
  readonly visibleEnd: number | null | undefined;
  readonly rowIndices: ReadonlyArray<number>;
}): number | null {
  const { rowIndices, visibleStart, visibleEnd } = input;
  if (visibleStart == null || visibleEnd == null) return null;
  // The turn starts are sorted. Prefer the first visible user message.
  let low = 0;
  let high = rowIndices.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (rowIndices[middle]! < visibleStart) low = middle + 1;
    else high = middle;
  }
  if (low < rowIndices.length && rowIndices[low]! <= visibleEnd) return low;
  return low > 0 ? low - 1 : null;
}

/** A held key steps from its last target; the scroll it started has not moved the current turn yet. */
export function resolveTimelineTurnStep<Item extends { readonly id: string }>(input: {
  readonly items: ReadonlyArray<Item>;
  readonly currentIndex: number | null;
  readonly heldItemId: string | null;
  readonly delta: -1 | 1;
}): Item | null {
  const heldIndex = input.items.findIndex((item) => item.id === input.heldItemId);
  const base = heldIndex === -1 ? input.currentIndex : heldIndex;
  if (base === null) return null;
  return input.items[base + input.delta] ?? null;
}

export function resolveTimelineMinimapHasPersistentGutter(sideGutter: number): boolean {
  return Math.round(sideGutter) >= TIMELINE_MINIMAP_PERSISTENT_GUTTER;
}

function computeElapsedMs(startIso: string, endIso: string): number | null {
  const start = Date.parse(startIso);
  const end = Date.parse(endIso);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.max(0, end - start);
}

function maxIsoTimestamp(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  const aMs = Date.parse(a);
  const bMs = Date.parse(b);
  if (!Number.isFinite(aMs)) return b;
  if (!Number.isFinite(bMs)) return a;
  return bMs > aMs ? b : a;
}

export type TimelineLatestRun = Pick<
  ThreadRunSummary,
  "runId" | "status" | "startedAt" | "completedAt" | "turnEnded"
>;

const INLINE_AGENT_LIMIT = 3;

type TurnAgents = {
  readonly running: number;
};

type TimelineSubagent = {
  readonly item: Extract<OrchestrationV2ProjectedTurnItem["item"], { type: "subagent" }>;
  readonly overflow: WorkGroupDisclosure | undefined;
};

export type CreatedThreadItem = Extract<
  OrchestrationV2ProjectedTurnItem["item"],
  { type: "thread_created" }
>;

type AgentDisclosure = {
  readonly groupId: string;
  readonly count: number;
  readonly expanded: boolean;
};

const LIVE_ACTIVITY_ROW_ID = "live-activity-row";

export type MessagesTimelineRow = MessagesTimelineRowContent & {
  readonly continuesWorkLog?: boolean;
  readonly historyEndOrdinal?: number | undefined;
};

export function timelineRowHistoryEndOrdinal(row: MessagesTimelineRow): number | undefined {
  switch (row.kind) {
    case "message":
      return row.projectedItem?.item.ordinal;
    case "event":
      return row.subagents?.at(-1)?.item.ordinal ?? row.projectedItem.item.ordinal;
    case "created-threads":
      return row.items.at(-1)?.ordinal;
    case "work":
    case "work-live":
      return row.groupedEntries.findLast((entry) => entry.projectedItem)?.projectedItem?.item
        .ordinal;
    default:
      return row.historyEndOrdinal;
  }
}

function timelineEntryHistoryOrdinal(entry: TimelineEntry | undefined): number | undefined {
  if (entry?.kind === "work") return entry.entry.projectedItem?.item.ordinal;
  if (entry?.kind === "message" || entry?.kind === "event") {
    return entry.projectedItem?.item.ordinal;
  }
  return entry?.historyOrdinal;
}

type MessagesTimelineRowContent =
  | {
      kind: "worktree-setup";
      id: string;
      createdAt: string | null;
      snapshot: WorktreeSetupSnapshot;
      embedded: boolean;
      exiting?: boolean;
    }
  | {
      kind: "work";
      id: string;
      createdAt: string;
      groupedEntries: WorkLogEntry[];
      /** Set on the row holding an expanded tool group's entries; null for a standalone entry. */
      groupDisclosure: WorkGroupDisclosure | null;
      displayLabel?: string;
    }
  | {
      kind: "work-live";
      id: string;
      createdAt: string;
      entry: WorkLogEntry;
      groupedEntries: WorkLogEntry[];
      groupId: string;
      expanded: boolean;
      active: boolean;

      thought?: WorkLogEntry;
    }
  | {
      kind: "working";
      agents?: TurnAgents & { groupId: string; expanded: boolean };
      id: string;
      createdAt: string | null;
    }
  | {
      kind: "thinking";
      id: string;
      createdAt: string | null;
      active: boolean;
      /** Replaces "Thinking" while the run has done nothing since launching children that still run. */
      label?: string;
      groupId?: string;
      expanded?: boolean;
    }
  | {
      kind: "work-toggle";
      id: string;
      createdAt: string;
      runId?: RunId | null;
      groupId: string;
      hiddenCount: number;
      expanded: boolean;
      summary: string;
      summaryKind: ToolGroupSummaryKind;
      toolSurface?: WorkLogEntry["toolSurface"];
      toolIcon?: WorkLogEntry["toolIcon"];
      /** The group's tool source, so a client can show an icon the provider didn't send. */
      toolSourceKey?: string;
      hasFailure: boolean;
    }
  | {
      kind: "turn-fold";
      agents?: TurnAgents | undefined;
      deferredWorkItemIds?: ReadonlyArray<string>;
      id: string;
      createdAt: string;
      runId: RunId;
      label: string;
      expanded: boolean;
    }
  | {
      kind: "attempt-fold";
      deferredWorkItemIds?: ReadonlyArray<string>;
      id: string;
      createdAt: string;
      runId: RunId;
      attemptId: RunAttemptId;
      label: string;
      expanded: boolean;
    }
  | {
      kind: "context-compaction";
      id: string;
      createdAt: string;
      label: string;
      tokenCounts: ReturnType<typeof contextCompactionTokenCounts>;
      active: boolean;
      /** Replaces "Context compacted" when the compaction says why it ran. */
      title?: string;
      /** The compaction finished, so `title` names it. */
      compacted?: true;
      failed?: true;
      /** The provider's reason, when a failed compaction gave one. */
      failure?: string;
    }
  | {
      kind: "message";
      id: string;
      createdAt: string;
      message: ChatMessage;
      projectedItem?: OrchestrationV2ProjectedTurnItem;
      showAssistantMeta: boolean;
      /** The footer moved to an assistant-meta row below this run's trailing rows. */
      assistantMetaBelow?: boolean;
      suppressEmptyResponse?: boolean;
      showAssistantCopyButton: boolean;
      assistantCopyStreaming: boolean;
      revertTurnCount?: number | undefined;
      /** Another of your messages follows directly, so the two sit closer together. */
      groupedWithNext?: boolean;
      /** Another of your messages sits directly above, so the joined corners tighten. */
      groupedWithPrevious?: boolean;
      steerCount?: number;
    }
  | {
      kind: "assistant-meta";
      projectedItem?: OrchestrationV2ProjectedTurnItem;
      id: string;
      createdAt: string;
      message: ChatMessage;
      showAssistantCopyButton: boolean;
      assistantCopyStreaming: boolean;
    }
  | {
      kind: "event";
      id: string;
      createdAt: string;
      projectedItem: OrchestrationV2ProjectedTurnItem;
      subagents?: Arr.NonEmptyReadonlyArray<TimelineSubagent> | undefined;
      agentDisclosure?: AgentDisclosure | undefined;
      /** On a stopped run's result, the thread whose agent asked for the stop. */
      stoppedBy?: OrchestrationV2ThreadReference | undefined;
    }
  | {
      kind: "created-threads";
      id: string;
      createdAt: string;
      runId: RunId;
      items: ReadonlyArray<CreatedThreadItem>;
    }
  | {
      kind: "html-render";
      id: string;
      createdAt: string;
      htmlRender: HtmlRenderReference;
    }
  | {
      kind: "sent-message";
      id: string;
      createdAt: string;
      text: string;
    }
  | {
      kind: "mcp-app";
      id: string;
      createdAt: string;
      sourceThreadId: ThreadId;
      itemId: TurnItemId;
      revision: string;
      mcpApp: McpAppReference;
    };

export interface StableMessagesTimelineRowsState {
  byId: ReadonlyMap<string, number>;
  result: MessagesTimelineRow[];
}

// Rows between the selected ones are covered too, even if not mounted right now.
export function timelineRowSpanIndices(
  rows: ReadonlyArray<{ readonly id: string }>,
  rowIds: ReadonlyArray<string>,
): number[] {
  if (rowIds.length === 0) return [];
  const selected = new Set(rowIds);
  const first = rows.findIndex((row) => selected.has(row.id));
  const last = rows.findLastIndex((row) => selected.has(row.id));
  if (first < 0) return [];
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

function workGroupId(timelineEntryId: string): string {
  return `work-group:${timelineEntryId}`;
}

export function workGroupDetailsRowId(groupId: string): string {
  return `${groupId}:details`;
}

export function resolveAssistantMessageCopyState({
  text,
  showCopyButton,
  streaming,
}: {
  text: string | null;
  showCopyButton: boolean;
  streaming: boolean;
}) {
  const hasText = text !== null && text.trim().length > 0;
  const visible = showCopyButton && hasText && !streaming;
  return {
    text: hasText ? (visible ? renderCodexDirectivesForCopy(text) : text) : null,
    visible,
  };
}

function deriveTerminalAssistantMessageIds(timelineEntries: ReadonlyArray<TimelineEntry>) {
  const lastAssistantMessageIdByResponseKey = new Map<string, string>();
  let nullTurnResponseIndex = 0;

  for (const timelineEntry of timelineEntries) {
    if (timelineEntry.kind !== "message") {
      continue;
    }
    const { message } = timelineEntry;
    if (message.role === "user") {
      nullTurnResponseIndex += 1;
      continue;
    }
    if (
      message.role !== "assistant" ||
      (timelineEntry.projectedItem?.item.type === "assistant_message" &&
        timelineEntry.projectedItem.item.delivery === "async")
    ) {
      continue;
    }

    const responseKey = message.runId
      ? `turn:${message.runId}`
      : `unkeyed:${nullTurnResponseIndex}`;
    lastAssistantMessageIdByResponseKey.set(responseKey, message.id);
  }

  return new Set(lastAssistantMessageIdByResponseKey.values());
}

interface TurnFold {
  runId: RunId;
  anchorEntryId: string;
  createdAt: string;
  hiddenEntryIds: ReadonlySet<string>;
  /** Every entry in the segment, including the cards a fold never hides. */
  entryIds: ReadonlySet<string>;
  label: string;
}

interface SupersededAttemptFold {
  readonly deferredWorkItemIds: ReadonlyArray<string>;
  readonly runId: RunId;
  readonly attemptId: RunAttemptId;
  readonly anchorEntryId: string;
  readonly createdAt: string;
  readonly hiddenEntryIds: ReadonlySet<string>;
}

// Only an explicit final phase proves a reply cut short by steering was an answer.
function retainedAssistantReplyEntryIds(
  timelineEntries: ReadonlyArray<TimelineEntry>,
): ReadonlySet<string> {
  const replyEntryIds = new Set<string>();
  const lastOutputByAttemptId = new Map<RunAttemptId, TimelineEntry>();
  for (const entry of timelineEntries) {
    if (
      entry.kind === "message" &&
      entry.projectedItem?.item.type === "assistant_message" &&
      entry.projectedItem.item.phase === "final_answer"
    )
      replyEntryIds.add(entry.id);

    if (
      entry.attempt?.status !== "superseded" ||
      (entry.kind === "message" && entry.message.role === "user") ||
      (entry.kind === "work" &&
        (entry.entry.itemType === "system_notice" || entry.entry.itemType === "notification")) ||
      (entry.kind !== "message" && entry.kind !== "work")
    ) {
      continue;
    }
    const previous = lastOutputByAttemptId.get(entry.attempt.id);
    const deferredEnd =
      previous?.kind === "work"
        ? previous.entry.projectedItem?.item.deferredWork?.lastOrdinal
        : undefined;
    const ordinal =
      entry.kind === "work"
        ? entry.entry.projectedItem?.item.ordinal
        : entry.kind === "message"
          ? entry.projectedItem?.item.ordinal
          : undefined;
    if (deferredEnd !== undefined && ordinal !== undefined && deferredEnd > ordinal) continue;
    lastOutputByAttemptId.set(entry.attempt.id, entry);
  }
  for (const entry of lastOutputByAttemptId.values()) {
    const item = entry.kind === "message" ? entry.projectedItem?.item : undefined;
    const supersededAt = entry.attempt?.completedAt ?? null;
    if (
      entry.kind === "message" &&
      !entry.message.streaming &&
      item?.type === "assistant_message" &&
      item.phase === undefined &&
      item.status === "completed" &&
      item.completedAt !== null &&
      supersededAt !== null &&
      DateTime.isLessThan(item.completedAt, supersededAt)
    ) {
      replyEntryIds.add(entry.id);
    }
  }
  return replyEntryIds;
}

function deriveSupersededAttemptFolds(
  timelineEntries: ReadonlyArray<TimelineEntry>,
  unfoldedRunIds: ReadonlySet<RunId>,
  liveSubagentEntryIds: ReadonlySet<string>,
  retainedReplyEntryIds: ReadonlySet<string>,
): ReadonlyMap<string, SupersededAttemptFold> {
  if (!timelineEntries.some((entry) => entry.attempt?.status === "superseded")) return new Map();
  const retainedAttemptIds = new Set(
    timelineEntries.flatMap((entry) =>
      entry.attempt !== undefined && retainedReplyEntryIds.has(entry.id) ? [entry.attempt.id] : [],
    ),
  );
  const entriesByAttemptId = new Map<RunAttemptId, TimelineEntry[]>();
  for (const entry of timelineEntries) {
    if (
      entry.attempt?.status !== "superseded" ||
      retainedAttemptIds.has(entry.attempt.id) ||
      unfoldedRunIds.has(entry.attempt.runId) ||
      (entry.kind === "message" && entry.message.role === "user") ||
      (entry.kind === "event" && entry.projectedItem.item.type === "handoff") ||
      entry.kind === "html-render" ||
      entry.kind === "mcp-app" ||
      entry.kind === "sent-message" ||
      timelineEntryIsPersistentResourceCard(entry) ||
      liveSubagentEntryIds.has(entry.id) ||
      (entry.kind === "work" && entry.entry.itemType === "system_notice")
    ) {
      continue;
    }
    const entries = entriesByAttemptId.get(entry.attempt.id) ?? [];
    entries.push(entry);
    entriesByAttemptId.set(entry.attempt.id, entries);
  }

  const foldsByAnchorEntryId = new Map<string, SupersededAttemptFold>();
  for (const entries of entriesByAttemptId.values()) {
    const firstEntry = entries[0];
    const attempt = firstEntry?.attempt;
    if (firstEntry === undefined || attempt === undefined) continue;
    foldsByAnchorEntryId.set(firstEntry.id, {
      deferredWorkItemIds: entries.flatMap((entry) =>
        entry.kind === "work" && entry.entry.projectedItem?.item.deferredWork
          ? [String(entry.entry.projectedItem.sourceItemId)]
          : [],
      ),
      runId: attempt.runId,
      attemptId: attempt.id,
      anchorEntryId: firstEntry.id,
      createdAt: firstEntry.createdAt,
      hiddenEntryIds: new Set(entries.map((entry) => entry.id)),
    });
  }
  return foldsByAnchorEntryId;
}

/**
 * This is deliberately keyed on the turn's own lifecycle rather than transient
 * working state: right after the user sends a message, the previous turn is
 * still the "active" one until the server creates the new turn, and folding
 * must not flicker through that window.
 */
function deriveUnsettledRunId(
  latestRun: TimelineLatestRun | null,
  runningRunId: RunId | null = null,
): RunId | null {
  if (runningRunId !== null) return runningRunId;
  if (!latestRun) {
    return null;
  }
  const isSettled =
    latestRun.completedAt !== null &&
    latestRun.status !== "running" &&
    latestRun.status !== "starting" &&
    latestRun.status !== "waiting";
  return isSettled ? null : latestRun.runId;
}

function liveSubagentCardEntryIds(entries: ReadonlyArray<TimelineEntry>): ReadonlySet<string> {
  const visible = new Set<string>();
  let batch: Array<Extract<TimelineEntry, { kind: "event" }>> = [];
  const flush = () => {
    if (batch.length === 0) return;
    if (
      batch.length <= INLINE_AGENT_LIMIT &&
      batch.some((entry) => isLiveSubagentTurnItem(entry.projectedItem.item))
    ) {
      for (const entry of batch) visible.add(entry.id);
    }
    batch = [];
  };
  for (const entry of entries) {
    if (entry.kind !== "event" || entry.projectedItem.item.type !== "subagent") {
      flush();
      continue;
    }
    const item = entry.projectedItem.item;
    const previous = batch.at(-1)?.projectedItem.item;
    if (
      previous !== undefined &&
      (previous.runId !== item.runId || previous.providerTurnId !== item.providerTurnId)
    ) {
      flush();
    }
    batch.push(entry);
  }
  flush();
  return visible;
}

function timelineEntryFoldRunId(entry: TimelineEntry, runlessKey: RunId | null): RunId | null {
  if (entry.kind === "work" && entry.entry.itemType === "system_notice") return null;
  if (entry.kind === "message" && entry.message.role === "assistant") {
    return entry.message.runId ?? runlessKey;
  }
  if (entry.kind === "work") {
    return entry.entry.runId ?? runlessKey;
  }
  if (
    entry.kind === "event" &&
    (timelineEntryIsPersistentResourceCard(entry) || entry.projectedItem.item.type === "subagent")
  ) {
    return entry.projectedItem.item.runId ?? runlessKey;
  }
  return null;
}

function timelineEntryIsSteer(entry: TimelineEntry): boolean {
  return (
    entry.kind === "message" &&
    entry.message.role === "user" &&
    isSteerIntent(entry.message.inputIntent)
  );
}

export function timelineEntryStartsResponse(entry: TimelineEntry): boolean {
  return (
    (entry.kind === "message" && entry.message.role === "user" && !timelineEntryIsSteer(entry)) ||
    (entry.kind === "work" && entry.entry.itemType === "notification")
  );
}

function timelineEntryEnd(entry: TimelineEntry): string {
  if (entry.kind === "message") return entry.message.updatedAt;
  // Work cut short by Stop or a restart ends when it stopped, not when it started.
  const item = entry.kind === "work" ? entry.entry.projectedItem?.item : undefined;
  if (!item?.completedAt || (item.status !== "interrupted" && item.status !== "cancelled")) {
    return entry.createdAt;
  }
  return maxIsoTimestamp(entry.createdAt, DateTime.formatIso(item.completedAt)) ?? entry.createdAt;
}

function timelineEntryIsCompaction(entry: TimelineEntry): boolean {
  return entry.kind === "work" && entry.entry.sourceActivityKind === "context-compaction";
}

function responseBoundaryRunId(entry: TimelineEntry): RunId | null {
  if (entry.kind === "message") return entry.message.runId ?? null;
  if (entry.kind === "work") return entry.entry.runId ?? null;
  return null;
}

/**
 * A promptless provider restart replaces the native turn without adding a user
 * message. Keep every provider turn since the initiating prompt in one visual
 * response until the replacement turn settles.
 */
function lastResponseBoundaryIndex(timelineEntries: ReadonlyArray<TimelineEntry>): number {
  return timelineEntries.findLastIndex((entry, index) => {
    if (!timelineEntryStartsResponse(entry)) return false;
    // A report delivered during a turn doesn't start a new response. A wake after the answer does.
    if (entry.kind !== "work" || !isCommandCompletion(entry.entry.structuredPayload)) return true;
    const previous = timelineEntries[index - 1];
    return !previous || responseBoundaryRunId(previous) !== entry.entry.runId;
  });
}

function deriveActiveVisualResponseRunIds(input: {
  timelineEntries: ReadonlyArray<TimelineEntry>;
  unsettledRunId: RunId | null;
  isWorking: boolean;
}): ReadonlySet<RunId> {
  const runIds = new Set<RunId>();
  if (input.unsettledRunId === null) {
    return runIds;
  }

  runIds.add(input.unsettledRunId);
  if (!input.isWorking) {
    return runIds;
  }

  const latestResponseBoundaryIndex = lastResponseBoundaryIndex(input.timelineEntries);
  for (
    let index = latestResponseBoundaryIndex + 1;
    index < input.timelineEntries.length;
    index += 1
  ) {
    const runId = timelineEntryRunId(input.timelineEntries[index]!);
    if (runId !== null) {
      runIds.add(runId);
    }
  }
  return runIds;
}

function timelineEntryFailedItem(entry: TimelineEntry) {
  const item =
    entry.kind === "event"
      ? entry.projectedItem.item
      : entry.kind === "work"
        ? entry.entry.projectedItem?.item
        : null;
  return item?.type === "error" && item.status === "failed" && item.parentItemId === null
    ? item
    : null;
}

function failedTimelineRunIds(
  entries: ReadonlyArray<TimelineEntry>,
  latestRun: TimelineLatestRun | null,
) {
  const failed = new Set<RunId>();
  if (latestRun?.status === "failed") failed.add(latestRun.runId);
  for (const entry of entries) {
    const runId = timelineEntryFailedItem(entry)?.runId;
    if (runId) failed.add(runId);
  }
  return failed;
}

function isBlankSettledReply(message: ChatMessage): boolean {
  return (
    message.role === "assistant" &&
    !message.streaming &&
    (message.attachments?.length ?? 0) === 0 &&
    !/\S/.test(message.text)
  );
}

/** A settled empty reply says nothing once its run has a real one. */
function withoutSupersededBlankReplies(
  timelineEntries: ReadonlyArray<TimelineEntry>,
): ReadonlyArray<TimelineEntry> {
  const isBlank = (entry: TimelineEntry) =>
    entry.kind === "message" && isBlankSettledReply(entry.message);
  if (!timelineEntries.some(isBlank)) return timelineEntries;
  const answeredRunIds = new Set<RunId>();
  for (const entry of timelineEntries) {
    if (
      entry.kind === "message" &&
      entry.message.role === "assistant" &&
      entry.message.runId != null &&
      !isBlank(entry)
    ) {
      answeredRunIds.add(entry.message.runId);
    }
  }
  const kept = timelineEntries.filter(
    (entry) =>
      entry.kind !== "message" ||
      entry.message.runId == null ||
      !answeredRunIds.has(entry.message.runId) ||
      !isBlank(entry),
  );
  return kept.length === timelineEntries.length ? timelineEntries : kept;
}

function timelineEntryToTurnFoldReplyEntry(entry: TimelineEntry): TurnFoldReplyEntry | null {
  if (entry.kind === "message" && entry.message.role === "assistant") {
    if (isBlankSettledReply(entry.message)) return null;
    const assistantItem =
      entry.projectedItem?.item.type === "assistant_message" ? entry.projectedItem.item : undefined;
    return {
      kind: "assistant",
      id: entry.id,
      text: entry.message.text,
      hasAttachments: (entry.message.attachments?.length ?? 0) > 0,
      phase: assistantItem?.phase,
      delivery: assistantItem?.delivery,
    };
  }
  if (entry.kind === "work") {
    if (entry.entry.questionAnswer !== undefined) return { kind: "question-answer" };
    if (entry.entry.itemType === "reasoning") return { kind: "reasoning" };
    return turnItemFoldReplyEntry(entry.entry.projectedItem?.item);
  }
  return turnItemFoldReplyEntry(entry.kind === "event" ? entry.projectedItem.item : undefined);
}

interface TurnGroup {
  entries: Array<TimelineEntry>;
  /** An imported V1 turn, keyed by its prompt instead of a run. */
  runless: boolean;
  /**
   * Entry timestamps alone undercount the duration (the first entry appears
   * only once the provider starts producing output), and a turn cut short by
   * a steer may hold a single instantaneous commentary message.
   */
  startBoundary: string | null;
  anchorEntryId: string;
  /**
   * Each steer after the turn has produced output starts a new segment at
   * this index into `entries`, so the steer sits between the work it split.
   */
  steerSegments: Array<{ startIndex: number; steer: TimelineEntry }>;
  /** Each wake run folded into this turn starts at this index into `entries`. */
  wakeSegments: Array<{ startIndex: number; runId: RunId }>;
  /** Every folded wake notice's index into `entries`; one wake run can take several. */
  wakeNoticeIndexes: Set<number>;
}

/**
 * Groups each turn's output under the run it folds with. `foldRunId` picks the
 * entries that take part. Also returns the last prompt's runless key.
 */
function groupTimelineEntriesByTurn(
  timelineEntries: ReadonlyArray<TimelineEntry>,
  separateWakeRunIds: ReadonlySet<RunId>,
  foldRunId: (
    entry: TimelineEntry,
    runlessKey: RunId | null,
    responseKey: RunId | null,
  ) => RunId | null = timelineEntryFoldRunId,
  foldBackgroundUpdates = false,
  foldTargets?: ReadonlyMap<RunId, RunId>,
) {
  const promptIndexByRunId = new Map<RunId, number>();
  for (const [index, entry] of timelineEntries.entries()) {
    if (!timelineEntryStartsResponse(entry)) continue;
    const runId = responseBoundaryRunId(entry);
    if (runId !== null && !promptIndexByRunId.has(runId)) promptIndexByRunId.set(runId, index);
  }
  const groupsByRunId = new Map<RunId, TurnGroup>();
  // Fold state is keyed by run, so each runless prompt lends its response a
  // stable key of its own. Decide per prompt, not per thread: a V1 thread's
  // first V2 run must not unfold every imported turn above it.
  let runlessKey: RunId | null = null;
  let responseKey: RunId | null = null;
  let pendingBoundary: { createdAt: string; anchorEntryId: string } | null = null;
  const wakeTargetByRunId = new Map<RunId, RunId>();
  const wakeEntryIds = new Set<string>();
  const completedWakeIds = new Set<string>();
  const wakes = createSubagentWakeMatcher();
  let previousKey: RunId | null = null;
  for (const [index, entry] of timelineEntries.entries()) {
    const wake =
      entry.kind === "work" && entry.entry.itemType === "notification" ? entry.entry : null;
    if (
      previousKey !== null &&
      wake?.runId != null &&
      wake.runId !== previousKey &&
      !separateWakeRunIds.has(wake.runId) &&
      (wakes.matches(wake.projectedItem?.item, previousKey) ||
        (foldBackgroundUpdates &&
          groupsByRunId.has(previousKey) &&
          isMonitorWake(wake.projectedItem?.item)))
    ) {
      wakeTargetByRunId.set(wake.runId, previousKey);
      if (foldTargets?.get(wake.runId) !== wake.runId) {
        wakeEntryIds.add(entry.id);
        const item = wake.projectedItem?.item;
        if (
          item?.type === "notification" &&
          item.outcome === "completed" &&
          item.source.kind === "delegated_task"
        ) {
          completedWakeIds.add(entry.id);
        }
      }
    }
    if (timelineEntryStartsResponse(entry) && !wakeEntryIds.has(entry.id)) {
      const nextEntry = timelineEntries[index + 1];
      pendingBoundary = nextEntry
        ? { createdAt: entry.createdAt, anchorEntryId: nextEntry.id }
        : null;
      const boundaryRunId = responseBoundaryRunId(entry);
      runlessKey = boundaryRunId == null ? RunId.make(`runless:${entry.id}`) : null;
      responseKey = boundaryRunId ?? runlessKey;
      previousKey =
        (foldBackgroundUpdates && responseKey !== null
          ? wakeTargetByRunId.get(responseKey)
          : undefined) ?? responseKey;
      continue;
    }
    if (entry.kind === "message" && timelineEntryIsSteer(entry)) {
      const ownSteerRunId = entry.message.runId ?? responseKey;
      const steerRunId =
        ownSteerRunId === null
          ? null
          : (foldTargets?.get(ownSteerRunId) ??
            wakeTargetByRunId.get(ownSteerRunId) ??
            ownSteerRunId);
      const group = steerRunId === null ? undefined : groupsByRunId.get(steerRunId);
      if (group !== undefined && group.entries.length > 0) {
        // Back-to-back steers split once, after the last of them.
        if (group.steerSegments.at(-1)?.startIndex === group.entries.length) {
          group.steerSegments.pop();
        }
        group.steerSegments.push({ startIndex: group.entries.length, steer: entry });
      }
      continue;
    }
    const ownRunId = foldRunId(entry, runlessKey, responseKey);
    if (!ownRunId) {
      continue;
    }
    const resolvedRunId =
      responseKey !== null && (promptIndexByRunId.get(ownRunId) ?? -1) > index
        ? responseKey
        : ownRunId;
    previousKey = wakeTargetByRunId.get(resolvedRunId) ?? resolvedRunId;
    if (entry.kind === "event") wakes.record(entry.projectedItem.item, previousKey);
    const runId = foldTargets?.get(resolvedRunId) ?? previousKey;
    let group = groupsByRunId.get(runId);
    if (!group) {
      // After a history gap, the last loaded prompt can belong to an earlier run.
      // A prompt without a run ID can't be told apart, so it still counts.
      group = {
        entries: [],
        runless: runId === runlessKey,
        startBoundary:
          runlessKey !== null || responseKey === runId
            ? (pendingBoundary?.createdAt ?? null)
            : null,
        anchorEntryId: pendingBoundary?.anchorEntryId ?? entry.id,
        steerSegments: [],
        wakeSegments: [],
        wakeNoticeIndexes: new Set(),
      };
      pendingBoundary = null;
      groupsByRunId.set(runId, group);
    }
    if (resolvedRunId !== runId && group.wakeSegments.at(-1)?.runId !== resolvedRunId) {
      group.wakeSegments.push({ startIndex: group.entries.length, runId: resolvedRunId });
    }
    if (wakeEntryIds.has(entry.id)) group.wakeNoticeIndexes.add(group.entries.length);
    group.entries.push(entry);
  }
  return { groupsByRunId, runlessKey, completedWakeIds };
}

function turnGroupIsStreaming(group: TurnGroup): boolean {
  return group.entries.some((entry) => entry.kind === "message" && entry.message.streaming);
}

/**
 * Replies the shared fold rules keep visible in settled turns, with `answerIds`
 * that no newer update replaced. Pass the entries before tool visibility
 * filtering: hidden tools still count as work.
 */
function deriveFoldReplies(
  timelineEntries: ReadonlyArray<TimelineEntry>,
  separateWakeRunIds: ReadonlySet<RunId>,
  answerIds?: ReadonlySet<string>,
  foldBackgroundUpdates = false,
) {
  // Cards and events that never fold are still work in the response they sit in.
  const { groupsByRunId } = groupTimelineEntriesByTurn(
    // The mobile feed drops delegate calls too, so both clients count the same work.
    foldBackgroundUpdates ? withoutSubagentDelegationRows(timelineEntries) : timelineEntries,
    separateWakeRunIds,
    (entry, runlessKey, responseKey) =>
      timelineEntryFoldRunId(entry, runlessKey) ??
      (entry.kind === "work" || entry.kind === "message" ? null : responseKey),
    foldBackgroundUpdates,
  );
  const retained = new Set(answerIds);
  for (const group of groupsByRunId.values()) {
    if (turnGroupIsStreaming(group)) continue;
    const steerIndexes = new Set(group.steerSegments.map((segment) => segment.startIndex));
    const wakeIndexes = foldBackgroundUpdates
      ? group.wakeNoticeIndexes
      : new Set(group.wakeSegments.map((segment) => segment.startIndex));
    const replies: TurnFoldReplyEntry[] = [];
    for (let index = 0; index <= group.entries.length; index += 1) {
      if (steerIndexes.has(index)) replies.push({ kind: "steer" });
      if (wakeIndexes.has(index)) {
        replies.push({ kind: foldBackgroundUpdates ? "background-wake" : "wake" });
      }
      const entry = group.entries[index];
      const reply = entry === undefined ? null : timelineEntryToTurnFoldReplyEntry(entry);
      if (reply !== null) replies.push(reply);
    }
    const superseded = foldBackgroundUpdates
      ? selectSupersededTurnFoldUpdateIds(replies)
      : undefined;
    for (const id of superseded ?? []) retained.delete(id);
    for (const id of selectRetainedTurnFoldAssistantIds(replies, undefined, superseded)) {
      retained.add(id);
    }
  }
  return {
    retained,
    foldTargets: wakeFoldTargets(groupsByRunId, retained, timelineEntryToTurnFoldReplyEntry),
  };
}

function deriveStandaloneTrailingWorkEntryIds(input: {
  turnGroups: ReturnType<typeof groupTimelineEntriesByTurn>;
  terminalAssistantMessageIds: ReadonlySet<string>;
  unfoldedRunIds: ReadonlySet<RunId>;
  runlessWorkActive: boolean;
}): ReadonlySet<string> {
  const standaloneIds = new Set<string>();
  for (const [runId, group] of input.turnGroups.groupsByRunId) {
    if (
      input.unfoldedRunIds.has(runId) ||
      (input.runlessWorkActive && runId === input.turnGroups.runlessKey) ||
      turnGroupIsStreaming(group)
    ) {
      continue;
    }
    const terminalEntryIndex = group.entries.findLastIndex(
      (entry) =>
        entry.kind === "message" && input.terminalAssistantMessageIds.has(entry.message.id),
    );
    if (terminalEntryIndex < 0) continue;
    for (let index = terminalEntryIndex + 1; index < group.entries.length; index += 1) {
      const entry = group.entries[index]!;
      if (
        entry.kind === "work" &&
        !timelineEntryIsCompaction(entry) &&
        !workEntryIsFoldableTrailingActivity(entry.entry)
      ) {
        standaloneIds.add(entry.id);
      }
    }
  }
  return standaloneIds;
}

function separateSubagentWakeRunIds(
  latestRun: TimelineLatestRun | null,
  unfoldedRunIds: ReadonlySet<RunId>,
): ReadonlySet<RunId> {
  if (latestRun === null || latestRun.status === "completed") return unfoldedRunIds;
  return new Set(unfoldedRunIds).add(latestRun.runId);
}

function deriveTurnFolds(input: {
  timelineEntries: ReadonlyArray<TimelineEntry>;
  turnGroups: ReturnType<typeof groupTimelineEntriesByTurn>;
  terminalAssistantMessageIds: ReadonlySet<string>;
  latestRun: TimelineLatestRun | null;
  cutOffRun?: CutOffRun | undefined;
  unfoldedRunIds: ReadonlySet<RunId>;
  runlessWorkActive: boolean;
  liveSubagentEntryIds: ReadonlySet<string>;
  replies: ReturnType<typeof deriveFoldReplies>;
  foldBackgroundUpdates: boolean;
  resolve: MessageResolver;
}): ReadonlyMap<string, TurnFold> {
  const interruptedRunIds = new Set<RunId>();
  // Interrupt events stay out of turn groups, but a stopped turn ran until its stop landed.
  const stoppedAtByRunId = new Map<RunId, string>();
  for (const entry of input.timelineEntries) {
    if (
      entry.kind === "event" &&
      entry.projectedItem.item.runId !== null &&
      (entry.projectedItem.item.type === "run_interrupt_request" ||
        entry.projectedItem.item.type === "run_interrupt_result")
    ) {
      const { runId } = entry.projectedItem.item;
      interruptedRunIds.add(runId);
      if (entry.projectedItem.item.type === "run_interrupt_result") {
        stoppedAtByRunId.set(
          runId,
          maxIsoTimestamp(stoppedAtByRunId.get(runId) ?? null, entry.createdAt) ?? entry.createdAt,
        );
      }
    }
  }
  const { groupsByRunId, runlessKey, completedWakeIds } = input.turnGroups;

  const foldsByAnchorEntryId = new Map<string, TurnFold>();
  for (const [runId, group] of groupsByRunId) {
    if (
      input.unfoldedRunIds.has(runId) ||
      // A stopped run stays itemized only until a newer run starts.
      (interruptedRunIds.has(runId) &&
        (input.latestRun === null || input.latestRun.runId === runId)) ||
      (input.runlessWorkActive && runId === runlessKey)
    ) {
      continue;
    }
    if (turnGroupIsStreaming(group)) {
      continue;
    }
    const hiddenEntryIds = new Set<string>();
    const terminalEntry = group.entries.findLast(
      (entry): entry is Extract<TimelineEntry, { kind: "message" }> =>
        entry.kind === "message" && input.terminalAssistantMessageIds.has(entry.message.id),
    );
    const terminalEntryIndex = terminalEntry
      ? group.entries.indexOf(terminalEntry)
      : group.entries.length;
    // Folded dividers lose their place in the turn, so only the latest stays visible.
    const visibleCompactionId = group.entries.findLast(timelineEntryIsCompaction)?.id;
    for (const [index, entry] of group.entries.entries()) {
      if (entry === terminalEntry) {
        continue;
      }
      const isCompaction = timelineEntryIsCompaction(entry);
      const isFoldableTrailingActivity =
        entry.kind === "work" && workEntryIsFoldableTrailingActivity(entry.entry);
      if (!isCompaction && index > terminalEntryIndex && !isFoldableTrailingActivity) {
        continue;
      }

      if (
        entry.id === visibleCompactionId ||
        timelineEntryIsPersistentResourceCard(entry) ||
        input.liveSubagentEntryIds.has(entry.id) ||
        input.replies.retained.has(entry.id)
      ) {
        continue;
      }
      if (timelineEntryFailedItem(entry) !== null) continue;
      if (
        entry.kind === "work" &&
        entry.entry.itemType === "notification" &&
        (!group.wakeNoticeIndexes.has(index) ||
          // A wake that ended without a reply is still the newest update.
          (input.foldBackgroundUpdates &&
            (terminalEntry === undefined || index > terminalEntryIndex)))
      ) {
        continue;
      }
      if (entry.kind === "work" && entry.entry.questionAnswer !== undefined) continue;
      hiddenEntryIds.add(entry.id);
    }
    if (hiddenEntryIds.size === 0) {
      continue;
    }
    const hidesNonCompactionWork = (entries: ReadonlyArray<TimelineEntry>) =>
      entries.some(
        (entry) =>
          hiddenEntryIds.has(entry.id) &&
          !completedWakeIds.has(entry.id) &&
          !timelineEntryIsCompaction(entry),
      );
    const firstSteer = group.steerSegments[0];
    const firstSegment = firstSteer ? group.entries.slice(0, firstSteer.startIndex) : group.entries;
    const foldFirstSegment = hidesNonCompactionWork(firstSegment);
    if (!foldFirstSegment && !firstSteer) continue;

    const firstEntry = group.entries[0];
    const lastEntry = group.entries.at(-1);
    if (!firstEntry || !lastEntry) {
      continue;
    }

    const isStoppedTurn =
      interruptedRunIds.has(runId) ||
      (input.latestRun?.runId === runId && input.latestRun.status === "interrupted");
    // A turn cut short by a steer leaves trailing work entries behind its
    // terminal message — take whichever ended last. A subagent card after it was
    // spawned by background work once the turn settled, so it adds no turn time.
    const lateSubagentIds = new Set(
      group.entries.flatMap((entry, index) =>
        index > terminalEntryIndex &&
        entry.kind === "event" &&
        entry.projectedItem.item.type === "subagent"
          ? [entry.id]
          : [],
      ),
    );
    const lastTurnEntry =
      group.entries.findLast((entry) => !lateSubagentIds.has(entry.id)) ?? lastEntry;
    const stoppedAt = stoppedAtByRunId.get(runId) ?? null;
    const lastWorkEnd = timelineEntryEnd(lastTurnEntry);
    const lastEntryEnd = maxIsoTimestamp(lastWorkEnd, stoppedAt) ?? lastWorkEnd;
    const turnEnd =
      maxIsoTimestamp(terminalEntry?.message.updatedAt ?? null, lastEntryEnd) ?? lastEntryEnd;
    const cutOffStart = input.cutOffRun?.id === runId && input.cutOffRun.startedAt;
    const firstStart = cutOffStart ? DateTime.formatIso(cutOffStart) : firstEntry.createdAt;
    // Wake runs folded into this turn count their own time, not the wait before them.
    const runSpans = [
      { runId, startIndex: 0, start: group.startBoundary ?? firstStart },
      ...group.wakeSegments.map((segment) => ({
        ...segment,
        start: group.entries[segment.startIndex]?.createdAt ?? firstEntry.createdAt,
      })),
    ];
    const elapsedMs = runSpans.reduce<number | null>((total, span, index) => {
      const latestRun = input.latestRun;
      const nextStartIndex = runSpans[index + 1]?.startIndex;
      const spanMs =
        latestRun?.runId === span.runId && latestRun.startedAt && latestRun.completedAt
          ? computeElapsedMs(latestRun.startedAt, latestRun.completedAt)
          : computeElapsedMs(
              span.start,
              nextStartIndex === undefined
                ? turnEnd
                : (group.entries
                    .slice(span.startIndex, nextStartIndex)
                    .filter((entry) => !lateSubagentIds.has(entry.id))
                    .map(timelineEntryEnd)
                    .reduce<string | null>(maxIsoTimestamp, null) ?? span.start),
            );
      return total === null || spanMs === null ? null : total + spanMs;
    }, 0);
    const { resolve } = input;
    const duration = elapsedMs !== null ? formatWholeSecondsDuration(elapsedMs, resolve) : null;
    const label = isStoppedTurn
      ? duration
        ? resolve(msg`You stopped after ${{ duration }}`)
        : resolve(msg("You stopped this response"))
      : duration
        ? resolve(msg`Worked for ${{ duration }}`)
        : resolve(msg("Worked"));

    // The top row keeps the whole turn's time, steers included. Work after a
    // steer folds under its own row below that steer, keyed apart from the run
    // so each segment opens on its own.
    const segmentHiddenIds = (entries: ReadonlyArray<TimelineEntry>) =>
      new Set(entries.flatMap((entry) => (hiddenEntryIds.has(entry.id) ? [entry.id] : [])));
    if (foldFirstSegment) {
      foldsByAnchorEntryId.set(group.anchorEntryId, {
        runId,
        anchorEntryId: group.anchorEntryId,
        createdAt: group.startBoundary ?? firstEntry.createdAt,
        hiddenEntryIds: firstSteer ? segmentHiddenIds(firstSegment) : hiddenEntryIds,
        entryIds: new Set(firstSegment.map((entry) => entry.id)),
        label,
      });
    }
    for (const [index, { startIndex, steer }] of group.steerSegments.entries()) {
      const entries = group.entries.slice(startIndex, group.steerSegments[index + 1]?.startIndex);
      const anchorEntry = entries[0];
      if (anchorEntry === undefined || !hidesNonCompactionWork(entries)) continue;
      const segmentMs = computeElapsedMs(
        steer.createdAt,
        entries
          .filter((entry) => !lateSubagentIds.has(entry.id))
          .map(timelineEntryEnd)
          .reduce<string | null>(
            maxIsoTimestamp,
            index === group.steerSegments.length - 1 ? stoppedAt : null,
          ) ?? steer.createdAt,
      );
      foldsByAnchorEntryId.set(anchorEntry.id, {
        runId: RunId.make(`${runId}:steer:${steer.id}`),
        anchorEntryId: anchorEntry.id,
        createdAt: steer.createdAt,
        hiddenEntryIds: segmentHiddenIds(entries),
        entryIds: new Set(entries.map((entry) => entry.id)),
        label:
          segmentMs !== null
            ? resolve(
                msg`Continued for ${{ duration: formatWholeSecondsDuration(segmentMs, resolve) }}`,
              )
            : resolve(msg("Continued")),
      });
    }
  }
  return foldsByAnchorEntryId;
}

function attachTrailingToolGroupsToAssistant(
  rows: ReadonlyArray<MessagesTimelineRow>,
): ReadonlyArray<MessagesTimelineRow> {
  const messageRowsWithoutMeta = new Set<string>();
  const metaRowsAfterIndex = new Map<
    number,
    Extract<MessagesTimelineRow, { kind: "assistant-meta" }>
  >();

  for (const [messageIndex, row] of rows.entries()) {
    const runId = row.kind === "message" ? (row.message.runId ?? null) : null;
    if (
      row.kind !== "message" ||
      row.message.role !== "assistant" ||
      !row.showAssistantMeta ||
      runId === null
    ) {
      continue;
    }

    let lastTrailingWorkIndex = -1;
    let hasTrailingToolGroup = false;
    for (let index = messageIndex + 1; index < rows.length; index += 1) {
      const candidate = rows[index];
      if (!candidate || candidate.kind === "message") {
        break;
      }
      if (candidate.kind === "work-toggle" && candidate.runId === runId) {
        hasTrailingToolGroup = true;
        lastTrailingWorkIndex = index;
        continue;
      }
      if (
        (candidate.kind === "created-threads" && candidate.runId === runId) ||
        (candidate.kind === "event" &&
          candidate.projectedItem.item.type === "run_interrupt_result" &&
          candidate.projectedItem.item.runId === runId)
      ) {
        hasTrailingToolGroup = true;
        lastTrailingWorkIndex = index;
        continue;
      }
      if (
        candidate.kind === "work" &&
        candidate.groupedEntries.some((entry) => entry.runId === runId)
      ) {
        if (
          candidate.groupDisclosure === null &&
          candidate.groupedEntries.some(
            (entry) =>
              workLogEntryIsToolLike(entry) ||
              (entry.projectedItem?.item.type === "error" &&
                entry.projectedItem.item.status === "failed"),
          )
        ) {
          hasTrailingToolGroup = true;
        }
        if (hasTrailingToolGroup) {
          lastTrailingWorkIndex = index;
        }
      }
    }

    if (lastTrailingWorkIndex < 0) {
      continue;
    }

    messageRowsWithoutMeta.add(row.id);
    metaRowsAfterIndex.set(lastTrailingWorkIndex, {
      kind: "assistant-meta",
      id: `assistant-meta:${row.message.id}`,
      ...(row.projectedItem === undefined ? {} : { projectedItem: row.projectedItem }),
      createdAt: rows[lastTrailingWorkIndex]?.createdAt ?? row.message.updatedAt,
      message: row.message,
      showAssistantCopyButton: row.showAssistantCopyButton,
      assistantCopyStreaming: row.assistantCopyStreaming,
    });
  }

  if (metaRowsAfterIndex.size === 0) return rows;

  const result: MessagesTimelineRow[] = [];
  for (const [index, row] of rows.entries()) {
    if (row.kind === "message" && messageRowsWithoutMeta.has(row.id)) {
      result.push({
        ...row,
        showAssistantMeta: false,
        showAssistantCopyButton: false,
        assistantMetaBelow: true,
      });
    } else {
      result.push(row);
    }
    const metaRow = metaRowsAfterIndex.get(index);
    if (metaRow) {
      result.push(metaRow);
    }
  }
  return result;
}

// Delegation already has a durable child card. Remove its tool row only after
// the returned task ID identifies that child; pending calls can share a prompt.
function withoutSubagentDelegationRows(entries: ReadonlyArray<TimelineEntry>) {
  const childrenByRun = new Map<RunId, Set<string>>();
  for (const entry of entries) {
    if (entry.kind !== "event" || entry.projectedItem.item.type !== "subagent") continue;
    const item = entry.projectedItem.item;
    if (item.origin !== "app_owned" || item.runId === null) continue;
    const children = childrenByRun.get(item.runId) ?? new Set<string>();
    children.add(item.subagentId);
    childrenByRun.set(item.runId, children);
  }
  if (childrenByRun.size === 0) return entries;

  return entries.filter((entry) => {
    if (entry.kind !== "work" || workEntryDisplayIndicatesToolFailure(entry.entry)) return true;
    const item = entry.entry.projectedItem?.item ?? entry.entry.structuredPayload;
    if (
      item?.type !== "dynamic_tool" ||
      item.runId === null ||
      (item.status !== "running" && item.status !== "completed") ||
      resolveSupatermMcpToolDefinition(item.toolName)?.summaryAction !== "delegate"
    )
      return true;
    const output = compactDynamicToolOutput(item.output);
    if (output?.isError) return true;
    if (output?.taskId !== undefined) {
      return !childrenByRun.get(item.runId)?.has(output.taskId);
    }
    return true;
  });
}

const supersededReasoningEntries = new WeakMap<TimelineEntry, TimelineEntry>();

/** A steer or subsequent activity ends thinking even if the provider omits its completion. */
function settleSupersededReasoning(entries: ReadonlyArray<TimelineEntry>) {
  return entries.map((entry, index) => {
    if (
      index === entries.length - 1 ||
      entry.kind !== "work" ||
      entry.entry.itemType !== "reasoning" ||
      entry.entry.toolLifecycleStatus !== "inProgress"
    ) {
      return entry;
    }
    let settled = supersededReasoningEntries.get(entry);
    if (!settled) {
      settled = { ...entry, entry: { ...entry.entry, toolLifecycleStatus: "completed" } };
      supersededReasoningEntries.set(entry, settled);
    }
    return settled;
  });
}

/** Reads the unfiltered entries, so any newer parent work still ends the count. */
function runningSubagentsAtRunTail(
  entries: ReadonlyArray<TimelineEntry>,
  runId: RunId,
  workflowAgents: WorkflowAgentCounts | undefined,
): number {
  const items: Array<OrchestrationV2ProjectedTurnItem["item"]> = [];
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]!;
    // The run's own finished reply is the parent parking on the children, not new work.
    if (
      entry.kind === "message" &&
      entry.message.role === "assistant" &&
      !entry.message.streaming &&
      entry.message.runId === runId
    ) {
      continue;
    }
    if (entry.kind !== "event") break;
    const { item } = entry.projectedItem;
    if (item.type !== "subagent" || item.runId !== runId) break;
    items.push(item);
  }
  return countLiveSubagentTurnItems(items, workflowAgents);
}

function workShownAsFinalAnswerOnly(
  entry: TimelineEntry,
  pendingApprovalRequestIds: ReadonlySet<RuntimeRequestId> | undefined,
): boolean {
  if (entry.kind === "event") return entry.projectedItem.item.type !== "subagent";
  if (entry.kind !== "work") return true;
  const work = entry.entry;
  const item = work.projectedItem?.item;
  return (
    (item?.type === "approval_request" &&
      pendingApprovalRequestIds?.has(item.requestId) === true) ||
    work.questionAnswer !== undefined ||
    timelineEntryIsCompaction(entry) ||
    timelineEntryStartsResponse(entry) ||
    work.itemType === "system_notice" ||
    work.itemType === "thread_created" ||
    work.tone === "error" ||
    work.sourceActivityKind === "runtime.error" ||
    (work.itemType === "error" && work.toolLifecycleStatus !== "completed")
  );
}

function deriveInFlightSteerAnswerIds(entries: ReadonlyArray<TimelineEntry>): ReadonlySet<string> {
  const ids = new Set<string>();
  let awaitingReply = false;
  let candidate: string | null = null;
  for (const entry of entries) {
    if (entry.kind === "work" && entry.entry.itemType === "reasoning") continue;
    const reply = entry.kind === "message" && entry.message.role === "assistant" ? entry : null;
    if (candidate !== null && reply !== null) ids.add(candidate);
    candidate = null;
    if (timelineEntryIsSteer(entry)) {
      awaitingReply = true;
    } else if (entry.kind === "message" && entry.message.role === "user") {
      awaitingReply = false;
    } else if (reply !== null && awaitingReply) {
      const item = reply.projectedItem?.item;
      const phase = item?.type === "assistant_message" ? item.phase : undefined;
      if (!reply.message.streaming && phase !== "commentary" && phase !== "partial_answer") {
        candidate = reply.message.id;
      }
      awaitingReply = false;
    }
  }
  return ids;
}

export function liveAnswerPreview(entries: ReadonlyArray<TimelineEntry>): string | null {
  const boundary = lastResponseBoundaryIndex(entries);
  for (let index = entries.length - 1; index > boundary; index -= 1) {
    const entry = entries[index]!;
    const text =
      entry.kind === "message" && entry.message.role === "assistant"
        ? entry.message.text
        : entry.kind === "work" && entry.entry.itemType === "reasoning"
          ? (entry.entry.detail ?? "")
          : "";
    if (!text) continue;
    const line = liveThoughtLine(text, sliceThoughtPreviewSource);
    if (line !== "") return line;
  }
  return null;
}

function timelineRowEntries(
  input: Pick<
    MessagesTimelineRowsInput,
    | "foldBackgroundUpdates"
    | "timelineEntries"
    | "toolCallVisibility"
    | "revealedMessageId"
    | "jumpMessageId"
    | "isWorking"
    | "latestRun"
    | "runningRunId"
    | "pendingApprovalRequestIds"
  >,
) {
  const entries = withoutSubagentDelegationRows(
    settleSupersededReasoning(withoutSupersededBlankReplies(input.timelineEntries)),
  );
  const retainedReplyIds = retainedAssistantReplyEntryIds(entries);
  const unsettledRunId = deriveUnsettledRunId(input.latestRun ?? null, input.runningRunId ?? null);
  const activeVisualResponseRunIds = deriveActiveVisualResponseRunIds({
    timelineEntries: entries,
    unsettledRunId,
    isWorking: input.isWorking,
  });
  const separateWakeRunIds = separateSubagentWakeRunIds(
    input.latestRun ?? null,
    activeVisualResponseRunIds,
  );
  const replies = deriveFoldReplies(
    input.timelineEntries,
    separateWakeRunIds,
    retainedReplyIds,
    input.foldBackgroundUpdates,
  );
  const visibility = input.toolCallVisibility ?? "showAll";
  let shown = entries;
  if (visibility === "zen") {
    const answering = input.isWorking && input.latestRun?.turnEnded !== true;
    const answeringRunId = answering ? unsettledRunId : null;
    const answeringFrom = answering ? lastResponseBoundaryIndex(entries) + 1 : entries.length;
    const terminalIds = deriveTerminalAssistantMessageIds(entries);
    const steerAnswerIds = deriveInFlightSteerAnswerIds(entries);
    const lastSteerIndex = entries.findLastIndex(timelineEntryIsSteer);
    shown = entries.filter((entry, index) => {
      if (entry.kind !== "message") {
        return workShownAsFinalAnswerOnly(entry, input.pendingApprovalRequestIds);
      }
      const { message } = entry;
      return (
        message.role !== "assistant" ||
        message.id === input.revealedMessageId ||
        message.id === input.jumpMessageId ||
        steerAnswerIds.has(message.id) ||
        (retainedReplyIds.has(entry.id) &&
          (index < answeringFrom ||
            entry.attempt?.status === "superseded" ||
            (!message.streaming && index < lastSteerIndex))) ||
        ((terminalIds.has(message.id) || replies.retained.has(entry.id)) &&
          index < answeringFrom &&
          (answeringRunId === null || message.runId !== answeringRunId))
      );
    });
  } else if (visibility !== "showAll") {
    shown = entries.filter(
      (entry) =>
        entry.kind !== "work" ||
        !workEntryHiddenByToolCallVisibility(entry.entry, visibility) ||
        // Keep deferred-turn anchors so their fold stays reachable even when tool calls are hidden.
        entry.entry.projectedItem?.item.deferredWork?.deferredTurn === true,
    );
  }
  return {
    entries: shown,
    retainedReplyIds,
    replies,
    unsettledRunId,
    activeVisualResponseRunIds,
    separateWakeRunIds,
  };
}

function deriveTimelineTurnFolds(
  input: Pick<
    MessagesTimelineRowsInput,
    | "timelineEntries"
    | "latestRun"
    | "isWorking"
    | "runlessWorkActive"
    | "runningRunId"
    | "toolCallVisibility"
    | "foldBackgroundUpdates"
  >,
  m: M,
) {
  if (input.toolCallVisibility === "zen") return new Map<string, TurnFold>();
  const {
    entries: timelineEntries,
    replies,
    activeVisualResponseRunIds,
    separateWakeRunIds,
  } = timelineRowEntries(input);
  return deriveTurnFolds({
    foldBackgroundUpdates: input.foldBackgroundUpdates === true,
    timelineEntries,
    turnGroups: groupTimelineEntriesByTurn(
      timelineEntries,
      separateWakeRunIds,
      undefined,
      input.foldBackgroundUpdates,
      replies.foldTargets,
    ),
    terminalAssistantMessageIds: deriveTerminalAssistantMessageIds(timelineEntries),
    latestRun: input.latestRun ?? null,
    unfoldedRunIds: activeVisualResponseRunIds,
    runlessWorkActive: input.isWorking && input.runlessWorkActive === true,
    liveSubagentEntryIds: liveSubagentCardEntryIds(timelineEntries),
    replies,
    resolve: m,
  });
}

export function deriveMessagesTimelineRows(
  input: {
    locale?: string;
    timelineEntries: ReadonlyArray<TimelineEntry>;
    pendingApprovalRequestIds?: ReadonlySet<RuntimeRequestId>;
    latestRun?: TimelineLatestRun | null;
    cutOffRun?: CutOffRun | undefined;
    runningRunId?: RunId | null;
    expandedRunIds?: ReadonlySet<RunId>;
    subagentRequests?: ReadonlyMap<ThreadId, "approval" | "user_input"> | undefined;
    workflowAgents?: WorkflowAgentCounts | undefined;
    expandedAttemptIds?: ReadonlySet<RunAttemptId>;
    workGroupDisclosures?: WorkGroupDisclosures;
    isWorking: boolean;
    /** The last read failed: saved running work stays listed without counting as live. */
    stale?: boolean;
    /**
     * The live work has no app run (a provider-native subagent thread), so
     * runless entries are the current response instead of settled history.
     */
    runlessWorkActive?: boolean;
    activeTurnStartedAt?: string | null;
    turnDiffSummaries: ReadonlyArray<TurnDiffSummary>;
    supportsConversationRollback: boolean;
    threadStartCheckpointAvailable?: boolean;
    historyGaps?: ReadonlyArray<ThreadHistoryGapSeam> | undefined;
    availableRevertTurnCounts?: ReadonlyMap<RunId | null, number> | undefined;
    worktreeSetup?: WorktreeSetupSnapshot | null;
    toolCallVisibility?: ToolCallVisibility;
    /** Labs: a brief background update folds once a newer reply replaces it. */
    foldBackgroundUpdates?: boolean;
    revealedMessageId?: MessageId | null;
    jumpMessageId?: MessageId | null;
  },
  resolve: MessageResolver = mSource,
): MessagesTimelineRow[] {
  // A pending steer hasn't started a reply yet. Keep the current tools and live
  // thinking row together until the provider places the steer in the transcript.
  const currentRunId = deriveUnsettledRunId(input.latestRun ?? null, input.runningRunId ?? null);
  const isPendingSteer = (
    entry: TimelineEntry,
  ): entry is Extract<TimelineEntry, { kind: "message" }> =>
    entry.kind === "message" &&
    (entry.optimistic === true ||
      (entry.projectedItem?.item.status === "pending" && entry.message.runId === currentRunId)) &&
    timelineEntryIsSteer(entry);
  const pendingSteers = input.timelineEntries.filter(isPendingSteer);
  if (pendingSteers.length) {
    input = {
      ...input,
      timelineEntries: input.timelineEntries.filter((entry) => !isPendingSteer(entry)),
    };
  }
  const zen = input.toolCallVisibility === "zen";
  const {
    entries: timelineEntries,
    retainedReplyIds: retainedAssistantReplyIds,
    replies,
    unsettledRunId,
    activeVisualResponseRunIds,
    separateWakeRunIds,
  } = timelineRowEntries(input);
  const embeddedResultRunIds = new Set<RunId>();
  for (const entry of timelineEntries) {
    if ((entry.kind === "html-render" || entry.kind === "mcp-app") && entry.runId !== null) {
      embeddedResultRunIds.add(entry.runId);
    }
  }
  const isPendingApproval = (entry: WorkLogEntry) => {
    const item = entry.projectedItem?.item;
    return (
      item?.type === "approval_request" &&
      input.pendingApprovalRequestIds?.has(item.requestId) === true
    );
  };
  const revertTurnCountByUserMessageId = input.supportsConversationRollback
    ? deriveRevertTurnCountByUserMessageId({
        timelineEntries: input.timelineEntries,
        checkpoints: input.turnDiffSummaries,
        historyGaps: input.historyGaps,
        threadStartCheckpointAvailable: input.threadStartCheckpointAvailable === true,
        unsettledRunId,
        availableRevertTurnCounts: input.availableRevertTurnCounts,
      })
    : new Map<MessageId, number>();
  const nextRows: MessagesTimelineRow[] = [];
  const workGroupExpanded = (groupId: string) =>
    workGroupIsExpanded(input.workGroupDisclosures?.get(groupId));
  const pendingSecrets: MessagesTimelineRow[] = [];
  const terminalAssistantMessageIds = deriveTerminalAssistantMessageIds(timelineEntries);
  const failedRunIds = failedTimelineRunIds(timelineEntries, input.latestRun ?? null);
  const liveSubagentEntryIds = liveSubagentCardEntryIds(timelineEntries);
  const supersededFoldsByAnchorEntryId = zen
    ? new Map<string, SupersededAttemptFold>()
    : deriveSupersededAttemptFolds(
        timelineEntries,
        failedRunIds,
        liveSubagentEntryIds,
        retainedAssistantReplyIds,
      );
  const supersededWorkItemIds = new Set(
    [...supersededFoldsByAnchorEntryId.values()].flatMap((fold) => fold.deferredWorkItemIds),
  );
  const runlessWorkActive = input.isWorking && input.runlessWorkActive === true;
  const turnGroups = zen
    ? null
    : groupTimelineEntriesByTurn(
        timelineEntries,
        separateWakeRunIds,
        undefined,
        input.foldBackgroundUpdates,
        replies.foldTargets,
      );
  const foldsByAnchorEntryId =
    turnGroups === null
      ? new Map<string, TurnFold>()
      : deriveTurnFolds({
          foldBackgroundUpdates: input.foldBackgroundUpdates === true,
          timelineEntries,
          turnGroups,
          terminalAssistantMessageIds,
          latestRun: input.latestRun ?? null,
          cutOffRun: input.cutOffRun,
          unfoldedRunIds: activeVisualResponseRunIds,
          runlessWorkActive,
          liveSubagentEntryIds,
          replies,
          resolve,
        });
  const standaloneTrailingWorkEntryIds =
    turnGroups === null
      ? new Set<string>()
      : deriveStandaloneTrailingWorkEntryIds({
          turnGroups,
          terminalAssistantMessageIds,
          unfoldedRunIds: activeVisualResponseRunIds,
          runlessWorkActive,
        });
  const timelineEntryById = new Map<string, TimelineEntry>();
  if (foldsByAnchorEntryId.size > 0 || supersededFoldsByAnchorEntryId.size > 0) {
    for (const entry of timelineEntries) timelineEntryById.set(entry.id, entry);
  }
  const collapsedEntryIds = new Set(turnGroups?.completedWakeIds);
  const collapsedFoldMemberIds = new Set<string>();
  for (const fold of foldsByAnchorEntryId.values()) {
    if (!input.expandedRunIds?.has(fold.runId)) {
      for (const entryId of fold.hiddenEntryIds) {
        collapsedEntryIds.add(entryId);
      }
      for (const entryId of fold.entryIds) {
        collapsedFoldMemberIds.add(entryId);
      }
    }
  }
  const collapsedSupersededEntryIds = new Set<string>();
  for (const fold of supersededFoldsByAnchorEntryId.values()) {
    if (!input.expandedAttemptIds?.has(fold.attemptId)) {
      for (const entryId of fold.hiddenEntryIds) {
        collapsedSupersededEntryIds.add(entryId);
      }
    }
  }
  if (input.pendingApprovalRequestIds?.size) {
    for (const entry of timelineEntries) {
      if (entry.kind === "work" && isPendingApproval(entry.entry)) {
        collapsedEntryIds.delete(entry.id);
        collapsedSupersededEntryIds.delete(entry.id);
      }
    }
  }
  const runIdIsActiveResponse = (runId: RunId | null | undefined) =>
    runId == null ? runlessWorkActive : activeVisualResponseRunIds.has(runId);
  const workEntryIsUnfinished = (entry: WorkLogEntry) =>
    entry.toolLifecycleStatus === "inProgress" &&
    (entry.runId == null ? runlessWorkActive : entry.runId === unsettledRunId);
  const workEntryIsInActiveRun = (entry: WorkLogEntry) =>
    input.isWorking && workEntryIsUnfinished(entry);

  const activeTurnHeaderIndex = input.isWorking
    ? lastResponseBoundaryIndex(timelineEntries) + 1
    : timelineEntries.length;

  const agentDisclosures = new Map<string, AgentDisclosure>();
  const agentOverflow = new Map<string, WorkGroupDisclosure>();
  let workingAgents: Extract<MessagesTimelineRow, { kind: "working" }>["agents"];
  for (const [runId, group] of turnGroups?.groupsByRunId ?? []) {
    const active =
      input.isWorking &&
      (runId === unsettledRunId || (runlessWorkActive && turnGroups?.runlessKey === runId));
    const agentIds: string[] = [];
    const running: string[] = [];
    const settled: string[] = [];
    const items: Array<OrchestrationV2ProjectedTurnItem["item"]> = [];
    for (const entry of group.entries) {
      if (entry.kind !== "event" || entry.projectedItem.item.type !== "subagent") continue;
      const item = entry.projectedItem.item;
      agentIds.push(entry.id);
      items.push(item);
      const isLive = isLiveSubagentTurnItem(item);
      if (
        item.status === "failed" ||
        item.status === "waiting" ||
        (item.childThreadId && input.subagentRequests?.has(item.childThreadId))
      ) {
        collapsedEntryIds.delete(entry.id);
        collapsedSupersededEntryIds.delete(entry.id);
        continue;
      }
      if (!collapsedEntryIds.has(entry.id) && !collapsedSupersededEntryIds.has(entry.id)) {
        (isLive ? running : settled).push(entry.id);
      }
    }
    if (agentIds.length === 0) continue;
    const groupId = `collapsed-work:${runId}`;
    const collapsed = active && workGroupExpanded(groupId);
    if (active)
      workingAgents = {
        running: countLiveSubagentTurnItems(items, input.workflowAgents),
        groupId,
        expanded: !collapsed,
      };
    if (collapsed) {
      for (const id of [...running, ...settled]) collapsedEntryIds.add(id);
      for (const entry of group.entries) {
        if (
          entry.kind === "work" &&
          !workShownAsFinalAnswerOnly(entry, input.pendingApprovalRequestIds) &&
          !workEntryDisplayIndicatesToolFailure(entry.entry)
        )
          collapsedEntryIds.add(entry.id);
      }
      continue;
    }
    const count = running.length + settled.length - INLINE_AGENT_LIMIT;
    if (count <= 0) continue;
    const listId = `agents:${runId}`;
    const disclosure = input.workGroupDisclosures?.get(listId);
    for (const id of [...running, ...settled].slice(INLINE_AGENT_LIMIT)) {
      if (disclosure) agentOverflow.set(id, disclosure);
      else collapsedEntryIds.add(id);
    }
    const last = agentIds.findLast(
      (id) => !collapsedEntryIds.has(id) && !collapsedSupersededEntryIds.has(id),
    );
    if (last)
      agentDisclosures.set(last, {
        groupId: listId,
        count,
        expanded: workGroupIsExpanded(disclosure),
      });
  }

  const isHiddenDeferredTurnAnchor = (entry: WorkLogEntry) =>
    input.toolCallVisibility !== undefined &&
    input.toolCallVisibility !== "showAll" &&
    input.toolCallVisibility !== "zen" &&
    workEntryHiddenByToolCallVisibility(entry, input.toolCallVisibility);

  const isStandaloneNotification = (entry: WorkLogEntry) =>
    entry.itemType === "notification" &&
    !(
      input.isWorking &&
      runIdIsActiveResponse(entry.runId) &&
      isCommandCompletion(entry.structuredPayload)
    );

  const activeToolEntries: Array<Extract<TimelineEntry, { kind: "work" }>> = [];
  if (
    input.isWorking &&
    workingAgents?.expanded !== false &&
    (unsettledRunId !== null || runlessWorkActive)
  ) {
    let tailAttemptId: string | null | undefined;
    for (let index = timelineEntries.length - 1; index >= activeTurnHeaderIndex; index -= 1) {
      const entry = timelineEntries[index]!;
      if (
        entry.kind !== "work" ||
        isHiddenDeferredTurnAnchor(entry.entry) ||
        entry.entry.tone === "error" ||
        entry.entry.sourceActivityKind === "runtime.error" ||
        entry.entry.itemType === "system_notice" ||
        isStandaloneNotification(entry.entry) ||
        entry.entry.itemType === "todo_list" ||
        entry.entry.questionAnswer !== undefined ||
        isPendingApproval(entry.entry) ||
        !runIdIsActiveResponse(entry.entry.runId) ||
        entry.entry.sourceActivityKind === "context-compaction" ||
        collapsedEntryIds.has(entry.id) ||
        collapsedSupersededEntryIds.has(entry.id) ||
        foldsByAnchorEntryId.has(entry.id) ||
        supersededFoldsByAnchorEntryId.has(entry.id)
      ) {
        break;
      }
      if (tailAttemptId === undefined) {
        tailAttemptId = entry.attempt?.id ?? null;
      } else if ((entry.attempt?.id ?? null) !== tailAttemptId) {
        break;
      }
      activeToolEntries.push(entry);
    }
  }
  activeToolEntries.reverse();
  const visibleActiveToolEntries = activeToolEntries.filter((entry) =>
    workEntryIsVisibleInGroup(entry.entry, true),
  );
  const activeWorkAnchor = activeToolEntries[0];
  const latestVisibleToolEntry = visibleActiveToolEntries.findLast(
    (entry) => entry.entry.itemType !== "notification",
  );
  const latestRunningToolEntry = latestRunningWork(visibleActiveToolEntries, ({ entry }) =>
    workEntryIsActiveTurnActivity(entry) ? entry : null,
  );
  const latestToolKeepsActivityLive =
    latestRunningToolEntry !== undefined ||
    (latestVisibleToolEntry !== undefined &&
      workEntryIndicatesToolSuccess(latestVisibleToolEntry.entry) &&
      !input.pendingApprovalRequestIds?.size);
  const latestToolFailed =
    latestRunningToolEntry === undefined &&
    latestVisibleToolEntry !== undefined &&
    latestVisibleToolEntry.entry.toolLifecycleStatus !== "declined" &&
    workEntryDisplayIndicatesToolFailure(latestVisibleToolEntry.entry);

  const latestThoughtEntry = visibleActiveToolEntries.findLast(
    (entry) => entry.entry.itemType === "reasoning" && (entry.entry.detail?.trim() ?? "") !== "",
  );
  const activeWorkPlacementEntryId = latestVisibleToolEntry?.id;
  const activeWorkRow =
    activeWorkAnchor && latestVisibleToolEntry && !latestToolFailed
      ? (() => {
          const groupId = workGroupId(activeWorkAnchor.id);
          return {
            kind: "work-live" as const,
            id: latestToolKeepsActivityLive
              ? LIVE_ACTIVITY_ROW_ID
              : `work-live:${activeWorkAnchor.id}`,
            createdAt: activeWorkAnchor.createdAt,
            entry: (latestRunningToolEntry ?? latestVisibleToolEntry).entry,
            groupedEntries: visibleActiveToolEntries.map((entry) => entry.entry),
            groupId,
            expanded: workGroupExpanded(groupId),
            active: latestToolKeepsActivityLive,
            ...(latestThoughtEntry ? { thought: latestThoughtEntry.entry } : {}),
          };
        })()
      : null;
  const activeWorkEntryIds = new Set(
    activeWorkRow !== null || latestToolFailed ? activeToolEntries.map((entry) => entry.id) : [],
  );
  // A bare `/compact` turn is the compaction itself: one compaction row stands in for its prompt
  // and working indicator, from the moment the turn starts. Likewise an answered "compact before
  // continuing?" question folds into the compaction it asked for.
  const stoppedByRunId = new Map<RunId, OrchestrationV2ThreadReference>();
  const compactionRunIds = new Set<RunId>();
  const compactedRunIds = new Set<RunId>();
  const pendingResumeCompactionAgeByRunId = new Map<RunId, string>();
  const resumeCompactionAgeByEntryId = new Map<string, string>();
  for (const entry of timelineEntries) {
    if (
      entry.kind === "message" &&
      entry.message.runId !== null &&
      isCompactionCommandMessage(entry.message)
    ) {
      compactionRunIds.add(entry.message.runId);
    } else if (entry.kind === "event") {
      const { item } = entry.projectedItem;
      if (item.type === "run_interrupt_request" && item.runId !== null && item.stoppedBy) {
        stoppedByRunId.set(item.runId, item.stoppedBy);
      }
    } else if (entry.kind === "work" && entry.entry.runId) {
      if (timelineEntryIsCompaction(entry)) {
        compactedRunIds.add(entry.entry.runId);
        const age = pendingResumeCompactionAgeByRunId.get(entry.entry.runId);
        if (age !== undefined) {
          resumeCompactionAgeByEntryId.set(entry.id, age);
          pendingResumeCompactionAgeByRunId.delete(entry.entry.runId);
        }
      }
      const age = entry.entry.questionAnswer
        ? claudeResumeCompactionAge(entry.entry.questionAnswer)
        : null;
      if (age !== null) pendingResumeCompactionAgeByRunId.set(entry.entry.runId, age);
    }
  }
  const activeCompactionEntry = timelineEntries.find(
    (entry): entry is Extract<TimelineEntry, { kind: "work" }> =>
      timelineEntryIsCompaction(entry) &&
      entry.kind === "work" &&
      workEntryIsInActiveRun(entry.entry),
  );
  const activeRunIsCompaction =
    input.isWorking && unsettledRunId !== null && compactionRunIds.has(unsettledRunId);
  // The item can finish before its run settles; only other work should keep activity visible.
  const compactionRunFinished =
    activeRunIsCompaction &&
    compactedRunIds.has(unsettledRunId) &&
    activeCompactionEntry === undefined;
  const compactionOnlyRunFinished =
    compactionRunFinished &&
    !timelineEntries.some(
      (entry) =>
        timelineEntryRunId(entry) === unsettledRunId &&
        !timelineEntryIsCompaction(entry) &&
        !(entry.kind === "message" && isCompactionCommandMessage(entry.message)),
    );
  const runningCompactionRunId =
    activeRunIsCompaction && !compactionRunFinished ? unsettledRunId : null;
  const endedRunId = input.latestRun?.turnEnded === true ? input.latestRun.runId : null;
  const zenAnswerLanded =
    zen &&
    endedRunId !== null &&
    timelineEntries.findLastIndex((entry) => timelineEntryRunId(entry) === endedRunId) >=
      activeTurnHeaderIndex;
  const workingRowSuppressed =
    compactionOnlyRunFinished || runningCompactionRunId !== null || zenAnswerLanded;
  const appendWorkingRow = () => {
    if (workingRowSuppressed) return;
    nextRows.push({
      kind: "working",
      id: "working-indicator-row",
      ...(workingAgents ? { agents: workingAgents } : {}),
      createdAt: input.activeTurnStartedAt ?? null,
    });
  };
  // A closing group keeps its entries row until the close has played.
  const appendWorkGroupDetails = (
    groupId: string,
    createdAt: string,
    groupedEntries: WorkLogEntry[],
  ) => {
    const groupDisclosure = input.workGroupDisclosures?.get(groupId);
    if (groupDisclosure === undefined) return;
    nextRows.push({
      kind: "work",
      id: workGroupDetailsRowId(groupId),
      createdAt,
      groupedEntries,
      groupDisclosure,
    });
  };
  let hasActivityRow = false;
  let lastCompactionRunId: RunId | null = null;
  const hasActiveCompaction =
    activeCompactionEntry !== undefined || (activeRunIsCompaction && !compactionRunFinished);
  const appendActiveWorkRows = () => {
    if (activeWorkRow === null) return;
    nextRows.push(activeWorkRow);
    hasActivityRow ||= activeWorkRow.active;
    appendWorkGroupDetails(
      activeWorkRow.groupId,
      activeWorkRow.createdAt,
      activeWorkRow.groupedEntries,
    );
  };

  for (let index = 0; index < timelineEntries.length; index += 1) {
    const timelineEntry = timelineEntries[index];
    if (!timelineEntry) {
      continue;
    }

    if (input.isWorking && index === activeTurnHeaderIndex) {
      appendWorkingRow();
    }

    if (timelineEntry.id === activeWorkPlacementEntryId) {
      appendActiveWorkRows();
    }

    const turnFold = foldsByAnchorEntryId.get(timelineEntry.id);
    if (turnFold) {
      const expanded = input.expandedRunIds?.has(turnFold.runId) ?? false;
      const deferredWorkItemIds = [...turnFold.entryIds].flatMap((entryId) => {
        const entry = timelineEntryById.get(entryId);
        return entry?.kind === "work" &&
          entry.entry.projectedItem?.item.deferredWork &&
          !supersededWorkItemIds.has(String(entry.entry.projectedItem.sourceItemId))
          ? [String(entry.entry.projectedItem.sourceItemId)]
          : [];
      });
      let hiddenLiveAgents = 0;
      for (const entryId of turnFold.hiddenEntryIds) {
        const entry = timelineEntryById.get(entryId);
        if (
          entry?.kind === "event" &&
          collapsedEntryIds.has(entryId) &&
          isLiveSubagentTurnItem(entry.projectedItem.item)
        ) {
          hiddenLiveAgents += 1;
        }
      }
      nextRows.push({
        kind: "turn-fold",
        id: `turn-fold:${turnFold.runId}`,
        ...(deferredWorkItemIds.length > 0 ? { deferredWorkItemIds } : {}),
        createdAt: turnFold.createdAt,
        historyEndOrdinal: expanded
          ? timelineEntryHistoryOrdinal(timelineEntry)
          : timelineEntryHistoryOrdinal(
              timelineEntryById.get([...turnFold.hiddenEntryIds].at(-1)!),
            ),
        runId: turnFold.runId,
        label: turnFold.label,
        agents: hiddenLiveAgents > 0 ? { running: hiddenLiveAgents } : undefined,
        expanded,
      });
    }

    // A stopped compaction's own divider already says it stopped.
    if (
      timelineEntry.kind === "event" &&
      (timelineEntry.projectedItem.item.type === "run_interrupt_request" ||
        (timelineEntry.projectedItem.item.type === "run_interrupt_result" &&
          timelineEntry.projectedItem.item.runId !== null &&
          compactionRunIds.has(timelineEntry.projectedItem.item.runId) &&
          compactedRunIds.has(timelineEntry.projectedItem.item.runId)))
    ) {
      continue;
    }

    if (collapsedEntryIds.has(timelineEntry.id)) {
      continue;
    }

    if (timelineEntry.kind === "work" && isHiddenDeferredTurnAnchor(timelineEntry.entry)) {
      continue;
    }

    const supersededFold = supersededFoldsByAnchorEntryId.get(timelineEntry.id);
    if (supersededFold) {
      const expanded = input.expandedAttemptIds?.has(supersededFold.attemptId) ?? false;
      nextRows.push({
        kind: "attempt-fold",
        deferredWorkItemIds: supersededFold.deferredWorkItemIds,
        id: `attempt-fold:${supersededFold.attemptId}`,
        createdAt: supersededFold.createdAt,
        historyEndOrdinal: expanded
          ? timelineEntryHistoryOrdinal(timelineEntry)
          : timelineEntryHistoryOrdinal(
              timelineEntryById.get([...supersededFold.hiddenEntryIds].at(-1)!),
            ),
        runId: supersededFold.runId,
        attemptId: supersededFold.attemptId,
        label: resolve(msg("Superseded attempt")),
        expanded,
      });
    }

    if (collapsedSupersededEntryIds.has(timelineEntry.id)) {
      continue;
    }

    if (activeWorkEntryIds.has(timelineEntry.id)) {
      continue;
    }

    if (
      timelineEntry.kind === "work" &&
      timelineEntry.entry.sourceActivityKind === "context-compaction"
    ) {
      const compactionRunId = timelineEntry.entry.runId;
      const active = workEntryIsInActiveRun(timelineEntry.entry);
      const compaction = timelineEntry.entry.structuredPayload;
      const failed = compaction?.type === "compaction" && compaction.status === "failed";
      const failure = failed ? compaction.summary?.trim() || undefined : undefined;
      const resumeAge = resumeCompactionAgeByEntryId.get(timelineEntry.id);
      const compacted =
        compaction?.type === "compaction" &&
        compaction.status !== "failed" &&
        compaction.status !== "cancelled" &&
        compaction.status !== "interrupted" &&
        !isOrchestrationV2WorkActive(compaction.status);
      const compactionRow: MessagesTimelineRow = {
        kind: "context-compaction",
        id: timelineEntry.id,
        historyEndOrdinal: timelineEntryHistoryOrdinal(timelineEntry),
        ...(resumeAge
          ? { title: resolve(msg`Context compacted after ${{ age: resumeAge }} idle`) }
          : {}),
        ...(compacted ? { compacted: true } : {}),
        ...(failed ? { failed: true } : {}),
        ...(failure ? { failure } : {}),
        createdAt: timelineEntry.createdAt,
        label: timelineEntry.entry.label,
        tokenCounts:
          compaction?.type === "compaction"
            ? contextCompactionTokenCounts(compaction, input.locale)
            : null,
        active,
      };
      const previousRow = nextRows.at(-1);
      if (
        previousRow?.kind === "context-compaction" &&
        !previousRow.failed &&
        lastCompactionRunId === (compactionRunId ?? null)
      ) {
        nextRows[nextRows.length - 1] = compactionRow;
      } else {
        nextRows.push(compactionRow);
      }
      lastCompactionRunId = compactionRunId ?? null;
      continue;
    }

    if (
      timelineEntry.kind === "work" &&
      timelineEntry.entry.runId != null &&
      compactedRunIds.has(timelineEntry.entry.runId) &&
      timelineEntry.entry.questionAnswer !== undefined &&
      claudeResumeCompactionAge(timelineEntry.entry.questionAnswer) !== null
    ) {
      continue;
    }

    if (timelineEntry.kind === "work") {
      if (
        isPendingApproval(timelineEntry.entry) ||
        (timelineEntry.entry.itemType === "error" &&
          timelineEntry.entry.toolLifecycleStatus === "failed") ||
        timelineEntry.entry.tone === "error" ||
        timelineEntry.entry.sourceActivityKind === "runtime.error" ||
        timelineEntry.entry.itemType === "system_notice" ||
        isStandaloneNotification(timelineEntry.entry) ||
        timelineEntry.entry.itemType === "todo_list" ||
        timelineEntry.entry.questionAnswer !== undefined
      ) {
        nextRows.push({
          kind: "work",
          id: timelineEntry.id,
          createdAt: timelineEntry.createdAt,
          groupedEntries: [timelineEntry.entry],
          groupDisclosure: null,
        });
        continue;
      }
      const groupedEntries = [timelineEntry.entry];
      let cursor = index + 1;
      if (!standaloneTrailingWorkEntryIds.has(timelineEntry.id)) {
        while (cursor < timelineEntries.length && cursor !== activeTurnHeaderIndex) {
          const nextEntry = timelineEntries[cursor];
          if (
            !nextEntry ||
            nextEntry.kind !== "work" ||
            standaloneTrailingWorkEntryIds.has(nextEntry.id) ||
            isHiddenDeferredTurnAnchor(nextEntry.entry) ||
            nextEntry.entry.sourceActivityKind === "context-compaction" ||
            (nextEntry.entry.itemType === "error" &&
              nextEntry.entry.toolLifecycleStatus === "failed") ||
            nextEntry.entry.tone === "error" ||
            nextEntry.entry.sourceActivityKind === "runtime.error" ||
            nextEntry.entry.itemType === "system_notice" ||
            isStandaloneNotification(nextEntry.entry) ||
            nextEntry.entry.itemType === "todo_list" ||
            nextEntry.entry.questionAnswer !== undefined ||
            isPendingApproval(nextEntry.entry) ||
            activeWorkEntryIds.has(nextEntry.id) ||
            collapsedEntryIds.has(nextEntry.id) ||
            collapsedSupersededEntryIds.has(nextEntry.id) ||
            foldsByAnchorEntryId.has(nextEntry.id) ||
            supersededFoldsByAnchorEntryId.has(nextEntry.id) ||
            (nextEntry.entry.runId ?? null) !== (timelineEntry.entry.runId ?? null) ||
            nextEntry.attempt?.id !== timelineEntry.attempt?.id
          ) {
            break;
          }
          groupedEntries.push(nextEntry.entry);
          cursor += 1;
        }
      }
      const visibleGroupedEntries = groupedEntries.filter((entry) =>
        workEntryIsVisibleInGroup(
          entry,
          ((input.isWorking || input.stale === true) && workEntryIsUnfinished(entry)) ||
            (entry.toolLifecycleStatus === "inProgress" &&
              entry.runId != null &&
              entry.runId !== unsettledRunId &&
              failedRunIds.has(entry.runId)),
        ),
      );
      if (visibleGroupedEntries.length > 0) {
        const latestActiveToolEntry = latestRunningWork(visibleGroupedEntries, (entry) =>
          workEntryIsInActiveRun(entry) ? entry : null,
        );
        if (latestActiveToolEntry !== undefined) {
          const groupId = workGroupId(timelineEntry.id);
          nextRows.push({
            kind: "work-live",
            id: `work-live:${timelineEntry.id}`,
            createdAt: timelineEntry.createdAt,
            entry: latestActiveToolEntry,
            groupedEntries: visibleGroupedEntries,
            groupId,
            expanded: workGroupExpanded(groupId),
            active: true,
          });
          hasActivityRow = true;
          appendWorkGroupDetails(groupId, timelineEntry.createdAt, visibleGroupedEntries);
        } else if (
          visibleGroupedEntries.length === 1 &&
          (workLogEntryIsToolLike(visibleGroupedEntries[0]!) ||
            visibleGroupedEntries[0]!.itemType === "notification")
        ) {
          const singleEntry = visibleGroupedEntries[0]!;
          const displayLabel =
            toolGroupAction(singleEntry) === "edit" && !workEntryFileAction(singleEntry)
              ? summarizeToolGroup(visibleGroupedEntries, resolve, input.locale).summary
              : singleToolCallLabel(singleEntry, resolve);
          nextRows.push({
            kind: "work",
            id: timelineEntry.id,
            createdAt: timelineEntry.createdAt,
            groupedEntries: visibleGroupedEntries,
            groupDisclosure: null,
            ...(displayLabel === undefined ? {} : { displayLabel }),
          });
        } else {
          const groupId = workGroupId(timelineEntry.id);
          const summaryKind = toolGroupSummaryKind(visibleGroupedEntries);
          const primarySourceEntry = visibleGroupedEntries.find(
            (entry) => entry.toolSource !== undefined,
          );
          const primarySourceKey = primarySourceEntry?.toolSource?.key;
          const primarySourceIcon = primarySourceKey
            ? (visibleGroupedEntries.find(
                (entry) =>
                  entry.toolSource?.key === primarySourceKey && entry.toolIcon !== undefined,
              )?.toolIcon ?? primarySourceEntry?.toolSource?.icon)
            : undefined;
          const groupToolSurface =
            primarySourceEntry?.toolSurface ??
            visibleGroupedEntries.findLast((entry) => entry.toolSurface !== undefined)?.toolSurface;
          const groupToolIcon =
            primarySourceIcon ??
            visibleGroupedEntries.findLast((entry) => entry.toolIcon !== undefined)?.toolIcon;
          const latestToolEntry = visibleGroupedEntries.findLast(workLogEntryIsToolLike);
          const singleEntry =
            visibleGroupedEntries.length === 1 ? (visibleGroupedEntries[0] ?? null) : null;
          nextRows.push({
            kind: "work-toggle",
            id: `work-toggle:${timelineEntry.id}`,
            historyEndOrdinal: visibleGroupedEntries.at(-1)?.projectedItem?.item.ordinal,
            createdAt: timelineEntry.createdAt,
            runId: timelineEntry.entry.runId ?? null,
            groupId,
            hiddenCount: visibleGroupedEntries.length,
            expanded: workGroupExpanded(groupId),
            summary:
              singleEntry !== null && !workLogEntryIsToolLike(singleEntry)
                ? singleEntry.label
                : summarizeToolGroup(visibleGroupedEntries, resolve, input.locale).summary,
            summaryKind,
            ...(groupToolSurface ? { toolSurface: groupToolSurface } : {}),
            ...(groupToolIcon ? { toolIcon: groupToolIcon } : {}),
            ...(primarySourceKey ? { toolSourceKey: primarySourceKey } : {}),
            hasFailure:
              latestToolEntry !== undefined &&
              workEntryDisplayIndicatesToolFailure(latestToolEntry),
          });
          appendWorkGroupDetails(groupId, timelineEntry.createdAt, visibleGroupedEntries);
        }
      }
      index = cursor - 1;
      continue;
    }

    if (timelineEntry.kind === "html-render") {
      nextRows.push({
        kind: "html-render",
        id: timelineEntry.id,
        historyEndOrdinal: timelineEntry.historyOrdinal,
        createdAt: timelineEntry.createdAt,
        htmlRender: timelineEntry.htmlRender,
      });
      continue;
    }

    if (timelineEntry.kind === "sent-message") {
      nextRows.push({
        kind: "sent-message",
        id: timelineEntry.id,
        historyEndOrdinal: timelineEntry.historyOrdinal,
        createdAt: timelineEntry.createdAt,
        text: timelineEntry.text,
      });
      continue;
    }

    if (timelineEntry.kind === "mcp-app") {
      nextRows.push({
        kind: "mcp-app",
        id: timelineEntry.id,
        historyEndOrdinal: timelineEntry.historyOrdinal,
        createdAt: timelineEntry.createdAt,
        sourceThreadId: timelineEntry.sourceThreadId,
        itemId: timelineEntry.itemId,
        revision: timelineEntry.revision,
        mcpApp: timelineEntry.mcpApp,
      });
      continue;
    }

    if (timelineEntry.kind === "event") {
      const previous = nextRows.at(-1);
      const { item } = timelineEntry.projectedItem;
      const agent =
        item.type === "subagent"
          ? { item, overflow: agentOverflow.get(timelineEntry.id) }
          : undefined;
      const agentDisclosure = agentDisclosures.get(timelineEntry.id);
      if (
        agent &&
        previous?.kind === "event" &&
        previous.subagents &&
        previous.projectedItem.item.runId === item.runId &&
        previous.projectedItem.item.providerTurnId === item.providerTurnId
      ) {
        nextRows[nextRows.length - 1] = {
          ...previous,
          id: agentOverflow.has(previous.id) && !agent.overflow ? timelineEntry.id : previous.id,
          agentDisclosure,
          subagents: [...previous.subagents, agent],
        };
        continue;
      }
      const { visibility } = timelineEntry.projectedItem;
      const rows =
        visibility === "local" && item.type === "secret_request" && item.secretStatus === "pending"
          ? pendingSecrets
          : nextRows;
      rows.push({
        kind: "event",
        id: timelineEntry.id,
        createdAt: timelineEntry.createdAt,
        projectedItem: timelineEntry.projectedItem,
        agentDisclosure,
        subagents: agent ? [agent] : undefined,
        ...(item.type === "run_interrupt_result" && item.runId !== null
          ? { stoppedBy: stoppedByRunId.get(item.runId) }
          : {}),
      });
      continue;
    }

    const compactionRunId = timelineEntry.message.runId;
    if (compactionRunId !== null && isCompactionCommandMessage(timelineEntry.message)) {
      if (!compactedRunIds.has(compactionRunId)) {
        const pending = compactionRunId === runningCompactionRunId;
        nextRows.push({
          kind: "context-compaction",
          id: `compaction:${compactionRunId}`,
          historyEndOrdinal: timelineEntryHistoryOrdinal(timelineEntry),
          createdAt: timelineEntry.createdAt,
          label: pending ? resolve(msg("Compacting context")) : resolve(msg("Context compaction")),
          tokenCounts: null,
          active: pending,
        });
        lastCompactionRunId = compactionRunId;
      }
      continue;
    }

    const assistantResponseStillInProgress =
      timelineEntry.message.role === "assistant" &&
      runIdIsActiveResponse(timelineEntry.message.runId);

    const showAssistantMeta =
      timelineEntry.message.role === "assistant" &&
      terminalAssistantMessageIds.has(timelineEntry.message.id) &&
      !assistantResponseStillInProgress;

    nextRows.push({
      kind: "message",
      id: timelineEntry.id,
      createdAt: timelineEntry.createdAt,
      message: timelineEntry.message,
      ...(timelineEntry.projectedItem === undefined
        ? {}
        : { projectedItem: timelineEntry.projectedItem }),
      showAssistantMeta,
      suppressEmptyResponse:
        timelineEntry.message.role === "assistant" &&
        timelineEntry.message.runId != null &&
        embeddedResultRunIds.has(timelineEntry.message.runId),
      showAssistantCopyButton: showAssistantMeta,
      assistantCopyStreaming: timelineEntry.message.streaming || assistantResponseStillInProgress,
      revertTurnCount:
        timelineEntry.message.role === "user"
          ? revertTurnCountByUserMessageId.get(timelineEntry.message.id)
          : undefined,
    });
  }

  const setupSummary =
    input.worktreeSetup != null &&
    worktreeSetupIsSummary(input.worktreeSetup, input.latestRun?.startedAt != null);
  const setupOwnsWorkingSlot = !setupSummary && input.worktreeSetup?.phase === "running";
  if (input.worktreeSetup) {
    const setupRow = {
      kind: "worktree-setup",
      id: WORKTREE_SETUP_ROW_ID,
      createdAt: input.worktreeSetup.startedAt,
      snapshot: input.worktreeSetup,
      embedded: setupSummary,
    } as const;
    const userRows = nextRows.flatMap((row, index) =>
      row.kind === "message" && row.message.role === "user"
        ? [{ index, sentAt: row.createdAt }]
        : [],
    );
    const workingRowIndex = setupOwnsWorkingSlot
      ? nextRows.findIndex((row) => row.kind === "working")
      : -1;
    const { turn, at } = worktreeSetupPlacement(
      input.worktreeSetup,
      userRows.map((row) => row.sentAt),
    );
    const promptIndex = userRows[turn]?.index ?? nextRows.length - 1;
    const insertAt =
      workingRowIndex >= 0
        ? workingRowIndex + 1
        : at === "prompt"
          ? promptIndex + 1
          : (userRows[turn + 1]?.index ?? nextRows.length);
    const workingRow = {
      kind: "working",
      id: "working-indicator-row",
      createdAt: input.worktreeSetup.startedAt,
    } as const;
    nextRows.splice(
      insertAt,
      0,
      ...(setupOwnsWorkingSlot && workingRowIndex < 0 ? [workingRow, setupRow] : [setupRow]),
    );
  }

  const latestTimelineEntry = timelineEntries.at(-1);
  const replyIsStreaming =
    latestTimelineEntry?.kind === "message" &&
    latestTimelineEntry.message.role === "assistant" &&
    latestTimelineEntry.message.streaming;
  const hasWorkingRow = nextRows.some((row) => row.kind === "working");
  if (input.isWorking && !hasWorkingRow && activeTurnHeaderIndex === timelineEntries.length) {
    appendWorkingRow();
  }
  if (
    input.isWorking &&
    input.latestRun?.turnEnded !== true &&
    workingAgents?.expanded !== false &&
    !replyIsStreaming &&
    !setupOwnsWorkingSlot &&
    !hasActiveCompaction &&
    !compactionOnlyRunFinished &&
    (latestToolFailed || (!hasActivityRow && !input.pendingApprovalRequestIds?.size))
  ) {
    const failedGroupAnchor = latestToolFailed ? activeWorkAnchor : undefined;
    const active = !input.pendingApprovalRequestIds?.size;
    if (failedGroupAnchor) {
      const groupId = workGroupId(failedGroupAnchor.id);
      const groupedEntries = visibleActiveToolEntries.map((entry) => entry.entry);
      nextRows.push({
        kind: "thinking",
        id: LIVE_ACTIVITY_ROW_ID,
        createdAt: input.activeTurnStartedAt ?? null,
        active,
        groupId,
        expanded: workGroupExpanded(groupId),
      });
      appendWorkGroupDetails(groupId, failedGroupAnchor.createdAt, groupedEntries);
    } else {
      const waitingOn =
        unsettledRunId === null
          ? 0
          : runningSubagentsAtRunTail(
              withoutSubagentDelegationRows(input.timelineEntries),
              unsettledRunId,
              input.workflowAgents,
            );
      nextRows.push({
        kind: "thinking",
        id: LIVE_ACTIVITY_ROW_ID,
        createdAt: input.activeTurnStartedAt ?? null,
        active,
        ...(waitingOn > 0 ? { label: waitingOnSubagentsLabel(waitingOn, resolve) } : {}),
      });
    }
  }

  nextRows.push(...pendingSecrets);
  for (const steer of pendingSteers) {
    nextRows.push({
      ...steer,
      showAssistantMeta: false,
      showAssistantCopyButton: false,
      assistantCopyStreaming: false,
      revertTurnCount: revertTurnCountByUserMessageId.get(steer.message.id),
    });
  }
  const result = attachTrailingToolGroupsToAssistant(
    attachCreatedThreadSummaries(nextRows, timelineEntries, collapsedFoldMemberIds),
  );
  const gaps = input.historyGaps?.length
    ? historyGapSeamsByRow(input.historyGaps, result, timelineRowHistoryEndOrdinal)
    : undefined;
  const breakBefore = (index: number) => gaps?.has(result[index]?.id ?? null) === true;
  const groupingMessage = (index: number) => {
    const row = result[index];
    return row?.kind === "message" && row.message.role === "user"
      ? { message: row.message, status: row.projectedItem?.item.status }
      : undefined;
  };
  return result.map((row, index) => {
    if (timelineRowIsWorkLog(row) && timelineRowIsWorkLog(result[index + 1])) {
      return { ...row, continuesWorkLog: true };
    }
    if (row.kind !== "message" || row.message.role !== "user") return row;
    const grouping = resolveUserMessageGrouping(index, groupingMessage, breakBefore);
    return grouping.groupedWithNext || grouping.groupedWithPrevious ? { ...row, ...grouping } : row;
  });
}

function timelineRowIsWorkLog(row: MessagesTimelineRow | undefined): boolean {
  return (
    row !== undefined &&
    (row.kind === "work" ||
      row.kind === "work-toggle" ||
      row.kind === "work-live" ||
      row.kind === "thinking" ||
      (row.kind === "event" &&
        (row.projectedItem.item.type === "run_interrupt_result" ||
          row.projectedItem.item.type === "subagent" ||
          agentRequestIsLogRow(row.projectedItem))))
  );
}

function attachCreatedThreadSummaries(
  rows: MessagesTimelineRow[],
  timelineEntries: ReadonlyArray<TimelineEntry>,
  collapsedFoldMemberIds: ReadonlySet<string>,
): MessagesTimelineRow[] {
  const createdByRun = new Map<RunId, CreatedThreadItem[]>();
  for (const entry of timelineEntries) {
    const projectedItem =
      entry.kind === "work"
        ? entry.entry.projectedItem
        : entry.kind === "event"
          ? entry.projectedItem
          : undefined;
    if (projectedItem?.item.type === "thread_created" && projectedItem.item.runId) {
      const runId = projectedItem.item.runId;
      const entries = createdByRun.get(runId) ?? [];
      entries.push(projectedItem.item);
      createdByRun.set(runId, entries);
    }
  }
  if (createdByRun.size === 0) return rows;

  const terminalIndexes = new Map<RunId, number>();
  for (const [index, row] of rows.entries()) {
    if (row.kind === "message" && row.showAssistantMeta && row.message.runId) {
      terminalIndexes.set(row.message.runId, index);
    }
  }
  return rows.flatMap((row, index): MessagesTimelineRow[] => {
    if (row.kind === "event" && row.projectedItem.item.type === "thread_created") {
      const runId = row.projectedItem.item.runId;
      const terminalIndex = runId === null ? undefined : terminalIndexes.get(runId);
      if (
        terminalIndex !== undefined &&
        (collapsedFoldMemberIds.has(row.id) || index > terminalIndex)
      )
        return [];
    }
    if (row.kind === "message" && row.showAssistantMeta && row.message.runId) {
      const runId = row.message.runId;
      const items = createdByRun.get(runId);
      if (items) {
        return [
          row,
          {
            kind: "created-threads",
            id: `created-threads:${row.message.id}`,
            createdAt: row.createdAt,
            runId,
            items,
          },
        ];
      }
    }
    return [row];
  });
}

const WORKTREE_SETUP_ROW_ID = "worktree-setup-row";

export interface WorktreeSetupRowPlacement {
  readonly row: Extract<MessagesTimelineRow, { kind: "worktree-setup" }>;
  readonly anchorId: string | null;
}

export function nextWorktreeSetupRowPlacement(
  previous: WorktreeSetupRowPlacement | null,
  rows: ReadonlyArray<MessagesTimelineRow>,
): WorktreeSetupRowPlacement | null {
  const index = rows.findIndex((row) => row.kind === "worktree-setup");
  const row = rows[index];
  if (row?.kind === "worktree-setup") return { row, anchorId: rows[index - 1]?.id ?? null };
  if (previous === null || previous.row.exiting) return previous;
  return { ...previous, row: { ...previous.row, exiting: true } };
}

/**
 * A running card leaves its "Setting up worktree…" label to the working
 * row, which exits with the card.
 */
export function resolveWorktreeSetupLabel(
  rows: ReadonlyArray<MessagesTimelineRow>,
  preparing: boolean,
): "shown" | "exiting" | null {
  if (preparing) return "shown";
  const row = rows.find((candidate) => candidate.kind === "worktree-setup");
  if (row?.kind !== "worktree-setup" || row.embedded) return null;
  if (row.snapshot.phase !== "running") return null;
  if (!row.exiting) return "shown";
  return "exiting";
}

export function withExitingWorktreeSetupRow(
  rows: MessagesTimelineRow[],
  placement: WorktreeSetupRowPlacement | null,
): MessagesTimelineRow[] {
  if (!placement?.row.exiting) return rows;
  const index =
    placement.anchorId === null ? 0 : rows.findIndex((row) => row.id === placement.anchorId) + 1;
  if (index === 0 && placement.anchorId !== null) return rows;
  return rows.toSpliced(index, 0, placement.row);
}

export type MessagesTimelineRowsInput = Parameters<typeof deriveMessagesTimelineRows>[0];

interface MessagesTimelineRowsProjection {
  readonly input: MessagesTimelineRowsInput;
  readonly rows: MessagesTimelineRow[];
}

/**
 * Runless (imported V1) turns and work after a steer fold under synthetic
 * keys, so the entry's own run id is not enough to open them.
 */
export function timelineTurnFoldRunIdsByEntryId(
  input: Pick<
    MessagesTimelineRowsInput,
    | "timelineEntries"
    | "latestRun"
    | "isWorking"
    | "runlessWorkActive"
    | "runningRunId"
    | "toolCallVisibility"
    | "foldBackgroundUpdates"
  >,
  m: M,
): ReadonlyMap<string, RunId> {
  const byEntryId = new Map<string, RunId>();
  for (const fold of deriveTimelineTurnFolds(input, m).values()) {
    for (const entryId of fold.hiddenEntryIds) byEntryId.set(entryId, fold.runId);
  }
  return byEntryId;
}

function sameCheckpointSummaries(
  previous: MessagesTimelineRowsInput["turnDiffSummaries"],
  next: MessagesTimelineRowsInput["turnDiffSummaries"],
): boolean {
  if (previous === next) return true;
  if (previous.length !== next.length) return false;
  for (const [index, summary] of previous.entries()) {
    if (!shallow(summary, next[index])) return false;
  }
  return true;
}

function updateTimelineRows(
  input: MessagesTimelineRowsInput,
  previous: MessagesTimelineRowsProjection,
  resolve: MessageResolver,
): MessagesTimelineRow[] | null {
  const {
    timelineEntries: previousEntries,
    latestRun: previousRun,
    turnDiffSummaries: previousCheckpoints,
    expandedRunIds: previousExpandedRuns,
    expandedAttemptIds: previousExpandedAttempts,
    workGroupDisclosures: previousWorkGroupDisclosures,
    subagentRequests: previousSubagentRequests,
    pendingApprovalRequestIds: previousPendingApprovalRequestIds,
    availableRevertTurnCounts: previousAvailableRevertTurnCounts,
    workflowAgents: previousWorkflowAgents,
    ...previousContext
  } = previous.input;
  const {
    timelineEntries,
    latestRun,
    turnDiffSummaries,
    expandedRunIds,
    expandedAttemptIds,
    workGroupDisclosures,
    subagentRequests,
    pendingApprovalRequestIds,
    availableRevertTurnCounts,
    workflowAgents,
    ...context
  } = input;
  // V2 shell and checkpoint selectors produce fresh summaries for each event.
  // Equivalent summaries must not invalidate a text-only projection.
  if (
    !shallow(previousContext, context) ||
    !shallow(previousRun, latestRun) ||
    !shallow(previousExpandedRuns, expandedRunIds) ||
    !shallow(previousExpandedAttempts, expandedAttemptIds) ||
    !shallow(previousWorkGroupDisclosures, workGroupDisclosures) ||
    !shallow(previousSubagentRequests, subagentRequests) ||
    !shallow(previousPendingApprovalRequestIds, pendingApprovalRequestIds) ||
    !shallow(previousAvailableRevertTurnCounts, availableRevertTurnCounts) ||
    !sameCheckpointSummaries(previousCheckpoints, turnDiffSummaries)
  ) {
    return null;
  }
  const recounted = changedWorkflowAgents(previousWorkflowAgents, workflowAgents);
  if (recounted.size === 0 && timelineEntries.length === previousEntries.length) {
    const patched = replaceStreamingMessageRows(input, previous);
    if (patched !== null) return patched;
  }

  // Only split at a prompt whose entire run is on one side of the boundary, both
  // before and after the update. Late replies and wakes can change earlier folds.
  const runId = deriveUnsettledRunId(latestRun ?? null, input.runningRunId);
  if (!input.isWorking || !runId || input.worktreeSetup || input.runlessWorkActive) return null;
  const start = timelineEntries.findLastIndex(timelineEntryStartsResponse);
  const prompt = timelineEntries[start];
  if (
    start <= 0 ||
    prompt?.kind !== "message" ||
    prompt !== previousEntries[start] ||
    prompt.message.runId !== runId ||
    prompt.optimistic ||
    isCompactionCommandMessage(prompt.message)
  ) {
    return null;
  }
  for (let index = 0; index < start; index += 1) {
    const entry = timelineEntries[index]!;
    if (entry !== previousEntries[index] || timelineEntryOwnRunId(entry) === runId) return null;
    // Pending secrets and optimistic steers are displayed after the live response.
    if (entry.kind === "message" && entry.optimistic) return null;
    if (entry.kind === "event") {
      const { item } = entry.projectedItem;
      if (item.type === "secret_request" && item.secretStatus === "pending") return null;
      if (item.type === "subagent" && recounted.has(item.subagentId)) return null;
    }
  }
  for (const entries of [previousEntries, timelineEntries]) {
    for (let index = start + 1; index < entries.length; index += 1) {
      const entry = entries[index]!;
      if (timelineEntryOwnRunId(entry) !== runId || timelineEntryStartsResponse(entry)) return null;
    }
  }
  const rowStart = previous.rows.findLastIndex(
    (row) => row.kind === "message" && row.message === prompt.message,
  );
  const before = previous.rows[rowStart - 1];
  // User messages group across the boundary, so the prompt can restyle the one above it.
  if (!before || (before.kind === "message" && before.message.role === "user")) return null;
  return previous.rows
    .slice(0, rowStart)
    .concat(
      deriveMessagesTimelineRows(
        { ...input, timelineEntries: timelineEntries.slice(start) },
        resolve,
      ),
    );
}

function timelineEntryOwnRunId(entry: TimelineEntry): RunId | null {
  if (entry.kind === "message") return entry.message.runId ?? null;
  if (entry.kind === "event") return entry.projectedItem.item.runId;
  return timelineEntryRunId(entry);
}

function replaceStreamingMessageRows(
  { timelineEntries, toolCallVisibility }: MessagesTimelineRowsInput,
  previous: MessagesTimelineRowsProjection,
): MessagesTimelineRow[] | null {
  const previousEntries = previous.input.timelineEntries;
  const replacements = new Map<ChatMessage, Extract<TimelineEntry, { kind: "message" }>>();
  const thoughts = new Map<string, WorkLogEntry>();
  for (let index = 0; index < timelineEntries.length; index += 1) {
    const entry = timelineEntries[index]!;
    const previousEntry = previousEntries[index]!;
    if (entry === previousEntry) continue;
    if (
      entry.kind !== previousEntry.kind ||
      entry.id !== previousEntry.id ||
      entry.createdAt !== previousEntry.createdAt ||
      entry.attempt !== previousEntry.attempt
    ) {
      return null;
    }
    if (entry.kind === "work" && previousEntry.kind === "work") {
      if (!isStreamingThoughtUpdate(previousEntry.entry, entry.entry)) return null;
      thoughts.set(entry.id, entry.entry);
      continue;
    }
    if (entry.kind !== "message" || previousEntry.kind !== "message") return null;
    if (
      entry.projectedItem !== previousEntry.projectedItem &&
      (entry.projectedItem === undefined ||
        previousEntry.projectedItem === undefined ||
        !isStreamingTurnItemTextUpdate(previousEntry.projectedItem, entry.projectedItem))
    ) {
      return null;
    }
    if (
      entry.message === previousEntry.message &&
      entry.projectedItem === previousEntry.projectedItem
    )
      continue;
    if (!isStreamingMessageTextUpdate(previousEntry.message, entry.message)) return null;
    replacements.set(previousEntry.message, entry);
  }
  if (replacements.size === 0 && thoughts.size === 0) return previous.rows;
  // Rows settle superseded thinking, which these entries have not seen; the fast path
  // keeps item status, so the row's settled status still holds.
  const patchedThoughts = new Map<WorkLogEntry, WorkLogEntry>();
  const patchThought = (entry: WorkLogEntry) => {
    const thought = thoughts.get(entry.id);
    if (!thought) return entry;
    let patched = patchedThoughts.get(entry);
    if (!patched) {
      patched =
        entry.toolLifecycleStatus === thought.toolLifecycleStatus ||
        entry.toolLifecycleStatus === undefined
          ? thought
          : { ...thought, toolLifecycleStatus: entry.toolLifecycleStatus };
      patchedThoughts.set(entry, patched);
    }
    return patched;
  };
  const patchedGroups = new Map<WorkLogEntry[], WorkLogEntry[]>();
  const patchGroup = (group: WorkLogEntry[]) => {
    if (!group.some((entry) => thoughts.has(entry.id))) return group;
    const patched = patchedGroups.get(group) ?? group.map(patchThought);
    patchedGroups.set(group, patched);
    return patched;
  };
  const patchedLiveThoughtIds = new Set<string>();
  const rows = previous.rows.map((row): MessagesTimelineRow => {
    if (row.kind === "work-live") {
      const groupedEntries = patchGroup(row.groupedEntries);
      if (groupedEntries === row.groupedEntries) return row;
      for (const entry of groupedEntries) {
        if (thoughts.has(entry.id)) patchedLiveThoughtIds.add(entry.id);
      }
      return {
        ...row,
        entry: patchThought(row.entry),
        groupedEntries,
        ...(row.thought ? { thought: patchThought(row.thought) } : {}),
      };
    }
    if (row.kind === "work") {
      const groupedEntries = patchGroup(row.groupedEntries);
      return groupedEntries === row.groupedEntries ? row : { ...row, groupedEntries };
    }
    if (row.kind !== "message" && row.kind !== "assistant-meta") return row;
    const entry = replacements.get(row.message);
    return entry
      ? {
          ...row,
          message: entry.message,
          ...(entry.projectedItem === undefined ? {} : { projectedItem: entry.projectedItem }),
        }
      : row;
  });
  // Only a live row holds thinking without deriving a label from its text. Done
  // groups, folded turns, and work toggles summarize it, so they need the full rebuild.
  // Zen drops thinking before rows are built, so no row reads it.
  if (toolCallVisibility !== "zen") {
    for (const id of thoughts.keys()) if (!patchedLiveThoughtIds.has(id)) return null;
  }
  return rows;
}

/**
 * Rows read a thought's text only through its blankness (visibility, the live
 * thought line) and through labels that live rows do not store.
 */
function isStreamingThoughtUpdate(previous: WorkLogEntry, next: WorkLogEntry): boolean {
  if (
    previous.itemType !== "reasoning" ||
    previous.projectedItem === undefined ||
    next.projectedItem === undefined ||
    !isStreamingTurnItemTextUpdate(previous.projectedItem, next.projectedItem) ||
    Boolean(previous.detail?.trim()) !== Boolean(next.detail?.trim())
  ) {
    return false;
  }
  const {
    detail: _before,
    structuredPayload: _beforeItem,
    projectedItem: _beforeRow,
    ...rest
  } = previous;
  const {
    detail: _after,
    structuredPayload: _afterItem,
    projectedItem: _afterRow,
    ...nextRest
  } = next;
  return shallow(rest, nextRest);
}

export function deriveMessagesTimelineRowsWithState(
  input: MessagesTimelineRowsInput,
  previous: MessagesTimelineRowsProjection | null = null,
  resolve: MessageResolver = mSource,
): MessagesTimelineRowsProjection {
  return {
    input,
    rows:
      (previous === null ? null : updateTimelineRows(input, previous, resolve)) ??
      deriveMessagesTimelineRows(input, resolve),
  };
}

export function computeStableMessagesTimelineRows(
  rows: MessagesTimelineRow[],
  previous: StableMessagesTimelineRowsState,
): StableMessagesTimelineRowsState {
  const sameOrder =
    rows.length === previous.byId.size &&
    rows.every((row, index) => row.id === previous.result[index]?.id);
  const rebuiltIndex = sameOrder ? null : new Map<string, number>();
  let anyChanged = !sameOrder;
  const result = rows.map((row, index) => {
    rebuiltIndex?.set(row.id, index);
    const oldIndex = sameOrder ? index : previous.byId.get(row.id);
    const prior = oldIndex === undefined ? undefined : previous.result[oldIndex];
    const stable = prior && (prior === row || isRowUnchanged(prior, row)) ? prior : row;
    anyChanged ||= previous.result[index] !== stable;
    return stable;
  });
  return anyChanged ? { byId: rebuiltIndex ?? previous.byId, result } : previous;
}

// Reused entries keep their references; only redecoded or rebuilt entries need deep equality.
function sameWorkEntries(a: ReadonlyArray<WorkLogEntry>, b: ReadonlyArray<WorkLogEntry>): boolean {
  if (a.length === b.length && a.every((entry, index) => entry === b[index])) return true;
  return Equal.equals(a, b);
}

function isRowUnchanged(a: MessagesTimelineRow, b: MessagesTimelineRow): boolean {
  if (a.kind !== b.kind || a.id !== b.id || a.continuesWorkLog !== b.continuesWorkLog) return false;

  switch (a.kind) {
    case "working":
      return a.createdAt === (b as typeof a).createdAt && shallow(a.agents, (b as typeof a).agents);
    case "thinking": {
      const bt = b as typeof a;
      return (
        a.createdAt === bt.createdAt &&
        a.active === bt.active &&
        a.groupId === bt.groupId &&
        a.expanded === bt.expanded &&
        a.label === bt.label
      );
    }
    case "worktree-setup": {
      const bw = b as typeof a;
      return a.snapshot === bw.snapshot && a.embedded === bw.embedded;
    }

    case "assistant-meta": {
      const bm = b as typeof a;
      return (
        a.createdAt === bm.createdAt &&
        a.projectedItem === bm.projectedItem &&
        a.message === bm.message &&
        a.showAssistantCopyButton === bm.showAssistantCopyButton &&
        a.assistantCopyStreaming === bm.assistantCopyStreaming
      );
    }

    case "attempt-fold":
    case "turn-fold": {
      const bf = b as typeof a;
      const anchors = a.deferredWorkItemIds ?? [];
      const nextAnchors = bf.deferredWorkItemIds ?? [];
      return (
        a.createdAt === bf.createdAt &&
        a.label === bf.label &&
        a.expanded === bf.expanded &&
        (a.kind !== "turn-fold" || (bf.kind === "turn-fold" && shallow(a.agents, bf.agents))) &&
        anchors.length === nextAnchors.length &&
        anchors.every((id, index) => id === nextAnchors[index])
      );
    }

    case "context-compaction": {
      const bc = b as typeof a;
      return (
        a.createdAt === bc.createdAt &&
        a.label === bc.label &&
        a.active === bc.active &&
        a.title === bc.title &&
        a.failed === bc.failed &&
        a.failure === bc.failure
      );
    }

    case "html-render": {
      // Entries rebuild on any tool update; an equal page must keep its mounted frame.
      const bh = b as typeof a;
      return a.createdAt === bh.createdAt && htmlRenderReferencesEqual(a.htmlRender, bh.htmlRender);
    }

    case "sent-message": {
      const bs = b as typeof a;
      return a.createdAt === bs.createdAt && a.text === bs.text;
    }

    case "mcp-app": {
      const bm = b as typeof a;
      return (
        a.createdAt === bm.createdAt &&
        a.revision === bm.revision &&
        mcpAppReferencesEqual(a.mcpApp, bm.mcpApp)
      );
    }

    case "event":
      return (
        a.projectedItem === (b as typeof a).projectedItem &&
        a.stoppedBy === (b as typeof a).stoppedBy &&
        shallow(a.agentDisclosure, (b as typeof a).agentDisclosure) &&
        Equal.equals(a.subagents, (b as typeof a).subagents)
      );

    case "created-threads":
      return shallow(a.items, (b as typeof a).items);

    case "work": {
      const bw = b as typeof a;
      return (
        a.groupDisclosure === bw.groupDisclosure &&
        a.displayLabel === bw.displayLabel &&
        sameWorkEntries(a.groupedEntries, bw.groupedEntries)
      );
    }

    case "work-live": {
      const bw = b as typeof a;
      return (
        a.createdAt === bw.createdAt &&
        a.groupId === bw.groupId &&
        a.expanded === bw.expanded &&
        a.active === bw.active &&
        Equal.equals(a.entry, bw.entry) &&
        sameWorkEntries(a.groupedEntries, bw.groupedEntries)
      );
    }

    case "work-toggle": {
      const bw = b as typeof a;
      return (
        a.createdAt === bw.createdAt &&
        a.runId === bw.runId &&
        a.groupId === bw.groupId &&
        a.hiddenCount === bw.hiddenCount &&
        a.expanded === bw.expanded &&
        a.summary === bw.summary &&
        a.summaryKind === bw.summaryKind &&
        a.toolSurface === bw.toolSurface &&
        Equal.equals(a.toolIcon, bw.toolIcon) &&
        a.hasFailure === bw.hasFailure
      );
    }

    case "message": {
      const bm = b as typeof a;
      return (
        a.message === bm.message &&
        a.projectedItem === bm.projectedItem &&
        a.showAssistantMeta === bm.showAssistantMeta &&
        a.assistantMetaBelow === bm.assistantMetaBelow &&
        a.suppressEmptyResponse === bm.suppressEmptyResponse &&
        a.showAssistantCopyButton === bm.showAssistantCopyButton &&
        a.assistantCopyStreaming === bm.assistantCopyStreaming &&
        a.revertTurnCount === bm.revertTurnCount &&
        a.groupedWithNext === bm.groupedWithNext &&
        a.groupedWithPrevious === bm.groupedWithPrevious &&
        a.steerCount === bm.steerCount
      );
    }
  }
}

export function handoffRunsSignature(runs: ReadonlyArray<HandoffTimelineRun>): string {
  return runs
    .map(
      (run) =>
        `${run.id}\0${run.providerInstanceId}\0${run.ordinal}\0${run.modelSelection.instanceId}\0${run.modelSelection.model}`,
    )
    .join("\n");
}

// Expanded-id sets can be rebuilt during render without changing which rows are visible.
export function sameRowsInput(
  left: MessagesTimelineRowsInput,
  right: MessagesTimelineRowsInput,
): boolean {
  for (const key of Object.keys(right) as Array<keyof MessagesTimelineRowsInput>) {
    const previous = left[key];
    const next = right[key];
    if (Object.is(previous, next)) continue;
    if (previous instanceof Set && next instanceof Set && shallow(previous, next)) continue;
    return false;
  }
  return Object.keys(left).length === Object.keys(right).length;
}
