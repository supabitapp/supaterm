import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import { resolveThreadForkSource } from "@supaterm/client-runtime/state/thread-workflows";
import { type ScopedThreadRef, ThreadId } from "@supaterm/contracts";
import { msg, useMessages } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { waitForThreadShellReady, watchShownPage } from "./threadForkNavigation";

const pendingForks = new Set<string>();

/** Forks a thread from its latest forkable run and opens the fork if the user stayed on the source. */
export function useForkThread() {
  const messages = useMessages();
  const forkFromRun = useAtomCommand(threadEnvironment.forkFromRun, "fork thread");
  const selectDetail = useSelectWorkspaceDetail();
  return (threadRef: ScopedThreadRef, title: string) => {
    const key = scopedThreadKey(threadRef.environmentId, threadRef.threadId);
    if (pendingForks.has(key)) return;
    const projection = appAtomRegistry.get(environmentThreadDetails.threadAtom(threadRef));
    const source = projection === null ? null : resolveThreadForkSource(projection.projection);
    if (source === null) return;
    const { environmentId } = threadRef;
    const targetThreadId = ThreadId.make(uuidv4());
    const targetThreadRef = scopeThreadRef(environmentId, targetThreadId);
    const stillOnSourcePage = watchShownPage();
    pendingForks.add(key);
    void forkFromRun({
      environmentId,
      input: {
        ...source,
        targetThreadId,
        title: messages(msg`${{ title }} fork`),
        creationSource: "mobile",
      },
    })
      .then(async (result) => {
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
      })
      .finally(() => {
        pendingForks.delete(key);
      });
  };
}
