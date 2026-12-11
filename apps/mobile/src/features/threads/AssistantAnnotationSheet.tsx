import { useNavigation, useRoute, type StaticScreenProps } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { assistantCitationExcerpt } from "@supaterm/shared/assistantCitations";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { TextInput, View } from "react-native";

import type { ComposerEditorSelection } from "../../components/ComposerEditor";
import { ComposerSurface, useCompactComposerMetrics } from "../../components/ComposerSurface";
import { ComposerActionButton } from "../../components/ComposerToolbar";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { KeyboardSheetBody } from "../../components/ui/KeyboardSheetBody";
import { SheetHeader } from "../../components/ui/SheetHeader";
import type { AnnotationRejection } from "../../state/annotationDrafts";
import {
  composerDictationToolbarHeight,
  ComposerDictationDraftContent,
  ComposerDictationError,
  ComposerDictationSessionRow,
  ComposerDictationStartAction,
  ComposerDictationToolbar,
  useDictationAccessibilityFocus,
} from "../voice-input/ComposerDictationControl";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { useGlobalVoiceInput } from "../voice-input/VoiceInputProvider";
import { resolveVoiceComposerPresentation } from "../voice-input/voiceInputPresentation";
import { saveAssistantAnnotation, type AssistantAnnotation } from "./annotateAssistantText";

type AssistantAnnotationSheetProps = StaticScreenProps<AssistantAnnotation>;

export function AssistantAnnotationSheet(props: AssistantAnnotationSheetProps) {
  const gt = useGT();
  const messages = useMessages();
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
  const { session } = useGlobalVoiceInput();
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- a dismissed sheet must not keep recording into a comment that no longer exists
  useEffect(() => () => session.cancel(ownerKey), [session, ownerKey]);
  const voice = useVoiceInputController({
    ownerKey,
    label: gt({ context: "noun, dialog title" })`Annotation`,
    readDraftMessage: () => commentRef.current,
    selection,
    onChangeDraftMessage: changeComment,
    onChangeSelection: setSelection,
  });
  const presentation = resolveVoiceComposerPresentation(
    voice.state,
    voice.elapsedSeconds,
    messages,
  );
  const showsDictation = presentation.statusKind === "active";
  const {
    startRef: dictationStartRef,
    finishRef: dictationFinishRef,
    focusStart,
    focusFinish,
  } = useDictationAccessibilityFocus();

  const closed = useRef(false);
  const submit = () => {
    if (voice.blocksSubmission || closed.current) return;
    const next = saveAssistantAnnotation(annotation, commentRef.current);
    closed.current = next === null || !next.retryable;
    if (next === null) {
      if (annotation.kind === "add") void Haptics.selectionAsync();
      navigation.goBack();
      return;
    }
    if (next.retryable) {
      setRejection(next);
      return;
    }
    navigation.goBack();
    Dialog.alert(next.title, next.message);
  };

  const metrics = useCompactComposerMetrics();
  const controlSize = metrics.large ? "large" : "regular";
  const confirmLabel =
    annotation.kind === "add"
      ? gt({ context: "verb, confirm button" })`Add`
      : gt({ context: "verb, confirm button" })`Save`;

  return (
    <View className="flex-1 bg-sheet">
      <SheetHeader
        title={
          annotation.kind === "add"
            ? gt({ context: "verb, dialog title" })`Annotate`
            : gt({ context: "noun, dialog title" })`Annotation`
        }
        onCancel={() => navigation.goBack()}
      />
      <KeyboardSheetBody
        toolbar={
          <View className="flex-1">
            <ComposerSurface
              transparent={voice.isBusy}
              style={{
                borderRadius: metrics.radius,
                minHeight: composerDictationToolbarHeight(showsDictation) + metrics.inset * 2,
                overflow: "hidden",
                paddingVertical: metrics.inset,
              }}
            >
              <ComposerDictationError
                error={voice.state.phase === "error" ? voice.state.error : null}
                onDismiss={voice.cancel}
              />
              {rejection ? (
                <Text
                  accessibilityRole="alert"
                  className="px-4 pt-2 text-sm text-danger-foreground"
                >
                  {rejection.message}
                </Text>
              ) : null}
              <View
                style={
                  showsDictation
                    ? { height: composerDictationToolbarHeight(true), overflow: "hidden" }
                    : undefined
                }
              >
                <ComposerDictationDraftContent
                  className="flex-row items-end"
                  compact
                  hidden={showsDictation}
                >
                  <TextInput
                    autoFocus
                    multiline
                    scrollEnabled
                    accessibilityLabel={gt({ context: "noun, field label" })`Comment`}
                    placeholder={gt`Add an optional comment`}
                    placeholderTextColorClassName="accent-foreground-muted"
                    textAlignVertical="top"
                    value={comment}
                    onChangeText={changeComment}
                    selection={selection}
                    onSelectionChange={({ nativeEvent }) => setSelection(nativeEvent.selection)}
                    readOnly={voice.freezesEditor}
                    className="max-h-40 min-h-11 min-w-0 flex-1 px-4 py-2.5 font-sans text-base text-foreground"
                  />
                  <View className="shrink-0 flex-row items-center">
                    <ComposerDictationStartAction
                      ref={dictationStartRef}
                      size={controlSize}
                      state={voice.state}
                      isAvailable={voice.isAvailable}
                      onStart={voice.start}
                      onCancel={voice.cancel}
                    />
                    <ComposerActionButton
                      size={controlSize}
                      accessibilityLabel={confirmLabel}
                      icon={annotation.kind === "add" ? "arrow.up" : "checkmark"}
                      variant="primary"
                      disabled={voice.blocksSubmission}
                      onPress={submit}
                    />
                  </View>
                </ComposerDictationDraftContent>
              </View>
              {showsDictation ? (
                <View className="absolute inset-x-0" style={{ bottom: metrics.inset }}>
                  <ComposerDictationToolbar
                    showsDictation
                    onShown={focusFinish}
                    onHidden={focusStart}
                  >
                    <ComposerDictationSessionRow
                      finishRef={dictationFinishRef}
                      presentation={presentation}
                      voice={voice}
                    />
                  </ComposerDictationToolbar>
                </View>
              ) : null}
            </ComposerSurface>
          </View>
        }
      >
        <Text className="text-base leading-normal text-foreground-muted" numberOfLines={6}>
          {`“${assistantCitationExcerpt(annotation.citation)}”`}
        </Text>
      </KeyboardSheetBody>
    </View>
  );
}
