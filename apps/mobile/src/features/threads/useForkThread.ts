import { resolveLatestForkTarget } from "@supaterm/client-runtime/state/threads";
import { FORK_UNAVAILABLE } from "@supaterm/client-runtime/state/composer-dispatch";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import { resolveThreadForkSource } from "@supaterm/client-runtime/state/thread-workflows";
import { ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { msg, useMessages } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { getQueuedRunEdit } from "../../state/queued-run-edit";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { waitForThreadShellReady, watchShownPage } from "./threadForkNavigation";

const pendingForks = new Set<string>();

interface ForkCommand {
  readonly isCurrent: () => boolean;
  readonly consume: () => boolean;
}

async function forkOnce(threadRef: ScopedThreadRef, fork: () => Promise<void>) {
  const key = scopedThreadKey(threadRef.environmentId, threadRef.threadId);
  if (pendingForks.has(key)) return;
  pendingForks.add(key);
  try {
    await fork();
  } finally {
    pendingForks.delete(key);
  }
}

/** Forks a thread from its latest forkable run and opens the fork if the user stayed on the source. */
export function useForkThread() {
  const messages = useMessages();
  const forkFromRun = useAtomCommand(threadEnvironment.forkFromRun, "fork thread");
  const selectDetail = useSelectWorkspaceDetail();
  return (threadRef: ScopedThreadRef, title: string, command?: ForkCommand) =>
    forkOnce(threadRef, async () => {
      const stillOnSourcePage = watchShownPage();
      const projection = appAtomRegistry.get(environmentThreadDetails.threadAtom(threadRef));
      const source = command
        ? await resolveLatestForkTarget(
            appAtomRegistry,
            environmentThreadDetails.latestForkTargetAtom(threadRef),
            threadEnvironment.loadEarlierHistory,
          )
        : projection && resolveThreadForkSource(projection.projection);
      if (!stillOnSourcePage()) return;
      if (command) {
        const key = scopedThreadKey(threadRef.environmentId, threadRef.threadId);
        if (getQueuedRunEdit(key) !== null || !command.isCurrent()) return;
        const current = appAtomRegistry.get(
          environmentThreadDetails.pendingRequestsAtom(threadRef),
        );
        if (current?.approvals.length || current?.userInputs.length) return;
      }
      if (!source) {
        if (command) Dialog.alert(messages(FORK_UNAVAILABLE));
        return;
      }
      if (command && !command.consume()) return;
      const { environmentId } = threadRef;
      const targetThreadId = ThreadId.make(uuidv4());
      const targetThreadRef = scopeThreadRef(environmentId, targetThreadId);
      const result = await forkFromRun({
        environmentId,
        input: {
          ...source,
          targetThreadId,
          title: messages(msg`${{ title }} fork`),
          creationSource: "mobile",
        },
      });
      if (result._tag !== "Success") return;
      const ready = await waitForThreadShellReady({
        read: () =>
          appAtomRegistry.get(environmentThreadShells.threadShellAtom(targetThreadRef)) !== null,
      });
      if (!ready) {
        Dialog.alert(
          messages(msg("Fork created")),
          messages(
            msg(
              "Its thread data did not reach this client. Reconnect and try opening it from the thread list.",
            ),
          ),
        );
        return;
      }
      if (!stillOnSourcePage()) return;
      selectDetail({ name: "Thread", params: { environmentId, threadId: targetThreadId } });
    });
}
