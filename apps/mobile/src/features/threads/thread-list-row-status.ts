import {
  isThreadRowConnectionStatus,
  type ThreadRowStatus,
} from "@supaterm/client-runtime/state/thread-row-status";
import { msg, type Msg, mSource } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

const STATUS_LABEL_BY_STATUS: Partial<
  Record<ThreadRowStatus, { label: string | Msg; className: string }>
> = {
  approval: {
    label: msg({ context: "thread status, waiting for approval" })`Approval`,
    className: "text-warning-foreground",
  },
  input: {
    label: msg({ context: "thread status, waiting for user input" })`Input`,
    className: "text-adaptive-indigo-600-300",
  },
  action: {
    label: msg({
      context: "thread status, the agent waits until the user does something outside the thread",
    })`Needs you`,
    className: "text-adaptive-indigo-600-300",
  },
  request: {
    label: msg({ context: "thread status, a guest request is waiting" })`Request`,
    className: "text-adaptive-fuchsia-600-300",
  },
  working: {
    label: msg({ context: "thread status" })`Working`,
    className: "text-adaptive-sky-600-400",
  },
  failed: {
    label: msg({ context: "thread status" })`Failed`,
    className: "text-danger-foreground",
  },
  limited: {
    label: msg({ context: "thread status, usage limit reached" })`Limited`,
    className: "text-warning-foreground",
  },
};

const CONNECTION_STATUS_LABEL = {
  connecting: msg({ context: "thread status, environment not connected" })`Connecting`,
  reconnecting: msg({ context: "thread status, environment reconnecting" })`Reconnecting`,
  offline: msg({ context: "thread status, environment offline" })`Offline`,
} satisfies Partial<Record<ThreadRowStatus, string | Msg>>;

export function resolveThreadListRowStatusLabel(
  input: {
    readonly status: ThreadRowStatus;
    readonly isUnread: boolean;
    readonly goalActive: boolean;
    readonly mutedClassName: string;
  },
  resolve: MessageResolver = mSource,
): { label: string; className: string } | undefined {
  if (isThreadRowConnectionStatus(input.status))
    return {
      label: resolve(CONNECTION_STATUS_LABEL[input.status]),
      className: input.mutedClassName,
    };
  if (input.status === "waiting")
    return {
      label: resolve(msg({ context: "thread status" })`Waiting`),
      className: input.mutedClassName,
    };
  const label = STATUS_LABEL_BY_STATUS[input.status];
  // A native /goal keeps the agent going across turns until it is met.
  if (label && input.status === "working" && input.goalActive)
    return {
      ...label,
      label: resolve(msg({ context: "thread status, working toward a goal" })`Goal`),
    };
  if (label) return { ...label, label: resolve(label.label) };
  if (input.isUnread)
    return {
      label: resolve(msg({ context: "thread status, turn finished" })`Ready`),
      className: "text-adaptive-emerald-700-300",
    };
  return undefined;
}
