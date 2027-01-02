import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../../state/atom-registry";

/** Captains whose hidden work the user asked to see. Not saved, so a captain opens clean. */
const shownCaptainActivityAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile-captain-activity-shown"),
);

export const useCaptainActivityShown = (threadKey: string | null): boolean =>
  useAtomValue(shownCaptainActivityAtom, (shown) => threadKey !== null && shown.has(threadKey));

export function setCaptainActivityShown(threadKey: string, shown: boolean): void {
  appAtomRegistry.update(shownCaptainActivityAtom, (current) => {
    const next = new Set(current);
    if (shown) next.add(threadKey);
    else next.delete(threadKey);
    return next;
  });
}
