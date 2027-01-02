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

/**
 * Every thread a confirmation deletes, or its projects, and how many captains this client knows
 * among them.
 */
type CaptainDeletionTarget = { readonly captains: number } & (
  | { readonly threads: ReadonlyArray<ScopedThreadRef> }
  | { readonly projects: ReadonlyArray<ScopedProjectRef> }
);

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
  /** How many threads go along, or null when a machine did not answer. */
  const read = async (target: CaptainDeletionTarget): Promise<number | null> => {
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
    let threads = 0;
    for (const result of results) {
      if (!AsyncResult.isSuccess(result)) return null;
      threads += result.value.threads;
    }
    return threads;
  };

  return async (target: CaptainDeletionTarget, resolve: M): Promise<string | null> => {
    const { captains } = target;
    const inProjects = "projects" in target;
    if (!inProjects && captains === 0) return null;
    const count = await read(target);
    if (count === null) {
      // An unreachable machine with no known captain has nothing to warn about.
      if (captains === 0) return null;
      return captains === 1
        ? resolve(msg("Every thread that this captain runs is deleted with it."))
        : resolve(msg("Every thread that these captains run is deleted with them."));
    }
    if (count === 0) return null;
    // The captains can be in other projects, so this names none.
    if (inProjects) {
      return resolve(
        msg`${plural(
          { count },
          {
            one: part`${{ count }} thread that a captain runs is deleted too.`,
            other: part`${{ count }} threads that captains run are deleted too.`,
          },
        )}`,
      );
    }
    return captains === 1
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
