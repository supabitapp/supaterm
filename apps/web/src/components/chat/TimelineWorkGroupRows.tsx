import { useMcpServerIcon } from "./McpServerIconsContext";
import { approvalPathLabel, TimelinePendingApprovalRow } from "./TimelinePendingApprovalRow";
import {
  workEntryIconName,
  toolGroupSummaryIconName,
} from "@supaterm/client-runtime/work-log/entry-icon";
import {
  TimelineRowCtx,
  type WorkGroupViewedImage,
  type TimelineWorkEntry,
  WorkGroupViewCtx,
  type TimelineRow,
  TimelineRowActivityCtx,
} from "./timelineRowContext";
import { ProviderStartingIcon } from "./ProviderStartingIcon";
import { ActivityShimmerOverlay, TimelineRowTimestamp } from "./TimelineRowParts";
import {
  type WorkEntryIconName,
  toolIconAcceptsTint,
  failedToolIconClassName,
  mutedTimelineIconClassName,
  ToolActivityIconView,
} from "./TimelineToolActivityIcon";
import {
  escapeAsterisksOutsideMath,
  thoughtPreviewDirection,
  thoughtPreviewPlugins,
  sliceThoughtPreviewSource,
} from "./TimelineWorkEntryRow.logic";
import {
  ReasoningTraceContent,
  SimpleWorkEntryRow,
  useThreadReadTarget,
  threadReadLabel,
  ThreadReadLabel,
} from "./TimelineWorkEntryRow";
import {
  type MessagesTimelineRow,
  workEntryIsVisibleInGroup,
  resolveWorkGroupScrollIndex,
  shouldFollowWorkGroupAppend,
  liveWorkEntryLabel,
} from "./MessagesTimeline.logic";
import { WorkLogList, WorkLogRow, WorkLogButton } from "./WorkLog";
import type { WorktreeSetupSnapshot, ToolActivityIcon } from "@supaterm/contracts";
import {
  liveThoughtLine,
  resolveViewedImageAsset,
  workEntriesViewedImagePaths,
} from "@supaterm/client-runtime/work-log/presentation";
import { resolveWorkGroupScrollAnchor } from "@supaterm/client-runtime/work-log/scroll-anchor";
import { toServerClock } from "@supaterm/client-runtime/clock";
import { useAssetUrls } from "~/assets/assetUrls";
import { useStableCallback } from "~/hooks/useStableCallback";
import { observeResize } from "~/lib/observeResize";
import { tickTextContent } from "~/lib/tickTextContent";
import { formatElapsedSeconds } from "./AgentElapsed";
import { observeVisibleAnimation } from "../../lib/visibleAnimation";
import { memo, use, useRef, useEffect, useState, useLayoutEffect, type ReactNode } from "react";
import { type LegendListRef, LegendList } from "@legendapp/list/react";
import { workEntryDisplayIndicatesToolFailure } from "../../session-logic";
import ChatMarkdown from "../ChatMarkdown";
import { assetMediaActionsSource } from "./ChatMarkdownMedia";
import { DisclosureChevron } from "../ui/disclosure-chevron";
import { ShrinkIcon, XIcon } from "@supaterm/icons";
import { Button } from "../ui/button";
import { getVirtualizedScrollFadeClassName } from "../ui/scroll-area";
import { Popover, PopoverTrigger, PopoverPopup } from "../ui/popover";
import { Spinner } from "../ui/spinner";
import { TimelineRowExit } from "./TimelineRowExit";
import { WorktreeSetupCard } from "./WorktreeSetupCard";
import { cn } from "~/lib/utils";
import { textDirection, type TextDirection } from "~/textDirection";
import type { TimestampFormat } from "@supaterm/contracts/settings";
import { WORK_GROUP_CLOSE_MS, WORK_GROUP_OPEN_MS } from "./workGroupDisclosure";
import { T, useGT, useMessages, plural, part } from "gt-react";

const visibleGroupEntries = (
  groupedEntries: Extract<MessagesTimelineRow, { kind: "work" }>["groupedEntries"],
) =>
  groupedEntries.filter(
    (entry) => entry.itemType !== "reasoning" || workEntryIsVisibleInGroup(entry),
  );

function soleGroupEntry(entries: ReadonlyArray<TimelineWorkEntry>) {
  const [entry, ...rest] = entries;
  return entry && rest.length === 0 && entry.itemType !== "reasoning" ? entry : null;
}

export const WorkGroupSection = memo(function WorkGroupSection({
  anchorKey,
  groupedEntries,
  isExpandedToolGroup,
  displayLabel,
}: {
  anchorKey: string;
  groupedEntries: Extract<MessagesTimelineRow, { kind: "work" }>["groupedEntries"];
  isExpandedToolGroup: boolean;
  displayLabel?: string | undefined;
}) {
  const gt = useGT();
  const { workspaceRoot, routeThreadKey } = use(TimelineRowCtx);
  const nonEmptyEntries = visibleGroupEntries(groupedEntries);

  if (nonEmptyEntries.length === 0) return null;
  if (isExpandedToolGroup && nonEmptyEntries.every((entry) => entry.itemType === "reasoning")) {
    return <ReasoningTraceContent entries={nonEmptyEntries} />;
  }
  const onlyEntry = isExpandedToolGroup ? soleGroupEntry(nonEmptyEntries) : null;
  if (onlyEntry) {
    return (
      <SimpleWorkEntryRow
        key={onlyEntry.id}
        workEntry={onlyEntry}
        workspaceRoot={workspaceRoot}
        groupAnchorKey={anchorKey}
        headless
      />
    );
  }
  if (isExpandedToolGroup) {
    return (
      <ExpandedWorkGroupEntries
        key={`${routeThreadKey}:${anchorKey}`}
        anchorKey={anchorKey}
        entries={nonEmptyEntries}
        groupedEntries={groupedEntries}
        workspaceRoot={workspaceRoot}
      />
    );
  }

  return (
    <section aria-label={gt`Activity`}>
      {nonEmptyEntries.map((workEntry) => (
        <SimpleWorkEntryRow
          key={workEntry.id}
          workEntry={workEntry}
          workspaceRoot={workspaceRoot}
          displayLabel={displayLabel}
          groupAnchorKey={anchorKey}
        />
      ))}
    </section>
  );
});

const groupedWorkEntryHeight = 28;
const workGroupOverflowAllowance = 2 * groupedWorkEntryHeight;
const workGroupOverflowAllowanceVar = "--work-group-overflow-allowance";

// Outlasts the collapsible panel's 150ms close.
const closingWorkEntryRoomMs = 300;

// The thumbnail strip below the group is its own virtualized row, so the gallery an expanded
// entry opens is built from the same entries rather than from the strip's mounted images.
function useWorkGroupViewedImages(
  groupedEntries: ReadonlyArray<TimelineWorkEntry>,
): ReadonlyArray<WorkGroupViewedImage> {
  const { threadRef, workspaceRoot, activeThreadEnvironmentId } = use(TimelineRowCtx);
  const gt = useGT();
  const fallbackName = gt({ context: "fallback name of an image without alt text" })`image`;
  const viewed = threadRef
    ? workEntriesViewedImagePaths(groupedEntries).flatMap((path) => {
        const asset = resolveViewedImageAsset(path, {
          threadId: threadRef.threadId,
          workspaceRoot,
        });
        return asset ? [{ path, asset }] : [];
      })
    : [];
  const environmentId = threadRef?.environmentId ?? activeThreadEnvironmentId;
  const urls = useAssetUrls(
    environmentId,
    viewed.map(({ asset }) => asset.resource),
  );
  return viewed.map(({ path, asset }, index) => {
    const url = urls[index];
    if (!url) return { path, item: null };
    const src = url + asset.srcFragment;
    const name = asset.alt.trim() || fallbackName;
    return {
      path,
      item: {
        src,
        name,
        actionsSource: assetMediaActionsSource({
          environmentId,
          resource: asset.resource,
          kind: "image",
          name: asset.alt || fallbackName,
          src,
          workspaceRoot,
        }),
      },
    };
  });
}

function ExpandedWorkGroupEntries({
  anchorKey,
  entries,
  groupedEntries,
  workspaceRoot,
}: {
  anchorKey: string;
  entries: TimelineWorkEntry[];
  groupedEntries: ReadonlyArray<TimelineWorkEntry>;
  workspaceRoot: string | undefined;
}) {
  const gt = useGT();
  const { workGroupViewState: viewState, onToggleWorkEntry } = use(TimelineRowCtx);
  const [initialScrollIndex] = useState(() =>
    resolveWorkGroupScrollIndex(entries, viewState.scrollPositions.get(anchorKey)),
  );
  const [restoringPosition, setRestoringPosition] = useState(initialScrollIndex !== undefined);
  const listRef = useRef<LegendListRef>(null);
  const [expandedContentHeight, setExpandedContentHeight] = useState(0);
  const [fades, setFades] = useState({ top: false, bottom: false, viewportHeight: 0 });
  const [appendState, setAppendState] = useState({ entries, follow: false });
  // Capture the pre-change edge once per incoming array, before new layout
  // metrics arrive. Edge/viewport changes never turn a status update into a follow.
  if (appendState.entries !== entries) {
    setAppendState({
      entries,
      follow:
        fades.viewportHeight > 0 &&
        shouldFollowWorkGroupAppend(appendState.entries, entries, fades.bottom ? Infinity : 0),
    });
  }

  // A closed row keeps its room while its panel animates shut, and no longer:
  // a recycled row's last size stays cached after it scrolls out mid-close.
  const closingEntryTimersRef = useRef(new Map<string, number>());
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- clears the closing rows' pending timers on unmount
  useEffect(() => {
    const timers = closingEntryTimersRef.current;
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, []);
  const updateExpandedContentHeight = () => {
    const state = listRef.current?.getState();
    const roomFor = (entryId: string) =>
      state?.indexByKey(entryId) === undefined
        ? 0
        : Math.max(
            0,
            (state.sizes.get(entryId) ?? groupedWorkEntryHeight) - groupedWorkEntryHeight,
          );
    let height = 0;
    for (const entryId of viewState.expandedEntries) height += roomFor(entryId);
    for (const entryId of closingEntryTimersRef.current.keys()) {
      if (!viewState.expandedEntries.has(entryId)) height += roomFor(entryId);
    }
    setExpandedContentHeight(height);
  };

  const viewedImages = useWorkGroupViewedImages(groupedEntries);
  const groupView = {
    state: viewState,
    viewedImages,
    onToggleEntry: (entryId: string, collapsed: boolean) => {
      const timers = closingEntryTimersRef.current;
      window.clearTimeout(timers.get(entryId));
      timers.delete(entryId);
      if (collapsed) {
        const timer = window.setTimeout(() => {
          timers.delete(entryId);
          updateExpandedContentHeight();
        }, closingWorkEntryRoomMs);
        timers.set(entryId, timer);
      }
      onToggleWorkEntry(anchorKey, collapsed);
    },
  };
  const updateScrollFades = useStableCallback(() => {
    const element = listRef.current?.getScrollableNode();
    if (!element) return;
    const distanceFromEnd = element.scrollHeight - element.clientHeight - element.scrollTop;
    const viewportHeight = element.clientHeight;
    const top = element.scrollTop > 1;
    const bottom = distanceFromEnd > 1;
    setFades((previous) =>
      previous.top === top &&
      previous.bottom === bottom &&
      previous.viewportHeight === viewportHeight
        ? previous
        : { top, bottom, viewportHeight },
    );
  });

  const handleScroll = () => {
    const state = listRef.current?.getState();
    const position = state && resolveWorkGroupScrollAnchor(state);
    if (position) {
      viewState.scrollPositions.set(anchorKey, {
        entryId: position.rowId,
        offset: position.offsetWithinRow,
      });
    }
    updateScrollFades();
  };

  const handleLoad = () => {
    const list = listRef.current;
    const element = list?.getScrollableNode();
    if (initialScrollIndex && list && element) {
      // Bootstrap can report the restored target before the DOM has applied it.
      // Reconcile once at load, before releasing the measured anchor row.
      const offset = Math.max(
        0,
        Math.min(list.getState().scroll, element.scrollHeight - element.clientHeight),
      );
      if (Math.abs(element.scrollTop - offset) > 1) {
        void list.scrollToOffset({ offset, animated: false });
      }
    }
    setRestoringPosition(false);
  };

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- measures the list and its content to set the height limit and scroll fades
  useLayoutEffect(() => {
    const element = listRef.current?.getScrollableNode();
    if (!element) return;
    let hasAllowance = false;
    const setAllowance = (allowed: boolean) => {
      hasAllowance = allowed;
      element.style.setProperty(
        workGroupOverflowAllowanceVar,
        `${allowed ? workGroupOverflowAllowance : 0}px`,
      );
    };
    const overflow = () =>
      element.scrollHeight - Number.parseFloat(getComputedStyle(element).maxHeight);
    const updateLayout = () => {
      if (!hasAllowance && overflow() <= workGroupOverflowAllowance - 1) setAllowance(true);
      if (hasAllowance && overflow() > 1) setAllowance(false);
      updateScrollFades();
    };
    updateLayout();
    const content = element.firstElementChild;
    return observeResize(content ? [element, content] : element, updateLayout);
  }, [updateScrollFades]);

  const renderEntry = ({ item }: { item: TimelineWorkEntry }) => (
    <div className="min-h-7">
      <SimpleWorkEntryRow key={item.id} workEntry={item} workspaceRoot={workspaceRoot} />
    </div>
  );

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- reads expanded row sizes from LegendList's measured state after layout
  useLayoutEffect(updateExpandedContentHeight, [entries, updateExpandedContentHeight]);

  return (
    <WorkGroupViewCtx value={groupView}>
      <WorkLogList>
        <LegendList
          ref={listRef}
          data={entries}
          extraData={workspaceRoot}
          keyExtractor={workEntryKey}
          renderItem={renderEntry}
          estimatedItemSize={groupedWorkEntryHeight}
          drawDistance={240}
          recycleItems
          {...(initialScrollIndex ? { initialScrollIndex } : {})}
          maintainScrollAtEnd={
            appendState.follow ? { animated: false, on: { dataChange: true } } : false
          }
          maintainScrollAtEndThreshold={1 / Math.max(1, fades.viewportHeight)}
          // Measure the restored row even when an intra-row offset puts its
          // estimated bounds outside the list's small bootstrap render window.
          {...(restoringPosition && initialScrollIndex
            ? { alwaysRender: { indices: [initialScrollIndex.index] } }
            : {})}
          maintainVisibleContentPosition
          onLoad={handleLoad}
          onScroll={handleScroll}
          onLayout={updateScrollFades}
          onItemSizeChanged={updateExpandedContentHeight}
          tabIndex={0}
          role="region"
          aria-label={gt`Tool calls`}
          data-tool-group-scroll
          style={{
            maxHeight: `calc(min(18rem, 50dvh) + ${expandedContentHeight}px + var(${workGroupOverflowAllowanceVar}, 0px))`,
          }}
          className={cn(
            "scrollbar-gutter-stable scroll-py-6 overflow-x-hidden rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
            getVirtualizedScrollFadeClassName(fades),
          )}
        />
      </WorkLogList>
    </WorkGroupViewCtx>
  );
}

const workEntryKey = (entry: TimelineWorkEntry) => entry.id;

export function WorkDisclosure({
  expanded,
  loading,
  onToggle,
  agents,
  label,
}: {
  expanded: boolean;
  loading?: boolean;
  onToggle: () => void;
  agents: Extract<TimelineRow, { kind: "turn-fold" }>["agents"];
  label: ReactNode;
}) {
  const gt = useGT();
  const count = agents?.running ?? 0;
  return (
    <button
      type="button"
      aria-expanded={expanded}
      onClick={onToggle}
      aria-busy={loading}
      className="flex min-w-0 cursor-pointer select-none items-center gap-1 rounded-md px-1 text-sm leading-relaxed text-muted-foreground tabular-nums transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
    >
      <span>
        {label}
        {!expanded && count > 0 ? (
          <>
            {" "}
            ·{" "}
            {gt`${plural({ count }, { one: part`${{ count }} active agent`, other: part`${{ count }} active agents` })}`}
          </>
        ) : null}
      </span>
      <DisclosureChevron size="sm" open={expanded} />
    </button>
  );
}

export function WorkingTimelineRow({ row }: { row?: Extract<TimelineRow, { kind: "working" }> }) {
  const { onToggleWorkGroup } = use(TimelineRowCtx);
  const agents = row?.agents;
  const { isCompacting, compactionStartedAt, worktreeSetupLabel, backgroundWorktreeSetup } =
    use(TimelineRowActivityCtx);
  const label = worktreeSetupLabel ? (
    <T>Setting up worktree…</T>
  ) : isCompacting ? (
    <CompactingLabel startedAt={compactionStartedAt} />
  ) : agents ? (
    <T>Working</T>
  ) : null;
  if (!label && !backgroundWorktreeSetup) return null;
  return (
    <TimelineRowExit exiting={worktreeSetupLabel === "exiting"}>
      <div className="pb-1.5">
        <div className="border-b border-border/60 pb-2 pt-1 select-none">
          <div
            className={cn(
              "flex min-w-0 gap-2 text-sm leading-relaxed text-muted-foreground",
              agents ? "min-h-6 items-center" : "h-6 items-baseline px-1",
            )}
          >
            {agents ? (
              <WorkDisclosure
                label={label}
                expanded={agents.expanded}
                agents={agents}
                onToggle={() => onToggleWorkGroup(agents.groupId, row.id)}
              />
            ) : label ? (
              <span
                ref={observeVisibleAnimation}
                className="relative shrink-0 overflow-hidden whitespace-nowrap"
              >
                {label}
                <ActivityShimmerOverlay>{label}</ActivityShimmerOverlay>
              </span>
            ) : null}
            {backgroundWorktreeSetup ? (
              <BackgroundWorktreeSetupChip snapshot={backgroundWorktreeSetup} />
            ) : null}
          </div>
        </div>
      </div>
    </TimelineRowExit>
  );
}

function BackgroundWorktreeSetupChip({ snapshot }: { snapshot: WorktreeSetupSnapshot }) {
  const gt = useGT();
  const ctx = use(TimelineRowCtx);
  const terminalId = snapshot.setupScript?.terminalId ?? null;
  const openTerminal = ctx.onOpenWorktreeSetupTerminal;
  const onOpenTerminal = openTerminal && terminalId ? () => openTerminal(terminalId) : null;
  const scriptName = snapshot.setupScript?.name ?? gt`Setup script`;
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="ghost-muted"
            size="micro"
            className="ml-auto min-w-0 shrink-0"
            aria-label={gt`Background setup is still running: ${{ scriptName }}. Show setup progress.`}
          />
        }
      >
        <Spinner className="size-3 shrink-0" />
        <span className="truncate">
          <T>Background setup</T>
        </span>
      </PopoverTrigger>
      <PopoverPopup side="bottom" align="end" width="lg" padding="compact">
        <WorktreeSetupCard
          snapshot={snapshot}
          embedded
          onCancel={null}
          onSkipWorktree={null}
          onOpenTerminal={onOpenTerminal}
          threadRef={ctx.threadRef}
        />
      </PopoverPopup>
    </Popover>
  );
}

function CompactingLabel({ startedAt }: { startedAt: string | null }) {
  const { activeThreadEnvironmentId } = use(TimelineRowCtx);
  const m = useMessages();
  const startedAtMs = startedAt === null ? Number.NaN : Date.parse(startedAt);
  return (
    <span className="inline-flex items-center gap-1.5">
      <ShrinkIcon aria-hidden="true" className="size-3" />
      {Number.isFinite(startedAtMs) ? (
        <span>
          <T>
            Compacting for{" "}
            <span
              ref={tickTextContent(
                (nowMs) =>
                  formatElapsedSeconds(
                    (toServerClock(activeThreadEnvironmentId, nowMs) - startedAtMs) / 1000,
                    m,
                  ),
                true,
              )}
              className="tabular-nums"
            />
          </T>
        </span>
      ) : (
        <T>Compacting…</T>
      )}
    </span>
  );
}

export function ThinkingTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "thinking" }> }) {
  const gt = useGT();
  const ctx = use(TimelineRowCtx);
  const {
    isCompacting,
    isPreparingWorktree,
    providerStartingLabel,
    providerStarting,
    liveAnswerPreview,
  } = use(TimelineRowActivityCtx);
  if (isPreparingWorktree || isCompacting) return <WorkLogRow label="" />;
  const label = providerStartingLabel ?? row.label ?? liveAnswerPreview ?? gt`Thinking`;
  const activity = (
    <LiveActivityRow
      label={label}
      dir={textDirection(label)}
      iconName={row.label === undefined ? "thinking" : "bot"}
      iconNode={
        providerStarting === null ? undefined : (
          <ProviderStartingIcon
            environmentId={ctx.activeThreadEnvironmentId}
            instanceId={providerStarting.instanceId}
            driver={providerStarting.driver}
          />
        )
      }
      active={row.active}
      shimmer={row.active}
    />
  );
  const { groupId } = row;
  if (groupId === undefined) return activity;
  return (
    <button
      type="button"
      className="group/live-work flex min-h-6 w-full max-w-full cursor-pointer items-center rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
      aria-expanded={row.expanded === true}
      onClick={() => ctx.onToggleWorkGroup(groupId, row.id)}
    >
      {activity}
    </button>
  );
}

function LiveActivityRow({
  label,
  dir,
  iconName,
  iconNode,
  toolIcon,
  failed = false,
  active = false,
  shimmer = false,
}: {
  label: ReactNode;
  /** The direction of a label the agent wrote. */
  dir?: TextDirection | undefined;
  iconName?: WorkEntryIconName;
  /** Replaces the named icon. */
  iconNode?: ReactNode;
  toolIcon?: ToolActivityIcon | undefined;
  failed?: boolean;
  active?: boolean;
  shimmer?: boolean;
}) {
  const animated = active && !failed;
  const showShimmer = animated && shimmer;
  return (
    <div
      ref={animated ? observeVisibleAnimation : undefined}
      className="relative min-h-6 w-fit max-w-full min-w-0 overflow-hidden rounded-md text-sm leading-relaxed"
    >
      <LiveActivityContent
        label={label}
        dir={dir}
        iconName={iconName}
        iconNode={iconNode}
        toolIcon={toolIcon}
        failed={failed}
        announceFailure={failed}
        active={animated && !shimmer}
      />
      {showShimmer ? (
        <ActivityShimmerOverlay>
          <LiveActivityContent
            label={label}
            dir={dir}
            iconName={iconName}
            iconNode={iconNode}
            toolIcon={toolIcon}
            highlighted
          />
        </ActivityShimmerOverlay>
      ) : null}
    </div>
  );
}

function LiveActivityContent({
  label,
  dir,
  iconName,
  iconNode,
  toolIcon,
  failed = false,
  announceFailure = false,
  active = false,
  highlighted = false,
}: {
  label: ReactNode;
  dir?: TextDirection | undefined;
  iconName: WorkEntryIconName | undefined;
  iconNode?: ReactNode;
  toolIcon?: ToolActivityIcon | undefined;
  failed?: boolean;
  announceFailure?: boolean;
  active?: boolean;
  highlighted?: boolean;
}) {
  const gt = useGT();
  const showTrailingFailureMark =
    failed && iconName !== undefined && !toolIconAcceptsTint(toolIcon, iconName);

  return (
    <WorkLogRow
      icon={
        iconName ? (
          <span
            className={cn(
              "flex size-4 items-center justify-center",
              failed
                ? failedToolIconClassName
                : highlighted
                  ? "text-foreground"
                  : "text-icon-muted",
            )}
            role={announceFailure ? "img" : undefined}
            aria-label={announceFailure ? gt`Tool call failed` : undefined}
          >
            {iconNode ? (
              <span className={cn("flex", !highlighted && mutedTimelineIconClassName)}>
                {iconNode}
              </span>
            ) : (
              <ToolActivityIconView
                icon={toolIcon}
                fallbackName={iconName}
                className="block size-4 shrink-0 stroke-2"
                muted={!highlighted}
              />
            )}
          </span>
        ) : null
      }
      label={
        <span
          className={cn(
            "block truncate",
            highlighted && "text-foreground",
            active && "live-tool-shine",
          )}
          dir={dir}
        >
          {label}
        </span>
      }
      trailing={
        showTrailingFailureMark ? (
          <XIcon aria-hidden className={cn("size-3 shrink-0", failedToolIconClassName)} />
        ) : null
      }
    />
  );
}

export function LiveWorkEntryTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "work-live" }>;
}) {
  const messages = useMessages();
  const gt = useGT();
  const ctx = use(TimelineRowCtx);
  const serverIcon = useMcpServerIcon(row.entry.toolSource?.key);
  const threadTarget = useThreadReadTarget(
    row.entry,
    ctx.activeThreadEnvironmentId,
    ctx.threadRef !== null,
  );
  const item = row.entry.projectedItem?.item;
  const liveLabel = liveWorkEntryLabel(
    row.entry,
    ctx.workspaceRoot,
    row.active,
    messages,
    ctx.windowsHost,
  );
  const label = approvalPathLabel(item, liveLabel, ctx.workspaceRoot) ?? liveLabel;
  const threadLabel = threadReadLabel(label, row.entry, threadTarget, messages);

  const pendingApproval =
    item?.type === "approval_request" ? ctx.pendingApprovals.get(item.requestId) : undefined;
  if (pendingApproval) return <TimelinePendingApprovalRow approval={pendingApproval} />;

  const { expandedEntries } = ctx.workGroupViewState;
  const failed = workEntryDisplayIndicatesToolFailure(row.entry);

  const thoughtLine = row.thought
    ? liveThoughtLine(row.thought.detail ?? "", sliceThoughtPreviewSource)
    : "";
  const thoughtShown = thoughtLine !== "" && !row.expanded;

  const thoughtIsStatus = thoughtShown && row.entry === row.thought;
  const thoughtPreview =
    !thoughtIsStatus && row.entry.itemType === "reasoning"
      ? sliceThoughtPreviewSource(row.entry.detail ?? label)
      : null;

  return (
    <button
      type="button"
      className={cn(
        "group/live-work flex w-full max-w-full cursor-pointer rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
        thoughtLine ? "flex-col items-start" : "min-h-6 items-center",
      )}
      aria-label={
        failed
          ? gt`${{ label: `${thoughtShown ? `${thoughtLine} ` : ""}${threadLabel?.text ?? label}` }}, tool call failed`
          : undefined
      }
      aria-expanded={row.expanded}
      onClick={() => {
        const onlyEntry = soleGroupEntry(visibleGroupEntries(row.groupedEntries));
        if (onlyEntry && row.expanded) expandedEntries.delete(onlyEntry.id);
        else if (onlyEntry) expandedEntries.add(onlyEntry.id);
        ctx.onToggleWorkGroup(row.groupId, row.id);
      }}
    >
      {thoughtLine ? (
        // Stays mounted while the group is open, so it slides against the group's entries.
        <div
          inert={row.expanded}
          aria-hidden={row.expanded}
          style={{
            transitionDuration: `${row.expanded ? WORK_GROUP_OPEN_MS : WORK_GROUP_CLOSE_MS}ms`,
          }}
          className={cn(
            "grid w-full transition-[grid-template-rows] ease-drawer motion-reduce:transition-none",
            row.expanded ? "grid-rows-[0fr]" : "grid-rows-[1fr]",
          )}
        >
          <div className="min-h-0 min-w-0 overflow-clip">
            <WorkLogRow
              icon={
                <span className="flex size-4 items-center justify-center text-icon-muted">
                  <ToolActivityIconView
                    icon={undefined}
                    fallbackName="thinking"
                    className="block size-4 shrink-0 stroke-2"
                    muted
                  />
                </span>
              }
              label={
                <span className="line-clamp-4 w-fit text-start" dir={textDirection(thoughtLine)}>
                  <ChatMarkdown
                    inline
                    text={escapeAsterisksOutsideMath(thoughtLine)}
                    cwd={ctx.markdownCwd}
                    parseRawHtml={false}
                    extraRemarkPlugins={thoughtPreviewPlugins(gt`Thought`, "text")}
                  />
                </span>
              }
              wrapLabel
            />
          </div>
        </div>
      ) : null}
      <LiveActivityRow
        label={
          thoughtIsStatus ? (
            row.active ? (
              gt`Thinking`
            ) : (
              gt`Thought`
            )
          ) : thoughtPreview !== null ? (
            <ChatMarkdown
              inline
              text={thoughtPreview}
              cwd={ctx.markdownCwd}
              parseRawHtml={false}
              extraRemarkPlugins={
                row.active
                  ? thoughtPreviewPlugins(gt`Thinking`)
                  : thoughtPreviewPlugins(gt`Thought`)
              }
            />
          ) : threadLabel ? (
            <ThreadReadLabel label={threadLabel} linked={false} />
          ) : (
            label
          )
        }
        dir={thoughtPreview === null ? undefined : thoughtPreviewDirection(thoughtPreview)}
        iconName={workEntryIconName(row.entry)}
        toolIcon={row.entry.toolIcon ?? row.entry.toolSource?.icon ?? serverIcon}
        failed={failed}
        active={row.active}
      />
    </button>
  );
}

export function WorkGroupToggleTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "work-toggle" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const serverIcon = useMcpServerIcon(row.toolSourceKey);
  return (
    <WorkGroupHeader
      label={row.summary}
      iconName={row.toolSurface ?? toolGroupSummaryIconName(row.summaryKind)}
      toolIcon={row.toolIcon ?? serverIcon}
      failed={row.hasFailure}
      expanded={row.expanded}
      createdAt={row.createdAt}
      timestampFormat={ctx.timestampFormat}
      onToggle={() => ctx.onToggleWorkGroup(row.groupId, row.id)}
    />
  );
}

function WorkGroupHeader(props: {
  label: string;
  iconName: WorkEntryIconName;
  toolIcon?: ToolActivityIcon | undefined;
  failed?: boolean | undefined;
  expanded: boolean;
  createdAt: string;
  timestampFormat: TimestampFormat;
  onToggle: () => void;
}) {
  const gt = useGT();
  return (
    <WorkLogButton
      aria-label={props.failed ? gt`${{ label: props.label }}, tool call failed` : props.label}
      aria-expanded={props.expanded}
      onClick={props.onToggle}
      icon={
        <ToolActivityIconView
          icon={props.toolIcon}
          fallbackName={props.iconName}
          className="size-4 shrink-0 stroke-2 text-icon-muted"
          muted
        />
      }
      label={<span className="block truncate">{props.label}</span>}
      trailing={
        <TimelineRowTimestamp createdAt={props.createdAt} timestampFormat={props.timestampFormat} />
      }
    />
  );
}
