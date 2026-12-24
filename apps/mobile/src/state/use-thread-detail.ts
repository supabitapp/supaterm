import { useAtomValue } from "@effect/atom-react";
import type { PendingThreadRequests } from "@supaterm/client-runtime/state/thread-requests";
import { deriveReportedModelSelection } from "@supaterm/client-runtime/state/thread-execution";
import { resolveThreadForkSource } from "@supaterm/client-runtime/state/thread-workflows";
import type {
  EnvironmentThreadOutline,
  EnvironmentThreadStructure,
  ThreadStructure,
  ThreadStructureVisibleTurnItem,
} from "@supaterm/client-runtime/state/models";
import type { EnvironmentThread } from "@supaterm/client-runtime/state/shell";
import {
  EMPTY_ENVIRONMENT_THREAD_STATE,
  type EnvironmentThreadState,
  type ThreadSyncError,
} from "@supaterm/client-runtime/state/threads";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { OrchestrationV2ThreadProjection } from "@supaterm/contracts/orchestrationV2";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import { environmentThreadDetails } from "./threads";
import { useThreadSelection } from "./use-thread-selection";

const EMPTY_THREAD_PROJECTION_ATOM = Atom.make<EnvironmentThread | null>(null).pipe(
  Atom.withLabel("mobile-thread-projection:empty"),
);
const EMPTY_THREAD_STRUCTURE_ATOM = Atom.make<EnvironmentThreadStructure | null>(null).pipe(
  Atom.withLabel("mobile-thread-structure:empty"),
);
const EMPTY_THREAD_OUTLINE_ATOM = Atom.make<EnvironmentThreadOutline | null>(null).pipe(
  Atom.withLabel("mobile-thread-outline:empty"),
);
const EMPTY_VISIBLE_TURN_ITEMS_ATOM = Atom.make<
  OrchestrationV2ThreadProjection["visibleTurnItems"]
>(Object.freeze([])).pipe(Atom.withLabel("mobile-thread-visible-turn-items:empty"));
const EMPTY_QUIET_VISIBLE_TURN_ITEMS: ReadonlyArray<ThreadStructureVisibleTurnItem> = Object.freeze(
  [],
);
const EMPTY_VALUE_ATOM = Atom.make(null).pipe(Atom.withLabel("mobile-thread-value:empty"));
const EMPTY_QUIET_VISIBLE_TURN_ITEMS_ATOM = Atom.make(EMPTY_QUIET_VISIBLE_TURN_ITEMS).pipe(
  Atom.withLabel("mobile-thread-quiet-visible-turn-items:empty"),
);
const EMPTY_THREAD_STATUS_ATOM = Atom.make<EnvironmentThreadState["status"]>(
  EMPTY_ENVIRONMENT_THREAD_STATE.status,
).pipe(Atom.withLabel("mobile-thread-status:empty"));
const EMPTY_THREAD_ERROR_ATOM = Atom.make<Option.Option<ThreadSyncError>>(Option.none()).pipe(
  Atom.withLabel("mobile-thread-error:empty"),
);
const EMPTY_THREAD_HISTORY_ATOM = Atom.make<EnvironmentThreadState["history"]>(
  EMPTY_ENVIRONMENT_THREAD_STATE.history,
).pipe(Atom.withLabel("mobile-thread-history:empty"));

export function useSelectedThreadDetailStatus(): EnvironmentThreadState["status"] {
  const { selectedThreadRef } = useThreadSelection();
  return useAtomValue(
    selectedThreadRef === null
      ? EMPTY_THREAD_STATUS_ATOM
      : environmentThreadDetails.statusAtom(selectedThreadRef),
  );
}

export function useSelectedThreadDetailError(): Option.Option<ThreadSyncError> {
  const { selectedThreadRef } = useThreadSelection();
  return useAtomValue(
    selectedThreadRef === null
      ? EMPTY_THREAD_ERROR_ATOM
      : environmentThreadDetails.errorOptionAtom(selectedThreadRef),
  );
}

export function useSelectedThreadDetailHistory(): EnvironmentThreadState["history"] {
  const { selectedThreadRef } = useThreadSelection();
  return useAtomValue(
    selectedThreadRef === null
      ? EMPTY_THREAD_HISTORY_ATOM
      : environmentThreadDetails.historyAtom(selectedThreadRef),
  );
}

/** Keeps its value through streamed text; runs, sessions, and item status still update. */
export function useQuietThreadStructure(
  ref: ScopedThreadRef | null,
): EnvironmentThreadStructure | null {
  return useAtomValue(
    ref === null ? EMPTY_THREAD_STRUCTURE_ATOM : environmentThreadDetails.quietThreadAtom(ref),
  );
}

const selectHasForkSource = (thread: EnvironmentThreadStructure | null) =>
  thread !== null && resolveThreadForkSource(thread.projection) !== null;

export function useThreadHasForkSource(ref: ScopedThreadRef | null): boolean {
  return useAtomValue(
    ref === null ? EMPTY_THREAD_STRUCTURE_ATOM : environmentThreadDetails.quietThreadAtom(ref),
    selectHasForkSource,
  );
}

/** The structure without rows and nodes, held through tool starts and finishes; see ThreadOutline. */
export function useThreadOutline(ref: ScopedThreadRef | null): EnvironmentThreadOutline | null {
  return useAtomValue(
    ref === null ? EMPTY_THREAD_OUTLINE_ATOM : environmentThreadDetails.threadOutlineAtom(ref),
  );
}

export function useSelectedThreadOutline(): EnvironmentThreadOutline | null {
  const { selectedThreadRef } = useThreadSelection();
  return useThreadOutline(selectedThreadRef);
}

/** One value of the structure, held while equal. `select` must keep its identity between renders. */
export function useThreadStructureValue<A>(
  ref: ScopedThreadRef | null,
  select: (structure: ThreadStructure | null) => A,
): A {
  const value = useAtomValue<A | null>(
    ref === null ? EMPTY_VALUE_ATOM : environmentThreadDetails.structureValueAtom(ref, select),
  );
  return ref === null ? select(null) : (value as A);
}

/** As `useThreadStructureValue`, over the rows `useQuietVisibleTurnItems` returns. */
export function useQuietVisibleTurnItemsValue<A>(
  ref: ScopedThreadRef | null,
  select: (rows: ReadonlyArray<ThreadStructureVisibleTurnItem>) => A,
): A {
  const value = useAtomValue<A | null>(
    ref === null
      ? EMPTY_VALUE_ATOM
      : environmentThreadDetails.quietVisibleTurnItemsValueAtom(ref, select),
  );
  return ref === null ? select(EMPTY_QUIET_VISIBLE_TURN_ITEMS) : (value as A);
}

export function useSelectedThreadProjection(): EnvironmentThread | null {
  const { selectedThreadRef } = useThreadSelection();
  return useAtomValue(
    selectedThreadRef === null
      ? EMPTY_THREAD_PROJECTION_ATOM
      : environmentThreadDetails.threadAtom(selectedThreadRef),
  );
}

const selectReportedModelSelection = (thread: EnvironmentThread | null) =>
  thread === null ? null : deriveReportedModelSelection(thread.projection);
const EMPTY_QUEUED_COUNT_ATOM = Atom.make(0);

export function useThreadReportedModelSelection(ref: ScopedThreadRef | null) {
  return useAtomValue(
    ref === null ? EMPTY_THREAD_PROJECTION_ATOM : environmentThreadDetails.threadAtom(ref),
    selectReportedModelSelection,
  );
}

export function useSelectedThreadComposerMetadata() {
  const { selectedThreadRef } = useThreadSelection();
  const reportedModelSelection = useThreadReportedModelSelection(selectedThreadRef);
  const queuedCount = useAtomValue(
    selectedThreadRef === null
      ? EMPTY_QUEUED_COUNT_ATOM
      : environmentThreadDetails.queuedCountAtom(selectedThreadRef),
  );
  return { reportedModelSelection, queuedCount };
}

/** Keeps its value through streamed assistant text and reasoning deltas. */
export function useQuietVisibleTurnItems(
  ref: ScopedThreadRef | null,
): ReadonlyArray<ThreadStructureVisibleTurnItem> {
  return useAtomValue(
    ref === null
      ? EMPTY_QUIET_VISIBLE_TURN_ITEMS_ATOM
      : environmentThreadDetails.quietVisibleTurnItemsAtom(ref),
  );
}

/**
 * Keeps its value through streamed assistant and reasoning text; each streaming row reads
 * `assistantMessageTextAtom` or `reasoningTextAtom` directly.
 */
export function useTimelineVisibleTurnItems(
  ref: ScopedThreadRef | null,
): OrchestrationV2ThreadProjection["visibleTurnItems"] {
  return useAtomValue(
    ref === null
      ? EMPTY_VISIBLE_TURN_ITEMS_ATOM
      : environmentThreadDetails.isolatedTimelineVisibleTurnItemsAtom(ref),
  );
}

const EMPTY_WORKTREE_PATH_ATOM = Atom.make<string | null>(null);
const EMPTY_PENDING_REQUESTS_ATOM = Atom.make<PendingThreadRequests | null>(null);

function useThreadWorktreePath(ref: ScopedThreadRef | null) {
  return useAtomValue(
    ref === null ? EMPTY_WORKTREE_PATH_ATOM : environmentThreadDetails.worktreePathAtom(ref),
  );
}

export function useSelectedThreadWorktreePath() {
  const { selectedThreadRef } = useThreadSelection();
  return useThreadWorktreePath(selectedThreadRef);
}

export function useSelectedThreadPendingRequests() {
  const { selectedThreadRef } = useThreadSelection();
  return useAtomValue(
    selectedThreadRef === null
      ? EMPTY_PENDING_REQUESTS_ATOM
      : environmentThreadDetails.pendingRequestsAtom(selectedThreadRef),
  );
}
