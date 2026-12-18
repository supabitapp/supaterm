import { useAtomValue } from "@effect/atom-react";
import type { MessageId } from "@supaterm/contracts";
import { msg, part, plural, T, useGT, useMessages, type M } from "gt-react-native";
import { useNavigation } from "@react-navigation/native";
import { Pressable, View, type ColorValue } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { DictationElapsedTime } from "../voice-input/ComposerDictationControl";
import { currentVoiceDestination } from "../voice-input/voiceDestination";
import { retryHeldThreadOutboxMessage, threadOutboxRevision } from "../../state/thread-outbox";
import type { QueuedThreadMessage, QueuedVoiceRecording } from "../../state/thread-outbox-model";
import {
  removePendingThreadCreation,
  removeThreadOutboxMessage,
} from "../../state/thread-outbox-removal";
import { transcribingQueuedMessageIdsAtom } from "../../state/use-thread-outbox";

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
  const revision = threadOutboxRevision(message.messageId);
  const failed = (error?: unknown) =>
    Dialog.alert(
      m(msg("Could not discard the message")),
      error instanceof Error ? error.message : m(msg("Try again.")),
    );
  // A recording that starts its thread takes the thread and its queued follow-ups with it.
  const remove = message.creation
    ? () =>
        removePendingThreadCreation(
          message,
          () => threadOutboxRevision(message.messageId) === revision,
        ).then((removed) => {
          if (removed) leaveThread();
          return removed;
        })
    : () => removeThreadOutboxMessage(message, revision);
  Dialog.confirm({
    title: m(msg("Discard voice message?")),
    message: message.creation
      ? m(msg("The recording and this unsent thread will be deleted."))
      : m(msg("The recording will be deleted.")),
    confirmText: m(msg({ context: "verb, deletes the voice recording" })`Discard`),
    destructive: true,
    onConfirm: () => {
      void remove().then((removed) => removed || failed(), failed);
    },
  });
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
      {message.voice ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Discard voice message`}
          hitSlop={8}
          className="size-7 items-center justify-center"
          onPress={() =>
            discard(message, m, () =>
              navigation.canGoBack() ? navigation.goBack() : navigation.navigate("Home"),
            )
          }
        >
          <SymbolView name="trash" size={14} tintColor={props.iconColor} />
        </Pressable>
      ) : null}
    </>
  );
}
