import { ThreadId } from "@supaterm/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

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
    /** Whether this Done mark's script still waits: another thread's script may have covered it. */
    readonly isQueued: (threadId: ThreadId, doneAt: DateTime.Utc) => boolean;
    readonly track: (
      threadId: ThreadId,
    ) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    /** Done scripts that were queued but had not started when the server started. */
    readonly unstarted: ReadonlyArray<UnstartedDoneScript>;
    /**
     * Marks the Done mark's script queued if the Done write persisted it. A move deletes the row
     * first, and re-inserting it here would run the script in the folder it moved to.
     */
    readonly enqueue: (
      threadId: ThreadId,
      doneAt: DateTime.Utc,
    ) => Effect.Effect<boolean, SqlError.SqlError>;
    /** Clears the queued script once it started or has nothing left to run. */
    readonly clear: (threadId: ThreadId, doneAt: DateTime.Utc) => Effect.Effect<void>;
    /** Whether the table still queues it: a workspace move deletes the row in its own write. */
    readonly isPersisted: (threadId: ThreadId) => Effect.Effect<boolean, SqlError.SqlError>;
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
    isQueued: (threadId, doneAt) => queued.get(threadId) === DateTime.formatIso(doneAt),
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
      const rows = yield* sql`
        SELECT 1 FROM pending_done_scripts WHERE thread_id = ${threadId} AND done_at = ${iso}
      `;
      if (rows.length === 0) return false;
      queued.set(threadId, iso);
      return true;
    }),
    // Only the Done mark it was queued for: a later one of the thread stays queued.
    clear: Effect.fn("PendingDoneScripts.clear")(function* (threadId, doneAt) {
      const iso = DateTime.formatIso(doneAt);
      yield* sql`
        DELETE FROM pending_done_scripts
        WHERE thread_id = ${threadId} AND done_at = ${iso}
      `.pipe(
        Effect.retry({ times: 2 }),
        // Keep protecting the worktree if the durable dequeue fails.
        Effect.tap(() =>
          Effect.sync(() => {
            if (queued.get(threadId) === iso) queued.delete(threadId);
          }),
        ),
        Effect.ignore({ log: true }),
      );
    }),
    isPersisted: Effect.fn("PendingDoneScripts.isPersisted")(function* (threadId) {
      const rows = yield* sql`SELECT 1 FROM pending_done_scripts WHERE thread_id = ${threadId}`;
      return rows.length > 0;
    }),
  });
});

export const layer = Layer.effect(PendingDoneScripts, make);
