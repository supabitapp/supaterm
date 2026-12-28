import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";

import { scopeThreadRef } from "../environment/scoped.ts";
import { threadRuntimeCanArchive } from "./models.ts";
import type { EnvironmentThreadShell } from "./shell.ts";
import { canSnooze, effectiveSnoozed } from "./threadSnooze.ts";

export type ThreadSelectionState =
  | { readonly active: false }
  | {
      readonly active: true;
      readonly phase: "selecting" | "deleting";
      readonly selectedKeys: ReadonlySet<string>;
    };

export const IDLE_THREAD_SELECTION: ThreadSelectionState = { active: false };

export function threadSelectionKey(
  thread: Pick<EnvironmentThreadShell, "environmentId" | "id">,
): string {
  return `${thread.environmentId}:${thread.id}`;
}

export function planThreadAdvance<Row>(input: {
  readonly rows: readonly Row[];
  readonly currentIndex: number;
  readonly candidate: (row: Row) => EnvironmentThreadShell | undefined;
  readonly wrap?: boolean;
}) {
  const { rows, currentIndex, candidate, wrap = true } = input;
  const following = currentIndex === -1 ? [] : rows.slice(currentIndex + 1);
  if (wrap && currentIndex > 0) following.push(...rows.slice(0, currentIndex));
  const refs = following.flatMap((row) => {
    const thread = candidate(row);
    return thread ? [scopeThreadRef(thread.environmentId, thread.id)] : [];
  });
  return (readThread: (ref: ScopedThreadRef) => EnvironmentThreadShell | null, now: string) =>
    refs.find((ref) => {
      const thread = readThread(ref);
      return (
        thread !== null &&
        thread.archivedAt === null &&
        thread.doneOverride !== "done" &&
        !effectiveSnoozed(thread, { now })
      );
    });
}

export function enterThreadSelection(initialKey?: string): ThreadSelectionState {
  return {
    active: true,
    phase: "selecting",
    selectedKeys: initialKey === undefined ? new Set<string>() : new Set<string>([initialKey]),
  };
}

export function exitThreadSelection(): ThreadSelectionState {
  return IDLE_THREAD_SELECTION;
}

export function beginThreadSelectionDelete(state: ThreadSelectionState): ThreadSelectionState {
  if (!state.active || state.phase === "deleting") return state;
  return { active: true, phase: "deleting", selectedKeys: state.selectedKeys };
}

export function finishThreadSelectionDelete(
  state: ThreadSelectionState,
  deletedKeys: ReadonlySet<string>,
  availableKeys?: ReadonlySet<string>,
): ThreadSelectionState {
  if (!state.active) return state;
  const base = availableKeys === undefined ? state : pruneThreadSelection(state, availableKeys);
  if (!base.active) return base;
  if (deletedKeys.size === 0) {
    return base.phase === "selecting"
      ? base
      : { active: true, phase: "selecting", selectedKeys: base.selectedKeys };
  }
  const remaining = new Set<string>();
  for (const key of base.selectedKeys) {
    if (!deletedKeys.has(key)) remaining.add(key);
  }
  return remaining.size === 0
    ? IDLE_THREAD_SELECTION
    : { active: true, phase: "selecting", selectedKeys: remaining };
}

export function toggleThreadSelection(
  state: ThreadSelectionState,
  key: string,
): ThreadSelectionState {
  if (!state.active || state.phase === "deleting") return state;
  const next = new Set(state.selectedKeys);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return { active: true, phase: "selecting", selectedKeys: next };
}

export function areAllVisibleThreadsSelected(
  state: ThreadSelectionState,
  visibleKeys: ReadonlyArray<string>,
): boolean {
  return (
    state.active &&
    visibleKeys.length > 0 &&
    visibleKeys.every((key) => state.selectedKeys.has(key))
  );
}

export function toggleSelectAllThreads(
  state: ThreadSelectionState,
  visibleKeys: ReadonlyArray<string>,
): ThreadSelectionState {
  if (!state.active || state.phase === "deleting") return state;
  if (areAllVisibleThreadsSelected(state, visibleKeys)) {
    return { active: true, phase: "selecting", selectedKeys: new Set() };
  }
  return { active: true, phase: "selecting", selectedKeys: new Set(visibleKeys) };
}

export function pruneThreadSelection(
  state: ThreadSelectionState,
  availableKeys: ReadonlySet<string>,
): ThreadSelectionState {
  if (!state.active || state.selectedKeys.size === 0) return state;
  let changed = false;
  const next = new Set<string>();
  for (const key of state.selectedKeys) {
    if (availableKeys.has(key)) next.add(key);
    else changed = true;
  }
  return changed ? { active: true, phase: state.phase, selectedKeys: next } : state;
}

export type BulkPrimaryThreadAction = "mark-done" | "reopen" | "archive" | null;
export type BulkSecondaryThreadAction = "snooze" | "unsnooze";

export interface BulkThreadActionsPlan {
  readonly selectedThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly markDone: ReadonlyArray<EnvironmentThreadShell>;
  readonly reopen: ReadonlyArray<EnvironmentThreadShell>;
  readonly snooze: ReadonlyArray<EnvironmentThreadShell>;
  readonly unsnooze: ReadonlyArray<EnvironmentThreadShell>;
  readonly pin: ReadonlyArray<EnvironmentThreadShell>;
  readonly unpin: ReadonlyArray<EnvironmentThreadShell>;
  readonly regenerateTitle: ReadonlyArray<EnvironmentThreadShell>;
  readonly markUnread: ReadonlyArray<EnvironmentThreadShell>;
  readonly archive: ReadonlyArray<EnvironmentThreadShell>;
  readonly delete: ReadonlyArray<EnvironmentThreadShell>;
  readonly primaryAction: BulkPrimaryThreadAction;
  readonly secondaryAction: BulkSecondaryThreadAction;
}

/**
 * Mark unread rewinds the visit to just before the latest run ended, and a stopped or cancelled
 * run or a scheduled check that said nothing never reads as unread, so none of those can be
 * marked unread.
 */
export function canMarkThreadUnread(
  thread: Pick<EnvironmentThreadShell, "latestRun" | "runtime" | "source">,
): boolean {
  const run = thread.latestRun;
  return (
    run?.completedAt != null &&
    run.status !== "interrupted" &&
    run.status !== "cancelled" &&
    thread.source.latestRunQuiet !== true &&
    threadRuntimeCanArchive(thread.runtime)
  );
}

export function resolveBulkThreadActions(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly now: string;
  readonly markDoneEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly snoozeEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly pinningEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly titleRegenerationEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly canOperateEnvironment: (environmentId: EnvironmentId) => boolean;
  readonly isTriageAllowed: (environmentId: EnvironmentId) => boolean;
  readonly queuedThreadKeys?: ReadonlySet<string>;
}): BulkThreadActionsPlan {
  const markDone: EnvironmentThreadShell[] = [];
  const reopen: EnvironmentThreadShell[] = [];
  const snooze: EnvironmentThreadShell[] = [];
  const unsnooze: EnvironmentThreadShell[] = [];
  const pin: EnvironmentThreadShell[] = [];
  const unpin: EnvironmentThreadShell[] = [];
  const regenerateTitle: EnvironmentThreadShell[] = [];
  const markUnread: EnvironmentThreadShell[] = [];
  const archive: EnvironmentThreadShell[] = [];
  const deleteTargets: EnvironmentThreadShell[] = [];

  for (const thread of input.threads) {
    const envId = thread.environmentId;
    const key = threadSelectionKey(thread);
    const canOperate = input.canOperateEnvironment(envId);
    const canTriage = canOperate || input.isTriageAllowed(envId);
    const markDoneSupported = input.markDoneEnvironmentIds.has(envId);
    const snoozeSupported = input.snoozeEnvironmentIds.has(envId);
    const pinningSupported = input.pinningEnvironmentIds.has(envId);
    const titleRegenSupported = input.titleRegenerationEnvironmentIds.has(envId);
    const isSnoozed = snoozeSupported && effectiveSnoozed(thread, { now: input.now });

    if (canTriage && markDoneSupported) {
      if (thread.doneOverride === "done") {
        if (input.queuedThreadKeys?.has(key) !== true) reopen.push(thread);
      } else {
        markDone.push(thread);
      }
    }
    if (canTriage && snoozeSupported) {
      if (isSnoozed) unsnooze.push(thread);
      if (canSnooze(thread, { now: input.now })) snooze.push(thread);
    }
    if (canOperate && pinningSupported) {
      if (thread.pinnedAt != null) unpin.push(thread);
      else pin.push(thread);
    }
    if (canOperate && titleRegenSupported && thread.titleRegeneration == null) {
      regenerateTitle.push(thread);
    }
    if (canOperate && canMarkThreadUnread(thread)) {
      markUnread.push(thread);
    }
    if (canOperate && threadRuntimeCanArchive(thread.runtime)) {
      archive.push(thread);
    }
    if (canOperate) {
      deleteTargets.push(thread);
    }
  }

  const primaryAction: BulkPrimaryThreadAction =
    markDone.length > 0
      ? "mark-done"
      : reopen.length > 0
        ? "reopen"
        : archive.length > 0 &&
            input.threads.every((thread) => !input.markDoneEnvironmentIds.has(thread.environmentId))
          ? "archive"
          : null;

  const secondaryAction: BulkSecondaryThreadAction =
    input.threads.length > 0 && unsnooze.length === input.threads.length ? "unsnooze" : "snooze";

  return {
    selectedThreads: input.threads,
    markDone,
    reopen,
    snooze,
    unsnooze,
    pin,
    unpin,
    regenerateTitle,
    markUnread,
    archive,
    delete: deleteTargets,
    primaryAction,
    secondaryAction,
  };
}
