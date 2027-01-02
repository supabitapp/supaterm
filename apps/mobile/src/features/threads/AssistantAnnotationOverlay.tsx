import { requestThreadMessageJump } from "@supaterm/client-runtime/thread-message-jump";
import { assistantCitationCommentChanged } from "@supaterm/shared/assistantCitations";
import {
  StackActions,
  useNavigation,
  usePreventRemove,
  useRoute,
  type StaticScreenProps,
} from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { ComposerEditorSelection } from "../../components/ComposerEditor";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { IconButton } from "../../components/ui/IconButton";
import { linkedThreadStep } from "../../lib/android-workspace-navigation";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useDuoWindowBarInset } from "../../native/native-layout-metrics";
import { SheetCloseButton } from "../../components/ui/SheetHeader";
import type { AnnotationRejection } from "../../state/annotationDrafts";
import { requestDraftSend, useCanSendDraft } from "../../state/composerDraftSend";
import {
  ComposerDictationButton,
  ComposerDictationError,
  ComposerDictationLevelPill,
  DictationLevels,
} from "../voice-input/ComposerDictationControl";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { resolveVoiceComposerPresentation } from "../voice-input/voiceInputPresentation";
import { saveAssistantAnnotation, type AssistantAnnotation } from "./annotateAssistantText";

type AssistantAnnotationOverlayProps = StaticScreenProps<AssistantAnnotation>;

type SaveIntent = "save" | "send" | "source";

/** With the resting inset, ends the card no higher than the thread's own composer, so it covers it. */
const KEYBOARD_GAP = 6;

export function AssistantAnnotationOverlay(props: AssistantAnnotationOverlayProps) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const navigation = useNavigation();
  const annotation = props.route.params;
  const [comment, setComment] = useState(annotation.citation.comment ?? "");
  const commentRef = useRef(comment);
  const [selection, setSelection] = useState<ComposerEditorSelection>({
    start: comment.length,
    end: comment.length,
  });
  const [rejection, setRejection] = useState<AnnotationRejection | null>(null);
  const changeComment = (next: string) => {
    commentRef.current = next;
    setComment(next);
    setRejection(null);
  };
  const ownerKey = useRoute().key;
  const intentAfterDictation = useRef<SaveIntent | null>(null);
  const voice = useVoiceInputController({
    ownerKey,
    label: gt({ context: "noun, dialog title" })`Annotation`,
    readDraftMessage: () => commentRef.current,
    selection,
    onChangeDraftMessage: changeComment,
    onChangeSelection: setSelection,
    onSubmit: () => {
      if (intentAfterDictation.current) submit(intentAfterDictation.current);
    },
  });
  const presentation = resolveVoiceComposerPresentation(
    voice.state,
    voice.elapsedSeconds,
    messages,
  );
  const discard = voice.discard;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- a dismissed sheet must not keep recording into a comment that no longer exists
  useEffect(() => discard, [discard]);
  const coversDraft = voice.levelDisplay === "inline";

  const recording = voice.state.phase === "recording";
  const submitDisabled = voice.blocksSubmission && !recording;
  const canSend = useCanSendDraft(annotation.draftKey);
  const changed = assistantCitationCommentChanged(comment, annotation.citation.comment);

  const closed = useRef(false);
  const close = () => {
    if (closed.current) return;
    closed.current = true;
    navigation.goBack();
  };
  const cancel = () => {
    if (!closed.current) navigation.goBack();
  };
  // Also holds back navigation from elsewhere, such as a tapped notification, until it is answered.
  usePreventRemove(changed, ({ data }) => {
    if (closed.current) {
      navigation.dispatch(data.action);
      return;
    }
    // A transcript that lands during the question waits for the answer.
    intentAfterDictation.current = null;
    Dialog.alert(gt`Discard your comment?`, undefined, [
      { text: gt`Keep editing`, style: "cancel" },
      {
        text: gt`Discard`,
        style: "destructive",
        onPress: () => {
          if (closed.current) return;
          closed.current = true;
          navigation.dispatch(data.action);
        },
      },
    ]);
  });
  const submit = (intent: SaveIntent) => {
    if (closed.current) return;
    if (voice.blocksSubmission) {
      intentAfterDictation.current = intent;
      voice.stopAndSubmit();
      return;
    }
    const rejected =
      intent === "source" && !changed
        ? null
        : saveAssistantAnnotation(annotation, commentRef.current, messages, locale);
    if (rejected?.retryable) {
      setRejection(rejected);
      return;
    }
    if (rejected) {
      close();
      Dialog.alert(rejected.title, rejected.message);
      return;
    }
    if (annotation.kind === "add") void Haptics.selectionAsync();
    if (intent === "source") {
      const { environmentId, threadId, messageId } = annotation.citation;
      const target = { environmentId, threadId };
      requestThreadMessageJump(scopedThreadKey(environmentId, threadId), messageId);
      const state = navigation.getState();
      if (!state || linkedThreadStep(state, target) === "push") {
        closed.current = true;
        navigation.dispatch(StackActions.replace("Thread", target));
        return;
      }
    }
    close();
    if (intent === "send") requestDraftSend(annotation.draftKey);
  };
  // As on desktop, leaving by tapping elsewhere keeps what was written; only Cancel drops it.
  const dismiss = () => {
    if (submitDisabled) return;
    if (recording || changed) submit("save");
    else close();
  };

  const insets = useSafeAreaInsets();
  const restingInset = useDuoWindowBarInset() ?? Math.max(insets.bottom, 12);

  return (
    <View className="flex-1">
      <Pressable
        accessible={false}
        importantForAccessibility="no"
        className="absolute inset-0 bg-backdrop"
        onPress={dismiss}
      />
      <KeyboardAvoidingView
        behavior="padding"
        className="flex-1 justify-end"
        keyboardVerticalOffset={KEYBOARD_GAP - restingInset}
        pointerEvents="box-none"
        style={{ paddingTop: insets.top + 12 }}
      >
        <View
          className="max-h-full w-full max-w-[640px] self-center px-3"
          pointerEvents="box-none"
          style={{ paddingBottom: restingInset }}
        >
          {voice.levelDisplay === "floating" ? (
            <View pointerEvents="none" className="pb-2">
              <ComposerDictationLevelPill audioLevels={voice.audioLevels} />
            </View>
          ) : null}
          <View
            accessibilityViewIsModal
            className="min-h-0 shrink overflow-hidden rounded-[28px] bg-sheet-solid p-2"
          >
            <View className="min-h-0 shrink flex-row items-start pl-3">
              <View className="my-3 min-h-0 min-w-0 flex-1 shrink border-s-2 border-foreground-muted/40">
                <ScrollView className="max-h-24 shrink">
                  <Text className="ps-3 text-sm text-foreground-muted">
                    {annotation.citation.text}
                  </Text>
                </ScrollView>
              </View>
              {annotation.kind === "edit" ? (
                <IconButton
                  icon="arrow.up.right"
                  accessibilityLabel={gt`Go to message`}
                  disabled={submitDisabled}
                  onPress={() => submit("source")}
                />
              ) : null}
              <SheetCloseButton onCancel={changed ? cancel : close} />
            </View>
            <View className="min-h-0 shrink">
              <TextInput
                accessibilityElementsHidden={coversDraft}
                importantForAccessibility={coversDraft ? "no-hide-descendants" : "auto"}
                style={{ opacity: coversDraft ? 0 : 1 }}
                autoFocus
                multiline
                scrollEnabled
                accessibilityLabel={gt`Comment on selected text`}
                placeholder={gt`Add an optional comment`}
                placeholderTextColorClassName="accent-foreground-muted"
                textAlignVertical="top"
                value={comment}
                onChangeText={changeComment}
                selection={selection}
                onSelectionChange={({ nativeEvent }) => setSelection(nativeEvent.selection)}
                readOnly={voice.freezesEditor}
                className="max-h-40 min-h-16 min-w-0 shrink px-3 py-2 font-sans text-base text-foreground"
              />
              {coversDraft ? (
                <View pointerEvents="none" className="absolute inset-0 flex-row items-center px-3">
                  <DictationLevels audioLevels={voice.audioLevels} height={24} />
                </View>
              ) : null}
            </View>
            <ComposerDictationError
              error={voice.state.phase === "error" ? voice.state.error : null}
              code={voice.state.errorCode}
              onDismiss={voice.cancel}
            />
            {rejection ? (
              <Text accessibilityRole="alert" className="px-3 pb-2 text-sm text-danger-foreground">
                {rejection.message}
              </Text>
            ) : null}
            <View className="flex-row items-end">
              <ComposerDictationButton
                statusLabel={presentation.statusLabel}
                onStop={voice.stop}
                state={voice.state}
                isAvailable={voice.isAvailable}
                onStart={voice.start}
                onCancel={voice.cancel}
              />
              <View className="min-w-0 flex-1 flex-row flex-wrap items-center justify-end gap-2 p-0.5">
                <Button
                  label={gt({ context: "verb, saves the comment" })`Save`}
                  tone="primary"
                  disabled={submitDisabled}
                  onPress={() => submit("save")}
                />
                {canSend ? (
                  <Button
                    label={gt({
                      context: "verb, saves the citation comment and sends the message",
                    })`Send`}
                    disabled={submitDisabled}
                    onPress={() => submit("send")}
                  />
                ) : null}
              </View>
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}
