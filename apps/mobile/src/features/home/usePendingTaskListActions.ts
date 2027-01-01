import { voiceInputAtom } from "../voice-input/VoiceInputProvider";
import * as Dialog from "../../components/ui/Dialog";
import { useNavigation } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { useCallback } from "react";

import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  launchingCreationIds,
  pendingThreadCreationOutcomesAtom,
} from "../../state/pending-thread-creation";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import { withThreadDismissal } from "./thread-dismissal";
import { appAtomRegistry } from "../../state/atom-registry";
import { removePendingThreadCreation } from "../../state/thread-outbox-removal";
import { environmentThreadShells } from "../../state/threads";
import { clearComposerDraftContent } from "../../state/use-composer-drafts";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import {
  dispatchingQueuedMessageIdsAtom,
  editingQueuedMessageIdsAtom,
  holdDeletingQueuedMessage,
  releaseDeletingQueuedMessage,
} from "../../state/use-thread-outbox";
import { msg, useMessages } from "gt-react-native";

/**
 * A thread the app knows, live or cached, means the task was sent, also when the reply was lost.
 * Its row is then only a leftover. Same rule as `queuedChatDelivery` in apps/mobile-nitro.
 */
function pendingTaskDelivery(message: QueuedThreadMessage): "unsent" | "sending" | "sent" {
  const { environmentId, threadId, messageId } = message;
  if (launchingCreationIds.has(messageId)) return "sending";
  const outcomes = appAtomRegistry.get(pendingThreadCreationOutcomesAtom);
  if (outcomes[scopedThreadKey(environmentId, threadId)]?.kind === "delivered") return "sent";
  return appAtomRegistry
    .get(environmentThreadShells.threadShellsAtom)
    .some((shell) => shell.environmentId === environmentId && shell.id === threadId)
    ? "sent"
    : "unsent";
}

export function usePendingTaskListActions(
  selectThreadRoute: (params: ReactNavigation.RootParamList["Thread"]) => void,
): {
  readonly openPendingTask: (pendingTask: PendingNewTask) => void;
  readonly confirmDeletePendingTask: (pendingTask: PendingNewTask) => void;
} {
  const navigation = useNavigation();
  const m = useMessages();

  const openPendingTask = useCallback(
    (pendingTask: PendingNewTask) => {
      selectThreadRoute(
        pendingTask.kind === "pending"
          ? {
              environmentId: String(pendingTask.environmentId),
              threadId: String(pendingTask.message.threadId),
            }
          : {
              draft: {
                environmentId: String(pendingTask.environmentId),
                projectId: String(pendingTask.projectId),
                draftId: pendingTask.draftKey,
              },
            },
      );
    },
    [selectThreadRoute],
  );

  const confirmDeletePendingTask = useCallback(
    (pendingTask: PendingNewTask) => {
      if (pendingTask.kind === "draft") {
        Dialog.alert(
          m(msg("Discard draft?")),
          m(msg`“${{ title: pendingTask.title }}” will be removed.`),
          [
            { text: m(msg("Cancel")), style: "cancel" },
            {
              text: m(msg({ context: "verb, discards a draft" })`Discard`),
              style: "destructive",
              onPress: () => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                void withThreadDismissal(
                  pendingTask.key,
                  async () => {
                    appAtomRegistry.get(voiceInputAtom).session.cancel(pendingTask.draftKey);
                    clearComposerDraftContent(pendingTask.draftKey, {
                      clearModelSelection: true,
                      clearWorkspaceSelection: true,
                    });
                    return true;
                  },
                  (result) => result,
                );
              },
            },
          ],
        );
        return;
      }
      const messageId = pendingTask.message.messageId;
      if (!holdDeletingQueuedMessage(messageId)) {
        if (appAtomRegistry.get(editingQueuedMessageIdsAtom)[messageId] === "deleting") return;
        Dialog.alert(
          m(msg("Pending task is open")),
          m(msg("Close the pending task editor before deleting it.")),
        );
        return;
      }
      const deleteTask = () => {
        const wasSent = pendingTaskDelivery(pendingTask.message) === "sent";
        // The editor can release the shared hold mid-animation; remove edited tasks at once.
        const remove = () =>
          removeThreadOutboxMessage(
            pendingTask.message,
            undefined,
            () => pendingTaskDelivery(pendingTask.message) !== "sending",
          );
        void (
          heldByEditor
            ? remove()
            : withThreadDismissal(pendingTask.key, remove, (removed) => removed)
        )
          .then((removed) => {
            if (!removed) {
              releaseUnlessEditing();
              return alertSending();
            }
            // Read before the release; the thread can also show up behind the question.
            if (wasSent || pendingTaskDelivery(pendingTask.message) === "sent")
              Dialog.alert(pendingTask.title, m(msg("The task had already been sent.")));
            deletingMessageIds.delete(messageId);
            releaseEditingQueuedMessage(messageId);
          })
          .catch((error) => {
            releaseUnlessEditing();
            Dialog.alert(
              m(msg("Could not delete pending task")),
              error instanceof Error
                ? (errorDisplayMessage(error, m) ?? error.message)
                : m(msg("The pending task could not be removed.")),
            );
          });
      };
      if (delivery === "sent") return deleteTask();
      Dialog.confirm({
        title: m(msg("Delete pending task?")),
        message: pendingTask.message.unconfirmed
          ? m(
              msg(
                "This removes the local copy and any queued replies. The server may already have received your message.",
              ),
            )
          : m(
              msg`“${{ title: pendingTask.title }}” has not been sent yet and will be removed from the outbox.`,
            ),
        confirmText: m(msg({ context: "verb, deletes a pending task" })`Delete`),
        destructive: true,
        onCancel: () => releaseDeletingQueuedMessage(messageId, false),
        onConfirm: () => {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          void withThreadDismissal(
            pendingTask.key,
            async () => {
              const removed = await removePendingThreadCreation(
                pendingTask.message,
                () => !appAtomRegistry.get(dispatchingQueuedMessageIdsAtom)[messageId],
              );
              releaseDeletingQueuedMessage(messageId, removed);
              const route = navigation.getState()?.routes.at(-1);
              if (
                removed &&
                route?.name === "Thread" &&
                route.params &&
                "environmentId" in route.params &&
                "threadId" in route.params &&
                route.params.environmentId === pendingTask.environmentId &&
                route.params.threadId === pendingTask.message.threadId
              ) {
                if (navigation.canGoBack()) navigation.goBack();
                else navigation.navigate("Home");
              }
              return removed;
            },
            (result) => result,
          ).catch((error) => {
            releaseDeletingQueuedMessage(messageId, false);
            Dialog.alert(
              m(msg("Could not delete pending task")),
              error instanceof Error
                ? error.message
                : m(msg("The pending task could not be removed.")),
            );
          });
        },
      });
    },
    [navigation, m],
  );

  return { openPendingTask, confirmDeletePendingTask };
}
