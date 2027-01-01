import { RegistryContext } from "@effect/atom-react";
import { scopedThreadKey } from "@supaterm/client-runtime/environment";
import * as Atom from "effect/reactivity/Atom";
import { useContext } from "react";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  isQueuedMessageAlreadyNext,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { queuedSkillRestart } from "@supaterm/client-runtime/state/thread-execution";
import {
  QUEUED_MESSAGE_ALREADY_NEXT,
  type ThreadQueueWorkflowState,
} from "@supaterm/client-runtime/state/thread-workflows";
import type { EnvironmentId, RunId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { msg, useMessages } from "gt-react";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { queuedRunEdits } from "./queuedMessageEdit";

// The queue row and a saved edit can both open a confirmation that outlives the initial send.
export const queueBusyRunAtom = Atom.family((_threadKey: string) => Atom.make<RunId | null>(null));

export function useSendQueuedRun() {
  const registry = useContext(RegistryContext);
  const m = useMessages();
  const resume = useAtomCommand(threadEnvironment.resumeThreadQueue, { reportFailure: false });
  const promote = useAtomCommand(threadEnvironment.promoteQueuedRun, { reportFailure: false });
  return async (
    environmentId: EnvironmentId,
    threadId: ThreadId,
    queuedRunId: RunId,
    activeRun: ThreadQueueWorkflowState["activeRun"],
  ) => {
    const key = scopedThreadKey({ environmentId, threadId });
    const busy = queueBusyRunAtom(key);
    if (registry.get(busy) !== null) return;
    registry.set(busy, queuedRunId);
    const result = activeRun
      ? await promote({
          environmentId,
          input: { threadId, queuedRunId, targetRunId: activeRun.id },
        })
      : await resume({ environmentId, input: { threadId, runId: queuedRunId } });
    registry.set(busy, null);
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    const restart = queuedSkillRestart(error, activeRun, m);
    const showError = (cause: unknown) => {
      if (isQueuedMessageAlreadyNext(cause)) {
        toastManager.add({
          id: `queued-message-next:${queuedRunId}`,
          type: "info",
          title: m(QUEUED_MESSAGE_ALREADY_NEXT.title),
          description: m(QUEUED_MESSAGE_ALREADY_NEXT.description),
        });
        return;
      }
      toastManager.add({
        type: "error",
        title: m(msg("Could not send queued message")),
        description: errorDisplayMessage(cause, m) ?? m(msg("An error occurred.")),
      });
    };
    if (!restart) {
      showError(error);
      return;
    }
    const id = toastManager.add(
      stackedThreadToast({
        type: "info",
        title: restart.title,
        description: restart.message,
        timeout: 12000,
        data: {
          secondaryActionProps: {
            children: restart.cancelText,
            onClick: () => toastManager.close(id),
          },
        },
        actionProps: {
          children: restart.confirmText,
          onClick: async () => {
            if (
              registry.get(busy) !== null ||
              registry.get(environmentThreadDetails.queueMovingAtom({ environmentId, threadId })) ||
              queuedRunEdits.get(key)?.runId === queuedRunId
            )
              return;
            toastManager.close(id);
            registry.set(busy, queuedRunId);
            const retry = await promote({
              environmentId,
              input: { threadId, queuedRunId, ...restart.input },
            });
            registry.set(busy, null);
            if (retry._tag === "Failure" && !isAtomCommandInterrupted(retry)) {
              showError(squashAtomCommandFailure(retry));
            }
          },
        },
      }),
    );
  };
}
