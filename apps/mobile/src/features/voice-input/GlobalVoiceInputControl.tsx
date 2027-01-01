import { useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Linking, Platform, Pressable, View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import Animated, { Easing, FadeInDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FullWindowOverlay } from "react-native-screens";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { MOBILE_MOTION } from "../../lib/designTokens";
import { useReduceMotion } from "../../lib/useReducedMotionPreference";
import { isNewTaskDraftKey } from "../../state/new-task-draft-key";
import {
  CompactVoiceWaveform,
  ComposerDictationError,
  DictationElapsedTime,
  DictationMicrophoneName,
  useMicrophoneLabel,
} from "./ComposerDictationControl";
import { useGlobalVoiceInput } from "./VoiceInputProvider";
import { resolveVoiceComposerPresentation } from "./voiceInputPresentation";

type VoiceInput = ReturnType<typeof useGlobalVoiceInput>;

const CHROME_CLEARANCE = 64;
const ACTION_CLASS =
  "size-[44px] shrink-0 items-center justify-center active:opacity-70 android:size-[48px]";

export function GlobalVoiceInputControl(props: { readonly children: ReactNode }) {
  const voice = useGlobalVoiceInput();
  const visible = voice.state.phase !== "idle" && !voice.ownerFocused;
  const pill = visible ? <FloatingDictationPill voice={voice} /> : null;
  return (
    <>
      <View className="flex-1">{props.children}</View>
      {pill && Platform.OS === "ios" ? (
        <FullWindowOverlay unstable_accessibilityContainerViewIsModal={false}>
          {pill}
        </FullWindowOverlay>
      ) : (
        pill
      )}
    </>
  );
}

function FloatingDictationPill({ voice }: { readonly voice: VoiceInput }) {
  const insets = useSafeAreaInsets();
  const { fabClearance } = useAndroidControlSizing();
  const reduceMotion = useReduceMotion();
  const gt = useGT();
  const resolveMessage = useMessages();
  const { statusLabel } = resolveVoiceComposerPresentation(
    voice.state,
    voice.elapsedSeconds,
    resolveMessage,
  );
  const microphoneName = useMicrophoneLabel(voice.microphone);
  const phase = voice.state.phase;
  const isError = phase === "error";
  const noSpeech = isError && voice.state.errorCode === "no-speech";
  const label = voice.label ?? gt({ context: "noun, the draft being dictated into" })`Draft`;
  const newDraftFocused = [...voice.focusedOwners].some(isNewTaskDraftKey);
  const bottom =
    Platform.OS === "android"
      ? insets.bottom + fabClearance + 16
      : Math.max(insets.bottom, 12) + CHROME_CLEARANCE;

  return (
    <KeyboardStickyView
      enabled={!newDraftFocused}
      pointerEvents={noSpeech ? "none" : "box-none"}
      style={{
        position: "absolute",
        left: insets.left + 16,
        right: insets.right + 16,
        ...(newDraftFocused ? { top: insets.top + CHROME_CLEARANCE } : { bottom: 0 }),
        alignItems: "center",
      }}
      offset={newDraftFocused ? {} : { closed: -bottom, opened: -CHROME_CLEARANCE }}
    >
      {noSpeech ? (
        <ComposerDictationError
          floating
          error={voice.state.error}
          code={voice.state.errorCode}
          onDismiss={voice.cancel}
        />
      ) : (
        <Animated.View
          className="max-w-full"
          entering={FadeInDown.duration(MOBILE_MOTION.enter)
            .withInitialValues({ transform: [{ translateY: 8 }] })
            .easing(Easing.bezier(0.23, 1, 0.32, 1))
            .reduceMotion(reduceMotion)}
        >
          <GlassSurface
            className="max-w-[280px] flex-row items-center p-0.5"
            style={{ borderRadius: 26, borderCurve: "circular" }}
          >
            {phase !== "sending" ? (
              <Pressable
                accessibilityLabel={isError ? gt`Dismiss voice input error` : gt`Cancel dictation`}
                accessibilityRole="button"
                className={ACTION_CLASS}
                onPress={voice.cancel}
              >
                <SymbolView
                  name="xmark"
                  size={16}
                  tintColorClassName="accent-icon-muted"
                  type="monochrome"
                />
              </Pressable>
            ) : null}
            <Pressable
              accessibilityLabel={isError ? (statusLabel ?? label) : label}
              accessibilityValue={!isError && statusLabel ? { text: statusLabel } : undefined}
              accessibilityHint={phase === "recording" ? (microphoneName ?? undefined) : undefined}
              accessibilityRole="button"
              className="min-w-[44px] shrink flex-row items-center justify-center gap-2 self-stretch px-2 active:opacity-70 android:min-w-[48px]"
              onPress={() => voice.session.openDraft()}
            >
              {phase === "recording" ? (
                <View className="min-w-0 shrink items-center">
                  <View className="flex-row items-center gap-2">
                    <DictationElapsedTime
                      className="shrink text-base font-semibold text-foreground"
                      seconds={voice.elapsedSeconds}
                    />
                    <CompactVoiceWaveform audioLevels={voice.audioLevels} />
                  </View>
                  <DictationMicrophoneName name={microphoneName} />
                </View>
              ) : (
                <Text
                  className={isError ? "text-sm text-danger-foreground" : "text-sm font-medium"}
                  numberOfLines={1}
                >
                  {statusLabel}
                </Text>
              )}
            </Pressable>
            <DictationPillAction voice={voice} />
          </GlassSurface>
        </Animated.View>
      )}
    </KeyboardStickyView>
  );
}

function DictationPillAction({ voice }: { readonly voice: VoiceInput }) {
  const gt = useGT();
  if (voice.state.phase === "error") {
    const openSettings = voice.state.errorAction === "settings";
    if (!voice.isAvailable && !openSettings) return null;
    return (
      <Pressable
        accessibilityLabel={openSettings ? gt`Open microphone settings` : gt`Retry dictation`}
        accessibilityRole="button"
        className={ACTION_CLASS}
        onPress={() => {
          if (!openSettings) {
            void voice.session.retry();
            return;
          }
          voice.cancel();
          void Linking.openSettings();
        }}
      >
        <SymbolView name="mic" size={18} tintColorClassName="accent-icon" />
      </Pressable>
    );
  }
  if (voice.state.phase === "recording") {
    return (
      <Pressable
        accessibilityLabel={gt`Stop voice input`}
        accessibilityRole="button"
        className={ACTION_CLASS}
        onPress={voice.stop}
      >
        <View className="size-9 items-center justify-center rounded-full bg-foreground">
          <SymbolView name="stop.fill" size={14} tintColorClassName="accent-screen" />
        </View>
      </Pressable>
    );
  }
  return (
    <View className="size-[44px] items-center justify-center android:size-[48px]">
      <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
    </View>
  );
}
