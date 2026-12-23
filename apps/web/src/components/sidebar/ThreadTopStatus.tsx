import { secondTick, toServerClock } from "@supaterm/client-runtime/clock";
import { formatCompactRelativeTime } from "@supaterm/client-runtime/relative-time";
import {
  isThreadStarting,
  workingDurationShownMs,
} from "@supaterm/client-runtime/state/thread-timing";
import type { EnvironmentId } from "@supaterm/contracts";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleFilledIcon,
  ClockIcon,
  ClockSnoozeIcon,
  CloudIcon,
  CloudOffIcon,
  MessageCircleQuestionIcon,
  ShieldAlertIcon,
  UserCircleIcon,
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
  type SidebarThreadStatus,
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

const TOP_STATUS_ICONS = {
  working: CircleDashedIcon,
  input: MessageCircleQuestionIcon,
  action: UserIcon,
  request: UserCircleIcon,
  approval: ShieldAlertIcon,
  failed: CircleAlertIcon,
  done: CircleCheckIcon,
  woke: ClockSnoozeIcon,
} as const;

function TopStatusIcon(props: {
  icon: keyof typeof TOP_STATUS_ICONS;
  className?: string | undefined;
}) {
  const Icon = TOP_STATUS_ICONS[props.icon];
  // Icons center on the line box; Inter's caps sit half a pixel above its middle.
  return (
    <Icon aria-hidden className={cn("size-3.5 shrink-0 -translate-y-[0.5px]", props.className)} />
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
    readonly starting?: boolean;
    readonly goal: boolean;
  },
) {
  return input.kind === "working"
    ? {
        label: input.preparing
          ? gt`Setting up`
          : input.starting
            ? gt({ context: "thread status: the agent has not begun yet" })`Starting`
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

const STATUS_GLYPHS = {
  connecting: { Icon: CloudIcon, weight: "regular" },
  reconnecting: { Icon: CloudIcon, weight: "regular" },
  offline: { Icon: CloudOffIcon, weight: "regular" },
  working: { Icon: CircleDashedIcon, weight: "regular" },
  waiting: { Icon: ClockIcon, weight: "regular" },
  approval: { Icon: ShieldAlertIcon, weight: "fill" },
  input: { Icon: MessageCircleQuestionIcon, weight: "fill" },
  action: { Icon: UserIcon, weight: "fill" },
  failed: { Icon: CircleAlertIcon, weight: "fill" },
  limited: { Icon: CircleAlertIcon, weight: "fill" },
  woke: { Icon: ClockSnoozeIcon, weight: "regular" },
  ready: { Icon: CircleFilledIcon, weight: "fill" },
} as const;

/** One status at a row's end, where rows line their statuses up to be scanned. */
export function SidebarStatusGlyph({ kind }: { kind: SidebarTopStatusKind }) {
  const gt = useGT();
  const { Icon, weight } = STATUS_GLYPHS[kind];
  const presentation = resolveThreadStatusPresentation(gt, {
    kind,
    preparing: false,
    goal: false,
  });
  return (
    <span
      role="img"
      aria-label={connectionStatusLabel(gt, kind) ?? presentation?.label}
      className={cn(
        "flex size-3.5 shrink-0 items-center justify-center",
        kind === "ready"
          ? "text-info-foreground"
          : kind !== "working" && kind !== "waiting" && presentation?.className,
      )}
    >
      <Icon aria-hidden weight={weight} className={kind === "ready" ? "size-2" : "size-3.5"} />
    </span>
  );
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
  const connectionLabel = connectionStatusLabel(gt, topStatusKind);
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
          starting: isThreadStarting(thread),
          goal: thread.goal?.status === "active",
        });
  return { status, topStatus, topStatusKind, connectionLabel, isWoke, isUnread };
}

export function ThreadTopStatusLabel(props: {
  topStatus: NonNullable<ReturnType<typeof resolveSidebarThreadStatus>["topStatus"]>;
  status: SidebarThreadStatus;
  thread: SidebarThreadSummary;
}) {
  const { topStatus, status, thread } = props;
  return (
    <span className={cn("inline-flex items-center gap-1 font-medium", topStatus.className)}>
      {topStatus.icon ? <TopStatusIcon icon={topStatus.icon} /> : null}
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
