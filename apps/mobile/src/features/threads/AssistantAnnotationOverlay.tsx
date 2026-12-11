import { useNavigation, useRoute, type StaticScreenProps } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { assistantCitationExcerpt } from "@supaterm/shared/assistantCitations";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { ComposerEditorSelection } from "../../components/ComposerEditor";
import { ComposerSurface, useCompactComposerMetrics } from "../../components/ComposerSurface";
import { ComposerActionButton } from "../../components/ComposerToolbar";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { SheetCloseButton } from "../../components/ui/SheetHeader";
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

type AssistantAnnotationOverlayProps = StaticScreenProps<AssistantAnnotation>;

export function AssistantAnnotationOverlay(props: AssistantAnnotationOverlayProps) {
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
  const close = () => {
    if (closed.current) return;
    closed.current = true;
    navigation.goBack();
  };
  const submit = () => {
    if (voice.blocksSubmission || closed.current) return;
    const next = saveAssistantAnnotation(annotation, commentRef.current);
    if (next === null) {
      if (annotation.kind === "add") void Haptics.selectionAsync();
      close();
      return;
    }
    if (next.retryable) {
      setRejection(next);
      return;
    }
    close();
    Dialog.alert(next.title, next.message);
  };

  const metrics = useCompactComposerMetrics();
  const insets = useSafeAreaInsets();
  const controlSize = metrics.large ? "large" : "regular";
  const confirmLabel =
    annotation.kind === "add"
      ? gt({ context: "verb, confirm button" })`Add`
      : gt({ context: "verb, confirm button" })`Save`;

  const composer = (
    <View className="min-h-0 shrink">
      <ComposerSurface
        transparent={voice.isBusy}
        style={{
          flexShrink: 1,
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
          <Text accessibilityRole="alert" className="px-4 pt-2 text-sm text-danger-foreground">
            {rejection.message}
          </Text>
        ) : null}
        <View
          className="min-h-0 shrink"
          style={
            showsDictation
              ? { height: composerDictationToolbarHeight(true), overflow: "hidden" }
              : undefined
          }
        >
          <ComposerDictationDraftContent
            className="min-h-0 shrink flex-row items-end"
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
              className="max-h-40 min-h-11 min-w-0 flex-1 shrink px-4 py-2.5 font-sans text-base text-foreground"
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
            <ComposerDictationToolbar showsDictation onShown={focusFinish} onHidden={focusStart}>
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
  );
  const title =
    annotation.kind === "add"
      ? gt({ context: "verb, dialog title" })`Annotate`
      : gt({ context: "noun, dialog title" })`Annotation`;

  return (
    <View className="flex-1">
      <Pressable
        accessible={false}
        importantForAccessibility="no"
        className="absolute inset-0 bg-backdrop"
        onPress={close}
      />
      <KeyboardAvoidingView
        behavior="padding"
        className="flex-1 justify-end"
        pointerEvents="box-none"
        style={{ paddingTop: insets.top + 12 }}
      >
        <View
          className="max-h-full w-full max-w-[640px] self-center px-3"
          style={{ paddingBottom: Math.max(insets.bottom, 12) }}
        >
          <View
            accessibilityViewIsModal
            className="min-h-0 shrink gap-3 rounded-[28px] bg-card p-3"
          >
            <View className="flex-row items-center gap-2 pl-2">
              <Text
                accessibilityRole="header"
                className="min-w-0 flex-1 text-sm font-supaterm-bold text-foreground"
              >
                {title}
              </Text>
              <SheetCloseButton onCancel={close} />
            </View>
            <Text
              className="min-h-0 shrink px-2 text-base leading-normal text-foreground-muted"
              numberOfLines={6}
            >
              {`“${assistantCitationExcerpt(annotation.citation)}”`}
            </Text>
            {composer}
          </View>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}
