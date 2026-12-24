import { T, useGT, useMessages } from "gt-react-native";
import { TextInput, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { ListRowSeparator } from "../../../components/ui/ListSection";
import type { ComposerEditorSelection } from "../../../components/ComposerEditor";
import {
  ComposerDictationButton,
  ComposerDictationError,
  ComposerDictationLevelPill,
  VoiceWaveform,
} from "../../voice-input/ComposerDictationControl";
import type { useVoiceInputController } from "../../voice-input/useVoiceInputController";
import { resolveVoiceComposerPresentation } from "../../voice-input/voiceInputPresentation";

const FIRST_LINE_HEIGHT = 24;

export function ScheduledTaskPromptField(props: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly selection: ComposerEditorSelection;
  readonly onChangeSelection: (selection: ComposerEditorSelection) => void;
  readonly disabled: boolean;
  readonly voiceInput: ReturnType<typeof useVoiceInputController>;
}) {
  const gt = useGT();
  const m = useMessages();
  const voice = props.voiceInput;
  const presentation = resolveVoiceComposerPresentation(voice.state, voice.elapsedSeconds, m);
  const phase = voice.state.phase;
  const dictationCoversDraft = voice.levelDisplay === "inline";

  return (
    <>
      <ListRowSeparator />
      <View className="gap-2 px-4 py-3">
        <Text
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          className="text-sm text-foreground"
        >
          <T>Prompt</T>
        </Text>
        <View className="flex-row items-end">
          {voice.levelDisplay === "floating" ? (
            <View pointerEvents="none" className="absolute inset-x-0 bottom-full z-10 pb-1">
              <ComposerDictationLevelPill audioLevels={voice.audioLevels} />
            </View>
          ) : null}
          <View className="min-w-0 flex-1">
            <TextInput
              accessibilityLabel={gt`Prompt`}
              accessibilityElementsHidden={dictationCoversDraft}
              importantForAccessibility={dictationCoversDraft ? "no-hide-descendants" : "auto"}
              value={props.value}
              onChangeText={props.onChange}
              selection={props.selection}
              onSelectionChange={({ nativeEvent }) =>
                props.onChangeSelection(nativeEvent.selection)
              }
              readOnly={props.disabled || voice.freezesEditor}
              multiline
              scrollEnabled
              textAlignVertical="top"
              placeholder={gt`What should the agent do each time?`}
              placeholderTextColorClassName="accent-placeholder"
              className="max-h-40 min-h-24 min-w-0 font-sans text-base text-foreground"
              style={{ opacity: dictationCoversDraft ? 0 : 1 }}
            />
            {dictationCoversDraft ? (
              <View
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                pointerEvents="none"
                className="absolute inset-x-0 top-0 flex-row items-center"
                style={{ height: FIRST_LINE_HEIGHT }}
              >
                <VoiceWaveform audioLevels={voice.audioLevels} height={FIRST_LINE_HEIGHT} />
              </View>
            ) : null}
          </View>
          <ComposerDictationButton
            state={voice.state}
            statusLabel={presentation.statusLabel}
            isAvailable={voice.isAvailable}
            disabled={props.disabled}
            onStart={voice.start}
            onStop={voice.stop}
            onCancel={voice.cancel}
          />
        </View>
        <ComposerDictationError
          error={phase === "error" ? voice.state.error : null}
          code={voice.state.errorCode}
          onDismiss={voice.cancel}
        />
      </View>
    </>
  );
}
