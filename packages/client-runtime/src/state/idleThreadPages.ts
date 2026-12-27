import type { EnvironmentId, RunId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { isOrchestrationV2RunUnsettled } from "@supaterm/contracts/orchestrationV2";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { threadKey } from "./entities.ts";
import type { PageSaveResult } from "./environmentThreads.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { isThreadWorking } from "./threadInbox.ts";
import type { AtomCommandResult } from "./runtime.ts";
import { effectiveSnoozed } from "./threadSnooze.ts";

const MAX_CONCURRENT_HOSTS = 8;
const RETRY_DELAY_MS = 2_000;

export const backgroundPageSavedAtom = Atom.make<{
  readonly ref: ScopedThreadRef;
  readonly runId: RunId;
} | null>(null);

interface PendingPage {
  readonly ref: ScopedThreadRef;
  retried: boolean;
  timer?: ReturnType<typeof setTimeout> | undefined;
}

type ListedThread = Pick<
  EnvironmentThreadShell,
  "environmentId" | "id" | "doneOverride" | "latestRun" | "connectionPhase"
> &
  Parameters<typeof isThreadWorking>[0] &
  Parameters<typeof effectiveSnoozed>[0];

interface SeenThread {
  readonly environmentId: EnvironmentId;
  readonly working: boolean;
  readonly runId: string | null;
  readonly eligible: boolean;
  readonly connected: boolean;
}

/**
 * The listed threads that stopped working since `seen`, newest first, and the next `seen`.
 * An environment's first rows are never returned: at launch that is every row. A finished row that
 * joins them later started and finished since, and one that leaves the list keeps its last state.
 */
export function threadsThatWentIdle(
  seen: ReadonlyMap<string, SeenThread>,
  threads: ReadonlyArray<ListedThread>,
  now: string,
): {
  readonly seen: ReadonlyMap<string, SeenThread>;
  readonly idle: ReadonlyArray<ScopedThreadRef>;
} {
  const next = new Map(seen);
  const listed = new Set(Array.from(seen.values(), (thread) => thread.environmentId));
  const idle: ListedThread[] = [];
  for (const thread of threads) {
    const key = threadKey({ environmentId: thread.environmentId, threadId: thread.id });
    const working =
      isThreadWorking(thread) || isOrchestrationV2RunUnsettled(thread.latestRun?.status);
    const runId = thread.latestRun?.runId ?? null;
    const previous = seen.get(key);
    const eligible =
      !working && thread.doneOverride !== "done" && !effectiveSnoozed(thread, { now });
    next.set(key, {
      environmentId: thread.environmentId,
      working,
      runId,
      eligible,
      connected: thread.connectionPhase === "connected",
    });
    if (!eligible) continue;
    // A run can start and finish between two updates, as it does while the app is closed.
    const unchanged =
      previous === undefined
        ? !thread.latestRun?.completedAt || !listed.has(thread.environmentId)
        : !previous.working && previous.runId === runId;
    if (unchanged) continue;
    idle.push(thread);
  }
  const finishedAt = (thread: ListedThread) => thread.latestRun?.completedAt ?? "";
  return {
    seen: next,
    idle: idle
      .sort((left, right) => finishedAt(right).localeCompare(finishedAt(left)))
      .map((thread) => ({ environmentId: thread.environmentId, threadId: thread.id })),
  };
}

/**
 * Calls `save` for each listed thread as it stops working, whatever screen shows, so its latest
 * page is on the device before the user opens it. Returns the stop.
 */
export function startIdleThreadPageSaver(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  /** The rows a thread list can show: no archived rows and no subagents shown under a parent. */
  readonly threadsAtom: Atom.Atom<ReadonlyArray<ListedThread>>;
  readonly activity?: { isActive(): boolean; onActive(resume: () => void): () => void };
  readonly save: (ref: ScopedThreadRef) => Promise<AtomCommandResult<PageSaveResult, unknown>>;
}): () => void {
  let seen: ReadonlyMap<string, SeenThread> = new Map();
  const pending = new Map<string, PendingPage>();
  const remove = (key: string) => {
    clearTimeout(pending.get(key)?.timer);
    pending.delete(key);
  };
  const saving = new Set<ScopedThreadRef["environmentId"]>();
  const drain = () => {
    if (!pending.size || (input.activity && !input.activity.isActive())) return;
    for (const [key, page] of pending) {
      if (saving.size >= MAX_CONCURRENT_HOSTS) break;
      if (page.timer !== undefined) continue;
      const { ref } = page;
      if (saving.has(ref.environmentId) || !seen.get(key)?.connected) continue;
      saving.add(ref.environmentId);
      const finish = (retry: boolean) => {
        saving.delete(ref.environmentId);
        if (pending.get(key) === page) {
          if (retry && !page.retried) {
            page.retried = true;
            // oxlint-disable-next-line effecttsgo/global-timers -- Atom subscriptions run outside an Effect runtime
            page.timer = setTimeout(() => {
              page.timer = undefined;
              drain();
            }, RETRY_DELAY_MS);
          } else {
            pending.delete(key);
          }
        }
        drain();
      };
      void input.save(ref).then(
        (result) => finish(result._tag === "Failure" || result.value === "retry"),
        () => finish(true),
      );
    }
  };
  const update = (threads: ReadonlyArray<ListedThread>) => {
    // oxlint-disable-next-line effecttsgo/global-date -- Atom subscriptions run outside an Effect runtime
    const result = threadsThatWentIdle(seen, threads, new Date().toISOString());
    seen = result.seen;
    if (pending.size > 0) {
      const listed = new Set(
        threads.map(({ environmentId, id }) => threadKey({ environmentId, threadId: id })),
      );
      for (const key of pending.keys()) {
        if (!listed.has(key) || !seen.get(key)?.eligible) remove(key);
      }
    }
    for (const ref of result.idle) {
      const key = threadKey(ref);
      remove(key);
      pending.set(key, { ref, retried: false });
    }
    drain();
  };
  const stopActivity = input.activity?.onActive(drain);
  const unsubscribe = input.registry.subscribe(input.threadsAtom, update, { immediate: true });
  const unsubscribeSaved = input.registry.subscribe(backgroundPageSavedAtom, (saved) => {
    if (!saved) return;
    const key = threadKey(saved.ref);
    if (seen.get(key)?.runId === saved.runId) remove(key);
  });
  return () => {
    stopActivity?.();
    unsubscribeSaved();
    unsubscribe();
    for (const key of pending.keys()) remove(key);
  };
}
