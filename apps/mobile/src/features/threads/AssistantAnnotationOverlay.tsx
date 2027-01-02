import { requestThreadMessageJump } from "@supaterm/client-runtime/thread-message-jump";
import { missesTranscript } from "@supaterm/client-runtime/voice-input";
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
import { Pressable, ScrollView, TextInput, View, type TextInputInstance } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { ComposerEditorSelection } from "../../components/ComposerEditor";
import { ComposerActionButton, ComposerInlineControl } from "../../components/ComposerToolbar";
import { AppText as Text } from "../../components/ui/AppText";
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
  ComposerDictationSession,
  ComposerDictationToolbar,
  composerDictationToolbarHeight,
  useDictationAccessibilityFocus,
} from "../voice-input/ComposerDictationControl";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { resolveVoiceComposerPresentation } from "../voice-input/voiceInputPresentation";
import { saveAssistantAnnotation, type AssistantAnnotation } from "./annotateAssistantText";
import { viewedCitation } from "./viewedCitation";

type AssistantAnnotationOverlayProps = StaticScreenProps<AssistantAnnotation>;

type SaveIntent = "save" | "send" | "source";

/** With the resting inset, ends the card no higher than the thread's own composer, so it covers it. */
const KEYBOARD_GAP = 6;

/** Longer than the field takes to show a transcript; a real edit that looks stale is rare this soon. */
const TRANSCRIPT_LANDING_MS = 1000;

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
  const inputRef = useRef<TextInputInstance>(null);
  const intentAfterDictation = useRef<SaveIntent | null>(null);
  const landed = useRef<{
    readonly before: string;
    readonly after: string;
    readonly until: number;
    readonly missed: boolean;
  } | null>(null);
  const voice = useVoiceInputController({
    ownerKey,
    label: gt({ context: "noun, dialog title" })`Annotation`,
    readDraftMessage: () => commentRef.current,
    selection,
    // Typing while recording is kept: the transcript joins whatever the comment says by then.
    readResetGeneration: () => 0,
    onChangeDraftMessage: (after) => {
      landed.current = {
        before: commentRef.current,
        after,
        until: Date.now() + TRANSCRIPT_LANDING_MS,
        missed: false,
      };
      changeComment(after);
    },
    onChangeSelection: setSelection,
    onSubmit: () => {
      if (intentAfterDictation.current) submit(intentAfterDictation.current);
    },
    onReviewTranscript: () => inputRef.current?.focus(),
  });
  const presentation = resolveVoiceComposerPresentation(
    voice.state,
    voice.elapsedSeconds,
    messages,
  );
  const discard = voice.discard;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- a dismissed sheet must not keep recording into a comment that no longer exists
  useEffect(() => discard, [discard]);
  const dictating = presentation.statusKind === "active";
  const {
    startRef: dictationStartRef,
    finishRef: dictationFinishRef,
    focusStart,
    focusFinish,
  } = useDictationAccessibilityFocus();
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
      if (voice.state.phase !== "recording") return;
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
      const { environmentId, threadId, messageId } = viewedCitation(
        annotation.citation,
        annotation.kind === "edit" ? annotation.threadRef : null,
      );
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
    if (dictating || changed) submit("save");
    else close();
  };

  const saveLabel = gt({ context: "verb, saves the comment" })`Save`;
  const sendLabel = gt({
    context: "verb, saves the citation comment and sends the message",
  })`Send`;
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
                  disabled={dictating}
                  onPress={() => submit("source")}
                />
              ) : null}
              <SheetCloseButton disabled={dictating} onCancel={changed ? cancel : close} />
            </View>
            <TextInput
              ref={inputRef}
              autoFocus
              multiline
              scrollEnabled
              accessibilityLabel={gt`Comment on selected text`}
              placeholder={gt`Add an optional comment`}
              placeholderTextColorClassName="accent-foreground-muted"
              textAlignVertical="top"
              value={comment}
              // A read-only field would give up the keyboard, and the card would drop mid-dictation.
              onChangeText={(text) => {
                if (voice.freezesEditor) return;
                const landing = landed.current;
                if (landing && Date.now() < landing.until && missesTranscript(text, landing)) {
                  // The field is still behind, so the next key builds on this text.
                  landed.current = {
                    ...landing,
                    before: text,
                    until: Date.now() + TRANSCRIPT_LANDING_MS,
                    missed: true,
                  };
                  return;
                }
                landed.current = null;
                changeComment(text);
              }}
              selection={selection}
              onSelectionChange={({ nativeEvent }) => {
                const landing = landed.current;
                if (voice.freezesEditor || (landing?.missed && Date.now() < landing.until)) return;
                setSelection(nativeEvent.selection);
              }}
              className="max-h-40 min-h-[52px] min-w-0 shrink px-3 py-2 font-sans text-base text-foreground"
            />
            <ComposerDictationError
              error={voice.state.phase === "error" ? voice.state.error : null}
              code={voice.state.errorCode}
              onRetry={voice.retry}
              onDismiss={voice.cancel}
            />
            {rejection ? (
              <Text accessibilityRole="alert" className="px-3 pb-2 text-sm text-danger-foreground">
                {rejection.message}
              </Text>
            ) : null}
            {/* Sized for the taller dictation row, so the card keeps its height when they swap. */}
            <View
              className="shrink-0 justify-end"
              style={{ height: composerDictationToolbarHeight(true) }}
            >
              <ComposerDictationToolbar
                showsDictation={dictating}
                onShown={focusFinish}
                onHidden={focusStart}
              >
                {dictating ? (
                  <ComposerDictationSession
                    finishRef={dictationFinishRef}
                    presentation={presentation}
                    voice={voice}
                    {...(canSend ? { onSubmit: () => submit("send") } : {})}
                  />
                ) : (
                  <View className="flex-row items-center pl-1">
                    {canSend ? (
                      <ComposerInlineControl
                        emphasized
                        label={saveLabel}
                        maxWidth="100%"
                        showChevron={false}
                        onPress={() => submit("save")}
                      />
                    ) : null}
                    <View className="flex-1" />
                    <ComposerDictationButton
                      ref={dictationStartRef}
                      state={voice.state}
                      isAvailable={voice.isAvailable}
                      onStart={voice.start}
                      onCancel={voice.cancel}
                    />
                    <ComposerActionButton
                      accessibilityLabel={canSend ? sendLabel : saveLabel}
                      icon={canSend ? "arrow.up" : "checkmark"}
                      onPress={() => submit(canSend ? "send" : "save")}
                    />
                  </View>
                )}
              </ComposerDictationToolbar>
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}
