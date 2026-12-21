import { isOrchestrationV2RunUnsettled, type ScopedThreadRef } from "@supaterm/contracts";
import type { Atom, AtomRegistry } from "effect/reactivity";

import { threadKey } from "./entities.ts";
import type { PageSaveResult } from "./environmentThreads.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { isThreadRunWorking } from "./threadInbox.ts";
import type { AtomCommandResult } from "./runtime.ts";
import { effectiveSnoozed } from "./threadSnooze.ts";

const MAX_CONCURRENT_HOSTS = 8;
const RETRY_DELAY_MS = 2_000;

interface PendingPage {
  readonly ref: ScopedThreadRef;
  retried: boolean;
  timer?: ReturnType<typeof setTimeout> | undefined;
}

type ListedThread = Pick<
  EnvironmentThreadShell,
  "environmentId" | "id" | "doneOverride" | "latestRun" | "connectionPhase"
> &
  Parameters<typeof isThreadRunWorking>[0] &
  Parameters<typeof effectiveSnoozed>[0];

interface SeenThread {
  readonly working: boolean;
  readonly runId: string | null;
  readonly eligible: boolean;
  readonly connected: boolean;
}

/**
 * The listed threads that stopped working since `seen`, newest first, and the next `seen`.
 * A thread seen for the first time is never returned: at launch that is every row.
 */
export function threadsThatWentIdle(
  seen: ReadonlyMap<string, SeenThread>,
  threads: ReadonlyArray<ListedThread>,
  now: string,
): {
  readonly seen: ReadonlyMap<string, SeenThread>;
  readonly idle: ReadonlyArray<ScopedThreadRef>;
} {
  const next = new Map<string, SeenThread>();
  const idle: ListedThread[] = [];
  for (const thread of threads) {
    const key = threadKey({ environmentId: thread.environmentId, threadId: thread.id });
    // A guest request leaves the run going, so its finish must still save the page.
    const working =
      isThreadRunWorking(thread) || isOrchestrationV2RunUnsettled(thread.latestRun?.status);
    const runId = thread.latestRun?.runId ?? null;
    const previous = seen.get(key);
    const eligible =
      !working && thread.doneOverride !== "done" && !effectiveSnoozed(thread, { now });
    next.set(key, { working, runId, eligible, connected: thread.connectionPhase === "connected" });
    if (previous === undefined || !eligible) continue;
    // A run can start and finish between two updates, as it does while the app is closed.
    if (!previous.working && previous.runId === runId) continue;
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
    for (const key of pending.keys()) {
      if (!seen.get(key)?.eligible) remove(key);
    }
    for (const ref of result.idle) {
      const key = threadKey(ref);
      remove(key);
      pending.set(key, { ref, retried: false });
    }
    drain();
  };
  const unsubscribe = input.registry.subscribe(input.threadsAtom, update, { immediate: true });
  return () => {
    unsubscribe();
    for (const key of pending.keys()) remove(key);
  };
}
