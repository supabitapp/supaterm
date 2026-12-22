import { isIndefiniteSnooze, snoozeWakeLabel } from "@supaterm/client-runtime/state/thread-snooze";
import { useGT, useMessages } from "gt-react";
import { ClockSnoozeIcon, CircleCheckIcon } from "@supaterm/icons";
import type { ReactNode } from "react";

import { FADE_IN_ON_MOUNT } from "~/lib/motion";
import { cn } from "~/lib/utils";

import { useNowMinute } from "../../hooks/useNowMinute";
import { formatRelativeTimeLabel } from "@supaterm/client-runtime/relative-time";
import { InlineButton } from "../ui/button";

export const threadStatusLineClassName = cn(
  "chat-content-lane flex items-center gap-1.5 px-0.5 pb-2 text-xs text-muted-foreground",
  FADE_IN_ON_MOUNT,
);

export function ThreadStatusIcon({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden className="flex w-6 shrink-0 self-center justify-center [&_svg]:size-4">
      {children}
    </span>
  );
}

export function ThreadStatusLine(props: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly actionLabel: string;
  readonly actionDisabled?: boolean;
  readonly onAction: () => void;
}) {
  return (
    <div data-chat-thread-status-line="true" className={threadStatusLineClassName}>
      <ThreadStatusIcon>{props.icon}</ThreadStatusIcon>
      <span className="min-w-0 truncate">{props.label}</span>
      <span aria-hidden="true">·</span>
      <InlineButton disabled={props.actionDisabled} onClick={props.onAction}>
        {props.actionLabel}
      </InlineButton>
    </div>
  );
}

export function SnoozedThreadStatusLine(props: {
  readonly snoozedUntil: string | null;
  readonly isUnsnoozing: boolean;
  readonly actionDisabled: boolean;
  readonly onAction: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const nowMinute = useNowMinute();
  // Same rounding as the sidebar's snoozed shelf, so both read the same hour.
  const snoozeNow = `${nowMinute}:00.000Z`;
  const snoozeWake =
    props.snoozedUntil &&
    !isIndefiniteSnooze(props.snoozedUntil) &&
    Date.parse(props.snoozedUntil) > Date.parse(snoozeNow)
      ? snoozeWakeLabel(props.snoozedUntil, { now: snoozeNow }, messages)
      : null;
  return (
    <ThreadStatusLine
      icon={<ClockSnoozeIcon />}
      label={
        snoozeWake
          ? gt`Snoozed, ${{ remaining: snoozeWake }} left`
          : gt({ context: "thread status" })`Snoozed`
      }
      actionLabel={props.isUnsnoozing ? gt`Waking...` : gt`Wake now`}
      actionDisabled={props.actionDisabled}
      onAction={props.onAction}
    />
  );
}

export function DoneThreadStatusLine(props: {
  readonly doneAt: string | null;
  readonly isReopening: boolean;
  readonly actionDisabled: boolean;
  readonly onAction: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const nowMinute = useNowMinute();
  const nowMs = Date.parse(`${nowMinute}:00.000Z`);
  return (
    <ThreadStatusLine
      icon={<CircleCheckIcon />}
      label={
        props.doneAt
          ? gt`Done ${{ time: formatRelativeTimeLabel(props.doneAt, messages, nowMs) }}`
          : gt({ context: "thread status" })`Done`
      }
      actionLabel={props.isReopening ? gt`Reopening...` : gt`Reopen`}
      actionDisabled={props.actionDisabled}
      onAction={props.onAction}
    />
  );
}
