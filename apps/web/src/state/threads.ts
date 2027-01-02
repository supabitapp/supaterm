import {
  createCaptainRequestAtoms,
  createRunningCaptainAtom,
} from "@supaterm/client-runtime/state/captain";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import { scopedThreadKey } from "@supaterm/client-runtime/environment";
import {
  type EnvironmentCatalogState,
  enabledEnvironmentIds,
} from "@supaterm/client-runtime/state/connections";
import { arrayElementsEqual } from "@supaterm/client-runtime/state/entities";
import {
  createEnvironmentThreadDetailAtoms,
  createEnvironmentThreadShellAtoms,
  createEnvironmentThreadStateAtoms,
  startIdleThreadPageSaver,
  createOptimisticMessagePins,
  withOptimisticQueueMove,
  createRunningThreadKeepAliveAtom,
  createOlderDoneThreadAtoms,
} from "@supaterm/client-runtime/state/threads";
import { isBranchPullRequestLinkedElsewhere } from "@supaterm/client-runtime/thread-pull-requests";
import { type AtomCommand, runAtomCommand } from "@supaterm/client-runtime/state/runtime";
import { withOptimisticThreadCreations } from "@supaterm/client-runtime/state/thread-creation";
import { createChildThreadApprovalsAtom } from "@supaterm/client-runtime/state/thread-requests";
import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";

import { environmentCatalog } from "../connection/catalog";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { isDesktopLocalConnectionTarget } from "../connection/desktopLocal";
import { connectionAtomRuntime } from "../connection/runtime";
import { directThreadEnvironment, threadFamilies } from "./threadCommands";
import { createThreadDetailReadiness } from "./threadDetailReadiness";
import { undeliveredCreationShell } from "./pendingThreadCreation";
import { webThreadOutbox } from "./threadOutbox";
import { serverEnvironment } from "./server";
import { environmentShell } from "./shell";
import { environmentPresentations } from "./presentation";

export { threadFamilies };
export const olderDoneThreads = createOlderDoneThreadAtoms(
  connectionAtomRuntime,
  environmentShell.stateAtom,
  {
    catalogValueAtom: environmentCatalog.catalogValueAtom,
    hiddenThreadTagsAtom: serverEnvironment.hiddenThreadTagsAtom,
  },
);
export const environmentThreadShells = createEnvironmentThreadShellAtoms({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  connectionPhaseAtom: environmentPresentations.connectionPhaseAtom,
  snapshotAtom: directThreadEnvironment.snapshotAtom,
  shellStateAtom: environmentShell.stateValueAtom,
  threadFamilyAtom: threadFamilies.familyAtom,
  // Deferred because thread details are built from these shells below.
  subagentsSourceAtom: (ref) => environmentThreadDetails.subagentsSourceAtom(ref),
  hiddenThreadTagsAtom: serverEnvironment.hiddenThreadTagsAtom,
  threadGroupsEnabledAtom: serverEnvironment.threadGroupsEnabledAtom,
});

const threadDetailReadyAtom = createThreadDetailReadiness(environmentThreadShells.threadShellAtom);
const environmentThreads = createEnvironmentThreadStateAtoms(
  connectionAtomRuntime,
  (environmentId, threadId) => threadDetailReadyAtom({ environmentId, threadId }),
);
export const environmentThreadStateAtom = environmentThreads.stateAtom;
const messagePins = createOptimisticMessagePins(environmentThreads.stateAtom);
export const environmentThreadDetails = createEnvironmentThreadDetailAtoms(messagePins.stateAtom);
type Triage = "mark-done" | "reopen" | "snooze" | "unsnooze" | "pin";
/** The last one pressed in each thread, until its reply. */
const pendingTriages = new Map<string, { readonly action: Triage }>();
/** False once another press came in between: mark done, reopen or pin, mark done must all be sent. */
export const isLatestPendingTriage = (thread: ScopedThreadRef, action: Triage) =>
  pendingTriages.get(scopedThreadKey(thread))?.action === action;
/** Records a press before its command is sent. Call the result once the press is over. */
export const beginTriage = (thread: ScopedThreadRef, action: Triage) => {
  const key = scopedThreadKey(thread);
  const press = { action };
  pendingTriages.set(key, press);
  return () => {
    if (pendingTriages.get(key) === press) pendingTriages.delete(key);
  };
};
const triage = <Input extends { readonly threadId: ThreadId }, A, E>(
  action: Triage,
  command: AtomCommand<{ readonly environmentId: EnvironmentId; readonly input: Input }, A, E>,
): typeof command => ({
  ...command,
  run: (registry, target) => {
    const finish = beginTriage({ ...target, threadId: target.input.threadId }, action);
    return command.run(registry, target).pipe(Effect.ensuring(Effect.sync(finish)));
  },
});
export const threadEnvironment = {
  ...directThreadEnvironment,
  markDone: triage("mark-done", directThreadEnvironment.markDone),
  reopen: triage("reopen", directThreadEnvironment.reopen),
  snooze: triage("snooze", directThreadEnvironment.snooze),
  unsnooze: triage("unsnooze", directThreadEnvironment.unsnooze),
  // Pinning reopens and wakes the thread.
  pin: triage("pin", directThreadEnvironment.pin),
  reorderQueuedRun: withOptimisticQueueMove(
    directThreadEnvironment.reorderQueuedRun,
    environmentThreadDetails.stateAtom,
    environmentShell.commandHistoryAtom,
  ),
  pinMessage: messagePins.wrap(directThreadEnvironment.pinMessage, true),
  unpinMessage: messagePins.wrap(directThreadEnvironment.unpinMessage, false),
};
export const childThreadApprovalsAtom = createChildThreadApprovalsAtom({
  childThreadInputsAtom: environmentThreadShells.childThreadInputsAtom,
  pendingRequestsAtom: environmentThreadDetails.pendingRequestsAtom,
});

export const { captainRequestThreadsAtom, captainRequestsAtom, shownCaptainRequestAtom } =
  createCaptainRequestAtoms({
    captainThreadInputsAtom: environmentThreadShells.captainThreadInputsAtom,
    threadShellAtom: environmentThreadShells.threadShellAtom,
    pendingRequestsAtom: environmentThreadDetails.pendingRequestsAtom,
    quietThreadAtom: environmentThreadDetails.quietThreadAtom,
    assistantMessageTextAtom: environmentThreadDetails.assistantMessageTextAtom,
  });
export const runningCaptainAtom = createRunningCaptainAtom({
  threadShellAtom: environmentThreadShells.quietThreadShellAtom,
});

// A send waits on local storage before startTurn runs; its outbox entry shows the thread meanwhile.
const sidebarSnapshotAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) =>
    withOptimisticThreadCreations(
      get(directThreadEnvironment.sidebarSnapshotAtom(environmentId)),
      get(webThreadOutbox.entriesAtom).flatMap((entry) =>
        entry.payload.environmentId === environmentId
          ? (undeliveredCreationShell(entry) ?? [])
          : [],
      ),
    ),
  ),
);
export const sidebarThreadShells = createEnvironmentThreadShellAtoms({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  connectionPhaseAtom: environmentPresentations.connectionPhaseAtom,
  snapshotAtom: sidebarSnapshotAtom,
  shellStateAtom: environmentShell.stateValueAtom,
  threadFamilyAtom: threadFamilies.familyAtom,
  hiddenThreadTagsAtom: serverEnvironment.hiddenThreadTagsAtom,
  threadGroupsEnabledAtom: serverEnvironment.threadGroupsEnabledAtom,
});

export function useBranchPullRequestLinkedElsewhere(
  environmentId: EnvironmentId,
  thread: Pick<EnvironmentThreadShell, "projectId" | "worktreePath" | "pullRequests"> | null,
  pr: { readonly url: string; readonly number: number } | null | undefined,
): boolean {
  return useAtomValue(
    threadEnvironment.snapshotAtom(environmentId),
    (snapshot) =>
      snapshot !== null &&
      thread !== null &&
      pr != null &&
      isBranchPullRequestLinkedElsewhere(snapshot.threads, thread, pr),
  );
}

/**
 * Keep-alive only targets desktop-managed local backends (primary and local WSL):
 * local loopback streams preserve instant thread switches without burning wire
 * bandwidth on remote, relay, or SSH-tunnel environments.
 */
export function localKeepAliveEnvironmentIds(
  catalog: EnvironmentCatalogState,
): ReadonlyArray<EnvironmentId> {
  const environmentIds: Array<EnvironmentId> = [];
  for (const environmentId of enabledEnvironmentIds(catalog)) {
    const entry = catalog.entries.get(environmentId);
    if (
      entry !== undefined &&
      (entry.target._tag === "PrimaryConnectionTarget" ||
        isDesktopLocalConnectionTarget(entry.target))
    ) {
      environmentIds.push(environmentId);
    }
  }
  return environmentIds;
}

export function createLocalKeepAliveEnvironmentIdsAtom(
  catalogValueAtom: Atom.Atom<EnvironmentCatalogState>,
) {
  let previous: ReadonlyArray<EnvironmentId> = [];
  return Atom.make((get): ReadonlyArray<EnvironmentId> => {
    const next = localKeepAliveEnvironmentIds(get(catalogValueAtom));
    if (arrayElementsEqual(previous, next)) return previous;
    previous = next;
    return next;
  }).pipe(Atom.withLabel("web-local-keep-alive-environment-ids"));
}

export const runningThreadKeepAliveAtom = createRunningThreadKeepAliveAtom({
  environmentIdsAtom: createLocalKeepAliveEnvironmentIdsAtom(environmentCatalog.catalogValueAtom),
  threadsAtom: environmentThreadShells.environmentThreadsAtom,
  stateAtom: environmentThreads.backgroundStateAtom,
});

/** Saves each listed thread's latest page as it stops working, whatever screen shows. */
export const installIdleThreadPages = () =>
  startIdleThreadPageSaver({
    registry: appAtomRegistry,
    threadsAtom: environmentThreadShells.liveNavigationThreadShellsAtom,
    save: ({ environmentId, threadId }) =>
      runAtomCommand(
        appAtomRegistry,
        threadEnvironment.saveLatestPage,
        { environmentId, input: { threadId } },
        { reportFailure: false },
      ),
  });
