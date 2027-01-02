import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import {
  isProviderNativeSubagentThread,
  type OrchestrationV2ThreadShell,
} from "@supaterm/contracts/orchestrationV2";
import type * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { msg, part, plural, type M } from "gt-i18n";

import { threadKey } from "./entities.ts";
import { threadFamilyRead, type createThreadFamilyAtoms } from "./threadFamilies.ts";

type IsCounted = (thread: OrchestrationV2ThreadShell, captain: ScopedThreadRef) => boolean;

/**
 * What a delete confirmation adds for the captains it deletes: how many threads go with them. Those
 * are the threads they run on their own machine. Null when nothing goes with them. `counted` names
 * the threads that the confirmation counts already.
 */
export function createCaptainDeletionNote(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly families: Pick<
    ReturnType<typeof createThreadFamilyAtoms>,
    "familyAtom" | "readWithFamily"
  >;
  readonly descendantSubagentsAtom: (
    captain: ScopedThreadRef,
  ) => Atom.Atom<ReadonlyArray<OrchestrationV2ThreadShell>>;
}) {
  const { registry, families, descendantSubagentsAtom } = input;

  /** Null when the threads could not be read. */
  const countThreads = async (captains: ReadonlyArray<ScopedThreadRef>, counted?: IsCounted) => {
    const workers = new Set<string>();
    const read = await Promise.all(
      captains.map((captain) => {
        const { environmentId, threadId } = captain;
        // The list leaves out threads that finished, so this asks for all of them.
        return families.readWithFamily(registry, environmentId, threadId, () => {
          for (const thread of registry.get(descendantSubagentsAtom(captain))) {
            if (!isProviderNativeSubagentThread(thread) && !counted?.(thread, captain)) {
              workers.add(threadKey({ environmentId, threadId: thread.id }));
            }
          }
          return (
            threadFamilyRead(registry.get(families.familyAtom(environmentId, threadId))) ===
            "settled"
          );
        });
      }),
    );
    return read.every(Boolean) ? workers.size : null;
  };

  return async (
    captains: ReadonlyArray<ScopedThreadRef>,
    resolve: M,
    counted?: IsCounted,
  ): Promise<string | null> => {
    if (captains.length === 0) return null;
    const count = await countThreads(captains, counted);
    if (count === 0) return null;
    if (count === null) {
      return captains.length === 1
        ? resolve(msg("Every thread that this captain runs is deleted with it."))
        : resolve(msg("Every thread that these captains run is deleted with them."));
    }
    return captains.length === 1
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
