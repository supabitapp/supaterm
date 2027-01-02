import { requestThreadMessageJump } from "@supaterm/client-runtime/thread-message-jump";
import {
  StackActions,
  useNavigation,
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
import { ComposerSurface, useCompactComposerMetrics } from "../../components/ComposerSurface";
import { ComposerActionButton } from "../../components/ComposerToolbar";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { IconButton } from "../../components/ui/IconButton";
import { linkedThreadStep } from "../../lib/android-workspace-navigation";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { SheetCloseButton } from "../../components/ui/SheetHeader";
import type { AnnotationRejection } from "../../state/annotationDrafts";
import {
  ComposerDictationButton,
  ComposerDictationError,
  ComposerDictationLevelPill,
  DictationLevels,
} from "../voice-input/ComposerDictationControl";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { resolveVoiceComposerPresentation } from "../voice-input/voiceInputPresentation";
import { saveAssistantAnnotation, type AssistantAnnotation } from "./annotateAssistantText";
import { viewedCitation } from "./viewedCitation";

type AssistantAnnotationOverlayProps = StaticScreenProps<AssistantAnnotation>;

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
  const discard = voice.discard;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- a dismissed sheet must not keep recording into a comment that no longer exists
  useEffect(() => discard, [discard]);
  const coversDraft = voice.levelDisplay === "inline";

  const closed = useRef(false);
  const close = () => {
    if (closed.current) return;
    closed.current = true;
    navigation.goBack();
  };
  const submit = (showSource: boolean) => {
    if (voice.blocksSubmission || closed.current) return;
    const next =
      showSource && commentRef.current === (annotation.citation.comment ?? "")
        ? null
        : saveAssistantAnnotation(annotation, commentRef.current, messages, locale);
    if (next === null) {
      if (annotation.kind === "add") void Haptics.selectionAsync();
      if (showSource) {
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
      {voice.levelDisplay === "floating" ? (
        <View pointerEvents="none" className="absolute inset-x-0 bottom-full z-10 pb-1">
          <ComposerDictationLevelPill audioLevels={voice.audioLevels} />
        </View>
      ) : null}
      <ComposerSurface
        style={{
          flexShrink: 1,
          borderRadius: metrics.radius,
          overflow: "hidden",
          paddingVertical: metrics.inset,
        }}
      >
        <ComposerDictationError
          error={voice.state.phase === "error" ? voice.state.error : null}
          code={voice.state.errorCode}
          onRetry={voice.retry}
          onDismiss={voice.cancel}
        />
        {rejection ? (
          <Text accessibilityRole="alert" className="px-4 pt-2 text-sm text-danger-foreground">
            {rejection.message}
          </Text>
        ) : null}
        <View className="min-h-0 shrink flex-row items-end">
          <View className="min-h-0 min-w-0 flex-1">
            <TextInput
              accessibilityElementsHidden={coversDraft}
              importantForAccessibility={coversDraft ? "no-hide-descendants" : "auto"}
              style={{ opacity: coversDraft ? 0 : 1 }}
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
              className="max-h-40 min-h-11 min-w-0 shrink px-4 py-2.5 font-sans text-base text-foreground"
            />
            {coversDraft ? (
              <View pointerEvents="none" className="absolute inset-0 flex-row items-center px-4">
                <DictationLevels audioLevels={voice.audioLevels} height={24} />
              </View>
            ) : null}
          </View>
          <View className="shrink-0 flex-row items-center">
            <ComposerDictationButton
              statusLabel={presentation.statusLabel}
              onStop={voice.stop}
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
              onPress={() => submit(false)}
            />
          </View>
        </View>
      </ComposerSurface>
    </View>
  );
  const title =
    annotation.kind === "add"
      ? gt({ context: "verb, quotes selected code into the prompt" })`Quote`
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
              {annotation.kind === "edit" ? (
                <IconButton
                  icon="arrow.up.right"
                  accessibilityLabel={gt`Go to message`}
                  disabled={voice.blocksSubmission}
                  onPress={() => submit(true)}
                />
              ) : null}
              <SheetCloseButton onCancel={close} />
            </View>
            <ScrollView className="max-h-40 shrink">
              <Text className="px-2 text-base leading-normal text-foreground-muted">
                {`“${annotation.citation.text}”`}
              </Text>
            </ScrollView>
            {composer}
          </View>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}
