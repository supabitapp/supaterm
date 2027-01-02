import type { ThreadId } from "@supaterm/contracts/baseSchemas";
import type { PullRequestDetail } from "@supaterm/contracts/pullRequest";
import type { ThreadPullRequestKey } from "@supaterm/contracts/threadPullRequest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";

import { threadPullRequestKeyOf } from "../sourceControl/threadPullRequests.ts";

/** A merge or close an agent made, by a command or by Supaterm's own merge tool. */
export interface AgentPullRequestEnd {
  readonly matches: (key: ThreadPullRequestKey, state?: PullRequestDetail["state"]) => boolean;
  readonly succeeded: boolean;
  /** Set for Supaterm's own merge tool, which can outlive the run that called it. */
  readonly viaTool?: true;
}

/**
 * Each thread's merges and closes, by command item or Supaterm tool call. One stays while it runs and, if it succeeded,
 * until the read at its end is done. That read ends the watch without a wake, so a goal must not
 * pause for the watch meanwhile.
 */
export class AgentPullRequestEnds extends Context.Service<
  AgentPullRequestEnds,
  {
    readonly byThread: Map<ThreadId, Map<string, AgentPullRequestEnd>>;
    /**
     * Runs a merge a Supaterm tool makes for a thread. `named` holds the `threadPullRequestKeyOf` of
     * each pull request it merges. The tool reports it because providers can hide
     * the call from the timeline, as OpenCode does inside an `execute` script.
     */
    readonly trackMerge: <A, E, R>(
      threadId: ThreadId,
      named: ReadonlySet<string>,
      merge: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E, R>;
    /** Tool merges that ended and still need the read that lets them go. */
    readonly endedMerges: Queue.Dequeue<{ readonly threadId: ThreadId; readonly id: string }>;
  }
>()("supaterm/orchestration-v2/AgentPullRequestEnds") {}

const make = Effect.gen(function* () {
  const byThread = new Map<ThreadId, Map<string, AgentPullRequestEnd>>();
  const endedMerges = yield* Queue.unbounded<{ threadId: ThreadId; id: string }>();
  let calls = 0;
  return AgentPullRequestEnds.of({
    byThread,
    endedMerges,
    trackMerge: Effect.fn("AgentPullRequestEnds.trackMerge")(function* <A, E, R>(
      threadId: ThreadId,
      named: ReadonlySet<string>,
      merge: Effect.Effect<A, E, R>,
    ) {
      const id = `merge-tool:${++calls}`;
      const ends = byThread.get(threadId) ?? new Map<string, AgentPullRequestEnd>();
      byThread.set(threadId, ends);
      const end = {
        // Someone else may close what this call failed to merge, and that still wakes the thread.
        matches: (key, state) =>
          (state === undefined || state === "merged") && named.has(threadPullRequestKeyOf(key)),
        viaTool: true,
      } satisfies Partial<AgentPullRequestEnd>;
      ends.set(id, { ...end, succeeded: false });
      return yield* merge.pipe(
        Effect.onExit((exit) => {
          ends.set(id, { ...end, succeeded: Exit.isSuccess(exit) });
          return Queue.offer(endedMerges, { threadId, id });
        }),
      );
    }),
  });
});

export const layer = Layer.effect(AgentPullRequestEnds, make);
