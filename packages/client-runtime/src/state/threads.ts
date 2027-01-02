import type {
  EnvironmentId as EnvironmentIdType,
  ThreadId as ThreadIdType,
} from "@supaterm/contracts/baseSchemas";
import {
  isOrchestrationV2RunInterruptible,
  type OrchestrationV2ThreadShell,
} from "@supaterm/contracts/orchestrationV2";
import type { ServerSettings } from "@supaterm/contracts/settings";
import { resolveProjectSettings } from "@supaterm/shared/projectSettings";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Atom from "effect/reactivity/Atom";

import { parseThreadKey, threadKey } from "./entities.ts";
import * as EnvironmentThreads from "./environmentThreads.ts";
import { EMPTY_ENVIRONMENT_THREAD_STATE } from "./threadState.ts";

export function countThreadsForRestart(
  threads: ReadonlyArray<Pick<OrchestrationV2ThreadShell, "projectId" | "status">>,
  settings: ServerSettings | null,
) {
  let stopped = 0;
  let continuing = 0;
  for (const thread of threads) {
    if (!isOrchestrationV2RunInterruptible(thread.status)) continue;
    if (
      settings &&
      resolveProjectSettings(settings, thread.projectId).settings.continueThreadsAfterServerUpdate
    ) {
      continuing++;
    } else {
      stopped++;
    }
  }
  return { stopped, continuing };
}

export function createEnvironmentThreadStateAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentThreads.EnvironmentThreads | R, E>,
  canLoadAtom?: (environmentId: EnvironmentIdType, threadId: ThreadIdType) => Atom.Atom<boolean>,
) {
  const makeFamily = (label: string, options?: { readonly background: boolean }) =>
    Atom.family((key: string) => {
      const ref = parseThreadKey(key);
      return runtime
        .atom(
          (get) =>
            canLoadAtom !== undefined && !get(canLoadAtom(ref.environmentId, ref.threadId))
              ? Stream.fromEffect(
                  Effect.flatMap(EnvironmentThreads.EnvironmentThreads, (threads) =>
                    threads.forgetResume(ref),
                  ).pipe(Effect.as(EMPTY_ENVIRONMENT_THREAD_STATE)),
                )
              : Stream.unwrap(
                  Effect.map(EnvironmentThreads.EnvironmentThreads, (threads) =>
                    threads.changes(ref, options),
                  ),
                ),
          { initialValue: EMPTY_ENVIRONMENT_THREAD_STATE },
        )
        .pipe(Atom.setIdleTTL(0), Atom.withLabel(`${label}:${key}`));
    });
  const family = makeFamily("environment-thread-state");
  const backgroundFamily = makeFamily("environment-thread-background-state", { background: true });

  return {
    stateAtom: (environmentId: EnvironmentIdType, threadId: ThreadIdType) =>
      family(threadKey({ environmentId, threadId })),
    /** The same state for a reader that shows it to nobody, such as a keep-alive. */
    backgroundStateAtom: (environmentId: EnvironmentIdType, threadId: ThreadIdType) =>
      backgroundFamily(threadKey({ environmentId, threadId })),
  };
}

export { threadErrorText } from "./environmentThreads.ts";
export * as EnvironmentThreads from "./environmentThreads.ts";
export * as ThreadCommandQueue from "./threadCommandQueue.ts";
export * as ThreadShellUpdates from "./threadShellUpdates.ts";
export * from "./archivedThreads.ts";
export * from "./checkpointDiff.ts";
export * as BoundedThreadSnapshotLoader from "./boundedThreadSnapshotHttp.ts";
export * as ThreadHistoryController from "./threadHistoryController.ts";
export type { ThreadHistoryLoadEarlierResult } from "./threadHistoryController.ts";
export * from "./threadHistoryAutoLoad.ts";
export * from "./threadHistoryMerge.ts";
export * from "./threadSnapshotHttp.ts";
export * from "./composerPathSearch.ts";
export * from "./threadCommands.ts";
export * from "./threadFeedback.ts";
export * from "./threadDetail.ts";
export * from "./threadKeepAlive.ts";
export * from "./threadFamilies.ts";
export * from "./captainDeletion.ts";
export * from "./olderDoneThreads.ts";
export * from "./threadShell.ts";
export * from "./threadState.ts";
export * from "./threadMessagePins.ts";
export { withOptimisticQueueMove } from "./threadQueueMoves.ts";
export { withOptimisticQueueRemoval } from "./threadQueueRemovals.ts";
export * from "./threadTagFilter.ts";
export * from "./idleThreadPages.ts";
