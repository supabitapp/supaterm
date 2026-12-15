import { useSharedThreadPullRequestBadge } from "~/state/pullRequests";
import {
  SidebarThreadHostPressureLine,
  SidebarThreadHostPressureIcon,
} from "./SidebarThreadHostPressure";
import {
  resolveSidebarRowLines,
  sidebarRowItemFlexClassName,
  type SidebarRowLayout,
  type SidebarRowToken,
} from "./sidebarRowLayout";
import { SIDEBAR_SORTABLE_DRAG_DISABLED } from "./SidebarListMarkers";
import { asLaunchingThread } from "@supaterm/client-runtime/state/thread-inbox";
import { ThreadHoverCard, ThreadHoverCardTrigger } from "../ThreadHoverCard";
import { discardComposerDraft } from "../../lib/discardComposerDraft";
import { contextMenuSourceOf } from "../../contextMenuSource";
import { projectIconTintClassName } from "../../projectIconColors";
import { resolveThreadCurrentPullRequestLink } from "@supaterm/client-runtime/thread-pull-requests";
import { formatModelSlugName, getProviderOptionDescriptors } from "@supaterm/shared/model";
import { formatModelSelectionEffort } from "@supaterm/client-runtime/state/thread-execution";
import {
  getSpeedToggle,
  SPEED_TOGGLE_LABELS,
} from "@supaterm/client-runtime/provider-speed-toggle";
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
  resolveThreadProviderStack,
  threadRuntimeBlocksDone,
} from "@supaterm/client-runtime/state/models";
import { workingDurationShownMs } from "@supaterm/client-runtime/state/thread-timing";
import { scopeThreadRef, scopedThreadKey } from "@supaterm/client-runtime/environment";
import { secondTick, toServerClock } from "@supaterm/client-runtime/clock";
import {
  AuthOrchestrationOperateScope,
  type ContextMenuSource,
  type EnvironmentId,
  type EnvironmentMachineKind,
  type ProjectIconColor,
  type ScopedThreadRef,
} from "@supaterm/contracts";
import {
  AlarmClockIcon,
  ArrowRightLeftIcon,
  BrainIcon,
  CheckIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  ClockSnoozeIcon,
  BotIcon,
  GitBranchIcon,
  MessageCircleQuestionIcon,
  PinIcon,
  PinOffIcon,
  ShieldAlertIcon,
  SquarePenIcon,
  TerminalIcon,
  TimerIcon,
  UndoIcon,
  UserIcon,
  XIcon,
  ZapIcon,
} from "@supaterm/icons";
import {
  memo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useRightPanelStore } from "../../rightPanelStore";
import { useOpenPrLink } from "../../lib/openPullRequestLink";
import { useThreadSelectionStore } from "../../threadSelectionStore";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useSidebarThreadShell, useThreadShell } from "../../state/entities";
import { useNowSecond } from "../../hooks/useNowSecond";
import type { MessageResolver } from "../../i18n/messages";
import { useDeadlinePassed } from "../../hooks/useDeadline";
import { vcsBranchRevalidation, vcsEnvironment } from "../../state/vcs";
import { useEnvironmentQuery } from "../../state/query";
import { threadEnvironment } from "../../state/threads";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentScopeDenied,
} from "../../state/session";
import { formatRelativeTime, parseTimestampDate } from "../../timestampFormat";
import type { SidebarThreadSummary } from "../../types";
import type { EnvironmentProject } from "@supaterm/client-runtime/state/shell";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import {
  animateSidebarLayoutChanges,
  formatWorkingDurationLabel,
  hasUnseenCompletion,
  resolveSidebarRowAccessibility,
  type SidebarDropVerb,
  type SidebarSection,
  type SidebarSweepAction,
  type SidebarThreadStatus,
  type SidebarTopStatusKind,
  resolveSidebarRowStatus,
  resolveSidebarV2DurationStartedAt,
  resolveSidebarV2TopStatus,
  resolveThreadTotalWorkMs,
  shouldRecedeSidebarThread,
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
import { type SnoozePreset } from "../Sidebar.snooze";
import { ProjectFavicon, type ProjectFaviconProject } from "../ProjectFavicon";
import { makeWorkspaceFileDropHandlers } from "../chat/workspaceFileDrop";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { getTriggerDisplayModelName } from "../chat/providerIconUtils";
import { shouldShowInstanceBadge, type ProviderInstanceEntry } from "../../providerInstances";
import { useThreadRunningTerminalIds } from "../../state/terminalSessions";
import { InlineButton } from "../ui/button";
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
  | "accentColor"
  | "acpRegistryAgentId"
  | "acpRegistryIconUrl"
  | "models"
>;

function compactSidebarTimeLabel(timestamp: string, nowMs: number, resolve: MessageResolver) {
  const parts = formatRelativeTime(timestamp, nowMs, resolve);
  if (parts === null) return "";
  return parts.suffix === null ? resolve(msg({ context: "relative time" })`now`) : parts.value;
}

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

// Subscribes to the minute tick itself, so the label keeps counting while the
// memoized row stays cached on its thread.
function CompactRelativeTimeLabel(props: { timestamp: string | null }) {
  const nowMinute = useNowMinute();
  const m = useMessages();
  return props.timestamp === null
    ? null
    : compactSidebarTimeLabel(props.timestamp, Date.parse(`${nowMinute}:00Z`), m);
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

// Only the time label subscribes to the shared minute clock.
export function SidebarRelativeTime({
  timestamp,
  className,
}: {
  timestamp: string | null;
  className?: string | undefined;
}) {
  const nowMinute = useNowMinute();
  const m = useMessages();
  if (timestamp === null) return null;
  return (
    <time
      dateTime={timestamp}
      className={cn("shrink-0 text-right text-xs text-secondary-label tabular-nums", className)}
    >
      {compactSidebarTimeLabel(timestamp, Date.parse(`${nowMinute}:00Z`), m)}
    </time>
  );
}

// The elapsed label ticks independently so the row and its queries stay idle.
function WorkingDuration(props: { environmentId: EnvironmentId; startedAt: string | null }) {
  const startedMs = props.startedAt !== null ? Date.parse(props.startedAt) : Number.NaN;
  if (Number.isNaN(startedMs)) return null;
  return <WorkingDurationLabel environmentId={props.environmentId} startedMs={startedMs} />;
}

// Self-ticking on the shared clock, keeping the snapshot stable until the displayed duration changes.
function WorkingDurationLabel(props: { environmentId: EnvironmentId; startedMs: number }) {
  const readShownMs = () =>
    workingDurationShownMs(
      toServerClock(props.environmentId, secondTick.getSnapshot()) - props.startedMs,
    );
  const shownMs = useSyncExternalStore(secondTick.subscribe, readShownMs, readShownMs);
  const messages = useMessages();
  return <span className="tabular-nums">{formatWorkingDurationLabel(shownMs, messages)}</span>;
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

export function SidebarProviderStack(props: {
  thread: SidebarThreadSummary;
  providerEntryByInstanceId: ReadonlyMap<string, SidebarProviderEntry>;
}) {
  const stack = resolveThreadProviderStack(props.thread);
  const currentInstanceId = stack[stack.length - 1]!;
  const currentEntry = props.providerEntryByInstanceId.get(currentInstanceId) ?? null;
  if (currentEntry === null) return null;
  const showInstanceBadge = shouldShowInstanceBadge(
    currentEntry,
    props.providerEntryByInstanceId.values(),
  );
  const current = (
    <ProviderInstanceIcon
      driverKind={currentEntry.driverKind}
      displayName={currentEntry.displayName}
      accentColor={currentEntry.accentColor}
      acpRegistryAgentId={currentEntry.acpRegistryAgentId}
      acpRegistryIconUrl={currentEntry.acpRegistryIconUrl}
      showBadge={showInstanceBadge}
      size="compact"
      iconClassName="opacity-60"
    />
  );
  if (stack.length === 1) {
    return <span className="inline-flex shrink-0 items-center">{current}</span>;
  }
  return (
    <span className="inline-flex shrink-0 items-center">
      {stack.slice(0, -1).map((instanceId) => {
        const entry = props.providerEntryByInstanceId.get(instanceId);
        if (entry === undefined) return null;
        return (
          <ProviderInstanceIcon
            key={instanceId}
            className="-mr-1.5 [mask-image:radial-gradient(circle_at_0.78125rem_50%,transparent_0.5625rem,black_0.59375rem)]"
            driverKind={entry.driverKind}
            displayName={entry.displayName}
            acpRegistryAgentId={entry.acpRegistryAgentId}
            acpRegistryIconUrl={entry.acpRegistryIconUrl}
            iconClassName="size-3 opacity-35 grayscale"
          />
        );
      })}
      <span className="relative z-10 inline-flex items-center">{current}</span>
    </span>
  );
}

function SidebarThreadTooltip({
  thread,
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
  const previousProviderNames = thread.providerInstanceHistory
    .filter((instanceId) => instanceId !== modelInstanceId)
    .map((instanceId) => providerEntryByInstanceId.get(instanceId)?.displayName ?? instanceId);
  return (
    <ThreadHoverCard
      title={thread.title}
      footer={
        thread.pullRequests.length > 0 ? (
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
          <MiddleTruncate value={thread.branch} className="flex" />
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
      {previousProviderNames.length > 0 ? (
        <div className="flex min-w-0 items-center gap-2">
          <ArrowRightLeftIcon className="size-3 shrink-0 text-muted-foreground" />
          <div className="min-w-0 truncate text-foreground/75">
            <T>
              Handed off from <Var>{previousProviderNames.join(", ")}</Var>
            </T>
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
  // The sidebar arranges rows from quiet shells, which hold still while a
  // thread streams; reading the live shell here re-renders only this row.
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

const TOP_STATUS_ICONS = {
  working: CircleDashedIcon,
  input: MessageCircleQuestionIcon,
  action: UserIcon,
  approval: ShieldAlertIcon,
  failed: CircleAlertIcon,
  done: CircleCheckIcon,
  woke: ClockSnoozeIcon,
} as const;

export function TopStatusIcon(props: { icon: keyof typeof TOP_STATUS_ICONS; className: string }) {
  const Icon = TOP_STATUS_ICONS[props.icon];
  // Icons center on the line box; Inter's caps sit half a pixel above its middle.
  return (
    <Icon
      aria-hidden
      weight={props.icon === "working" ? "regular" : "fill"}
      className={cn("shrink-0 -translate-y-[0.5px]", props.className)}
    />
  );
}

// Status hues follow the system-wide convention set by sidebar v1 and the
// mobile widgets (amber approval, indigo input, sky working) so a thread
// reads the same color everywhere it surfaces.
export function resolveThreadStatusPresentation(
  gt: ReturnType<typeof useGT>,
  input: {
    readonly kind: SidebarTopStatusKind | null;
    readonly preparing: boolean;
    readonly goal: boolean;
  },
) {
  return input.kind === "working"
    ? {
        label: input.preparing
          ? gt`Setting up`
          : input.goal
            ? gt({ context: "thread status: working on a goal" })`Goal`
            : gt({ context: "thread status" })`Working`,
        icon: "working" as const,
        className: "text-info-foreground",
      }
    : input.kind === "waiting"
      ? {
          label: gt({ context: "thread status" })`Waiting`,
          icon: null,
          className: "text-muted-foreground",
        }
      : input.kind === "approval"
        ? {
            label: gt({ context: "thread status: needs approval" })`Approval`,
            icon: "approval" as const,
            className: "text-warning-foreground",
          }
        : input.kind === "input"
          ? {
              label: gt({ context: "thread status: needs user input" })`Input`,
              icon: "input" as const,
              className: "text-indigo-600 dark:text-indigo-300",
            }
          : input.kind === "action"
            ? {
                label: gt({
                  context:
                    "thread status: the agent waits until the user does something outside the thread",
                })`Needs you`,
                icon: "action" as const,
                className: "text-indigo-600 dark:text-indigo-300",
              }
            : input.kind === "limited"
              ? {
                  label: gt({ context: "thread status: usage limited" })`Limited`,
                  icon: "failed" as const,
                  className: "text-warning-foreground",
                }
              : input.kind === "failed"
                ? {
                    label: gt({ context: "thread status" })`Failed`,
                    icon: "failed" as const,
                    className: "text-error-foreground",
                  }
                : input.kind === "woke"
                  ? {
                      label: gt({ context: "thread status: woke from snooze" })`Woke`,
                      icon: "woke" as const,
                      className: "text-info-foreground",
                    }
                  : input.kind === "ready"
                    ? {
                        label: gt({ context: "thread status" })`Ready`,
                        icon: "done" as const,
                        className: "text-success-foreground",
                      }
                    : null;
}

/** Resolves a thread row's status and top-right badge; null `topStatus` leaves the slot to time. */
export function resolveSidebarThreadStatus(
  thread: SidebarThreadSummary,
  lastVisitedAt: string | undefined,
  wokeAt: string | null,
  gt: ReturnType<typeof useGT>,
) {
  // Never-visited threads count as read so historical threads do not light up
  // as unread on first load.
  const isUnread = hasUnseenCompletion({ ...thread, lastVisitedAt });
  const status = resolveSidebarRowStatus({ ...thread, lastVisitedAt });
  // A woken thread keeps its static sort position, so the pill carries the signal and clears only
  // when the user re-engages; timer wakes survive a mere visit. An unparseable visit timestamp
  // counts as never-visited, so corrupt local data cannot eat the wake signal.
  const lastVisitedDate = lastVisitedAt === undefined ? null : parseTimestampDate(lastVisitedAt);
  const wokeAtDate = wokeAt === null ? null : parseTimestampDate(wokeAt);
  const isWoke =
    wokeAtDate !== null &&
    (lastVisitedDate === null || lastVisitedDate < wokeAtDate) &&
    thread.doneOverride !== "done";
  const topStatusKind = resolveSidebarV2TopStatus({ status, isUnread, isWoke });
  const connectionLabel =
    topStatusKind === "connecting"
      ? gt({ context: "thread status: environment reconnecting" })`Connecting`
      : topStatusKind === "reconnecting"
        ? gt`Reconnecting`
        : topStatusKind === "offline"
          ? gt`Offline`
          : null;
  const topStatus =
    connectionLabel !== null
      ? {
          label: connectionLabel,
          icon: null,
          className: "text-secondary-label",
        }
      : resolveThreadStatusPresentation(gt, {
          kind: topStatusKind,
          preparing: status === "preparing",
          goal: thread.goal?.status === "active",
        });
  return { status, topStatus, connectionLabel, isWoke, isUnread };
}

export function ThreadTopStatusLabel(props: {
  topStatus: NonNullable<ReturnType<typeof resolveSidebarThreadStatus>["topStatus"]>;
  status: SidebarThreadStatus;
  thread: SidebarThreadSummary;
}) {
  const { topStatus, status, thread } = props;
  return (
    <span className={cn("inline-flex items-center gap-1 font-medium", topStatus.className)}>
      {topStatus.icon ? <TopStatusIcon icon={topStatus.icon} className="size-3.5" /> : null}
      {topStatus.label}
      {shouldShowSidebarV2Duration(status) ? (
        <span aria-hidden>
          <WorkingDuration
            environmentId={thread.environmentId}
            startedAt={resolveSidebarV2DurationStartedAt(thread)}
          />
        </span>
      ) : null}
    </span>
  );
}

type SidebarThreadRowProps = {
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
  /** Grouped rows: the group's color, drawn behind the row. */
  groupTint?: ProjectIconColor | undefined;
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
  dragOverPinned: boolean;
  sweepAction: SidebarSweepAction | null;
  snoozeWakeLabelText: string | null;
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
  // Enter and Escape blur the input as it unmounts; that blur must not commit again.
  const settledRef = useRef(false);
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (isImeComposing(event)) return;
    if (event.key === "Enter") {
      event.preventDefault();
      settledRef.current = true;
      props.onCommit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      settledRef.current = true;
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

const NO_INTENT_PREFETCH = {
  onPointerEnter: undefined,
  onPointerLeave: undefined,
  onPointerDown: undefined,
} as const;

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
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const threadKey = scopedThreadKey(threadRef);
  const liveThread = useThreadShell(threadRef);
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
    leaseLiveStatus,
    thread.projectId,
  );
  const branchTarget =
    leaseLiveStatus && (thread.branch != null || thread.worktreePath !== null) && gitCwd !== null
      ? { environmentId: thread.environmentId, cwd: gitCwd }
      : null;
  const gitStatus = useEnvironmentQuery(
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
    gitStatus.data,
  );
  const checkoutThread = withoutRemovedCheckout(thread, visibleGitStatus, props.project);
  const pr = linkedPullRequestStatus?.pr ?? null;
  const currentLinkedPr = resolveThreadCurrentPullRequestLink(thread.pullRequests);

  const { status, topStatus, connectionLabel, isWoke, isUnread } = resolveSidebarThreadStatus(
    thread,
    lastVisitedAt,
    props.wokeAt,
    gt,
  );
  const showDuration = shouldShowSidebarV2Duration(status);
  const parkedActionSupported = variantAction === "unsnooze" ? snoozeSupported : markDoneSupported;
  const snoozedMarkDoneSupported =
    variantAction === "unsnooze" && snoozeSupported && markDoneSupported;
  const replaceTimeOnHover = parkedActionSupported && !isWoke;
  const reserveActionGutter = parkedActionSupported && isWoke;
  const shouldRecede = shouldRecedeSidebarThread({
    status,
    isUnread,
    isWoke,
    isActive: props.isActive,
    isSelected,
  });
  const isWokeStatus = topStatus?.icon === "woke";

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

  const isRemote = thread.environmentId !== props.currentEnvironmentId;
  const showsScratchMachine = !checkoutThread.branch && props.scratchMachineLabel !== null;

  const projectIconFallbacks = props.projectIconFallbacks ?? [];
  const detailsTooltip = (
    <SidebarThreadTooltip
      thread={checkoutThread}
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
    onThreadActivate(threadRef);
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
  const [snoozeMenuOpenRaw, setSnoozeMenuOpen] = useState(false);
  const snoozeMenuOpen = snoozeMenuOpenRaw && showSnoozeButton;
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

  // All sidebar rows share one surface model. Live threads used to look
  // like elevated cards while done threads were plain rows, leaving neither
  // a useful hierarchy nor a reliable hover cue. Status now lives in the row
  // content; surface is reserved for interaction (hover, multi-select, route).
  const rowSurfaceClassName = cn(
    "group/sidebar-row relative w-full cursor-pointer overflow-hidden rounded-md text-left outline-none select-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
    variantAction === "reopen" &&
      !props.isActive &&
      !props.inOtherPane &&
      "[&:not(:hover):not(:focus-within)_*:not(.live-activity-focus_*)]:text-secondary-label/70",
    props.isActive
      ? "bg-sidebar-row-active text-sidebar-foreground forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2"
      : props.inOtherPane
        ? "bg-sidebar-row-active/50 text-sidebar-foreground hover:bg-sidebar-row-hover"
        : isSelected || props.sweepAction !== null
          ? "bg-sidebar-row-selected text-sidebar-foreground"
          : shouldRecede
            ? "text-sidebar-muted-foreground/75 hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
            : "bg-transparent text-sidebar-foreground hover:bg-sidebar-row-hover",
    shouldRecede &&
      (status === "preparing" || status === "working" || status === "waiting") &&
      "opacity-70 transition-opacity hover:opacity-100 focus-within:opacity-100 motion-reduce:transition-none",
    isFileDragOver && "ring-1 ring-inset ring-primary/70",
    isFileDragOver && !props.isActive && !isSelected && "bg-sidebar-row-hover",
    props.sortable?.isDragging &&
      "bg-sidebar bg-linear-to-b from-sidebar-row-active to-sidebar-row-active text-sidebar-foreground opacity-100 shadow-lg",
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
    statusLabel: pendingSync ? gt`Pending` : (topStatus?.label ?? null),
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
        "min-w-0 flex-1 text-start text-sm transition-opacity motion-reduce:transition-none",
        props.layout.top
          .concat(props.layout.middle, props.layout.bottom)
          .some((item) => item.id === "title" && item.form === "wrap") &&
          "line-clamp-2 whitespace-normal!",
        shouldRecede ? "font-normal" : "font-medium",
        isRegeneratingTitle
          ? "relative truncate text-muted-foreground"
          : !isParked
            ? cn(
                "truncate",
                shouldRecede
                  ? "text-secondary-label"
                  : isUnread || isWoke || status === "input" || status === "action"
                    ? "text-sidebar-foreground"
                    : status === "failed"
                      ? "text-sidebar-foreground/95"
                      : "text-sidebar-foreground/90",
              )
            : cn(
                "truncate group-focus-within/sidebar-row:text-foreground group-hover/sidebar-row:text-foreground",
                shouldRecede
                  ? "text-secondary-label/70"
                  : props.isActive || isWoke || status === "input" || status === "action"
                    ? "text-foreground"
                    : isUnread
                      ? "text-muted-foreground"
                      : "text-secondary-label/70",
              ),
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
    prBadgeShape?.kind === "stack" || pr || currentLinkedPr ? (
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
  // Jump hints sit over the row's trailing edge. Keep the status metadata's
  // measured space, but remove it visually so the hint is easy to scan.
  const jumpHintIndicatorsClassName = props.jumpLabel !== null ? "invisible" : undefined;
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
  const showPin =
    props.isPinned && (!sortable?.isDragging || (props.dragOverPinned && props.dropVerb === null));
  const pinIndicator = showPin ? (
    props.pinningSupported && canOperateThread && !sortable?.isDragging ? (
      <SidebarPinButton
        pinned
        shortcut={props.pinShortcut}
        onPin={handlePin}
        onUnpin={handleUnpin}
      />
    ) : (
      <PinIcon
        aria-label={gt`Pinned`}
        role="img"
        className="size-3 shrink-0 text-muted-foreground/65"
      />
    )
  ) : null;

  const grouped = props.inThreadGroup === true;
  // content-visibility clips a box's contents to that box, and a grouped row's connector crosses
  // the 1px gap above the row. So a grouped row skips its surface, not the whole item.
  const skipOffscreenClassName = isParked
    ? "[content-visibility:auto] [contain-intrinsic-size:auto_--spacing(9)]"
    : grouped
      ? "[content-visibility:auto] [contain-intrinsic-size:auto_--spacing(7)]"
      : "[content-visibility:auto] [contain-intrinsic-size:auto_--spacing(12)]";
  const rowItemClassName = cn(
    "list-none",
    !grouped && skipOffscreenClassName,
    sortable?.isDragging && "pointer-events-none relative z-20 **:pointer-events-none",
    props.followsGroupDrag && "z-20 bg-sidebar",
    // A dragged row sits at the depth the drop gives it.
    (props.dragInGroup ?? grouped) && "ps-5",
    grouped && "relative",
    // A thread dragged on its own can land in another group, so it drops its tint.
    grouped &&
      props.groupTint &&
      props.dragInGroup == null &&
      cn(
        "isolate before:absolute before:inset-x-0 before:-top-px before:bottom-0 before:-z-10",
        props.lastInGroup && "before:rounded-b-md",
        projectIconTintClassName(props.groupTint),
      ),
  );
  const groupConnector =
    grouped && props.dragInGroup !== false ? (
      // One opacity group: the rail and the branch share pixels where they meet, and two
      // translucent lines add up there. It ends at the row surface.
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute start-3 -top-px bottom-0 w-2 text-sidebar-foreground",
          props.activeGroup ? "opacity-40" : "opacity-20",
        )}
      >
        {props.lastInGroup ? null : <span className="absolute inset-y-0 start-0 w-px bg-current" />}
        {/* Meets the middle of the title line at any interface font size. */}
        <span
          className={cn(
            "absolute start-0 top-0 w-full rounded-es border-s border-b border-current",
            isParked ? "h-[calc(--spacing(4.5)+1px)]" : "h-[calc(--spacing(3.5)+1px)]",
          )}
        />
      </span>
    ) : null;

  if (isParked) {
    return (
      <li
        data-thread-item={threadKey}
        data-sidebar-section={props.section}
        {...sortableRootProps}
        {...(fileDropHandlers ?? {})}
        className={rowItemClassName}
      >
        {groupConnector}
        <ThreadHoverCardTrigger
          card={detailsTooltip}
          disabled={isRenaming || sortable?.isDragging}
          render={
            <div
              ref={rowRef}
              role="button"
              tabIndex={0}
              data-sidebar-row={threadKey}
              data-sidebar-parent={props.navigationParent}
              aria-label={accessibility.label}
              aria-current={accessibility.current}
              data-testid="sidebar-row-slim"
              aria-busy={isRegeneratingTitle || undefined}
              className={cn(
                rowSurfaceClassName,
                grouped && skipOffscreenClassName,
                "flex h-9 items-center gap-2.5 px-2.5",
              )}
              onClick={handleClick}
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
          {/* Done history recedes: dimmed favicon at rest, restored on
              hover so the tail stays scannable when you're hunting. */}
          <span
            className={cn(
              "flex shrink-0 items-center transition-opacity",
              (!props.isActive || variantAction === "reopen") &&
                "opacity-40 grayscale group-focus-within/sidebar-row:opacity-100 group-focus-within/sidebar-row:grayscale-0 group-hover/sidebar-row:opacity-100 group-hover/sidebar-row:grayscale-0",
            )}
          >
            {props.project ? (
              <ProjectFavicon
                project={props.project}
                fallbackProjects={projectIconFallbacks}
                className="size-4"
              />
            ) : null}
          </span>
          {draftIndicator}
          {title}
          {pinIndicator}
          <SidebarThreadHostPressureIcon
            environmentId={thread.environmentId}
            threadId={thread.id}
          />
          <span className={cn("contents", jumpHintIndicatorsClassName)}>{terminalStatusIcon}</span>
          {isRegeneratingTitle ? (
            <span role="status" className="sr-only">
              <T>Regenerating title</T>
            </span>
          ) : null}
          {/* Keep PR badges and wake notifications visible when the parked action replaces the time. */}
          <span className={cn("contents", jumpHintIndicatorsClassName)}>
            {prBadge}
            {issueBadge}
          </span>
          {sortable?.isDragging ? (
            dragDestination
          ) : (
            <span
              className={cn(
                "relative ml-auto flex h-6 min-w-8 shrink-0 items-center justify-end",
                reserveActionGutter && "pr-6",
                snoozedMarkDoneSupported && "min-w-11",
                props.sweepAction !== null && "hidden",
              )}
            >
              <span
                className={cn(
                  "inline-flex justify-end tabular-nums text-secondary-label transition-opacity",
                  replaceTimeOnHover &&
                    "group-any-hover/sidebar-row:opacity-0 group-focus-within/sidebar-row:opacity-0",
                  jumpHintIndicatorsClassName,
                )}
              >
                {pendingSync ? (
                  <span className="text-xs">
                    <PendingSyncLabel />
                  </span>
                ) : connectionLabel !== null ? (
                  <span role="status" className="text-xs">
                    {connectionLabel}
                  </span>
                ) : variantAction === "unsnooze" && props.snoozeWakeLabelText !== null ? (
                  <span className="text-xs text-info-foreground tabular-nums">
                    {props.snoozeWakeLabelText}
                  </span>
                ) : isWoke ? (
                  // A wake can land straight in the done tail (e.g. PR
                  // merged while snoozed); the signal must survive the trip.
                  <SharedTooltipTrigger
                    render={
                      <button
                        type="button"
                        aria-label={gt`Dismiss Woke notification`}
                        onClick={handleAcknowledgeWokeClick}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-sm text-xs font-medium text-info-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      >
                        <ClockSnoozeIcon aria-hidden weight="fill" className="size-3" />
                        <span role="status">
                          <T context="thread status: woke from snooze">Woke</T>
                        </span>
                      </button>
                    }
                    label={
                      <>
                        <T>Dismiss Woke notification</T>
                      </>
                    }
                  />
                ) : (
                  <span className="text-xs">
                    {/* Done rows read how long ago the thread wrapped up, matching their sort key. */}
                    <CompactRelativeTimeLabel
                      timestamp={
                        variantAction === "reopen"
                          ? resolveDoneThreadTimestamp(thread)
                          : resolveThreadActivityTimestamp(thread)
                      }
                    />
                  </span>
                )}
              </span>
              {!parkedActionSupported ? null : (
                <SidebarParkedActions
                  onSweepStart={handleSweepPointerDown}
                  actions={
                    variantAction === "unsnooze"
                      ? [
                          ...(snoozedMarkDoneSupported
                            ? [
                                {
                                  action: "mark-done" as const,
                                  label: gt`Mark thread as Done`,
                                  shortcut: props.doneShortcut,
                                  onClick: handleMarkDoneClick,
                                  icon: <CheckIcon className="mb-px size-3.5" />,
                                },
                              ]
                            : []),
                          {
                            action: "unsnooze",
                            label: gt`Wake thread now`,
                            onClick: handleUnsnoozeClick,
                            icon: <AlarmClockIcon className="mb-px size-3" />,
                          },
                        ]
                      : [
                          {
                            action: "reopen",
                            label: gt`Reopen thread`,
                            shortcut: props.doneShortcut,
                            onClick: handleReopenClick,
                            icon: <UndoIcon className="mb-px size-3.5" />,
                          },
                        ]
                  }
                />
              )}
            </span>
          )}
          {props.sweepAction !== null ? dragDestination : null}
          {props.jumpLabel ? <JumpHintBadge label={props.jumpLabel} /> : null}
        </ThreadHoverCardTrigger>
      </li>
    );
  }

  const showDragDestination = sortable?.isDragging || props.sweepAction !== null;
  const showHoverActions =
    (props.pinningSupported && !isPendingCreation) ||
    showSnoozeButton ||
    markDoneSupported ||
    isWokeStatus;

  const hasTime = !props.layout.hidden.some((token) => token.id === "time");
  // A grouped row leaves the time out and keeps the room for its title, so it shows the icon alone.
  const statusIconOnly = grouped && !hasTime;
  const statusSlot = (
    <span
      className={cn(
        "group/sidebar-status-slot grid h-5 shrink-0 items-center text-xs",
        (showDragDestination || (!hasTime && !statusIconOnly && !showHoverActions)) && "invisible",
      )}
    >
      <span
        className={cn(
          !hasTime && !statusIconOnly && "invisible",
          "pointer-events-none col-start-1 row-start-1 flex items-center gap-1.5 justify-self-end transition-opacity motion-reduce:transition-none",
          showHoverActions &&
            "group-any-hover/sidebar-row:opacity-0 group-has-[:focus-visible]/sidebar-status-slot:opacity-0",
          snoozeMenuOpen && "opacity-0",
          jumpHintIndicatorsClassName,
        )}
      >
        {pendingSync ? (
          <PendingSyncLabel />
        ) : statusIconOnly ? (
          topStatus?.icon ? (
            <span className={cn("inline-flex shrink-0", topStatus.className)}>
              <TopStatusIcon icon={topStatus.icon} className="size-3.5" />
              <span className="sr-only">{topStatus.label}</span>
            </span>
          ) : null
        ) : (
          <>
            {topStatus?.icon && !showDuration ? (
              <span className={cn("inline-flex shrink-0", topStatus.className)}>
                <TopStatusIcon icon={topStatus.icon} className="size-3.5" />
                <span className="sr-only">{topStatus.label}</span>
              </span>
            ) : null}
            {topStatus && (showDuration || connectionLabel !== null) ? (
              <span className={cn("whitespace-nowrap", topStatus.className)}>
                {/* Not a live region: a collapsed sidebar is inert, so
                        BackgroundThreadAnnouncer and each pane's timeline speak
                        status changes instead. */}
                {topStatus.label}
                {showDuration ? (
                  <span aria-hidden>
                    {" "}
                    <WorkingDuration
                      environmentId={thread.environmentId}
                      startedAt={resolveSidebarV2DurationStartedAt(thread)}
                    />
                  </span>
                ) : null}
              </span>
            ) : (
              <SidebarRelativeTime timestamp={resolveThreadActivityTimestamp(thread)} />
            )}
          </>
        )}
      </span>
      <span
        className={cn(
          "pointer-events-none col-start-1 row-start-1 flex items-center gap-1.5 justify-self-end opacity-0 transition-opacity group-any-hover/sidebar-row:pointer-events-auto group-any-hover/sidebar-row:opacity-100 has-[:focus-visible]:pointer-events-auto has-[:focus-visible]:opacity-100 motion-reduce:transition-none",
          snoozeMenuOpen && "pointer-events-auto opacity-100",
        )}
      >
        {isWokeStatus && !showSnoozeButton ? (
          <SharedTooltipTrigger
            holdPositionOnExit
            render={
              <button
                type="button"
                aria-label={gt`Dismiss Woke notification`}
                onClick={handleAcknowledgeWokeClick}
                onPointerDown={(event) => event.stopPropagation()}
                className="inline-flex shrink-0 cursor-pointer items-center rounded-sm text-info-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              />
            }
            label={
              <>
                <T>Dismiss Woke notification</T>
              </>
            }
          >
            <ClockSnoozeIcon aria-hidden weight="fill" className="size-3.5" />
          </SharedTooltipTrigger>
        ) : null}
        {props.pinningSupported && !isPendingCreation ? (
          <SidebarPinButton
            pinned={props.isPinned}
            shortcut={props.pinShortcut}
            onPin={handlePin}
            onUnpin={handleUnpin}
          />
        ) : null}
        {showSnoozeButton ? (
          <SidebarSnoozeButton
            open={snoozeMenuOpen}
            onOpenChange={setSnoozeMenuOpen}
            onSnooze={handleSnoozePreset}
            environmentId={thread.environmentId}
            onDismissWoke={isWokeStatus ? handleDismissWoke : null}
          />
        ) : null}
        {markDoneSupported ? (
          <SidebarDoneButton
            stopsFirst={threadRuntimeBlocksDone(thread.runtime)}
            shortcut={props.doneShortcut}
            onMarkDone={(stopRunning) => onMarkDone(threadRef, { stopRunning })}
            onPointerDown={handleMarkDonePointerDown}
          />
        ) : null}
      </span>
    </span>
  );
  const titleLine =
    (["top", "middle", "bottom"] as const).find((line) =>
      props.layout[line].some((token) => token.id === "title"),
    ) ?? "middle";
  const runningSubagents = thread.runningSubagentCount ?? 0;
  const itemNode = (token: SidebarRowToken): ReactNode => {
    switch (token.id) {
      case "title":
        return title;
      case "spacer":
        return <span />;
      case "time":
        return statusSlot;
      case "projectIcon":
        return props.showProjectIcon && props.project ? (
          <ProjectFavicon
            project={props.project}
            fallbackProjects={projectIconFallbacks}
            className="size-4"
          />
        ) : null;
      case "projectName":
        return (
          props.projectDisplayName && (
            <span dir={textDirection(props.projectDisplayName)} className="truncate">
              {props.projectDisplayName}
            </span>
          )
        );
      case "terminals":
        return runningTerminalIds.length ? terminalStatusIcon : null;
      case "pullRequest":
        return prBadge;
      case "issues":
        return issueBadge;
      case "agents":
        return (
          <SidebarProviderStack
            thread={thread}
            providerEntryByInstanceId={props.providerEntryByInstanceId}
          />
        );
      case "branch": {
        const branch = checkoutThread.branch;
        if (!branch) {
          const label = showsScratchMachine ? props.scratchMachineLabel : props.projectDisplayName;
          return label &&
            props.layout.hidden.some((item) => item.id === "projectName") &&
            token.form !== "compact" ? (
            <span className="truncate" dir={textDirection(label)}>
              {label}
            </span>
          ) : null;
        }
        const compact = token.form === "compact";
        const icon = checkoutThread.worktreePath?.trim() ? (
          <ThreadWorktreeIndicator thread={checkoutThread} />
        ) : (
          <GitBranchIcon aria-label={compact ? branch : undefined} className="size-3.5 shrink-0" />
        );
        return compact ? (
          icon
        ) : (
          <span className="flex min-w-0 items-center gap-1 overflow-hidden">
            {token.form === "name" ? null : icon}
            <MiddleTruncate value={branch} showTitle={false} />
          </span>
        );
      }
      case "environment":
        return props.environmentLabel &&
          (isRemote || showsScratchMachine || token.form !== "compact" || props.preview) ? (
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
            aria-label={gt`${plural({ count: runningSubagents }, { one: part`${n} subagent running`, other: part`${n} subagents running` })}`}
            className="inline-flex items-center gap-1"
          >
            <BotIcon className="size-3.5" />
            {runningSubagents}
          </span>
        ) : null;
    }
  };
  const nodes = new Map(
    [...props.layout.top, ...props.layout.middle, ...props.layout.bottom].map((token) => [
      token.key,
      itemNode(token),
    ]),
  );
  const lines = resolveSidebarRowLines({
    lines: props.layout,
    titleLine,
    keepLines: props.layout.keepLines,
    hasContent: (token) => nodes.get(token.key) != null,
  });
  return (
    <li
      data-thread-item={threadKey}
      data-sidebar-section={props.section}
      {...sortableRootProps}
      {...(fileDropHandlers ?? {})}
      className={rowItemClassName}
    >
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
            aria-current={accessibility.current}
            data-testid="sidebar-row"
            aria-busy={isPendingCreation || isRegeneratingTitle || undefined}
            className={cn(rowSurfaceClassName, grouped && skipOffscreenClassName)}
            onClick={handleClick}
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
        <div className="relative z-10 space-y-0.5 px-2.5 py-1.5">
          {(["top", "middle", "bottom"] as const).map(
            (line) =>
              lines[line] && (
                <div
                  key={line}
                  className="flex min-h-4 min-w-0 items-center gap-1.5 text-xs text-secondary-label"
                >
                  {line === "top" && (
                    <>
                      {pinIndicator}
                      <SidebarThreadHostPressureIcon
                        environmentId={thread.environmentId}
                        threadId={thread.id}
                      />
                    </>
                  )}
                  {lines[line].map((token) => {
                    const node = nodes.get(token.key);
                    return node == null ? null : (
                      <span
                        key={token.key}
                        className={cn(
                          "inline-flex min-w-0 items-center",
                          sidebarRowItemFlexClassName(
                            token,
                            token.id === "title" &&
                              (isRenaming || !lines[line]?.some((item) => item.id === "spacer")),
                          ),
                          token.id === "spacer" && "-ml-1.5",
                        )}
                      >
                        {node}
                      </span>
                    );
                  })}
                  {line === "top" && !hasTime && (showHoverActions || statusIconOnly) && (
                    <span className="ml-auto">{statusSlot}</span>
                  )}
                  {line === titleLine && hasUnsentDraft && (
                    <SidebarDraftDiscardButton onClick={handleDiscardDraftClick}>
                      {draftIndicator}
                    </SidebarDraftDiscardButton>
                  )}
                </div>
              ),
          )}
          {showDragDestination && (
            <span className="absolute right-2.5 top-1.5">{dragDestination}</span>
          )}
          {isRegeneratingTitle && (
            <span role="status" className="sr-only">
              <T>Regenerating title</T>
            </span>
          )}
        </div>
        {props.jumpLabel ? <JumpHintBadge label={props.jumpLabel} /> : null}
      </ThreadHoverCardTrigger>
    </li>
  );
});
