import type { ThreadId } from "@supaterm/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/**
 * Threads whose Done script is queued or running. Marking a thread Done closes its terminals before
 * its script gets the server-wide slot, so storage cleanup keeps these worktrees until it does.
 */
export class PendingDoneScripts extends Context.Service<
  PendingDoneScripts,
  {
    readonly has: (threadId: ThreadId) => boolean;
    readonly track: (
      threadId: ThreadId,
    ) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  }
>()("supaterm/orchestration-v2/PendingDoneScripts") {}

export const layer = Layer.sync(PendingDoneScripts, () => {
  const counts = new Map<ThreadId, number>();
  return {
    has: (threadId) => counts.has(threadId),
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
  };
});
