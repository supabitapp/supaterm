import { useAtomValue } from "@effect/atom-react";
import type { MessageId } from "@supaterm/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import { msg, part, plural, T, useGT, useMessages, type M } from "gt-react-native";
import { useNavigation } from "@react-navigation/native";
import { Pressable, View, type ColorValue } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { DictationElapsedTime } from "../voice-input/ComposerDictationControl";
import { currentVoiceDestination } from "../voice-input/voiceDestination";
import { editPendingThreadMessage } from "../../state/edit-pending-thread-message";
import { restoreRejectedQueuedMessage } from "../../state/threadOutboxDelivery";
import { retryHeldThreadOutboxMessage, threadOutboxRevision } from "../../state/thread-outbox";
import type { QueuedThreadMessage, QueuedVoiceRecording } from "../../state/thread-outbox-model";
import {
  removePendingThreadCreation,
  removeThreadOutboxMessage,
} from "../../state/thread-outbox-removal";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  dispatchingQueuedMessageIdsAtom,
  holdDeletingQueuedMessage,
  releaseDeletingQueuedMessage,
  transcribingQueuedMessageIdsAtom,
} from "../../state/use-thread-outbox";
import { forgetWorkspaceThread } from "../layout/workspace/workspace-selection-store";

export function PendingVoiceMessageBody(props: {
  readonly messageId: MessageId;
  readonly voice: QueuedVoiceRecording;
}) {
  const gt = useGT();
  const transcribing = useAtomValue(transcribingQueuedMessageIdsAtom)[props.messageId] === true;
  const seconds = Math.max(1, Math.round(props.voice.durationMs / 1000));
  return (
    <View
      accessible
      accessibilityLabel={
        transcribing
          ? gt`${plural({ count: seconds }, { one: part`Transcribing voice message, ${{ count: seconds }} second`, other: part`Transcribing voice message, ${{ count: seconds }} seconds` })}`
          : gt`${plural({ count: seconds }, { one: part`Voice message, ${{ count: seconds }} second`, other: part`Voice message, ${{ count: seconds }} seconds` })}`
      }
      className="flex-row items-center gap-2"
    >
      <SymbolView
        name="mic"
        size={14}
        weight="medium"
        tintColorClassName="accent-user-bubble-foreground-muted"
        type="monochrome"
      />
      <Text className="shrink font-supaterm-medium text-sm text-user-bubble-foreground">
        {transcribing ? <T>Transcribing…</T> : <T>Voice message</T>}
      </Text>
      <DictationElapsedTime className="text-user-bubble-foreground-muted" seconds={seconds} />
    </View>
  );
}

function discard(message: QueuedThreadMessage, m: M, leaveThread: () => void) {
  const hasDraft =
    message.voice !== undefined && (message.text.trim() !== "" || message.attachments.length > 0);
  // A thread that has not started has no composer to return to until its message has failed.
  const returnsDraft = hasDraft && (!message.creation || message.failure !== undefined);
  const failed = (error?: unknown) =>
    Dialog.alert(
      m(msg("Could not discard the message")),
      error instanceof Error ? error.message : m(msg("Try again.")),
    );
  const confirm = (onConfirm: () => Promise<boolean>, onCancel?: () => void) =>
    Dialog.confirm({
      title: message.voice ? m(msg("Discard voice message?")) : m(msg("Remove from queue?")),
      message: message.unconfirmed
        ? !message.creation
          ? m(
              msg(
                "This removes the local copy. The server may already have received your message.",
              ),
            )
          : m(
              msg(
                "This removes the local copy and any queued replies. The server may already have received your message.",
              ),
            )
        : returnsDraft
          ? m(msg("The recording will be deleted. Your draft goes back to the composer."))
          : message.creation
            ? hasDraft
              ? m(msg("This message, its recording and the unsent thread will be deleted."))
              : m(msg("The recording and this unsent thread will be deleted."))
            : m(msg("The recording will be deleted.")),
      confirmText: message.voice
        ? m(msg({ context: "verb, deletes the voice recording" })`Discard`)
        : m(msg("Remove from queue")),
      destructive: true,
      ...(onCancel ? { onCancel } : {}),
      onConfirm: () => {
        void onConfirm().then((removed) => removed || failed(), failed);
      },
    });
  const messageId = message.messageId;
  if (message.creation && returnsDraft) {
    confirm(async () => {
      const outcome = await Effect.runPromise(
        restoreRejectedQueuedMessage(message, message.failure ?? ""),
      );
      return outcome === "restored";
    });
    return;
  }
  if (!message.creation) {
    const revision = threadOutboxRevision(messageId);
    confirm(() =>
      returnsDraft
        ? editPendingThreadMessage(message)
        : removeThreadOutboxMessage(message, revision),
    );
    return;
  }
  // A recording that starts its thread takes the thread and its queued follow-ups with it,
  // and holds delivery so the thread cannot launch while the confirmation is open.
  if (!holdDeletingQueuedMessage(messageId)) return;
  confirm(
    async () => {
      const removed = await removePendingThreadCreation(
        message,
        // Transcription only rewrites the queued message, which fails once it is removed.
        () =>
          !appAtomRegistry.get(dispatchingQueuedMessageIdsAtom)[messageId] ||
          appAtomRegistry.get(transcribingQueuedMessageIdsAtom)[messageId] === true,
      ).catch((error: unknown) => {
        releaseDeletingQueuedMessage(messageId, false);
        throw error;
      });
      releaseDeletingQueuedMessage(messageId, removed);
      if (removed) {
        forgetWorkspaceThread(message.environmentId, message.threadId);
        leaveThread();
      }
      return removed;
    },
    () => releaseDeletingQueuedMessage(messageId, false),
  );
}

export function PendingMessageActions(props: {
  readonly message: QueuedThreadMessage;
  readonly iconColor: ColorValue;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { message } = props;
  return (
    <>
      {message.failure !== undefined ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Try sending again`}
          hitSlop={8}
          className="size-7 items-center justify-center"
          onPress={() => void retryHeldThreadOutboxMessage(message, currentVoiceDestination())}
        >
          <SymbolView name="arrow.clockwise" size={14} tintColor={props.iconColor} />
        </Pressable>
      ) : null}
      {message.voice || message.unconfirmed ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={message.voice ? gt`Discard voice message` : gt`Remove from queue`}
          hitSlop={8}
          className="size-7 items-center justify-center"
          onPress={() =>
            discard(message, m, () => {
              const route = navigation.getState()?.routes.at(-1);
              if (
                route?.name !== "Thread" ||
                !route.params ||
                !("environmentId" in route.params) ||
                !("threadId" in route.params) ||
                route.params.environmentId !== message.environmentId ||
                route.params.threadId !== message.threadId
              )
                return;
              if (navigation.canGoBack()) navigation.goBack();
              else navigation.navigate("Home");
            })
          }
        >
          <SymbolView name="trash" size={14} tintColor={props.iconColor} />
        </Pressable>
      ) : null}
    </>
  );
}
