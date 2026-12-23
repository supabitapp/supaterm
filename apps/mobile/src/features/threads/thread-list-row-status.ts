import {
  isThreadRowConnectionStatus,
  type ThreadRowStatus,
} from "@supaterm/client-runtime/state/thread-row-status";
import { msg, type Msg, mSource } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

const STATUS_LABEL_BY_STATUS: Partial<Record<ThreadRowStatus, string | Msg>> = {
  approval: msg({ context: "thread status, waiting for approval" })`Approval`,
  input: msg({ context: "thread status, waiting for user input" })`Input`,
  action: msg({
    context: "thread status, the agent waits until the user does something outside the thread",
  })`Needs you`,
  working: msg({ context: "thread status" })`Working`,
  waiting: msg({ context: "thread status" })`Waiting`,
  failed: msg({ context: "thread status" })`Failed`,
  limited: msg({ context: "thread status, usage limit reached" })`Limited`,
};

const CONNECTION_STATUS_LABEL = {
  connecting: msg({ context: "thread status, environment not connected" })`Connecting`,
  reconnecting: msg({ context: "thread status, environment reconnecting" })`Reconnecting`,
  offline: msg({ context: "thread status, environment offline" })`Offline`,
} satisfies Partial<Record<ThreadRowStatus, string | Msg>>;

/** What a row's status icon means, for screen readers. */
export function resolveThreadListRowStatusLabel(
  input: {
    readonly status: ThreadRowStatus;
    readonly isUnread: boolean;
    readonly starting?: boolean;
    readonly goalActive: boolean;
  },
  resolve: MessageResolver = mSource,
): string | undefined {
  if (isThreadRowConnectionStatus(input.status))
    return resolve(CONNECTION_STATUS_LABEL[input.status]);
  if (input.status === "working" && input.starting)
    return resolve(msg({ context: "thread status, the agent has not begun yet" })`Starting`);
  // A native /goal keeps the agent going across turns until it is met.
  if (input.status === "working" && input.goalActive)
    return resolve(msg({ context: "thread status, working toward a goal" })`Goal`);
  const label = STATUS_LABEL_BY_STATUS[input.status];
  if (label) return resolve(label);
  return input.isUnread
    ? resolve(msg({ context: "thread status, turn finished" })`Ready`)
    : undefined;
}
