import {
  isOrchestrationV2RunNotYetRunning,
  isOrchestrationV2RunUnsettled,
} from "@supaterm/contracts";
import * as DateTime from "effect/DateTime";

import type {
  PinThreadInput,
  ReorderActiveThreadInput,
  ReorderPinnedThreadInput,
  SetThreadAutoMarkDoneInput,
  SnoozeThreadInput,
  ReopenThreadInput,
  UpdateThreadMetadataInput,
} from "../operations/commands.ts";
import type { ThreadShellUpdate } from "./threadCommandQueue.ts";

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
