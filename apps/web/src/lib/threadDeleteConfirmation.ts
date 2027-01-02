import { scopedThreadKey } from "@supaterm/client-runtime/environment";
import { createCaptainDeletionNote } from "@supaterm/client-runtime/state/threads";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { readSideChats, readThreadShell } from "../state/entities";
import { environmentThreadShells, threadFamilies } from "../state/threads";
import { readArchivedThreadShell } from "./archivedThreadsState";
import { mSource, msg, plural, part, type M } from "gt-react";

/** What removing these captains takes along, for a confirmation. Null when that is nothing. */
export const captainDeletionNote = createCaptainDeletionNote({
  registry: appAtomRegistry,
  families: threadFamilies,
  descendantSubagentsAtom: environmentThreadShells.descendantSubagentsAtom,
});

/**
 * Deleting a thread deletes its side chats too, and deleting a captain the threads it runs, so the
 * confirmation counts them.
 */
export async function threadDeleteConfirmation(
  input: {
    readonly title: string | null;
    readonly threadRefs: ReadonlyArray<ScopedThreadRef>;
  },
  m: M = mSource,
): Promise<string> {
  const sideChats = input.threadRefs.reduce((total, ref) => total + readSideChats(ref).length, 0);
  const count = input.threadRefs.length;
  const question =
    sideChats === 0
      ? count !== 1
        ? m(msg`Delete ${{ count }} threads?`)
        : input.title === null
          ? m(msg("Delete this thread?"))
          : m(msg`Delete thread "${{ title: input.title }}"?`)
      : count !== 1
        ? m(
            msg`${plural({ sideChats }, { one: part`Delete ${{ count }} threads and ${{ sideChats }} side chat?`, other: part`Delete ${{ count }} threads and ${{ sideChats }} side chats?` })}`,
          )
        : input.title === null
          ? m(
              msg`${plural({ sideChats }, { one: part`Delete this thread and ${{ sideChats }} side chat?`, other: part`Delete this thread and ${{ sideChats }} side chats?` })}`,
            )
          : m(
              msg`${plural({ sideChats }, { one: part`Delete thread "${{ title: input.title }}" and ${{ sideChats }} side chat?`, other: part`Delete thread "${{ title: input.title }}" and ${{ sideChats }} side chats?` })}`,
            );
  const deleted = new Set(input.threadRefs.map(scopedThreadKey));
  const captainNote = await captainDeletionNote(
    input.threadRefs.filter(
      (ref) => (readThreadShell(ref) ?? readArchivedThreadShell(ref))?.captain != null,
    ),
    m,
    (thread, { environmentId }) =>
      deleted.has(scopedThreadKey({ environmentId, threadId: thread.id })),
  );
  return [
    question,
    ...(captainNote === null ? [] : [captainNote]),
    count === 1
      ? m(msg("This permanently clears conversation history for this thread."))
      : m(msg("This permanently clears conversation history for these threads.")),
  ].join("\n");
}
