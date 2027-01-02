import { secondTick, toServerClock } from "@supaterm/client-runtime/clock";
import { formatCompactRelativeTime } from "@supaterm/client-runtime/relative-time";
import {
  isThreadStarting,
  workingDurationShownMs,
} from "@supaterm/client-runtime/state/thread-timing";
import type { ThreadGroupStatus } from "@supaterm/client-runtime/state/thread-groups";
import type { ThreadAttention } from "@supaterm/client-runtime/state/thread-row-status";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  ClockIcon,
  ClockSnoozeIcon,
  CloudOffIcon,
  MessageCircleQuestionIcon,
  ShieldAlertIcon,
  UserIcon,
} from "@supaterm/icons";
import { useGT, useMessages } from "gt-react";
import { useSyncExternalStore } from "react";

import { useOwnerWindow } from "~/lib/ownerWindow";
import { cn } from "~/lib/utils";
import { visibleClock } from "~/lib/visibleClock";
import { useNowMinute } from "../../hooks/useNowMinute";
import { parseTimestampDate } from "../../timestampFormat";
import type { SidebarThreadSummary } from "../../types";
import {
  formatRowDuration,
  formatWorkingDurationLabel,
  hasUnseenCompletion,
  resolveSidebarRowStatus,
  resolveSidebarV2DurationStartedAt,
  resolveSidebarV2TopStatus,
  shouldShowSidebarV2Duration,
  type SidebarSection,
  type SidebarTopStatusKind,
} from "../Sidebar.logic";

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
      {formatCompactRelativeTime(timestamp, m, Date.parse(`${nowMinute}:00Z`))}
    </time>
  );
}

// The elapsed label ticks independently so the row and its queries stay idle.
export function WorkingDuration(props: {
  environmentId: EnvironmentId;
  startedAt: string | null;
  /** Leaves out the minutes past an hour. */
  short?: boolean;
}) {
  const startedMs = props.startedAt !== null ? Date.parse(props.startedAt) : Number.NaN;
  if (Number.isNaN(startedMs)) return null;
  return (
    <WorkingDurationLabel
      environmentId={props.environmentId}
      startedMs={startedMs}
      short={props.short === true}
    />
  );
}

// Self-ticking on the shared clock, keeping the snapshot stable until the displayed duration changes.
function WorkingDurationLabel(props: {
  environmentId: EnvironmentId;
  startedMs: number;
  short: boolean;
}) {
  const readShownMs = () =>
    workingDurationShownMs(
      toServerClock(props.environmentId, secondTick.getSnapshot()) - props.startedMs,
    );
  const clock = visibleClock(secondTick, useOwnerWindow());
  const shownMs = useSyncExternalStore(clock.subscribe, readShownMs, readShownMs);
  const messages = useMessages();
  return (
    <span className="tabular-nums">
      {props.short
        ? formatRowDuration(shownMs, messages)
        : formatWorkingDurationLabel(shownMs, messages)}
    </span>
  );
}

// Color means the thread has something for the user: amber approval, indigo input, green unread.
// Running and waiting threads take the tone of the text around them.
export function resolveThreadStatusPresentation(
  gt: ReturnType<typeof useGT>,
  input: {
    readonly kind: SidebarTopStatusKind | null;
    readonly preparing: boolean;
    readonly starting?: boolean;
    readonly goal: boolean;
  },
) {
  return input.kind === "working"
    ? {
        kind: input.kind,
        label: input.preparing
          ? gt`Setting up`
          : input.starting
            ? gt({ context: "thread status: the agent has not begun yet" })`Starting`
            : input.goal
              ? gt({ context: "thread status: working on a goal" })`Goal`
              : gt({ context: "thread status" })`Working`,
        className: undefined,
      }
    : input.kind === "waiting"
      ? {
          kind: input.kind,
          label: gt({ context: "thread status" })`Waiting`,
          className: undefined,
        }
      : input.kind === "approval"
        ? {
            kind: input.kind,
            label: gt({ context: "thread status: needs approval" })`Approval`,
            className: "text-warning-foreground",
          }
        : input.kind === "input"
          ? {
              kind: input.kind,
              label: gt({ context: "thread status: needs user input" })`Input`,
              className: "text-indigo-600 dark:text-indigo-300",
            }
          : input.kind === "action"
            ? {
                kind: input.kind,
                label: gt({
                  context:
                    "thread status: the agent waits until the user does something outside the thread",
                })`Needs you`,
                className: "text-indigo-600 dark:text-indigo-300",
              }
            : input.kind === "limited"
              ? {
                  kind: input.kind,
                  label: gt({ context: "thread status: usage limited" })`Limited`,
                  className: "text-warning-foreground",
                }
              : input.kind === "failed"
                ? {
                    kind: input.kind,
                    label: gt({ context: "thread status" })`Failed`,
                    className: "text-error-foreground",
                  }
                : input.kind === "woke"
                  ? {
                      kind: input.kind,
                      label: gt({ context: "thread status: woke from snooze" })`Woke`,
                      className: "text-info-foreground",
                    }
                  : input.kind === "ready"
                    ? {
                        kind: input.kind,
                        label: gt({ context: "thread status" })`Ready`,
                        className: "text-success-foreground",
                      }
                    : null;
}

function connectionStatusLabel(gt: ReturnType<typeof useGT>, kind: SidebarTopStatusKind | null) {
  switch (kind) {
    case "connecting":
      return gt({ context: "thread status: environment reconnecting" })`Connecting`;
    case "reconnecting":
      return gt`Reconnecting`;
    case "offline":
      return gt`Offline`;
    default:
      return null;
  }
}

const STATUS_ICONS = {
  connecting: CloudOffIcon,
  reconnecting: CloudOffIcon,
  offline: CloudOffIcon,
  working: CircleDashedIcon,
  waiting: ClockIcon,
  approval: ShieldAlertIcon,
  input: MessageCircleQuestionIcon,
  action: UserIcon,
  failed: CircleAlertIcon,
  limited: CircleAlertIcon,
  woke: ClockSnoozeIcon,
  ready: CircleCheckIcon,
  snoozed: ClockSnoozeIcon,
  pending: null,
} as const;

/** What a row shows: a status, or that its thread is snoozed or not yet synced. */
export interface ShownThreadStatus {
  readonly kind: keyof typeof STATUS_ICONS;
  readonly label: string;
  readonly className: string | undefined;
}

export function ThreadStatusIcon({ kind }: Pick<ShownThreadStatus, "kind">) {
  const Icon = STATUS_ICONS[kind];
  // Pickers grey out icons that set no text color of their own.
  return Icon ? <Icon aria-hidden className="size-3.5 shrink-0 text-inherit" /> : null;
}

/** One status at a row's end, where rows line their statuses up to be scanned. */
export function ThreadStatusGlyph({ status }: { status: ShownThreadStatus }) {
  return (
    <span role="img" aria-label={status.label} className={cn("flex shrink-0", status.className)}>
      <ThreadStatusIcon kind={status.kind} />
    </span>
  );
}

/** The glyph for a status on its own, on headings that hide their threads' rows. */
export function SidebarStatusGlyph({ kind }: { kind: ThreadAttention | ThreadGroupStatus }) {
  const gt = useGT();
  const status = resolveThreadStatusPresentation(gt, { kind, preparing: false, goal: false });
  return status ? <ThreadStatusGlyph status={status} /> : null;
}

/**
 * Resolves a thread row's status and top-right badge; null `topStatus` leaves the slot to time.
 * In Snoozed and Done a thread's own status is old news, so only a lost connection still shows.
 */
export function resolveSidebarThreadStatus(
  thread: SidebarThreadSummary,
  lastVisitedAt: string | undefined,
  wokeAt: string | null,
  gt: ReturnType<typeof useGT>,
  section?: SidebarSection,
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
  const connectionLabel = connectionStatusLabel(gt, topStatusKind);
  const topStatus: ShownThreadStatus | null =
    topStatusKind !== null && connectionLabel !== null
      ? { kind: topStatusKind, label: connectionLabel, className: undefined }
      : section === "snoozed"
        ? { kind: "snoozed", label: gt`Snoozed`, className: undefined }
        : section === "done"
          ? null
          : resolveThreadStatusPresentation(gt, {
              kind: topStatusKind,
              preparing: status === "preparing",
              starting: isThreadStarting(thread),
              goal: thread.goal?.status === "active",
            });
  return { status, topStatus, isWoke, isUnread };
}

export function ThreadTopStatusLabel(props: {
  topStatus: ShownThreadStatus;
  thread: SidebarThreadSummary;
  /** Set for a captain, whose threads can have started before its own turn. */
  workingSince?: string | null;
}) {
  const { topStatus, thread } = props;
  return (
    <span className={cn("inline-flex items-center gap-1 font-medium", topStatus.className)}>
      <ThreadStatusIcon kind={topStatus.kind} />
      {topStatus.label}
      {shouldShowSidebarV2Duration(topStatus.kind) ? (
        <span aria-hidden>
          <WorkingDuration
            environmentId={thread.environmentId}
            startedAt={props.workingSince ?? resolveSidebarV2DurationStartedAt(thread)}
          />
        </span>
      ) : null}
    </span>
  );
}
