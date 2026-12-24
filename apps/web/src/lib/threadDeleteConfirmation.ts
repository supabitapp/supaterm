import type { ScopedThreadRef } from "@supaterm/contracts/environment";

import { readSideChats } from "../state/entities";
import { mSource, msg, plural, part, type M } from "gt-react";

/** Deleting a thread deletes its side chats too, so the confirmation counts them. */
export function threadDeleteConfirmation(
  input: {
    readonly title: string | null;
    readonly threadRefs: ReadonlyArray<ScopedThreadRef>;
  },
  m: M = mSource,
): string {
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
  return [
    question,
    count === 1
      ? m(msg("This permanently clears conversation history for this thread."))
      : m(msg("This permanently clears conversation history for these threads.")),
  ].join("\n");
}
