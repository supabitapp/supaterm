import { voiceInputAtom } from "../voice-input/VoiceInputProvider";
import * as Dialog from "../../components/ui/Dialog";
import { useNavigation } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { useCallback } from "react";

import { withThreadDismissal } from "./thread-dismissal";
import { appAtomRegistry } from "../../state/atom-registry";
import { removePendingThreadCreation } from "../../state/thread-outbox-removal";
import { clearComposerDraftContent } from "../../state/use-composer-drafts";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import {
  dispatchingQueuedMessageIdsAtom,
  editingQueuedMessageIdsAtom,
  holdDeletingQueuedMessage,
  releaseDeletingQueuedMessage,
} from "../../state/use-thread-outbox";
import { msg, useMessages } from "gt-react-native";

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
