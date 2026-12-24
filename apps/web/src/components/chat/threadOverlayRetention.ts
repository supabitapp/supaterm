import { scopedThreadKey } from "@supaterm/client-runtime/environment";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { AnyRouter } from "@tanstack/react-router";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useThreadPopoutStore } from "../../threadPopoutStore";

import { readShownThreadKeys } from "../../chatPanes/shownThreads";
import { useChatPaneStore } from "../../chatPanes/store";

/**
 * Chat overlays (dialogs, media previews) are opened for one thread and must not
 * outlive every route and pane that shows it. Overlay modules register here when
 * they load, so the route listener can drop them without importing the overlays.
 */
type Retainer = (shownThreadKeys: ReadonlySet<string>) => void;
const retainers: Retainer[] = [];
const chatRetainers: Retainer[] = [];

export function registerThreadOverlay(retain: Retainer) {
  retainers.push(retain);
}

export function registerChatOverlay(retain: Retainer) {
  chatRetainers.push(retain);
}

export function retainThreadOverlays(
  shownThreadKeys: ReadonlySet<string>,
  shownChatKeys = shownThreadKeys,
): void {
  for (const retain of retainers) retain(shownThreadKeys);
  for (const retain of chatRetainers) retain(shownChatKeys);
}

let readShownChatKeys = (): ReadonlySet<string> => new Set();

export function retainChatOverlays(keep: (threadKey: string) => boolean): void {
  const kept = new Set([...readShownChatKeys()].filter(keep));
  for (const retain of chatRetainers) retain(kept);
}

/** Chat overlays and find belong to the thread they were opened in, so a thread off screen drops them. */
export function startThreadOverlayRetention(router: AnyRouter): () => void {
  const readShown = () => readShownThreadKeys(router);
  readShownChatKeys = readShown;
  const retain = () => retainThreadOverlays(readShown());
  const unsubscribes = [
    router.subscribe("onResolved", retain),
    useChatPaneStore.subscribe(retain),
    useThreadPopoutStore.subscribe((next, previous) => {
      if (next.popouts === previous.popouts) return;
      const shown = readShownThreadKeys(router);
      const chats = new Set(shown);
      for (const popout of previous.popouts) {
        if (!next.popouts.includes(popout)) chats.delete(popout.key);
      }
      retainThreadOverlays(shown, chats);
    }),
  ];
  return () => {
    if (readShownChatKeys === readShown) readShownChatKeys = () => new Set();
    for (const unsubscribe of unsubscribes) unsubscribe();
  };
}

/** Even the same thread can open the dialog again from another window. */
export function createThreadDialog(label: string) {
  type Request = { readonly id: number; readonly threadRef: ScopedThreadRef };
  const atom = Atom.make<Request | null>(null).pipe(Atom.keepAlive, Atom.withLabel(label));
  let id = 0;
  function open(threadRef: ScopedThreadRef) {
    appAtomRegistry.set(atom, { id: ++id, threadRef });
  }
  function close(request: Request) {
    if (appAtomRegistry.get(atom) === request) appAtomRegistry.set(atom, null);
  }
  registerThreadOverlay((shown) => {
    const request = appAtomRegistry.get(atom);
    if (request && !shown.has(scopedThreadKey(request.threadRef))) close(request);
  });
  return { atom, open, close };
}
