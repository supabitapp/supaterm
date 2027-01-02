import type { EnvironmentId, ProjectId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ScopedProjectRef, ScopedThreadRef } from "@supaterm/contracts/environment";
import type {
  OrchestrationV2CaptainDeletion,
  OrchestrationV2GetCaptainDeletionInput,
} from "@supaterm/contracts/orchestrationV2";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { msg, part, plural, type M } from "gt-i18n";

import { runAtomCommand, type AtomCommand } from "./runtime.ts";

/** Every thread a confirmation deletes and how many captains are among them, or its projects. */
type CaptainDeletionTarget =
  | { readonly threads: ReadonlyArray<ScopedThreadRef>; readonly captains: number }
  | { readonly projects: ReadonlyArray<ScopedProjectRef> };

/**
 * What a delete confirmation adds for the captains it deletes: how many threads go with them. Those
 * are the threads they run on their own machine, and the server counts them, as clients hold no
 * archived thread and not every Done one. Null when nothing goes with them.
 */
export function createCaptainDeletionNote<E>(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly captainDeletion: AtomCommand<
    {
      readonly environmentId: EnvironmentId;
      readonly input: OrchestrationV2GetCaptainDeletionInput;
    },
    OrchestrationV2CaptainDeletion,
    E
  >;
}) {
  /** Null when a machine did not answer. */
  const read = async (
    target: CaptainDeletionTarget,
  ): Promise<OrchestrationV2CaptainDeletion | null> => {
    const byEnvironment = new Map<
      EnvironmentId,
      { readonly threadIds: Array<ThreadId>; readonly projectIds: Array<ProjectId> }
    >();
    const inputFor = (environmentId: EnvironmentId) => {
      const found = byEnvironment.get(environmentId) ?? { threadIds: [], projectIds: [] };
      byEnvironment.set(environmentId, found);
      return found;
    };
    if ("projects" in target) {
      for (const { environmentId, projectId } of target.projects)
        inputFor(environmentId).projectIds.push(projectId);
    } else {
      for (const { environmentId, threadId } of target.threads)
        inputFor(environmentId).threadIds.push(threadId);
    }
    const results = await Promise.all(
      [...byEnvironment].map(([environmentId, ids]) =>
        runAtomCommand(
          input.registry,
          input.captainDeletion,
          { environmentId, input: ids },
          { reportFailure: false },
        ),
      ),
    );
    let captains = 0;
    let threads = 0;
    for (const result of results) {
      if (!AsyncResult.isSuccess(result)) return null;
      captains += result.value.captains;
      threads += result.value.threads;
    }
    return { captains, threads };
  };

  return async (target: CaptainDeletionTarget, resolve: M): Promise<string | null> => {
    if (!("projects" in target) && target.captains === 0) return null;
    const deletion = await read(target);
    if (deletion === null) {
      return !("projects" in target) && target.captains === 1
        ? resolve(msg("Every thread that this captain runs is deleted with it."))
        : resolve(msg("Every thread that these captains run is deleted with them."));
    }
    const count = deletion.threads;
    if (count === 0) return null;
    return deletion.captains === 1
      ? resolve(
          msg`${plural(
            { count },
            {
              one: part`${{ count }} thread that this captain runs is deleted with it.`,
              other: part`${{ count }} threads that this captain runs are deleted with it.`,
            },
          )}`,
        )
      : resolve(
          msg`${plural(
            { count },
            {
              one: part`${{ count }} thread that these captains run is deleted with them.`,
              other: part`${{ count }} threads that these captains run are deleted with them.`,
            },
          )}`,
        );
  };
}
