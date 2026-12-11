import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { assistantCitationExcerpt } from "@supaterm/shared/assistantCitations";
import { T, useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";

import {
  assistantAnnotationRequest,
  submitAssistantAnnotation,
  type AssistantAnnotationRequest,
} from "../../components/assistantAnnotationPrompt";
import type { ComposerEditorSelection } from "../../components/ComposerEditor";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { ControlPill } from "../../components/ui/ControlPill";
import * as Dialog from "../../components/ui/Dialog";
import { KeyboardSheetBody } from "../../components/ui/KeyboardSheetBody";
import { SheetHeader } from "../../components/ui/SheetHeader";
import type { AnnotationRejection } from "../../state/annotationDrafts";
import {
  ComposerDictationError,
  ComposerDictationSessionRow,
  ComposerDictationStartAction,
  ComposerDictationToolbar,
  useDictationAccessibilityFocus,
} from "../voice-input/ComposerDictationControl";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { useGlobalVoiceInput } from "../voice-input/VoiceInputProvider";
import { resolveVoiceComposerPresentation } from "../voice-input/voiceInputPresentation";

type AssistantAnnotationSheetProps = StaticScreenProps<{ readonly requestId: number }>;

export function AssistantAnnotationSheet(props: AssistantAnnotationSheetProps) {
  const gt = useGT();
  const navigation = useNavigation();
  const request = assistantAnnotationRequest(props.route.params.requestId);
  if (!request) {
    return (
      <View className="flex-1 bg-sheet">
        <SheetHeader
          title={gt({ context: "verb, dialog title" })`Annotate`}
          onClose={() => navigation.goBack()}
        />
      </View>
    );
  }
  return (
    <AssistantAnnotationForm
      key={request.id}
      request={request}
      onDone={() => navigation.goBack()}
    />
  );
}

function AssistantAnnotationForm(props: {
  readonly request: AssistantAnnotationRequest;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { request } = props;
  const [comment, setComment] = useState(request.citation.comment ?? "");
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
  const ownerKey = `assistant-annotation:${request.id}`;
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

  const submit = () => {
    if (voice.blocksSubmission) return;
    const next = submitAssistantAnnotation(request, commentRef.current);
    if (next === null) {
      props.onDone();
      return;
    }
    if (next.retryable) {
      setRejection(next);
      return;
    }
    props.onDone();
    Dialog.alert(next.title, next.message);
  };

  return (
    <View className="flex-1 bg-sheet">
      <SheetHeader
        title={
          request.mode === "add"
            ? gt({ context: "verb, dialog title" })`Annotate`
            : gt({ context: "noun, dialog title" })`Annotation`
        }
        onClose={props.onDone}
      />
      <KeyboardSheetBody
        toolbar={
          <>
            <View className="flex-1" />
            <ControlPill
              label={
                request.mode === "add"
                  ? gt({ context: "verb, confirm button" })`Add`
                  : gt({ context: "verb, confirm button" })`Save`
              }
              variant="primary"
              disabled={voice.blocksSubmission}
              onPress={submit}
            />
          </>
        }
      >
        <View className="min-h-0 flex-1 gap-4">
          <Text
            className="border-l-2 border-border pl-3 text-sm leading-normal text-foreground-muted"
            numberOfLines={4}
          >
            {assistantCitationExcerpt(request.citation)}
          </Text>
          <View className="gap-2">
            <Text className="text-sm font-supaterm-bold text-foreground">
              <T context="noun, field label">Comment</T>
            </Text>
            <View className="overflow-hidden rounded-[20px] border border-border bg-card px-3 py-1.5">
              <View className="flex-row items-end">
                <TextInput
                  autoFocus
                  multiline
                  scrollEnabled
                  accessibilityLabel={gt({ context: "noun, field label" })`Comment`}
                  placeholder={gt`Add an optional comment`}
                  textAlignVertical="top"
                  value={comment}
                  onChangeText={changeComment}
                  selection={selection}
                  onSelectionChange={({ nativeEvent }) => setSelection(nativeEvent.selection)}
                  readOnly={voice.freezesEditor}
                  className="max-h-40 min-h-24 min-w-0 flex-1 border-0 bg-transparent px-1 py-2.5 font-sans text-base"
                />
                {voice.isAvailable && !showsDictation ? (
                  <ComposerDictationStartAction
                    ref={dictationStartRef}
                    state={voice.state}
                    isAvailable={voice.isAvailable}
                    onStart={voice.start}
                    onCancel={voice.cancel}
                  />
                ) : null}
              </View>
              <ComposerDictationError
                error={voice.state.phase === "error" ? voice.state.error : null}
                onDismiss={voice.cancel}
              />
              {showsDictation ? (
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
              ) : null}
            </View>
            {rejection ? (
              <Text accessibilityRole="alert" className="px-1 text-sm text-danger-foreground">
                {rejection.message}
              </Text>
            ) : null}
          </View>
        </View>
      </KeyboardSheetBody>
    </View>
  );
}
