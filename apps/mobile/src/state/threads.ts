import { createChildThreadApprovalsAtom } from "@supaterm/client-runtime/state/thread-requests";
import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { enabledEnvironmentIds } from "@supaterm/client-runtime/state/connections";
import {
  createEnvironmentThreadDetailAtoms,
  createEnvironmentThreadShellAtoms,
  createEnvironmentThreadStateAtoms,
  createOptimisticMessagePins,
  createRunningThreadKeepAliveAtom,
  EMPTY_ENVIRONMENT_THREAD_STATE,
  type EnvironmentThreadState,
  createOlderDoneThreadAtoms,
  createThreadEnvironmentAtoms,
  createThreadFamilyAtoms,
} from "@supaterm/client-runtime/state/threads";
import { createSteadyShellAtoms } from "@supaterm/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@supaterm/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { environmentCatalog } from "../connection/catalog";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "./atom-registry";
import { pendingThreadCreationOutcomesAtom } from "./pending-thread-creation";
import { serverEnvironment } from "./server";
import { environmentShell } from "./shell";
import { environmentPresentations } from "./presentation";
import { threadOutboxManager } from "./thread-outbox";
import { createThreadDetailReadiness } from "./thread-detail-readiness";

export const threadFamilies = createThreadFamilyAtoms(
  connectionAtomRuntime,
  environmentShell.stateAtom,
);
export const olderDoneThreads = createOlderDoneThreadAtoms(
  connectionAtomRuntime,
  environmentShell.stateAtom,
);
const directThreadEnvironment = createThreadEnvironmentAtoms(
  connectionAtomRuntime,
  threadFamilies.snapshotAtom,
  environmentShell.statusAtom,
  environmentShell.commandHistoryAtom,
);
export const environmentThreadShells = createEnvironmentThreadShellAtoms({
  hiddenThreadTagsAtom: serverEnvironment.hiddenThreadTagsAtom,
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  connectionPhaseAtom: environmentPresentations.connectionPhaseAtom,
  snapshotAtom: directThreadEnvironment.snapshotAtom,
  shellStateAtom: environmentShell.stateValueAtom,
  threadFamilyAtom: threadFamilies.familyAtom,
  threadGroupsEnabledAtom: serverEnvironment.threadGroupsEnabledAtom,
});

const threadDetailReadyAtom = createThreadDetailReadiness({
  outcomesAtom: pendingThreadCreationOutcomesAtom,
  queuedMessagesAtom: threadOutboxManager.queuedMessagesByThreadKeyAtom,
});

const serverThreadStates = createEnvironmentThreadStateAtoms(
  connectionAtomRuntime,
  (environmentId, threadId) => threadDetailReadyAtom({ environmentId, threadId }),
);
const messagePins = createOptimisticMessagePins(serverThreadStates.stateAtom);
export const environmentThreads = { stateAtom: messagePins.stateAtom };
export const threadEnvironment = {
  ...directThreadEnvironment,
  pinMessage: messagePins.wrap(directThreadEnvironment.pinMessage, true),
  unpinMessage: messagePins.wrap(directThreadEnvironment.unpinMessage, false),
};
export const environmentThreadDetails = createEnvironmentThreadDetailAtoms(
  environmentThreads.stateAtom,
);

export const runningThreadKeepAliveAtom = createRunningThreadKeepAliveAtom({
  environmentIdsAtom: Atom.map(environmentCatalog.catalogValueAtom, (catalog) => [
    ...enabledEnvironmentIds(catalog),
  ]),
  threadsAtom: environmentThreadShells.environmentThreadsAtom,
  stateAtom: environmentThreads.stateAtom,
});
/** Counts the app's returns from the background; `App.tsx` adds them. */
export const foregroundReturnsAtom = Atom.make(0).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile-foreground-returns"),
);
/**
 * `flag` is true from the first mount of `mount` until its last unmount. The registry drops an
 * unmounted atom one task later, so a view that hands over to another in one commit keeps it true.
 */
function mountedFlag(label: string) {
  const flag = Atom.make(false).pipe(Atom.keepAlive, Atom.withLabel(label));
  const mount = Atom.make((get) => {
    const { registry } = get;
    registry.set(flag, true);
    // `get` is closed before finalizers run, so it cannot clear the flag.
    get.addFinalizer(() => registry.set(flag, false));
    return null;
  }).pipe(Atom.withLabel(`${label}-mount`));
  return { flag, mount };
}
const threadListOnScreen = mountedFlag("mobile-thread-list-on-screen");
const liveThreadRowView = mountedFlag("mobile-live-thread-row-view");
const noViewAtom = Atom.make(null).pipe(Atom.keepAlive, Atom.withLabel("mobile-no-view"));
const steadyShells = createSteadyShellAtoms({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  snapshotAtom: threadEnvironment.snapshotAtom,
  shellStateAtom: environmentShell.stateValueAtom,
  rowActionsAtom: threadEnvironment.rowActionsAtom,
  connectionStateAtom: environmentCatalog.stateAtom,
  foregroundAtom: foregroundReturnsAtom,
  onScreenAtom: Atom.make((get) => get(threadListOnScreen.flag) && !get(liveThreadRowView.flag)),
});
/**
 * True while lists show older rows than the client holds. After the app returns or an
 * environment reconnects, rows wait so that a list changes in one update, and once more for
 * environments that miss it, not once per environment. Requests and removals do not wait.
 */
export const steadyShellsHoldingAtom = steadyShells.holdingAtom;
/** The environments `steadyShellsHoldingAtom` holds rows for. */
export const steadyShellsHoldingEnvironmentIdsAtom = steadyShells.holdingEnvironmentIdsAtom;
/** Environments whose listed rows may be out of date, after a short delay; see client-runtime. */
export const staleThreadRowEnvironmentIdsAtom = steadyShells.staleRowEnvironmentIdsAtom;
/** The same, for hosts checking in rather than retrying: the header's syncing status. */
export const syncingThreadsEnvironmentIdsAtom = steadyShells.syncingEnvironmentIdsAtom;
/** The environment's socket has not answered since the app came back. */
export const unconfirmedEnvironmentAtom = steadyShells.unconfirmedAtom;

/** Shows every environment's latest rows now, for an action that plans from the list. */
export function showLatestThreadRows() {
  appAtomRegistry.update(steadyShells.latestRequestsAtom, (count) => count + 1);
}

/**
 * Marks a thread list on screen. While none is, rows show as they come, so a list the user
 * returns to shows the latest rows.
 */
export function useThreadListOnScreen(visible: boolean) {
  useAtomMount(visible ? threadListOnScreen.mount : noViewAtom);
}

/**
 * For a view that plans from the server's rows (Arrange): while it is mounted, rows show as they
 * come, as with no list on screen. A replay still waits until its environment is live.
 */
export function useLiveThreadRows() {
  useAtomMount(liveThreadRowView.mount);
}
const steadyNavigationShells = createEnvironmentThreadShellAtoms({
  hiddenThreadTagsAtom: serverEnvironment.hiddenThreadTagsAtom,
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  connectionPhaseAtom: environmentPresentations.connectionPhaseAtom,
  snapshotAtom: steadyShells.snapshotAtom,
  shellStateAtom: environmentShell.stateValueAtom,
  threadFamilyAtom: threadFamilies.familyAtom,
  threadGroupsEnabledAtom: serverEnvironment.threadGroupsEnabledAtom,
});
export const steadyNavigationThreadShellsAtom = steadyNavigationShells.navigationThreadShellsAtom;
/** Search lists read the live rows, so a match that arrives while searching shows. */
export const searchThreadShellsAtom = environmentThreadShells.liveNavigationThreadShellsAtom;
export const childThreadApprovalsAtom = createChildThreadApprovalsAtom({
  childThreadInputsAtom: environmentThreadShells.childThreadInputsAtom,
  pendingRequestsAtom: environmentThreadDetails.pendingRequestsAtom,
});

// Long enough for the opened screen to subscribe; its subscription keeps the thread after this.
const OPENING_THREAD_HOLD_MS = 3_000;

/**
 * Starts loading a thread being opened before its screen renders and subscribes, which
 * otherwise waits for navigation to commit.
 */
export function startOpeningEnvironmentThread(environmentId: EnvironmentId, threadId: ThreadId) {
  const release = appAtomRegistry.mount(environmentThreads.stateAtom(environmentId, threadId));
  setTimeout(release, OPENING_THREAD_HOLD_MS);
}

const EMPTY_THREAD_STATE_ATOM = Atom.make(AsyncResult.success(EMPTY_ENVIRONMENT_THREAD_STATE)).pipe(
  Atom.withLabel("mobile-environment-thread:empty"),
);

export function useEnvironmentThread(
  environmentId: EnvironmentId | null,
  threadId: ThreadId | null,
): EnvironmentThreadState {
  const result = useAtomValue(
    environmentId !== null && threadId !== null
      ? environmentThreads.stateAtom(environmentId, threadId)
      : EMPTY_THREAD_STATE_ATOM,
  );
  const state = AsyncResult.getOrElse(
    result,
    () => EMPTY_ENVIRONMENT_THREAD_STATE,
  ) as EnvironmentThreadState;
  return state;
}
