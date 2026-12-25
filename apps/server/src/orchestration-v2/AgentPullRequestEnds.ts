import type { ThreadId } from "@supaterm/contracts/baseSchemas";
import type { PullRequestDetail } from "@supaterm/contracts/pullRequest";
import type { ThreadPullRequestKey } from "@supaterm/contracts/threadPullRequest";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";

/** A merge or close command an agent ran, with the pull requests it names. */
export interface AgentPullRequestEnd {
  readonly matches: (key: ThreadPullRequestKey, state?: PullRequestDetail["state"]) => boolean;
  readonly succeeded: boolean;
}

/**
 * Each thread's merge and close commands, by item. One stays while it runs and, if it succeeded,
 * until the read at its end is done. That read ends the watch without a wake, so a goal must not
 * pause for the watch meanwhile.
 */
export class AgentPullRequestEnds extends Context.Service<
  AgentPullRequestEnds,
  { readonly byThread: Map<ThreadId, Map<string, AgentPullRequestEnd>> }
>()("supaterm/orchestration-v2/AgentPullRequestEnds") {}

export const layer = Layer.sync(AgentPullRequestEnds, () => ({ byThread: new Map() }));
