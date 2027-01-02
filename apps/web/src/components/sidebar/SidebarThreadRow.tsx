import { useSharedThreadPullRequestBadge } from "~/state/pullRequests";
import {
  SidebarThreadHostPressureLine,
  SidebarThreadHostPressureIcon,
} from "./SidebarThreadHostPressure";
import {
  COMPACT_THREAD_ROW_LAYOUT,
  resolveSidebarRowLines,
  SIDEBAR_RESTING_ROW_CLASS_NAME,
  SIDEBAR_ROW_ACTION_CLASS_NAME,
  sidebarRowItemFlexClassName,
  type SidebarRowItemId,
  type SidebarRowLayout,
  type SidebarRowToken,
} from "./sidebarRowLayout";
import { SidebarRowContent, SidebarRowLine } from "./SidebarRowContent";
import { SIDEBAR_SORTABLE_DRAG_DISABLED } from "./SidebarListMarkers";
import { asLaunchingThread } from "@supaterm/client-runtime/state/thread-inbox";
import { ThreadHoverCard, ThreadHoverCardTrigger } from "../ThreadHoverCard";
import { discardComposerDraft } from "../../lib/discardComposerDraft";
import { contextMenuSourceOf } from "../../contextMenuSource";
import { resolveThreadCurrentPullRequestLink } from "@supaterm/client-runtime/thread-pull-requests";
import { formatModelSlugName, getProviderOptionDescriptors } from "@supaterm/shared/model";
import { formatModelSelectionEffort } from "@supaterm/client-runtime/state/thread-execution";
import {
  getSpeedToggle,
  SPEED_TOGGLE_LABELS,
} from "@supaterm/client-runtime/provider-speed-toggle";
import { threadRowStandsOut } from "@supaterm/client-runtime/state/thread-row-status";
import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  canSnooze,
  hasQueuedTurnStart,
  QUEUED_TURN_START_GRACE_MS,
} from "@supaterm/client-runtime/state/thread-snooze";
import {
  resolveDoneThreadTimestamp,
  resolveThreadActivityTimestamp,
} from "@supaterm/client-runtime/state/thread-sort";
import {
  resolveThreadPreviousProviders,
  threadRuntimeBlocksDone,
} from "@supaterm/client-runtime/state/models";
import { scopeThreadRef, scopedThreadKey } from "@supaterm/client-runtime/environment";
import { toServerClock } from "@supaterm/client-runtime/clock";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import type { EnvironmentMachineKind, ScopedThreadRef } from "@supaterm/contracts/environment";
import type { ContextMenuSource } from "@supaterm/contracts/ipc";
import {
  AlarmClockIcon,
  ArrowRightLeftIcon,
  BrainIcon,
  CheckIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  ClockSnoozeIcon,
  BotIcon,
  GitBranchIcon,
  PinIcon,
  PinOffIcon,
  SquarePenIcon,
  TerminalIcon,
  TimerIcon,
  ShipWheelIcon,
  UndoIcon,
  XIcon,
  ZapIcon,
} from "@supaterm/icons";
import {
  memo,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useRightPanelStore } from "../../rightPanelStore";
import { useOpenPrLink } from "../../lib/openPullRequestLink";
import { useThreadSelectionStore } from "../../threadSelectionStore";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useSidebarThreadShell, useQuietThreadShell } from "../../state/entities";
import { useNowSecond } from "../../hooks/useNowSecond";
import type { MessageResolver } from "../../i18n/messages";
import { useDeadlinePassed } from "../../hooks/useDeadline";
import { vcsBranchRevalidation, vcsEnvironment } from "../../state/vcs";
import { useEnvironmentQueryData } from "../../state/query";
import {
  captainRequestThreadsAtom,
  environmentThreadShells,
  threadEnvironment,
} from "../../state/threads";
import {
  captainCounts,
  captainCountsText,
  captainRowLine,
  captainRowStatus,
  captainWork,
  type CaptainWorker,
  withCaptainRequests,
} from "@supaterm/client-runtime/state/captain";
import * as Atom from "effect/reactivity/Atom";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentScopeDenied,
} from "../../state/session";
import type { SidebarThreadSummary } from "../../types";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@supaterm/client-runtime/state/shell";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import {
  animateSidebarLayoutChanges,
  formatWorkingDurationLabel,
  resolveSidebarRowAccessibility,
  type SidebarDropVerb,
  type SidebarSection,
  type SidebarSweepAction,
  resolveSidebarV2DurationStartedAt,
  resolveThreadTotalWorkMs,
  shouldShowSidebarV2Duration,
  useRetainedValue,
  withoutRemovedCheckout,
  useSidebarRowSubscriptionLease,
  setFileDragActive,
} from "../Sidebar.logic";
import { resolveLocalCheckoutBranchMismatch } from "../BranchToolbar.logic";
import {
  ThreadLinkedIssueBadgeControl,
  ThreadPullRequestBadgeControl,
  ThreadPullRequestsMiniList,
  ThreadWorktreeIndicator,
  prStatusIndicator,
  terminalStatusFromRunningIds,
  ThreadTerminalStatusButton,
  type TerminalStatusIndicator,
  useLinkedThreadPullRequest,
} from "../ThreadStatusIndicators";
import { IssueGlyph } from "../issue/issuePresentation";
import { snoozeWakeLabel, type SnoozePreset } from "../Sidebar.snooze";
import { ProjectFavicon, type ProjectFaviconProject } from "../ProjectFavicon";
import { makeWorkspaceFileDropHandlers } from "../chat/workspaceFileDrop";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { getTriggerDisplayModelName } from "../chat/providerIconUtils";
import { shouldShowInstanceBadge, type ProviderInstanceEntry } from "../../providerInstances";
import { useThreadRunningTerminalIds } from "../../state/terminalSessions";
import { InlineButton } from "../ui/button";
import {
  resolveSidebarThreadStatus,
  resolveThreadStatusPresentation,
  SidebarRelativeTime,
  ThreadStatusGlyph,
  type ShownThreadStatus,
  ThreadTopStatusLabel,
  WorkingDuration,
} from "./ThreadTopStatus";
import { SidebarDoneButton } from "./SidebarDoneButton";
import { SidebarPinButton } from "./SidebarPinButton";
import { SidebarParkedActions } from "./SidebarParkedActionButton";
import { SidebarSnoozeButton } from "./SidebarSnoozeButton";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { MiddleTruncate } from "../ui/middle-truncate";
import { ActivityShimmerOverlay } from "../chat/TimelineRowParts";
import { EASE_DRAWER, prefersReducedMotion } from "~/lib/motion";
import { observeVisibleAnimation } from "~/lib/visibleAnimation";
import { useThreadHasUnsentDraft } from "../../composerDraftStore";
import { isImeComposing } from "~/lib/imeComposition";
import { useThreadIntentPrefetch } from "./useThreadIntentPrefetch";
import { msg, T, useGT, useMessages, Var, plural, part, n } from "gt-react";

// The fields thread rows show. Provider status pushes refresh `checkedAt`,
// status and auth on every provider; leaving those out keeps each
// environment's map, and every memoized row, stable across them.
export type SidebarProviderEntry = Pick<
  ProviderInstanceEntry,
  | "instanceId"
  | "driverKind"
  | "enabled"
  | "displayName"
  | "initials"
  | "accentColor"
  | "acpRegistryAgentId"
  | "acpRegistryIconUrl"
  | "models"
>;

function PendingSyncLabel() {
  return (
    <SharedTooltipTrigger
      render={<span />}
      label={
        <>
          <T>Waiting to sync with its environment</T>
        </>
      }
    >
      <T>Pending</T>
    </SharedTooltipTrigger>
  );
}

export function SnoozeWakeLabel(props: { snoozedUntil: string }) {
  const nowMinute = useNowMinute();
  const m = useMessages();
  return snoozeWakeLabel(props.snoozedUntil, { now: `${nowMinute}:00.000Z` }, m);
}

// An overlay rather than an inline slot so the hint never displaces the status label or shifts
// layout; pointer-events-none so it never swallows clicks on the buttons it overlaps.
export function JumpHintBadge(props: { label: string }) {
  return (
    <span
      aria-hidden
      data-jump-hint
      className="pointer-events-none absolute right-1.5 top-1/2 z-10 inline-flex h-5 -translate-y-1/2 items-center rounded-full border border-border/80 bg-background/95 px-1.5 font-mono text-3xs font-medium tracking-tight text-foreground shadow-sm"
    >
      {props.label}
    </span>
  );
}

function SidebarThreadWorkTime(props: { thread: SidebarThreadSummary }) {
  const messages = useMessages();
  const nowMs = useNowSecond();
  const totalMs = resolveThreadTotalWorkMs(
    props.thread,
    toServerClock(props.thread.environmentId, nowMs),
  );
  if (totalMs === null || totalMs < 1000) return null;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <TimerIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
      <div className="min-w-0 truncate text-foreground/75">
        <T>
          Total working time:{" "}
          <span className="tabular-nums">
            <Var>{formatWorkingDurationLabel(totalMs, messages)}</Var>
          </span>
        </T>
      </div>
    </div>
  );
}

function terminalProcessLabel(count: number, resolve: MessageResolver): string {
  return resolve(
    msg`${plural(
      { count },
      {
        one: part`${{ count }} terminal process running`,
        other: part`${{ count }} terminal processes running`,
      },
    )}`,
  );
}

export function SidebarThreadProviderIcon(props: {
  thread: SidebarThreadSummary;
  providerEntryByInstanceId: ReadonlyMap<string, SidebarProviderEntry>;
}) {
  const gt = useGT();
  const currentEntry =
    props.providerEntryByInstanceId.get(
      props.thread.runtime?.providerInstanceId ?? props.thread.modelSelection.instanceId,
    ) ?? null;
  if (currentEntry === null) return null;
  const previous = resolveThreadPreviousProviders(props.thread);
  const icon = (
    <ProviderInstanceIcon
      driverKind={currentEntry.driverKind}
      displayName={currentEntry.displayName}
      accentColor={currentEntry.accentColor}
      acpRegistryAgentId={currentEntry.acpRegistryAgentId}
      acpRegistryIconUrl={currentEntry.acpRegistryIconUrl}
      showBadge={shouldShowInstanceBadge(currentEntry, props.providerEntryByInstanceId.values())}
      badgeText={currentEntry.initials}
      handoffCount={previous.length}
      size="compact"
      iconClassName="opacity-60"
    />
  );
  if (previous.length === 0) return icon;
  const providers = providerDisplayNames(previous, props.providerEntryByInstanceId);
  const label = gt`Handed off from ${{ providers }}`;
  return (
    <SharedTooltipTrigger
      render={<span role="img" aria-label={label} className="inline-flex shrink-0 items-center" />}
      label={label}
    >
      {icon}
    </SharedTooltipTrigger>
  );
}

function providerDisplayNames(
  instanceIds: ReadonlyArray<string>,
  providerEntryByInstanceId: ReadonlyMap<string, SidebarProviderEntry>,
) {
  return instanceIds
    .map((instanceId) => providerEntryByInstanceId.get(instanceId)?.displayName ?? instanceId)
    .join(", ");
}

function SidebarThreadTooltip({
  thread,
  shownStatus,
  captainText,
  workingSince,
  project,
  projectIconFallbacks,
  projectDisplayName,
  environmentLabel,
  environmentMachine,
  providerEntry,
  providerEntryByInstanceId,
  showInstanceBadge,
  modelInstanceId,
  modelLabel,
  branchMismatch,
  terminalStatus,
  terminalProcessCount,
}: {
  thread: SidebarThreadSummary;
  shownStatus: ShownThreadStatus | null;
  /** What a captain says, and how its threads are doing. */
  captainText: ReadonlyArray<string>;
  workingSince: string | null;
  project: ProjectFaviconProject | null;
  projectIconFallbacks: ReadonlyArray<ProjectFaviconProject>;
  projectDisplayName: string | null;
  environmentLabel: string | null;
  environmentMachine: EnvironmentMachineKind;
  providerEntry: SidebarProviderEntry | null;
  providerEntryByInstanceId: ReadonlyMap<string, SidebarProviderEntry>;
  showInstanceBadge: boolean;
  modelInstanceId: string;
  modelLabel: string;
  branchMismatch: {
    threadBranch: string;
    currentBranch: string;
  } | null;
  terminalStatus: TerminalStatusIndicator | null;
  terminalProcessCount: number;
}) {
  const gt = useGT();
  const messages = useMessages();
  const driverKind = providerEntry?.driverKind ?? null;
  const models = providerEntry?.models ?? [];
  const effortLabel = formatModelSelectionEffort(thread.modelSelection, models);
  const selectedModel = models.find((model) => model.slug === thread.modelSelection.model);
  const descriptors = selectedModel?.capabilities
    ? getProviderOptionDescriptors({
        caps: selectedModel.capabilities,
        selections: thread.modelSelection.options,
      })
    : [];
  const speedToggle = getSpeedToggle(descriptors);
  const runningSubagents = thread.runningSubagentCount ?? 0;
  const previousProviders = providerDisplayNames(
    resolveThreadPreviousProviders(thread),
    providerEntryByInstanceId,
  );
  return (
    <ThreadHoverCard
      title={thread.title}
      footer={
        thread.pullRequests.some((link) => link.source !== "stack-dismissed") ? (
          <div className="border-t border-border/60 pt-2 pl-0.5 text-xs text-muted-foreground">
            <ThreadPullRequestsMiniList
              environmentId={thread.environmentId}
              projectId={thread.projectId}
              pullRequests={thread.pullRequests}
            />
          </div>
        ) : null
      }
    >
      {shownStatus ? (
        <div className="flex">
          <ThreadTopStatusLabel
            topStatus={shownStatus}
            thread={thread}
            workingSince={workingSince}
          />
        </div>
      ) : null}
      {captainText.map((text) => (
        <div key={text} className="text-foreground/75 wrap-anywhere" dir={textDirection(text)}>
          {text}
        </div>
      ))}
      {projectDisplayName ? (
        <div className="flex min-w-0 items-start gap-2">
          {project ? (
            <ProjectFavicon
              project={project}
              fallbackProjects={projectIconFallbacks}
              className="mt-0.5 size-3 shrink-0"
            />
          ) : null}
          <div
            dir={textDirection(projectDisplayName)}
            className="min-w-0 text-foreground/75 wrap-anywhere"
          >
            {projectDisplayName}
          </div>
        </div>
      ) : null}
      {environmentLabel ? (
        <div className="flex min-w-0 items-start gap-2">
          <EnvironmentMachineIcon
            kind={environmentMachine}
            className="mt-0.5 size-3 shrink-0 text-muted-foreground"
          />
          <div
            className="min-w-0 text-foreground/75 wrap-anywhere"
            dir={textDirection(environmentLabel)}
          >
            {environmentLabel}
          </div>
        </div>
      ) : null}
      {thread.branch ? (
        <div className="flex min-w-0 items-center gap-2">
          <GitBranchIcon className="size-3 shrink-0 text-muted-foreground" />
          <MiddleTruncate dir="ltr" value={thread.branch} className="flex" />
        </div>
      ) : null}
      <SidebarThreadHostPressureLine environmentId={thread.environmentId} threadId={thread.id} />
      {branchMismatch ? (
        <div className="flex min-w-0 items-start gap-2 text-warning">
          <CircleAlertIcon aria-hidden className="mt-0.5 size-3 shrink-0" />
          <div className="min-w-0 flex-1 wrap-break-word">
            <T>You're currently checked out on another branch.</T>
          </div>
        </div>
      ) : null}
      {driverKind ? (
        <div className="flex min-w-0 items-center gap-2">
          <ProviderInstanceIcon
            driverKind={driverKind}
            displayName={
              providerEntry?.displayName ?? thread.runtime?.providerName ?? modelInstanceId
            }
            accentColor={providerEntry?.accentColor}
            acpRegistryAgentId={providerEntry?.acpRegistryAgentId}
            acpRegistryIconUrl={providerEntry?.acpRegistryIconUrl}
            showBadge={showInstanceBadge && providerEntry?.accentColor !== undefined}
            badgeContent="none"
            badgeClassName="h-2 min-w-2 px-0"
            iconClassName="size-3 shrink-0 opacity-60"
          />
          <div className="min-w-0 text-foreground/75 wrap-anywhere">
            {showInstanceBadge && providerEntry
              ? `${modelLabel} · ${providerEntry.displayName}`
              : modelLabel}
          </div>
        </div>
      ) : null}
      {effortLabel ? (
        <div className="flex min-w-0 items-center gap-2">
          <BrainIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
          <div className="min-w-0 truncate text-foreground/75">
            <T>
              Thinking: <Var>{effortLabel}</Var>
            </T>
          </div>
        </div>
      ) : null}
      {speedToggle ? (
        <div className="flex min-w-0 items-center gap-2">
          <ZapIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
          <div className="min-w-0 truncate text-foreground/75">
            {messages(SPEED_TOGGLE_LABELS[speedToggle.level])}
          </div>
        </div>
      ) : null}
      <SidebarThreadWorkTime thread={thread} />
      {previousProviders ? (
        <div className="flex min-w-0 items-center gap-2">
          <ArrowRightLeftIcon className="size-3 shrink-0 text-muted-foreground" />
          <div className="min-w-0 truncate text-foreground/75">
            <T>
              Handed off from <Var>{previousProviders}</Var>
            </T>
          </div>
        </div>
      ) : null}
      {runningSubagents > 0 ? (
        <div className="flex min-w-0 items-center gap-2">
          <BotIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
          <div className="min-w-0 truncate text-foreground/75">
            {gt`${plural({ count: runningSubagents }, { one: part`${n} subagent running`, other: part`${n} subagents running` })}`}
          </div>
        </div>
      ) : null}
      {thread.issues && thread.issues.length > 0 ? (
        <div className="flex min-w-0 items-center gap-2">
          <IssueGlyph.issue aria-hidden className="size-3 shrink-0 text-muted-foreground" />
          <div className="min-w-0 truncate text-foreground/75">
            {thread.issues.map((issue) => issue.displayKey).join(", ")}
          </div>
        </div>
      ) : null}
      {terminalStatus ? (
        <div className="flex min-w-0 items-center gap-2">
          <TerminalIcon aria-hidden className={cn("size-3 shrink-0", terminalStatus.colorClass)} />
          <div className="min-w-0 truncate text-foreground/75">
            {terminalProcessLabel(terminalProcessCount, messages)}
          </div>
        </div>
      ) : null}
      {thread.runtime?.lastError ? (
        <div
          className={cn(
            "flex min-w-0 items-center gap-2",
            thread.runtime.lastErrorClass === "usage_limit" ? "text-warning" : "text-error",
          )}
        >
          <CircleAlertIcon className="size-3 shrink-0" />
          <div className="min-w-0 truncate">
            {thread.runtime.lastErrorClass === "usage_limit"
              ? gt`Usage limit reached`
              : gt`Error occurred`}
          </div>
        </div>
      ) : null}
    </ThreadHoverCard>
  );
}

type SortableThreadRowBag = Pick<
  ReturnType<typeof useSortable>,
  "listeners" | "setNodeRef" | "transform" | "transition" | "isDragging"
>;

/**
 * The offset of the thread group heading being dragged, set on each of its member rows. The
 * heading writes it in the commit that moves it, so the group moves in one frame. On the list,
 * each move would restyle every row.
 */
export const SIDEBAR_GROUP_DRAG_OFFSET = "--sidebar-group-drag-y";
// useSortable memoizes on its `disabled` object, so a fresh one per render
// re-renders every row and marker on each sidebar update.
export const SIDEBAR_SORTABLE_DRAG_ENABLED = { draggable: false } as const;

// Takes the row's props rather than a render function: a closure from the
// sidebar body is new on every sidebar render, which rebuilt the bag and
// re-rendered every memoized row with it.
export function SortableThreadRow(
  props: Omit<SidebarThreadRowProps, "sortable"> & {
    sortableId: string;
    sortableDisabled: boolean;
    contextDrag: boolean;
  },
) {
  const { sortableId, sortableDisabled, contextDrag, ...rowProps } = props;
  const canOperateThread = useEnvironmentScope(
    rowProps.thread.environmentId,
    AuthOrchestrationOperateScope,
  );
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: sortableId,
    disabled:
      sortableDisabled || !canOperateThread
        ? SIDEBAR_SORTABLE_DRAG_DISABLED
        : SIDEBAR_SORTABLE_DRAG_ENABLED,
    animateLayoutChanges: animateSidebarLayoutChanges,
  });
  // dnd-kit memoizes each field but not the bag, so the memoized row would
  // rerender on every shell update without this.
  const bag = {
    listeners,
    setNodeRef,
    // A drag gives every row a zero offset when it finds its first target. Null keeps the rows
    // that stay in place from rendering again.
    transform: contextDrag || (transform?.y === 0 && transform.scaleY === 1) ? null : transform,
    transition: contextDrag && isDragging ? "transform 150ms ease-out" : transition,
    isDragging: isDragging && !contextDrag,
  };
  const liveThread = useSidebarThreadShell(
    scopeThreadRef(rowProps.thread.environmentId, rowProps.thread.id),
  );
  // A runtime on the arranged copy but not the run-less live shell is the list's launch overlay.
  const thread =
    liveThread === null
      ? rowProps.thread
      : rowProps.thread.runtime !== null
        ? asLaunchingThread(liveThread)
        : liveThread;
  return <SidebarThreadRow {...rowProps} thread={thread} sortable={bag} />;
}

// The pen identifies unsent work on both draft sessions and existing threads.
export const draftPenClassName = "size-3 shrink-0 text-warning-foreground";

export function SidebarDraftDiscardButton(props: {
  onClick: (event: ReactMouseEvent) => void;
  children: ReactNode;
}) {
  const gt = useGT();
  return (
    <span className="group/draft-action relative inline-flex size-4 shrink-0 items-center justify-center">
      <span className="inline-flex items-center justify-center group-any-hover/sidebar-row:invisible group-has-[:focus-visible]/draft-action:invisible">
        {props.children}
      </span>
      <SharedTooltipTrigger
        render={
          <button
            type="button"
            aria-label={gt`Discard draft`}
            onClick={props.onClick}
            onPointerDown={(event) => event.stopPropagation()}
            className="pointer-events-none absolute inset-0 inline-flex cursor-pointer items-center justify-center rounded-sm text-muted-foreground opacity-0 hover:text-foreground focus-visible:pointer-events-auto focus-visible:opacity-100 group-any-hover/sidebar-row:pointer-events-auto group-any-hover/sidebar-row:opacity-100"
          />
        }
        label={
          <>
            <T>Discard draft</T>
          </>
        }
      >
        <XIcon aria-hidden className="size-3" />
      </SharedTooltipTrigger>
    </span>
  );
}

const dropVerbBadge: Record<SidebarDropVerb, ReactNode> = {
  pin: (
    <>
      <PinIcon aria-hidden className="size-3" />
      <T>Pin</T>
    </>
  ),
  unpin: (
    <>
      <PinOffIcon aria-hidden className="size-3" />
      <T>Unpin</T>
    </>
  ),
  "mark-done": (
    <>
      <CircleCheckIcon aria-hidden className="size-3" />
      <T>Mark as Done</T>
    </>
  ),
  reopen: (
    <>
      <UndoIcon aria-hidden className="size-3" />
      <T>Reopen</T>
    </>
  ),
  wake: (
    <>
      <AlarmClockIcon aria-hidden className="size-3" />
      <T>Wake</T>
    </>
  ),
};

type SidebarThreadRowProps = {
  /** What each line shows. Done and snoozed threads always take one line. */
  layout: SidebarRowLayout;
  /** The row lists under a thread group heading. */
  inThreadGroup?: boolean | undefined;
  /** Grouped rows: the last row ends the group's connector line. */
  lastInGroup?: boolean | undefined;
  /** The heading of this row's group is being dragged, and the row moves with it. */
  followsGroupDrag?: boolean | undefined;
  /** While this row is dragged: whether the drop puts it in a group. Null when it is not dragged. */
  dragInGroup?: boolean | null | undefined;
  /** Grouped rows: the open thread is in this group. */
  activeGroup?: boolean | undefined;
  preview?: boolean;
  thread: SidebarThreadSummary;
  navigationParent?: string | undefined;
  /** Read by the list motion, which fades a row that moves into or out of Working. */
  section?: SidebarSection | undefined;
  // Done rows reopen, snoozed rows wake, and active rows become done.
  variantAction: SidebarSweepAction;
  // False on environments whose server predates thread.mark-done/reopen:
  // the lifecycle affordances hide entirely rather than fail on click.
  markDoneSupported: boolean;
  snoozeSupported: boolean;
  // Hide unsupported actions on environments with older servers.
  pinningSupported: boolean;
  isPinned: boolean;
  sortable?: SortableThreadRowBag | undefined;
  dropVerb: SidebarDropVerb | null;
  sweepAction: SidebarSweepAction | null;
  snoozedUntil: string | null;
  wokeAt: string | null;
  isActive: boolean;
  // Set on the active row only; scrolls it into view when a reveal is owed.
  revealRef?: ((row: HTMLElement, threadKey: string) => (() => void) | undefined) | undefined;
  /** Open in a chat pane that is not focused. */
  inOtherPane: boolean;
  // The pin and mark-done shortcuts act on the active thread, so only its row receives them.
  pinShortcut: string | null;
  doneShortcut: string | null;
  isRouteThread: boolean;
  // Read at click time; a prop would re-render every row on entering or leaving a thread route.
  readOpensPullRequestsInRightPanel: () => boolean;
  jumpLabel: string | null;
  currentEnvironmentId: string | null;
  isRemoteHost: boolean;
  environmentLabel: string | null;
  environmentMachine: EnvironmentMachineKind;
  scratchMachineLabel: string | null;
  project: EnvironmentProject | null;
  /** Projects whose icons the row tries, in order, when its own checkout has none. */
  projectIconFallbacks?: ReadonlyArray<EnvironmentProject> | undefined;
  /** Off under a project group, whose header already shows the icon. */
  showProjectIcon: boolean;
  projectDisplayName: string | null;
  providerEntryByInstanceId: ReadonlyMap<string, SidebarProviderEntry>;
  onThreadClick: (event: ReactMouseEvent, threadRef: ScopedThreadRef) => void;
  onThreadActivate: (threadRef: ScopedThreadRef) => void;
  onStartRename: (threadRef: ScopedThreadRef, title: string) => void;
  onRenameTitleChange: (title: string) => void;
  onCommitRename: (threadRef: ScopedThreadRef, title: string) => void;
  onCancelRename: () => void;
  isRenaming: boolean;
  renamingTitle: string;
  onContextMenu: (
    threadRef: ScopedThreadRef,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
  onMarkDone: (threadRef: ScopedThreadRef, opts?: { readonly stopRunning?: boolean }) => void;
  onActionSweepStart: (
    threadRef: ScopedThreadRef,
    action: SidebarSweepAction,
    event: PointerEvent,
  ) => void;
  onReopen: (threadRef: ScopedThreadRef) => void;
  onSnooze: (threadRef: ScopedThreadRef, preset: Pick<SnoozePreset, "snoozedUntil">) => void;
  onUnsnooze: (threadRef: ScopedThreadRef) => void;
  onPin: (threadRef: ScopedThreadRef) => void;
  onUnpin: (threadRef: ScopedThreadRef) => void;
  onAcknowledgeWoke: (threadRef: ScopedThreadRef, visitedAt: string) => void;
  onFileDropThreads?: ((threadRef: ScopedThreadRef, files: File[]) => void) | undefined;
};

// Mounted only while renaming, so each rename starts uncommitted.
function ThreadRenameInput(props: {
  title: string;
  onTitleChange: (title: string) => void;
  onCommit: () => void;
  onCancel: () => void;
}) {
  const gt = useGT();
  // Enter and Escape blur the input before or as it unmounts; that blur must not commit again.
  const settledRef = useRef(false);
  // The narrow sidebar's sheet takes focus when a focused input is removed, so move it to the row
  // first. The row's details card stays off until the rename closes; there it would cover the next
  // row. In the wide sidebar, sidebarTree restores focus.
  const settle = (input: HTMLInputElement) => {
    settledRef.current = true;
    input
      .closest<HTMLElement>('[data-mobile="true"] [data-sidebar-row]')
      ?.focus({ preventScroll: true });
  };
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (isImeComposing(event)) return;
    if (event.key === "Enter") {
      event.preventDefault();
      settle(event.currentTarget);
      props.onCommit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      settle(event.currentTarget);
      props.onCancel();
    }
  };
  return (
    <input
      autoFocus
      value={props.title}
      dir="auto"
      aria-label={gt`Thread title`}
      onChange={(event) => props.onTitleChange(event.target.value)}
      onFocus={(event) => event.currentTarget.select()}
      onKeyDown={handleKeyDown}
      onBlur={() => {
        if (!settledRef.current) props.onCommit();
      }}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      className="min-w-0 flex-1 rounded-sm bg-card px-1 text-sm font-medium text-card-foreground outline-none ring-1 ring-inset ring-input focus:ring-foreground"
    />
  );
}

const NO_REQUEST_THREADS_ATOM = Atom.make<ReadonlyArray<EnvironmentThreadShell>>([]);
const NO_CAPTAIN_WORKERS_ATOM = Atom.make<ReadonlyArray<CaptainWorker>>([]);
const NO_INTENT_PREFETCH = {
  onPointerEnter: undefined,
  onPointerLeave: undefined,
  onPointerDown: undefined,
} as const;

const rowToken = (id: SidebarRowItemId): SidebarRowToken => ({ id, form: null, key: id });

/**
 * A captain's card names it and says how its threads are doing, whatever rows show. What the
 * captain says takes the project name's place.
 */
const CAPTAIN_CARD_LAYOUT: SidebarRowLayout = {
  top: [rowToken("projectIcon"), rowToken("title"), rowToken("time")],
  middle: [],
  bottom: [
    rowToken("projectName"),
    rowToken("spacer"),
    rowToken("subagents"),
    rowToken("pullRequest"),
  ],
  hidden: [],
  keepLines: ["bottom"],
};

export const SidebarThreadRow = memo(function SidebarThreadRow(props: SidebarThreadRowProps) {
  const messages = useMessages();
  const gt = useGT();
  const {
    isRenaming,
    onCancelRename,
    onCommitRename,
    onContextMenu,
    onFileDropThreads,
    onRenameTitleChange,
    onMarkDone,
    onActionSweepStart,
    onStartRename,
    onThreadActivate,
    onThreadClick,
    onReopen,
    onSnooze,
    onUnsnooze,
    onPin,
    onUnpin,
    onAcknowledgeWoke,
    readOpensPullRequestsInRightPanel,
    renamingTitle,
    thread,
    variantAction,
  } = props;
  const isParked = variantAction !== "mark-done";
  const isCaptain = !!thread.captain;
  const isCaptainCard = isCaptain && !isParked;
  const layout = isCaptainCard ? CAPTAIN_CARD_LAYOUT : props.layout;
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const threadKey = scopedThreadKey(threadRef);
  const liveThread = useQuietThreadShell(threadRef);
  const isPendingCreation = !props.preview && liveThread === null;
  const markDoneSupported = props.markDoneSupported && !isPendingCreation;
  const snoozeSupported = props.snoozeSupported && !isPendingCreation;
  const canOperateThread = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const canTriageThread = !useEnvironmentScopeDenied(
    thread.environmentId,
    AuthOrchestrationOperateScope,
  );
  const pendingSync = useAtomValue(
    threadEnvironment.pendingSyncAtom(thread.environmentId),
    (threads) => threads.has(thread.id),
  );
  const { leaseLiveStatus: visibleLease, rowRef: leaseRowRef } = useSidebarRowSubscriptionLease(
    props.isActive,
  );
  const leaseLiveStatus = visibleLease && !props.preview;
  const hides = (id: SidebarRowToken["id"]) => layout.hidden.some((token) => token.id === id);
  const showsPullRequest = !isParked && !hides("pullRequest");
  const showsTime = isParked || !hides("time");
  const { revealRef } = props;
  const rowRef = (row: HTMLElement | null) => {
    const stopReveal = row === null ? undefined : revealRef?.(row, threadKey);
    const releaseLease = leaseRowRef(row);
    if (!stopReveal) return releaseLease;
    return () => {
      stopReveal();
      releaseLease?.();
    };
  };
  const isRegeneratingTitle = thread.titleRegeneration != null;
  const lastVisitedAt = thread.lastVisitedAt ?? undefined;
  const isSelected = useThreadSelectionStore((state) => state.selectedThreadKeys.has(threadKey));
  const openPrLink = useOpenPrLink();
  const runningTerminalIds = useThreadRunningTerminalIds({
    environmentId: thread.environmentId,
    threadId: thread.id,
  });
  const terminalStatus = terminalStatusFromRunningIds(runningTerminalIds, messages);
  const terminalProcessCount = runningTerminalIds.length;
  const hasUnsentDraft = useThreadHasUnsentDraft(props.isRouteThread ? null : threadRef);
  const handleDiscardDraftClick = (event: ReactMouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    discardComposerDraft(threadRef);
  };

  const gitCwd = thread.worktreePath ?? props.project?.workspaceRoot ?? null;
  const linkedPullRequestStatus = useLinkedThreadPullRequest(
    thread.environmentId,
    thread.pullRequests,
    thread.branchPullRequest,
    leaseLiveStatus && showsPullRequest,
    thread.projectId,
  );
  const branchTarget =
    leaseLiveStatus && (thread.branch != null || thread.worktreePath !== null) && gitCwd !== null
      ? { environmentId: thread.environmentId, cwd: gitCwd }
      : null;
  const gitStatus = useEnvironmentQueryData(
    branchTarget === null
      ? null
      : vcsEnvironment.branch({
          environmentId: branchTarget.environmentId,
          input: { cwd: branchTarget.cwd },
        }),
  );
  useAtomMount(vcsBranchRevalidation(branchTarget));
  const visibleGitStatus = useRetainedValue(
    JSON.stringify([thread.environmentId, gitCwd]),
    gitStatus,
  );
  const checkoutThread = withoutRemovedCheckout(thread, visibleGitStatus, props.project);
  const pr = linkedPullRequestStatus?.pr ?? null;
  const currentLinkedPr = resolveThreadCurrentPullRequestLink(thread.pullRequests);

  const captainNeeds = useAtomValue(
    isCaptain ? captainRequestThreadsAtom(threadRef) : NO_REQUEST_THREADS_ATOM,
  );
  const captainWorkers = useAtomValue(
    isCaptain ? environmentThreadShells.captainWorkersAtom(threadRef) : NO_CAPTAIN_WORKERS_ATOM,
  );
  const resolvedStatus = resolveSidebarThreadStatus(
    withCaptainRequests(thread, captainNeeds),
    lastVisitedAt,
    props.wokeAt,
    gt,
    variantAction === "unsnooze" ? "snoozed" : variantAction === "reopen" ? "done" : undefined,
  );
  const { isWoke, isUnread } = resolvedStatus;
  const { status, workingSince } = isCaptainCard
    ? captainRowStatus(resolvedStatus.status, thread, captainWork(captainWorkers, captainNeeds))
    : { status: resolvedStatus.status, workingSince: null };
  const topStatus =
    status === resolvedStatus.status
      ? resolvedStatus.topStatus
      : resolveThreadStatusPresentation(gt, { kind: "working", preparing: false, goal: false });
  const captainLine = isCaptainCard ? captainRowLine(thread, captainNeeds, messages) : null;
  const captainThreads = isCaptain ? captainCounts(thread, captainNeeds) : null;
  const captainCountsLabel = captainThreads ? captainCountsText(captainThreads, messages) : null;
  // The row, its hover card and its label for screen readers all say this.
  const shownStatus: ShownThreadStatus | null = pendingSync
    ? { kind: "pending", label: gt`Pending`, className: undefined }
    : topStatus;
  const showDuration = shownStatus !== null && shouldShowSidebarV2Duration(shownStatus.kind);
  const parkedActionSupported = variantAction === "unsnooze" ? snoozeSupported : markDoneSupported;
  const standsOut =
    isCaptainCard || (!isParked && threadRowStandsOut({ status, isUnread, isWoke }));
  // Otherwise the title and icon recede until the row is hovered.
  const emphasized = standsOut || props.isActive || props.inOtherPane || isSelected;

  const branchMismatch = resolveLocalCheckoutBranchMismatch({
    effectiveEnvMode: thread.worktreePath === null ? "local" : "worktree",
    activeWorktreePath: thread.worktreePath,
    activeThreadBranch: thread.branch,
    currentGitBranch: visibleGitStatus?.refName ?? null,
  });
  const prStatus = prStatusIndicator(pr, linkedPullRequestStatus?.sourceControlProvider, messages);

  const modelInstanceId = thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
  const providerEntry = props.providerEntryByInstanceId.get(modelInstanceId) ?? null;
  const showInstanceBadge =
    providerEntry !== null &&
    shouldShowInstanceBadge(providerEntry, props.providerEntryByInstanceId.values());
  const selectedModel = providerEntry?.models.find(
    (model) => model.slug === thread.modelSelection.model,
  );
  const modelLabel = selectedModel
    ? getTriggerDisplayModelName(selectedModel, providerEntry?.driverKind)
    : formatModelSlugName(thread.modelSelection.model);

  const isSecondary = thread.environmentId !== props.currentEnvironmentId;
  const showMachineBadge =
    props.isRemoteHost && (isParked || props.layout === COMPACT_THREAD_ROW_LAYOUT);
  const showsScratchMachine = !checkoutThread.branch && props.scratchMachineLabel !== null;

  const projectIconFallbacks = props.projectIconFallbacks ?? [];
  const detailsTooltip = (
    <SidebarThreadTooltip
      thread={checkoutThread}
      shownStatus={shownStatus}
      captainText={[
        ...new Set([thread.captain?.status, captainCountsLabel].filter((text) => text != null)),
      ]}
      workingSince={workingSince}
      project={props.project}
      projectIconFallbacks={projectIconFallbacks}
      projectDisplayName={props.projectDisplayName}
      environmentLabel={props.environmentLabel}
      environmentMachine={props.environmentMachine}
      providerEntry={providerEntry}
      providerEntryByInstanceId={props.providerEntryByInstanceId}
      showInstanceBadge={showInstanceBadge}
      modelInstanceId={modelInstanceId}
      modelLabel={modelLabel}
      branchMismatch={branchMismatch}
      terminalStatus={terminalStatus}
      terminalProcessCount={terminalProcessCount}
    />
  );

  const threadPrefetch = useThreadIntentPrefetch(threadRef);
  const intentPrefetch = props.preview ? NO_INTENT_PREFETCH : threadPrefetch;
  const handleClick = (event: ReactMouseEvent) => {
    onThreadClick(event, threadRef);
  };
  const handleMiddleMouseDown = (event: ReactMouseEvent) => {
    if (
      event.button !== 1 ||
      !markDoneSupported ||
      variantAction !== "mark-done" ||
      (event.target as HTMLElement).closest("button, a, input")
    ) {
      return;
    }
    event.preventDefault();
  };
  const handleAuxClick = (event: ReactMouseEvent) => {
    if (
      event.button !== 1 ||
      !markDoneSupported ||
      variantAction !== "mark-done" ||
      (event.target as HTMLElement).closest("button, a, input")
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    onMarkDone(threadRef);
  };
  const wokeAt = isWoke ? props.wokeAt : null;
  const handleDismissWoke = wokeAt === null ? null : () => onAcknowledgeWoke(threadRef, wokeAt);
  const handleAcknowledgeWokeClick = (event: ReactMouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    handleDismissWoke?.();
  };
  const handleContextMenu = (event: ReactMouseEvent) => {
    event.preventDefault();
    onContextMenu(threadRef, { x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
  };
  const handleKeyDown = (event: ReactKeyboardEvent) => {
    if (event.target !== event.currentTarget) return;
    if (
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey
    ) {
      return;
    }
    if (
      event.key === "F2" &&
      !isRenaming &&
      readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope)
    ) {
      event.preventDefault();
      onStartRename(threadRef, thread.title);
      return;
    }
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    // Enter held to save a rename keeps repeating on the row, which takes focus back.
    if (!event.repeat) onThreadActivate(threadRef);
  };
  const handleDoubleClick = (event: ReactMouseEvent) => {
    if (
      isPendingCreation ||
      !readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope) ||
      isRenaming ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    if ((event.target as HTMLElement).closest("button, a, input")) return;
    event.preventDefault();
    onStartRename(threadRef, thread.title);
  };
  const [isFileDragOver, setIsFileDragOver] = useState(false);
  const fileDropHandlers = onFileDropThreads
    ? makeWorkspaceFileDropHandlers({
        setDragActive: (active) => setFileDragActive(setIsFileDragOver, active),
        addFiles: (files) => {
          onFileDropThreads(threadRef, files);
        },
        addFolders: () => {},
      })
    : null;
  const handleMarkDoneClick = (event: ReactMouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    onMarkDone(threadRef);
  };
  const handleSweepPointerDown = (action: SidebarSweepAction, event: ReactPointerEvent) => {
    if (!event.isPrimary || event.button !== 0) return;
    event.stopPropagation();
    onActionSweepStart(threadRef, action, event.nativeEvent);
  };
  const handleMarkDonePointerDown = (event: ReactPointerEvent) =>
    handleSweepPointerDown("mark-done", event);
  const handleReopenClick = (event: ReactMouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    onReopen(threadRef);
  };
  const handleUnsnoozeClick = (event: ReactMouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    onUnsnooze(threadRef);
  };
  const handleUnpin = () => onUnpin(threadRef);
  const handlePin = () => onPin(threadRef);
  const handleSnoozePreset = (preset: Pick<SnoozePreset, "snoozedUntil">) =>
    onSnooze(threadRef, preset);
  // If the turn isn't queued even at zero message age, no clock reading
  // could make it queued. Skip the clock reset and its extra render as the
  // thread streams. Otherwise keep the clock in state so the compiler can't freeze it.
  const snoozeGateKey = hasQueuedTurnStart(thread, { now: thread.latestUserMessageAt ?? "" })
    ? thread
    : null;
  const [snoozeGateClock, setSnoozeGateClock] = useState(() => ({
    key: snoozeGateKey,
    now: new Date().toISOString(),
  }));
  if (snoozeGateClock.key !== snoozeGateKey) {
    // oxlint-disable-next-line react/purity -- A new thread restarts the gate clock; the expiry timer moves it after that.
    setSnoozeGateClock({ key: snoozeGateKey, now: new Date().toISOString() });
  }
  const snoozeGateNow = snoozeGateClock.now;
  const snoozeGateExpiryMs = hasQueuedTurnStart(thread, { now: snoozeGateNow })
    ? Date.parse(thread.latestUserMessageAt ?? "") + QUEUED_TURN_START_GRACE_MS
    : Number.NaN;
  // A gate still closed past its expiry is held by runtime status, not time,
  // so no clock tick can open it.
  const snoozeGateOpensAt =
    Number.isFinite(snoozeGateExpiryMs) && snoozeGateExpiryMs > Date.parse(snoozeGateNow)
      ? snoozeGateExpiryMs + 50
      : null;
  const snoozeGateOpened = useDeadlinePassed(snoozeGateOpensAt);
  if (snoozeGateOpened && snoozeGateOpensAt !== null) {
    setSnoozeGateClock({ key: snoozeGateKey, now: new Date(snoozeGateOpensAt).toISOString() });
  }
  const showSnoozeButton =
    canTriageThread && !isParked && snoozeSupported && canSnooze(thread, { now: snoozeGateNow });
  // Defer each menu root until the first interaction with its row. Keep it
  // mounted from then on so the menu owns the original press and key events.
  const [snoozePrepared, setSnoozePrepared] = useState(false);
  const [snoozeMenuOpenRaw, setSnoozeMenuOpen] = useState(false);
  const snoozeMenuOpen = snoozeMenuOpenRaw && showSnoozeButton;
  const prepareSnooze =
    showSnoozeButton && !snoozePrepared
      ? (event: ReactPointerEvent | ReactFocusEvent) => {
          if (!("pointerType" in event) || event.pointerType !== "touch") setSnoozePrepared(true);
        }
      : undefined;
  const handleSnoozeOpenChange = (nextOpen: boolean) => {
    if (nextOpen) setSnoozePrepared(true);
    setSnoozeMenuOpen(nextOpen);
  };
  // A newly blocked thread unmounts the menu without an onOpenChange callback.
  if (!showSnoozeButton && snoozeMenuOpenRaw) setSnoozeMenuOpen(false);
  const handlePrClick = (event: ReactMouseEvent<HTMLElement>, targetUrl?: string) => {
    const url = targetUrl ?? pr?.url ?? currentLinkedPr?.url;
    if (!url) return;
    const showInRightPanel = targetUrl !== undefined || readOpensPullRequestsInRightPanel();
    const openedInRightPanel = openPrLink(event, url, showInRightPanel ? threadRef : undefined);
    if (openedInRightPanel && showInRightPanel && !props.isRouteThread) {
      onThreadActivate(threadRef);
    }
  };

  // Surface is reserved for interaction (hover, multi-select, route); status lives in the content.
  const rowSurfaceClassName = cn(
    "group/sidebar-row relative w-full cursor-pointer overflow-hidden rounded-md text-left outline-none select-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
    props.isActive
      ? "bg-sidebar-row-active text-sidebar-foreground forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2"
      : props.inOtherPane
        ? "bg-sidebar-row-active/50 text-sidebar-foreground hover:bg-sidebar-row-hover"
        : isSelected || props.sweepAction !== null
          ? "bg-sidebar-row-selected text-sidebar-foreground"
          : SIDEBAR_RESTING_ROW_CLASS_NAME,
    isFileDragOver && "ring-1 ring-inset ring-primary/70",
    isFileDragOver && !props.isActive && !isSelected && "bg-sidebar-row-hover",
    thread.captain &&
      "data-thread-move-over:ring-2 data-thread-move-over:ring-inset data-thread-move-over:ring-primary/70",
    isCaptainCard &&
      "rounded-lg bg-sidebar bg-linear-to-b ring-1 ring-inset ring-sidebar-foreground/10 hover:bg-sidebar",
    // Opaque, or the cards under it show through: row colors are translucent, so they tint this one.
    isCaptainCard &&
      (props.isActive || isSelected
        ? "from-sidebar-row-active to-sidebar-row-active"
        : "from-sidebar-row-hover/70 to-sidebar-row-hover/70 hover:from-sidebar-row-hover hover:to-sidebar-row-hover"),
    props.sortable?.isDragging &&
      "bg-sidebar bg-linear-to-b from-sidebar-row-active to-sidebar-row-active text-sidebar-foreground shadow-lg",
  );
  const sortable = props.sortable;
  const sortableRootProps = sortable
    ? {
        ref: sortable.setNodeRef,
        style: {
          transform: props.followsGroupDrag
            ? `translate3d(0, var(${SIDEBAR_GROUP_DRAG_OFFSET}, 0px), 0)`
            : CSS.Translate.toString(sortable.transform),
          transition: props.followsGroupDrag ? "none" : sortable.transition,
          // A zero-height boundary also makes dnd-kit scale the source to
          // zero. Only projected peers use scaleY as a visibility sentinel.
          visibility:
            !sortable.isDragging && !props.followsGroupDrag && sortable.transform?.scaleY === 0
              ? ("hidden" as const)
              : undefined,
        },
        ...sortable.listeners,
      }
    : {};
  const destinationVerb = sortable?.isDragging
    ? props.dropVerb
    : props.sweepAction === "unsnooze"
      ? "wake"
      : props.sweepAction;
  const dragDestination =
    destinationVerb !== null ? (
      <span
        role="status"
        className="pointer-events-none ml-auto inline-flex h-5 shrink-0 items-center gap-1 rounded-sm border border-primary/40 bg-primary/10 px-1.5 text-2xs font-medium text-primary"
      >
        {dropVerbBadge[destinationVerb]}
      </span>
    ) : null;

  const accessibility = resolveSidebarRowAccessibility({
    title: thread.title,
    statusLabel:
      [isCaptain ? gt`Captain` : null, shownStatus?.label, captainLine?.text]
        .filter(Boolean)
        .join(", ") || null,
    projectDisplayName: props.projectDisplayName,
    isActive: props.isActive,
  });

  const previousTitle = useRef(thread.title);
  const titleRef = (element: HTMLSpanElement | null) => {
    if (!element) return;
    const changed = previousTitle.current !== thread.title;
    previousTitle.current = thread.title;
    if (changed && !prefersReducedMotion()) {
      element.animate(
        { opacity: [0, 1], transform: ["translateY(4px)", "none"] },
        { duration: 180, easing: EASE_DRAWER },
      );
    }
    if (isRegeneratingTitle) return observeVisibleAnimation(element);
  };
  const titleWraps =
    !isParked &&
    [layout.top, layout.middle, layout.bottom]
      .flat()
      .some((item) => item.id === "title" && item.form === "wrap");
  const title = isRenaming ? (
    <ThreadRenameInput
      title={renamingTitle}
      onTitleChange={onRenameTitleChange}
      onCommit={() => onCommitRename(threadRef, renamingTitle)}
      onCancel={onCancelRename}
    />
  ) : (
    <span
      ref={titleRef}
      className={cn(
        "min-w-0 flex-1 truncate text-start text-sm",
        titleWraps && "line-clamp-2 whitespace-normal!",
        standsOut && !titleWraps ? "font-medium" : "font-normal",
        isRegeneratingTitle
          ? "relative text-muted-foreground"
          : emphasized
            ? "text-foreground"
            : "group-focus-within/sidebar-row:text-foreground group-hover/sidebar-row:text-foreground",
      )}
      dir={textDirection(thread.title)}
    >
      {thread.title}
      {isRegeneratingTitle ? (
        <ActivityShimmerOverlay className="truncate">{thread.title}</ActivityShimmerOverlay>
      ) : null}
    </span>
  );

  const prBadgeShape = useSharedThreadPullRequestBadge(
    thread.environmentId,
    thread.projectId,
    thread.pullRequests,
  );
  const openLinkedItems = () => {
    useRightPanelStore.getState().open(threadRef, "pull-requests");
    if (!props.isRouteThread) onThreadActivate(threadRef);
  };
  const prBadge =
    showsPullRequest && (prBadgeShape?.kind === "stack" || pr || currentLinkedPr) ? (
      <ThreadPullRequestBadgeControl
        render={<InlineButton tone="link" />}
        badge={prBadgeShape}
        environmentId={thread.environmentId}
        projectId={thread.projectId}
        pullRequests={thread.pullRequests}
        number={pr?.number ?? currentLinkedPr?.number}
        url={pr?.url ?? currentLinkedPr?.url}
        status={prStatus}
        onOpenList={openLinkedItems}
        onOpenPullRequest={handlePrClick}
        side="right"
      />
    ) : null;
  // The line folds on rows with no issues, so the badge must stay null outside the component.
  const issueBadge =
    (thread.issues?.length ?? 0) > 0 ? (
      <ThreadLinkedIssueBadgeControl
        render={
          <InlineButton
            tone="muted"
            // Starts from the old capped width (icon and 4rem of key) and grows only into room the
            // line's text (grow-[100]) leaves over, so a long key never squeezes a label.
            className="min-w-0 max-w-max shrink basis-[4.875rem] grow"
          />
        }
        environmentId={thread.environmentId}
        threadRef={threadRef}
        issues={thread.issues ?? []}
        liveStatus={leaseLiveStatus}
        onOpenList={openLinkedItems}
        side="right"
        onActivate={() => {
          if (!props.isRouteThread) onThreadActivate(threadRef);
        }}
      />
    ) : null;
  const terminalStatusIcon = (
    <ThreadTerminalStatusButton
      threadRef={threadRef}
      terminalIds={runningTerminalIds}
      onThreadActivate={onThreadActivate}
    />
  );
  // Same pen the new-thread draft rows use, so both kinds of unsent
  // work read the same way in the list.
  const draftIndicator = hasUnsentDraft ? (
    <SharedTooltipTrigger
      render={
        <span
          role="img"
          aria-label={gt`Unsent draft`}
          data-testid={`sidebar-draft-indicator-${thread.id}`}
          className="inline-flex shrink-0 items-center"
        />
      }
      label={
        <>
          <T>Unsent draft</T>
        </>
      }
    >
      <SquarePenIcon aria-hidden className={draftPenClassName} />
    </SharedTooltipTrigger>
  ) : null;

  const grouped = props.inThreadGroup === true;
  // A dragged row sits at the depth the drop gives it.
  const indented = props.dragInGroup ?? grouped;
  const rowItemClassName = cn(
    "list-none",
    sortable?.isDragging && "pointer-events-none relative z-20 **:pointer-events-none",
    props.followsGroupDrag && "z-20 bg-sidebar",
    indented && "ps-6",
    grouped && "relative",
    isCaptainCard && "relative isolate pb-2",
  );

  const showsDestination = sortable?.isDragging === true || props.sweepAction !== null;
  const pinButton =
    props.pinningSupported &&
    !isPendingCreation &&
    (!isParked || (props.isPinned && canOperateThread)) ? (
      <SidebarPinButton
        pinned={props.isPinned}
        shortcut={props.pinShortcut}
        onPin={handlePin}
        onUnpin={handleUnpin}
      />
    ) : null;
  const dismissWokeButton =
    isWoke && !showSnoozeButton ? (
      <SharedTooltipTrigger
        holdPositionOnExit
        render={
          <button
            type="button"
            aria-label={gt`Dismiss Woke notification`}
            onClick={handleAcknowledgeWokeClick}
            onPointerDown={(event) => event.stopPropagation()}
            className={cn(SIDEBAR_ROW_ACTION_CLASS_NAME, "text-info-foreground")}
          />
        }
        label={
          <>
            <T>Dismiss Woke notification</T>
          </>
        }
      >
        <ClockSnoozeIcon aria-hidden className="size-3.5" />
      </SharedTooltipTrigger>
    ) : null;
  const markDoneAction = {
    action: "mark-done" as const,
    label: gt`Mark thread as Done`,
    shortcut: props.doneShortcut,
    onClick: handleMarkDoneClick,
    icon: <CheckIcon className="size-3.5" />,
  };
  const parkedActions = !parkedActionSupported
    ? []
    : variantAction === "unsnooze"
      ? [
          ...(markDoneSupported ? [markDoneAction] : []),
          {
            action: "unsnooze" as const,
            label: gt`Wake thread now`,
            onClick: handleUnsnoozeClick,
            icon: <AlarmClockIcon className="size-3.5" />,
          },
        ]
      : [
          {
            action: "reopen" as const,
            label: gt`Reopen thread`,
            shortcut: props.doneShortcut,
            onClick: handleReopenClick,
            icon: <UndoIcon className="size-3.5" />,
          },
        ];
  const hasActions =
    pinButton !== null ||
    dismissWokeButton !== null ||
    showSnoozeButton ||
    (isParked ? parkedActions.length > 0 : markDoneSupported);
  const rowEnd = showsDestination ? (
    dragDestination
  ) : (
    <span className="group/sidebar-row-end flex h-5 shrink-0 items-center text-xs">
      <span
        className={cn(
          "flex items-center gap-1.5",
          // The actions take the status's place, so a resting row gives its title all the room.
          hasActions &&
            "group-any-hover/sidebar-row:hidden group-has-[:focus-visible]/sidebar-row-end:hidden",
          snoozeMenuOpen && "hidden",
          // The jump hint covers this spot.
          props.jumpLabel !== null && "invisible",
        )}
      >
        <SidebarThreadHostPressureIcon environmentId={thread.environmentId} threadId={thread.id} />
        {shownStatus?.kind === "pending" ? (
          <PendingSyncLabel />
        ) : shownStatus !== null ? (
          <>
            {shownStatus.kind === "snoozed" && props.snoozedUntil !== null ? (
              <SnoozeWakeLabel snoozedUntil={props.snoozedUntil} />
            ) : null}
            {showDuration && showsTime ? (
              <span aria-hidden>
                <WorkingDuration
                  short
                  environmentId={thread.environmentId}
                  startedAt={workingSince ?? resolveSidebarV2DurationStartedAt(thread)}
                />
              </span>
            ) : null}
            <ThreadStatusGlyph status={shownStatus} />
          </>
        ) : showsTime ? (
          // Done rows read how long ago the thread wrapped up, matching their sort key.
          <SidebarRelativeTime
            className="text-inherit"
            timestamp={
              variantAction === "reopen"
                ? resolveDoneThreadTimestamp(thread)
                : resolveThreadActivityTimestamp(thread)
            }
          />
        ) : null}
      </span>
      {hasActions ? (
        // Zero width rather than unmounted, so Tab still reaches the buttons.
        <span
          className={cn(
            "flex items-center",
            snoozeMenuOpen
              ? "-me-1"
              : "group-any-hover/sidebar-row:-me-1 has-[:focus-visible]:-me-1 pointer-events-none w-0 overflow-hidden opacity-0 group-any-hover/sidebar-row:pointer-events-auto group-any-hover/sidebar-row:w-auto group-any-hover/sidebar-row:opacity-100 has-[:focus-visible]:pointer-events-auto has-[:focus-visible]:w-auto has-[:focus-visible]:opacity-100",
          )}
        >
          {dismissWokeButton}
          {pinButton}
          {showSnoozeButton ? (
            <SidebarSnoozeButton
              prepare={snoozePrepared}
              open={snoozeMenuOpen}
              onOpenChange={handleSnoozeOpenChange}
              onSnooze={handleSnoozePreset}
              environmentId={thread.environmentId}
              onDismissWoke={isWoke ? handleDismissWoke : null}
            />
          ) : null}
          {isParked ? (
            <SidebarParkedActions actions={parkedActions} onSweepStart={handleSweepPointerDown} />
          ) : markDoneSupported ? (
            <SidebarDoneButton
              stopsFirst={threadRuntimeBlocksDone(thread.runtime)}
              shortcut={props.doneShortcut}
              onMarkDone={(stopRunning) => onMarkDone(threadRef, { stopRunning })}
              onPointerDown={handleMarkDonePointerDown}
            />
          ) : null}
        </span>
      ) : null}
    </span>
  );

  const projectIcon =
    props.showProjectIcon && props.project ? (
      <span
        className={cn(
          "relative flex",
          !emphasized &&
            (isParked || status === "offline"
              ? "opacity-50 grayscale group-focus-within/sidebar-row:opacity-100 group-focus-within/sidebar-row:grayscale-0 group-hover/sidebar-row:opacity-100 group-hover/sidebar-row:grayscale-0"
              : "opacity-60 group-focus-within/sidebar-row:opacity-100 group-hover/sidebar-row:opacity-100"),
        )}
      >
        <ProjectFavicon
          project={props.project}
          fallbackProjects={projectIconFallbacks}
          className="size-4"
        />
        {showMachineBadge ? (
          <EnvironmentMachineIcon
            aria-hidden
            kind={props.environmentMachine}
            className="pointer-events-none absolute -right-1 -bottom-1.5 hidden size-3 rounded-full bg-sidebar p-px text-sidebar-foreground group-hover/sidebar-row:block"
          />
        ) : null}
      </span>
    ) : null;
  const draftButton = hasUnsentDraft ? (
    <SidebarDraftDiscardButton onClick={handleDiscardDraftClick}>
      {draftIndicator}
    </SidebarDraftDiscardButton>
  ) : null;
  const titleLine =
    (["top", "middle", "bottom"] as const).find((line) =>
      layout[line].some((token) => token.id === "title"),
    ) ?? "middle";
  const runningSubagents = isCaptain
    ? // The line beside it counts them in words while the captain has said nothing.
      (captainLine?.working ?? 0)
    : (thread.runningSubagentCount ?? 0);
  const itemNode = (token: SidebarRowToken): ReactNode => {
    switch (token.id) {
      case "title":
        return title;
      case "spacer":
        return <span />;
      case "time":
        return rowEnd;
      case "projectIcon":
        return projectIcon;
      case "projectName": {
        const line = captainLine?.text ?? props.projectDisplayName;
        const text = line && (
          <span dir={textDirection(line)} className="truncate">
            {line}
          </span>
        );
        return isCaptainCard ? (
          <span className="flex min-w-0 items-center gap-1">
            <ShipWheelIcon aria-hidden className="size-3.5 shrink-0" />
            {text}
          </span>
        ) : (
          text
        );
      }
      case "terminals":
        return runningTerminalIds.length ? terminalStatusIcon : null;
      case "pullRequest":
        return prBadge;
      case "issues":
        return issueBadge;
      case "agents":
        return (
          <SidebarThreadProviderIcon
            thread={thread}
            providerEntryByInstanceId={props.providerEntryByInstanceId}
          />
        );
      case "branch": {
        const checkoutPath = props.project?.isScratch ? null : checkoutThread.worktreePath?.trim();
        const branch =
          checkoutThread.branch ??
          (checkoutPath
            ? visibleGitStatus?.isRepo === false
              ? checkoutPath
              : gt`Detached HEAD`
            : null);
        if (!branch) {
          const label = showsScratchMachine ? props.scratchMachineLabel : props.projectDisplayName;
          return label &&
            layout.hidden.some((item) => item.id === "projectName") &&
            token.form !== "compact" ? (
            <span className="truncate" dir={textDirection(label)}>
              {label}
            </span>
          ) : null;
        }
        const compact = token.form === "compact";
        const icon = checkoutPath ? (
          <ThreadWorktreeIndicator thread={checkoutThread} />
        ) : (
          <GitBranchIcon aria-label={compact ? branch : undefined} className="size-3.5 shrink-0" />
        );
        return compact ? (
          icon
        ) : (
          <span className="flex min-w-0 items-center gap-1 overflow-hidden">
            {token.form === "name" ? null : icon}
            <MiddleTruncate dir="ltr" value={branch} showTitle={false} />
          </span>
        );
      }
      case "environment":
        return props.environmentLabel &&
          (isSecondary || showsScratchMachine || token.form !== "compact" || props.preview) ? (
          <>
            <EnvironmentMachineIcon kind={props.environmentMachine} className="size-3.5 shrink-0" />
            {token.form !== "compact" && (
              <span className="ml-1 truncate" dir={textDirection(props.environmentLabel)}>
                {props.environmentLabel}
              </span>
            )}
          </>
        ) : null;
      case "subagents":
        return runningSubagents ? (
          <span
            aria-label={
              captainCountsLabel ??
              gt`${plural({ count: runningSubagents }, { one: part`${n} subagent running`, other: part`${n} subagents running` })}`
            }
            className="inline-flex items-center gap-1"
          >
            <BotIcon className="size-3.5" />
            {runningSubagents}
          </span>
        ) : null;
    }
  };
  const nodes = new Map(
    [...layout.top, ...layout.middle, ...layout.bottom].map((token) => [
      token.key,
      itemNode(token),
    ]),
  );
  const lines = resolveSidebarRowLines({
    lines: layout,
    titleLine,
    keepLines: layout.keepLines,
    hasContent: (token) => nodes.get(token.key) != null,
  });
  const hasOneLine = isParked || (!lines.middle && !lines.bottom);
  // content-visibility stays on the surface. On the item it would clip a grouped row's connector,
  // and moving it when a row joins a group makes Chromium paint the icon at its old position.
  const skipOffscreenClassName = hasOneLine
    ? "[content-visibility:auto] [contain-intrinsic-size:auto_--spacing(8)]"
    : "[content-visibility:auto] [contain-intrinsic-size:auto_--spacing(11.5)]";
  const groupConnector =
    grouped && props.dragInGroup !== false ? (
      // One opacity group: the rail and the branch share pixels where they meet, and two
      // translucent lines add up there. It ends at the row surface.
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute start-4.5 -top-px bottom-0 w-3 text-sidebar-foreground",
          props.activeGroup ? "opacity-40" : "opacity-20",
        )}
      >
        {props.lastInGroup ? null : (
          <span className="absolute inset-y-0 start-0 border-s border-current" />
        )}
        {/* Meets the middle of the title line at any interface font size. */}
        <span
          className={cn(
            "absolute start-0 top-0 w-full rounded-es border-s border-b border-current",
            hasOneLine ? "h-[calc(--spacing(4)+1px)]" : "h-[calc(--spacing(3.5)+1px)]",
          )}
        />
      </span>
    ) : null;
  // A leading icon gets its own column, so the lines under the title start where it does.
  const iconInHeader = grouped && props.layout === COMPACT_THREAD_ROW_LAYOUT;
  const leadsWithIcon = isParked ? !hides("projectIcon") : layout.top[0]?.id === "projectIcon";
  return (
    <li
      data-thread-item={threadKey}
      data-sidebar-section={props.section}
      {...sortableRootProps}
      {...(fileDropHandlers ?? {})}
      className={rowItemClassName}
    >
      {isCaptainCard ? (
        // The threads it runs, tucked under its card: more is in here, and it opens from here.
        <>
          <span
            aria-hidden
            className={cn(
              "absolute end-3.5 bottom-0 -z-1 h-4 rounded-b-md border border-sidebar-foreground/10 bg-sidebar opacity-70",
              indented ? "start-9.5" : "start-3.5",
            )}
          />
          <span
            aria-hidden
            className={cn(
              "absolute end-1.5 bottom-1 -z-1 h-4 rounded-b-md border border-sidebar-foreground/10 bg-sidebar",
              indented ? "start-7.5" : "start-1.5",
            )}
          />
        </>
      ) : null}
      {groupConnector}
      <ThreadHoverCardTrigger
        card={detailsTooltip}
        disabled={isRenaming || props.preview || snoozeMenuOpen || sortable?.isDragging}
        render={
          <div
            ref={rowRef}
            role="button"
            tabIndex={0}
            data-sidebar-row={threadKey}
            data-sidebar-parent={props.navigationParent}
            aria-label={accessibility.label}
            aria-description={showMachineBadge ? (props.environmentLabel ?? undefined) : undefined}
            aria-current={accessibility.current}
            data-testid={isParked ? "sidebar-row-slim" : "sidebar-row"}
            aria-busy={isPendingCreation || isRegeneratingTitle || undefined}
            className={cn(rowSurfaceClassName, skipOffscreenClassName)}
            onClick={handleClick}
            onFocusCapture={prepareSnooze}
            onPointerOverCapture={prepareSnooze}
            onPointerEnter={intentPrefetch.onPointerEnter}
            onPointerLeave={intentPrefetch.onPointerLeave}
            onPointerDown={intentPrefetch.onPointerDown}
            onMouseDown={handleMiddleMouseDown}
            onAuxClick={handleAuxClick}
            onDoubleClick={handleDoubleClick}
            onKeyDown={handleKeyDown}
            onContextMenu={handleContextMenu}
          />
        }
      >
        <SidebarRowContent icon={leadsWithIcon && !iconInHeader ? projectIcon : undefined}>
          {isParked ? (
            <SidebarRowLine title>
              {title}
              {draftButton}
              {rowEnd}
            </SidebarRowLine>
          ) : (
            (["top", "middle", "bottom"] as const).map((line) => {
              const tokens = lines[line];
              if (!tokens) return null;
              const hasSpacer = tokens.some((item) => item.id === "spacer");
              return (
                <SidebarRowLine key={line} title={line === titleLine}>
                  {tokens.map((token) => {
                    const node = nodes.get(token.key);
                    return node == null || (leadsWithIcon && token.id === "projectIcon") ? null : (
                      <span
                        key={token.key}
                        className={cn(
                          "inline-flex min-w-0 items-center",
                          sidebarRowItemFlexClassName(
                            token,
                            token.id === "title" && (isRenaming || !hasSpacer),
                          ),
                          token.id === "spacer" && "-ml-1.5",
                        )}
                      >
                        {node}
                      </span>
                    );
                  })}
                  {line === "top" && !showsTime ? <span className="ml-auto">{rowEnd}</span> : null}
                  {line === titleLine ? draftButton : null}
                </SidebarRowLine>
              );
            })
          )}
        </SidebarRowContent>
        {isRegeneratingTitle ? (
          <span role="status" className="sr-only">
            <T>Regenerating title</T>
          </span>
        ) : null}
        {props.jumpLabel ? <JumpHintBadge label={props.jumpLabel} /> : null}
      </ThreadHoverCardTrigger>
    </li>
  );
});
