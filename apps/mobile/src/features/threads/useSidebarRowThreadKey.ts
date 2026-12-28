import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey } from "@supaterm/client-runtime/environment";
import { resolveListedAncestorThreadRef } from "@supaterm/client-runtime/state/threads";
import * as Atom from "effect/reactivity/Atom";

import { scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadShells } from "../../state/threads";

const NULL_ROW_KEY_ATOM = Atom.make<string | null>(null);

// Deriving the resolved key inside an atom family avoids subscribing to the full shell list when
// no row is selected (phone portrait) and avoids re-rendering on shell frames that do not change
// the open thread's listed ancestor row.
const sidebarRowThreadKeyAtom = Atom.family((openThreadKey: string) =>
  Atom.make((get): string => {
    const openThreadRef = parseScopedThreadKey(openThreadKey);
    if (openThreadRef === null) return openThreadKey;
    const threads = get(environmentThreadShells.quietThreadShellsAtom);
    const rowRef = resolveListedAncestorThreadRef(openThreadRef, threads);
    return scopedThreadKey(rowRef.environmentId, rowRef.threadId);
  }),
);

export function readSidebarRowThreadKey(openThreadKey: string) {
  return appAtomRegistry.get(sidebarRowThreadKeyAtom(openThreadKey));
}

/** An open subagent, side chat or delegated task has no row; its listed ancestor's row is selected. */
export function useSidebarRowThreadKey(openThreadKey: string | null): string | null {
  return useAtomValue(
    openThreadKey === null ? NULL_ROW_KEY_ATOM : sidebarRowThreadKeyAtom(openThreadKey),
  );
}
