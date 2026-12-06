import { ThreadId } from "@supaterm/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

export interface UnstartedDoneScript {
  readonly threadId: ThreadId;
  readonly doneAt: DateTime.Utc;
}

/**
 * Threads whose Done script is queued or running. Marking a thread Done closes its terminals before
 * its script gets the server-wide slot, so storage cleanup keeps these worktrees until it does.
 * The queue is persisted until the script's command reaches a shell, so it survives a restart.
 */
export class PendingDoneScripts extends Context.Service<
  PendingDoneScripts,
  {
    readonly has: (threadId: ThreadId) => boolean;
    readonly track: (
      threadId: ThreadId,
    ) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    /** Done scripts that were queued but had not started when the server started. */
    readonly unstarted: ReadonlyArray<UnstartedDoneScript>;
    readonly enqueue: (threadId: ThreadId, doneAt: DateTime.Utc) => Effect.Effect<void>;
    /** Clears the queued script once it started or has nothing left to run. */
    readonly clear: (threadId: ThreadId, doneAt: DateTime.Utc) => Effect.Effect<void>;
  }
>()("supaterm/orchestration-v2/PendingDoneScripts") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Loaded while the server builds, so storage cleanup sees these before its first sweep.
  const rows = yield* sql<{ readonly threadId: string; readonly doneAt: string }>`
    SELECT thread_id AS "threadId", done_at AS "doneAt"
    FROM pending_done_scripts
    ORDER BY done_at
  `.pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("reading unstarted done scripts failed", { cause }).pipe(Effect.as([])),
    ),
  );
  const unstarted = rows.flatMap((row) => {
    const doneAt = DateTime.make(row.doneAt);
    return doneAt._tag === "Some"
      ? [{ threadId: ThreadId.make(row.threadId), doneAt: DateTime.toUtc(doneAt.value) }]
      : [];
  });
  // Mirrors the table, so a queued script keeps its worktree until it is cleared, not just while it runs.
  const queued = new Map<ThreadId, string>(
    unstarted.map((script) => [script.threadId, DateTime.formatIso(script.doneAt)]),
  );
  const counts = new Map<ThreadId, number>();
  return PendingDoneScripts.of({
    has: (threadId) => counts.has(threadId) || queued.has(threadId),
    track: (threadId) => (effect) =>
      Effect.acquireUseRelease(
        Effect.sync(() => counts.set(threadId, (counts.get(threadId) ?? 0) + 1)),
        () => effect,
        () =>
          Effect.sync(() => {
            const count = (counts.get(threadId) ?? 1) - 1;
            if (count === 0) counts.delete(threadId);
            else counts.set(threadId, count);
          }),
      ),
    unstarted,
    enqueue: Effect.fn("PendingDoneScripts.enqueue")(function* (threadId, doneAt) {
      const iso = DateTime.formatIso(doneAt);
      queued.set(threadId, iso);
      yield* sql`
        INSERT INTO pending_done_scripts (thread_id, done_at)
        VALUES (${threadId}, ${iso})
        ON CONFLICT (thread_id) DO UPDATE SET done_at = excluded.done_at
      `.pipe(Effect.ignore({ log: true }));
    }),
    // Only the Done mark it was queued for: a later one of the thread stays queued.
    clear: Effect.fn("PendingDoneScripts.clear")(function* (threadId, doneAt) {
      const iso = DateTime.formatIso(doneAt);
      if (queued.get(threadId) === iso) queued.delete(threadId);
      yield* sql`
        DELETE FROM pending_done_scripts
        WHERE thread_id = ${threadId} AND done_at = ${iso}
      `.pipe(Effect.ignore({ log: true }));
    }),
  });
});

export const layer = Layer.effect(PendingDoneScripts, make);
