import { useAtomValue } from "@effect/atom-react";
import type { MessageId } from "@supaterm/contracts";
import { msg, part, plural, T, useGT, useMessages, type M } from "gt-react-native";
import { Pressable, View, type ColorValue } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { DictationElapsedTime } from "../voice-input/ComposerDictationControl";
import { currentVoiceDestination } from "../voice-input/voiceDestination";
import { retryHeldThreadOutboxMessage, threadOutboxRevision } from "../../state/thread-outbox";
import type { QueuedThreadMessage, QueuedVoiceRecording } from "../../state/thread-outbox-model";
import { removeThreadOutboxMessage } from "../../state/thread-outbox-removal";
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

function discard(message: QueuedThreadMessage, m: M) {
  const revision = threadOutboxRevision(message.messageId);
  const failed = (error?: unknown) =>
    Dialog.alert(
      m(msg("Could not discard the message")),
      error instanceof Error ? error.message : m(msg("Try again.")),
    );
  Dialog.confirm({
    title: m(msg("Discard voice message?")),
    message: m(msg("The recording will be deleted.")),
    confirmText: m(msg({ context: "verb, deletes the voice recording" })`Discard`),
    destructive: true,
    onConfirm: () => {
      void removeThreadOutboxMessage(message, revision).then(
        (removed) => removed || failed(),
        failed,
      );
    },
  });
}

export function PendingMessageActions(props: {
  readonly message: QueuedThreadMessage;
  readonly iconColor: ColorValue;
}) {
  const gt = useGT();
  const m = useMessages();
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
          onPress={() => discard(message, m)}
        >
          <SymbolView name="trash" size={14} tintColor={props.iconColor} />
        </Pressable>
      ) : null}
    </>
  );
}
