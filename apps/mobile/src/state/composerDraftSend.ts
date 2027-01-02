import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { useEffect } from "react";

import { appAtomRegistry } from "./atom-registry";

interface DraftSender {
  readonly draftKey: string;
  readonly send: () => void;
}

/** Composers that can send their draft right now. */
const draftSendersAtom = Atom.make<ReadonlyArray<DraftSender>>([]).pipe(Atom.keepAlive);

export function useCanSendDraft(draftKey: string): boolean {
  return useAtomValue(draftSendersAtom, (senders) =>
    senders.some((sender) => sender.draftKey === draftKey),
  );
}

/** Sends a draft through its composer, for a screen above it that just wrote into that draft. */
export function requestDraftSend(draftKey: string): void {
  appAtomRegistry
    .get(draftSendersAtom)
    .findLast((sender) => sender.draftKey === draftKey)
    ?.send();
}

/** Lets screens above this composer send its draft; null while it cannot. */
export function useDraftSender(draftKey: string, send: (() => void) | null): void {
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- registers this composer where a screen above it can find it
  useEffect(() => {
    if (send === null) return;
    const sender: DraftSender = { draftKey, send };
    appAtomRegistry.update(draftSendersAtom, (senders) => [...senders, sender]);
    return () =>
      appAtomRegistry.update(draftSendersAtom, (senders) =>
        senders.filter((entry) => entry !== sender),
      );
  }, [draftKey, send]);
}
