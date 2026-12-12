import { supportsThreadHandoff } from "@supaterm/client-runtime/link-request";
import { createThreadHandoffEnvironmentAtoms } from "@supaterm/client-runtime/state/peerLinks";
import type { EnvironmentId } from "@supaterm/contracts";
import { Atom } from "effect/reactivity";

import { createThreadDialog } from "../components/chat/threadOverlayRetention";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentPresentations } from "./presentation";

export const threadHandoffEnvironment = createThreadHandoffEnvironmentAtoms(connectionAtomRuntime);

export const canMoveThreadsAtom = Atom.family((environmentId: EnvironmentId | null) =>
  Atom.make(
    (get) =>
      environmentId !== null &&
      supportsThreadHandoff(get(environmentPresentations.serverConfigsAtom).get(environmentId)) &&
      get(threadHandoffEnvironment.start.permissionAtom(environmentId)),
  ).pipe(Atom.withLabel(`thread-handoff:available:${environmentId}`)),
);

export function readCanMoveThreads(environmentId: EnvironmentId): boolean {
  return appAtomRegistry.get(canMoveThreadsAtom(environmentId));
}

export const threadHandoffDialog = createThreadDialog("thread-handoff:dialog-thread");
export const openThreadHandoffDialog = threadHandoffDialog.open;

export const dismissedThreadHandoffsAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
  Atom.withLabel("thread-handoff:dismissed"),
);
