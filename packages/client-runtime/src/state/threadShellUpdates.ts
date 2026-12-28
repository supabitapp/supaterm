import {
  isOrchestrationV2RunNotYetRunning,
  isOrchestrationV2RunUnsettled,
} from "@supaterm/contracts/orchestrationV2";
import {
  backgroundWorkHoldsCompletion,
  isWatchTaskId,
} from "@supaterm/shared/orchestrationV2PendingBackgroundWork";
import { latestResultCompletedAt } from "@supaterm/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

import type {
  PinThreadInput,
  ReorderActiveThreadInput,
  ReorderPinnedThreadInput,
  SetThreadAutoMarkDoneInput,
  SetThreadGroupInput,
  SnoozeThreadInput,
  ReopenThreadInput,
  UpdateThreadMetadataInput,
} from "../operations/commands.ts";
import type { ThreadShellUpdate } from "./threadCommandQueue.ts";

type Row = Parameters<ThreadShellUpdate>[0];
const appliedRows = new WeakMap<object, { readonly source: Row; readonly row: Row }>();

/**
 * `apply(source)`, or the row it gave last time for the same `update` and `source`, so a change
 * to one thread leaves the rows of the others waiting as they are. Held per update, not per row:
 * the queue's readers can briefly see different updates for one row.
 */
export function applyOnce(update: object, source: Row, apply: (source: Row) => Row): Row {
  const held = appliedRows.get(update);
  if (held?.source === source) return held.row;
  const row = apply(source);
  appliedRows.set(update, { source, row });
  return row;
}

/** What each thread command does to the thread's shell row, shown before the server answers. */

// Until accepted, a thread with work or a question in progress stays: the server may refuse it.
export const settle: ThreadShellUpdate = (thread, now, accepted) =>
  !accepted &&
  (thread.pendingRuntimeRequest !== null ||
    isOrchestrationV2RunUnsettled(thread.activityRunStatus ?? thread.status))
    ? thread
    : {
        ...thread,
        pendingRuntimeRequest: null,
        doneOverride: "done",
        doneAt: thread.doneOverride === "done" ? (thread.doneAt ?? now) : now,
        reopenedAt: thread.activeOrderKey == null ? thread.reopenedAt : null,
        activeOrderKey: null,
        activeOrderAt: null,
        pinnedAt: null,
        pinOrderKey: null,
        snoozedAt: null,
        snoozedUntil: null,
      };

export const previewMarkDone: ThreadShellUpdate = (thread, now, accepted) => {
  if (!accepted && thread.pendingBackgroundTasks?.length) {
    const sessionTasks = thread.pendingBackgroundTasks.filter(
      (task) =>
        !isWatchTaskId(task.taskId) && !(task.kind === "subagent" && task.nativeItemId != null),
    );
    if (backgroundWorkHoldsCompletion(sessionTasks)) return thread;
  }
  return settle(thread, now, accepted);
};

export const unsettle =
  (input: Pick<ReopenThreadInput, "reason" | "restoreReopenedAt">): ThreadShellUpdate =>
  (thread, now) => ({
    ...thread,
    doneOverride: input.reason === "user" ? "active" : null,
    doneAt: null,
    reopenedAt:
      thread.doneOverride === "active"
        ? (thread.reopenedAt ?? null)
        : input.restoreReopenedAt === undefined
          ? now
          : input.restoreReopenedAt === null
            ? null
            : DateTime.makeUnsafe(input.restoreReopenedAt),
  });

export const snooze =
  (input: Pick<SnoozeThreadInput, "snoozedUntil">): ThreadShellUpdate =>
  (thread, now, accepted) =>
    (!accepted &&
      ((thread.pendingRuntimeRequest !== null &&
        thread.pendingRuntimeRequest.kind !== "user_input") ||
        isOrchestrationV2RunNotYetRunning(thread.status))) ||
    !(Date.parse(input.snoozedUntil) > DateTime.toEpochMillis(now))
      ? thread
      : {
          ...thread,
          snoozedUntil: DateTime.makeUnsafe(input.snoozedUntil),
          snoozedAt: now,
        };

export const unsnooze: ThreadShellUpdate = (thread) => ({
  ...thread,
  snoozedUntil: null,
  snoozedAt: null,
});

export const setAutoMarkDone =
  (input: Pick<SetThreadAutoMarkDoneInput, "enabled">): ThreadShellUpdate =>
  (thread, now) => ({
    ...thread,
    autoMarkDoneDisabledAt: input.enabled ? null : (thread.autoMarkDoneDisabledAt ?? now),
  });

export const pin =
  (input: Pick<PinThreadInput, "orderKey">): ThreadShellUpdate =>
  (thread, now) => ({
    ...thread,
    pinnedAt: thread.pinnedAt ?? now,
    pinOrderKey: thread.pinnedAt == null ? (input.orderKey ?? null) : thread.pinOrderKey,
    ...(thread.doneOverride === "done"
      ? { doneOverride: "active" as const, doneAt: null, reopenedAt: now }
      : {}),
    snoozedUntil: null,
    snoozedAt: null,
  });

export const unpin: ThreadShellUpdate = (thread) => ({
  ...thread,
  pinnedAt: null,
  pinOrderKey: null,
});

export const reorderPin =
  (input: Pick<ReorderPinnedThreadInput, "orderKey">): ThreadShellUpdate =>
  (thread) => ({ ...thread, pinOrderKey: input.orderKey });

export const reorderActive =
  (input: Pick<ReorderActiveThreadInput, "orderKey">): ThreadShellUpdate =>
  (thread, now) => ({ ...thread, activeOrderKey: input.orderKey, activeOrderAt: now });

// Shown at once, so a composer that releases its accepted pick keeps showing it.
export const setModelSelection =
  (input: Required<Pick<UpdateThreadMetadataInput, "modelSelection">>): ThreadShellUpdate =>
  (thread) => ({ ...thread, modelSelection: input.modelSelection });

export const rename =
  (input: Pick<UpdateThreadMetadataInput, "title">): ThreadShellUpdate =>
  (thread) =>
    input.title === undefined ? thread : { ...thread, title: input.title };

// As the server does it: seen just before the latest result, and a snooze that is over ends,
// or the row would say "Woke" again.
export const markUnread: ThreadShellUpdate = (thread, now) => {
  const resultAt = latestResultCompletedAt(thread);
  return thread.lastVisitedAt === undefined || resultAt === null
    ? thread
    : {
        ...thread,
        lastVisitedAt: DateTime.subtract(resultAt, { milliseconds: 1 }),
        ...(thread.snoozedUntil != null && DateTime.isLessThanOrEqualTo(thread.snoozedUntil, now)
          ? { snoozedUntil: null, snoozedAt: null }
          : {}),
      };
};

export const setGroup =
  (input: Pick<SetThreadGroupInput, "group">): ThreadShellUpdate =>
  (thread) => ({ ...thread, group: input.group });

// Lists leave archived rows out. Until accepted, a thread with tasks at work stays: the server
// refuses it.
export const archive: ThreadShellUpdate = (thread, now, accepted) =>
  !accepted && (thread.runningSubagentCount ?? 0) > 0 ? thread : { ...thread, archivedAt: now };

// Hides the row as an archive does: `deletedAt` would also close the open thread, before the
// server can refuse.
export const remove: ThreadShellUpdate = (thread, now) => ({ ...thread, archivedAt: now });
