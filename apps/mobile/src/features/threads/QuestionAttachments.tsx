import { settlePromise, squashAtomCommandFailure } from "@supaterm/client-runtime/state/runtime";
import type { AttachmentAddition } from "@supaterm/client-runtime/state/attachments";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Dialog from "../../components/ui/Dialog";
import { TextInputWrapper } from "expo-paste-input";
import { AppTextInput as TextInput } from "../../components/ui/AppText";
import { useNativePaste } from "../../lib/useNativePaste";
import {
  convertPastedImagesToAttachments,
  skippedDuplicateAttachmentsMessage,
  type ComposerMediaSource,
} from "../../lib/composerImages";
import { loadResizeImageAttachments } from "../../state/preferences";
import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@supaterm/contracts/chatAttachment";
import type { UserInputQuestion } from "@supaterm/contracts/providerRuntime";
import { useAtomValue } from "@effect/atom-react";
import { View, type TextInputInstance } from "react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { useEnvironmentConnection } from "../../state/presentation";
import { AttachmentUploadStatus } from "./AttachmentUploadStatus";
import { ComposerAttachmentButton } from "./ComposerAttachmentButton";
import { ComposerAttachmentStrip } from "../../components/ComposerAttachmentStrip";
import { useNavigation } from "@react-navigation/native";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { VideoPreviewModal, type VideoPreviewSource } from "../../components/ui/VideoPreviewModal";
import { useServerConfigs } from "../../state/entities";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  appendComposerDraftAttachments,
  composerDraftsAtom,
  removeComposerDraftAttachment,
  type ComposerDraftAttachmentsAppend,
} from "../../state/use-composer-drafts";
import {
  changeQuestionAttachmentPreparation,
  questionAttachmentDraftKey,
} from "../../state/question-attachments";
import {
  pickQuestionAttachments,
  startQuestionImagePreparation,
} from "../../state/question-attachment-preparation";
import type { ComposerEditorSelection } from "../../components/ComposerEditor";
import {
  ComposerDictationError,
  ComposerDictationSessionRow,
  ComposerDictationButton,
  ComposerDictationToolbar,
  useDictationAccessibilityFocus,
} from "../voice-input/ComposerDictationControl";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { resolveVoiceComposerPresentation } from "../voice-input/voiceInputPresentation";
import { msg, useGT, useMessages, type M } from "gt-react-native";

interface QuestionAttachmentProps {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  draftKey: string;
  disabled: boolean;
}

export function QuestionAttachmentStrip(props: QuestionAttachmentProps) {
  const { environmentId, threadId, draftKey: key } = props;
  const navigation = useNavigation();
  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);
  const [previewVideo, setPreviewVideo] = useState<VideoPreviewSource | null>(null);
  const { connection } = useEnvironmentConnection(environmentId);
  const attachments = useAtomValue(composerDraftsAtom)[key]?.attachments ?? [];
  return (
    <>
      {attachments.length > 0 ? (
        <Animated.View entering={FadeIn.duration(140)} exiting={FadeOut.duration(120)}>
          <AttachmentUploadStatus
            connected={connection?.phase === "connected"}
            environmentId={environmentId}
            draftKey={key}
            attachments={attachments}
          />
          <ComposerAttachmentStrip
            environmentId={environmentId}
            attachments={attachments}
            onRemove={(id) => {
              if (!props.disabled) removeComposerDraftAttachment(key, id);
            }}
            onPressPreview={setPreviewFile}
            onPressVideo={(attachment, sourceIdentifier) =>
              setPreviewVideo({
                type: "local",
                attachment,
                sourceIdentifier,
              })
            }
            onPressDocument={(attachment) =>
              navigation.navigate("ThreadAttachment", {
                environmentId: String(environmentId),
                threadId: String(threadId),
                attachmentId: attachment.id,
                name: attachment.name,
                mimeType: attachment.mimeType,
                sizeBytes: String(attachment.sizeBytes),
                draftKey: key,
              })
            }
          />
        </Animated.View>
      ) : null}
      <FilePreviewModal source={previewFile} onRequestClose={() => setPreviewFile(null)} />
      <VideoPreviewModal source={previewVideo} onRequestClose={() => setPreviewVideo(null)} />
    </>
  );
}

export function QuestionAttachments(
  props: QuestionAttachmentProps & {
    requestId: string;
    question: UserInputQuestion;
    questions: ReadonlyArray<UserInputQuestion>;
    value: string;
    onChangeText: (value: string) => void;
    onInputFocusChange?: ((focused: boolean) => void) | undefined;
    onStartAnswer: () => void;
  },
) {
  const messages = useMessages();
  const gt = useGT();
  const { environmentId, threadId, draftKey: key } = props;
  const configs = useServerConfigs();
  const focusedRef = useRef(false);
  const onInputFocusChange = props.onInputFocusChange;
  // The caller keys this component by request and question, so unmounting ends any open
  // picker's scope.
  const pickerScope = useRef<{ active: boolean }>({ active: false });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- opens a scope that native picker and paste callbacks check, and closes it on unmount
  useEffect(() => {
    const scope = { active: true };
    pickerScope.current = scope;
    return () => {
      scope.active = false;
    };
  }, []);
  // Unmounted inputs never emit onBlur; explicitly release keyboard ownership.
  const releaseFocus = useEffectEvent(() => {
    if (focusedRef.current) onInputFocusChange?.(false);
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- releases keyboard ownership on unmount, since an unmounted native input never emits blur
  useEffect(() => () => releaseFocus(), []);
  // A controlled value makes Fabric rebuild the native text on every keystroke, which discards
  // iOS's pending autocorrection. The input owns its text; the only outside write is an option
  // selection clearing the draft, and dictation remounting it with the transcript.
  const inputRef = useRef<TextInputInstance>(null);
  const [seed, setSeed] = useState({ text: props.value, revision: 0 });
  const nativeText = useRef(props.value);
  const [selection, setSelection] = useState<ComposerEditorSelection>({
    start: props.value.length,
    end: props.value.length,
  });
  const voice = useVoiceInputController({
    ownerKey: key,
    label: props.question.header,
    selection,
    readDraftMessage: () => nativeText.current,
    onChangeSelection: setSelection,
    onChangeDraftMessage: (text) => {
      nativeText.current = text;
      setSeed((current) => ({ text, revision: current.revision + 1 }));
      props.onChangeText(text);
    },
    disabled: props.disabled,
  });
  const voiceBusy = voice.isBusy;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- holds submit and paging, like a converting paste, while dictation records or transcribes into this answer
  useEffect(() => {
    if (!voiceBusy) return;
    changeQuestionAttachmentPreparation(key, 1);
    return () => changeQuestionAttachmentPreparation(key, -1);
  }, [voiceBusy, key]);
  const cancelOwnDictation = useEffectEvent(() => {
    if (voice.state.phase !== "idle") voice.cancel();
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- ends this answer's dictation or its error when the question leaves, so neither outlives a resolved draft
  useEffect(() => () => cancelOwnDictation(), []);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- pushes an option selection's cleared draft into the uncontrolled native input
  useEffect(() => {
    if (props.value !== "" || nativeText.current === "") return;
    nativeText.current = "";
    inputRef.current?.clear();
  }, [props.value]);
  const append = (
    attachments: Parameters<typeof appendComposerDraftAttachments>[1],
    addition: AttachmentAddition,
  ): ComposerDraftAttachmentsAppend => {
    const current = appAtomRegistry.get(composerDraftsAtom);
    const otherCount = props.questions.reduce((count, question) => {
      const target = questionAttachmentDraftKey(
        environmentId,
        threadId,
        props.requestId,
        question.id,
      );
      return target === key ? count : count + (current[target]?.attachments.length ?? 0);
    }, 0);
    return appendComposerDraftAttachments(key, attachments, {
      maxAttachments: Math.max(0, PROVIDER_SEND_TURN_MAX_ATTACHMENTS - otherCount),
      addition,
    });
  };
  const paste = useNativePaste((uris) => {
    const scope = pickerScope.current;
    if (props.disabled || !configs.has(environmentId)) return;
    props.onStartAnswer();
    const preparation = startQuestionImagePreparation(key);
    void loadResizeImageAttachments()
      .then((resizeImages) => convertPastedImagesToAttachments({ uris, resizeImages }))
      .then((result) =>
        preparation.complete(result, {
          isActive: () => scope.active,
          append,
        }),
      )
      .then((result) => {
        const problems = attachProblems(result, messages);
        if (problems.length) Dialog.alert(gt`Could not paste image`, problems.join("\n\n"));
      })
      .catch((error) =>
        Dialog.alert(
          gt`Could not paste image`,
          error instanceof Error ? error.message : gt`Try again.`,
        ),
      )
      .finally(preparation.finish);
  });
  const {
    startRef: dictationStartRef,
    finishRef: dictationFinishRef,
    focusStart,
    focusFinish,
  } = useDictationAccessibilityFocus();
  const capabilities = configs.get(environmentId)?.environment.capabilities;
  const canAttach = capabilities !== undefined;
  const presentation = resolveVoiceComposerPresentation(
    voice.state,
    voice.elapsedSeconds,
    messages,
  );
  const showsDictation = presentation.statusKind === "active";
  const pick = async (kind: ComposerMediaSource | "files") => {
    const scope = pickerScope.current;
    props.onStartAnswer();
    const picked = await settlePromise(async () => {
      const result = await pickQuestionAttachments({
        key,
        kind,
        maxUploadBytes: capabilities?.fileAttachments?.maxUploadBytes,
        resizeImages: await loadResizeImageAttachments(),
        isActive: () => scope.active,
        append,
      });
      const problems = attachProblems(result, messages);
      if (problems.length) Dialog.alert(gt`Could not attach file`, problems.join("\n\n"));
    });
    if (AsyncResult.isFailure(picked)) {
      const error = squashAtomCommandFailure(picked);
      Dialog.alert(
        gt`Could not attach file`,
        error instanceof Error ? error.message : gt`Try again.`,
      );
    }
  };
  return (
    <View className="gap-2">
      <View className="relative">
        <TextInputWrapper onPaste={paste}>
          <TextInput
            key={seed.revision}
            ref={inputRef}
            defaultValue={seed.text}
            accessibilityLabel={props.question.question}
            multiline
            submitBehavior="newline"
            editable={!props.disabled && !voice.freezesEditor}
            onSelectionChange={({ nativeEvent }) => setSelection(nativeEvent.selection)}
            onChangeText={(text) => {
              nativeText.current = text;
              props.onChangeText(text);
            }}
            onFocus={() => {
              focusedRef.current = true;
              onInputFocusChange?.(true);
            }}
            onBlur={() => {
              focusedRef.current = false;
              onInputFocusChange?.(false);
            }}
            placeholder={
              props.question.options.length === 0
                ? gt`Type your answer`
                : gt`Or type a custom answer`
            }
            className={
              canAttach ? "min-h-[48px] max-h-24 pl-12 pr-12" : "min-h-[48px] max-h-24 pr-12"
            }
          />
        </TextInputWrapper>
        {canAttach ? (
          <View className="absolute bottom-0.5 left-1">
            <ComposerAttachmentButton
              disabled={props.disabled}
              supportsFiles={capabilities.fileAttachments !== undefined}
              onPickMedia={pick}
              onPickFiles={() => pick("files")}
            />
          </View>
        ) : null}
        {voice.isAvailable && !showsDictation ? (
          <View className="absolute right-1 bottom-0.5">
            <ComposerDictationButton
              ref={dictationStartRef}
              state={voice.state}
              isAvailable={voice.isAvailable}
              disabled={props.disabled}
              onStart={() => {
                props.onStartAnswer();
                voice.start();
              }}
              onCancel={voice.cancel}
            />
          </View>
        ) : null}
      </View>
      <ComposerDictationError
        error={voice.state.phase === "error" ? voice.state.error : null}
        code={voice.state.errorCode}
        onDismiss={voice.cancel}
      />
      {showsDictation ? (
        <ComposerDictationToolbar showsDictation onShown={focusFinish} onHidden={focusStart}>
          <ComposerDictationSessionRow
            finishRef={dictationFinishRef}
            presentation={presentation}
            disabled={props.disabled}
            voice={voice}
          />
        </ComposerDictationToolbar>
      ) : null}
    </View>
  );
}

function attachProblems(
  result: { readonly error: string | null } & ComposerDraftAttachmentsAppend,
  m: M,
): ReadonlyArray<string> {
  const skipped = skippedDuplicateAttachmentsMessage(result.duplicates, m);
  return [
    ...(result.error ? [result.error] : []),
    ...(result.rejected > 0 ? [m(msg("Too many attachments."))] : []),
    ...(skipped ? [skipped] : []),
  ];
}
