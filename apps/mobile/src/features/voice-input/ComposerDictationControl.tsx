import type {
  VoiceInputPhase,
  VoiceInputErrorCode,
  VoiceInputState,
} from "@supaterm/client-runtime/voice-input";
import { microphoneInputKind } from "@supaterm/client-runtime/microphone-priority";
import { msg, useGT, useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  memo,
  use,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type Ref,
} from "react";
import {
  AccessibilityInfo,
  Linking,
  Platform,
  Pressable,
  Text as SystemText,
  View,
  type LayoutChangeEvent,
  type ViewInstance,
} from "react-native";
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  withTiming,
  type EntryExitAnimationFunction,
  type LayoutAnimation,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { ComposerSurface } from "../../components/ComposerSurface";
import { InspectorSheetContext } from "../layout/workspace-inspector-sheet";
import { voiceInputAtom } from "./VoiceInputProvider";
import { COMPOSER_LAYOUT_TRANSITION } from "../../components/composerLayoutTransition";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { cn } from "../../lib/cn";
import type { VoiceRecordingInput } from "./lazyVoiceRecorder";
import type { VoiceComposerPresentation } from "./voiceInputPresentation";
import { VOICE_WAVEFORM_SAMPLE_COUNT } from "./voiceInputMetering";

const DICTATION_TIMING = {
  duration: 220,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
} as const;
const TOOLBAR_FLIP_TIMING = {
  duration: 260,
  easing: Easing.inOut(Easing.cubic),
  reduceMotion: ReduceMotion.System,
} as const;
const TOOLBAR_HEIGHT = Platform.OS === "android" ? 48 : 44;
const SESSION_HEIGHT = 56;
const SESSION_CAPSULE_STYLE = {
  borderRadius: SESSION_HEIGHT / 2,
  height: SESSION_HEIGHT,
} as const;
const TOOLBAR_PERSPECTIVE = 600;

export function composerDictationToolbarHeight(showsDictation: boolean): number {
  return showsDictation ? SESSION_HEIGHT : TOOLBAR_HEIGHT;
}

function toolbarFlip(
  fromDegrees: number,
  toDegrees: number,
  faceHeight: number,
): () => LayoutAnimation {
  const halfHeight = faceHeight / 2;
  return () => {
    "worklet";
    const fromRadians = (fromDegrees * Math.PI) / 180;
    const toRadians = (toDegrees * Math.PI) / 180;
    const fromSine = Math.sin(fromRadians);
    const toSine = Math.sin(toRadians);
    return {
      initialValues: {
        opacity: fromDegrees === 0 ? 1 : 0,
        transform: [
          { perspective: TOOLBAR_PERSPECTIVE },
          { translateY: -halfHeight * fromSine },
          { rotateX: `${fromDegrees}deg` },
        ],
      },
      animations: {
        opacity: withTiming(toDegrees === 0 ? 1 : 0, TOOLBAR_FLIP_TIMING),
        transform: [
          { perspective: TOOLBAR_PERSPECTIVE },
          {
            translateY: withTiming(-halfHeight * toSine, {
              ...TOOLBAR_FLIP_TIMING,
              easing: (time) => {
                const angle =
                  fromRadians + (toRadians - fromRadians) * TOOLBAR_FLIP_TIMING.easing(time);
                return (Math.sin(angle) - fromSine) / (toSine - fromSine);
              },
            }),
          },
          { rotateX: withTiming(`${toDegrees}deg`, TOOLBAR_FLIP_TIMING) },
        ],
      },
    };
  };
}

function settled(
  animation: () => LayoutAnimation,
  onFinished: (() => void) | undefined,
): EntryExitAnimationFunction {
  if (!onFinished) return animation;
  return () => {
    "worklet";
    return {
      ...animation(),
      // A layout change, such as an error row appearing, can cut the flip short; report it anyway.
      callback: () => {
        "worklet";
        scheduleOnRN(onFinished);
      },
    };
  };
}

const DRAFT_TOOLBAR_ENTERING = toolbarFlip(90, 0, TOOLBAR_HEIGHT);
const DRAFT_TOOLBAR_EXITING = toolbarFlip(0, 90, TOOLBAR_HEIGHT);
const DICTATION_TOOLBAR_ENTERING = toolbarFlip(-90, 0, SESSION_HEIGHT);
const DICTATION_TOOLBAR_EXITING = toolbarFlip(0, -90, SESSION_HEIGHT);
// Android snaps the composer to its shorter height, which would clip the taller session row
// mid-flip, so the session face leaves without one there.
const ANIMATES_DICTATION_EXIT = Platform.OS !== "android";
const WAVEFORM_BAR_HEIGHT = 16;
const MAX_WAVEFORM_BAR_HEIGHT = 32;
const WAVEFORM_MIN_BAR_HEIGHT = 2;
const WAVEFORM_BAR_SPACING = 5;
const WAVEFORM_TIMING = {
  duration: 100,
  easing: Easing.out(Easing.quad),
  reduceMotion: ReduceMotion.System,
} as const;

function focusForScreenReader(view: ViewInstance | null) {
  if (!view) return;
  // TalkBack ignores a focus event while it has focus elsewhere; it always follows a hover.
  AccessibilityInfo.sendAccessibilityEvent(
    view,
    Platform.OS === "android" ? "viewHoverEnter" : "focus",
  );
}

/**
 * Hiding the draft row and swapping in the dictation toolbar drops screen reader focus, and TalkBack
 * then moves it to the header. Hand it to the control that replaced the one the user activated.
 */
export function useDictationAccessibilityFocus() {
  const startRef = useRef<ViewInstance>(null);
  const finishRef = useRef<ViewInstance>(null);
  return {
    startRef,
    finishRef,
    focusStart: () => focusForScreenReader(startRef.current),
    focusFinish: () => focusForScreenReader(finishRef.current),
  };
}

export function ComposerDictationToolbar(props: {
  readonly children: ReactNode;
  readonly showsDictation: boolean;
  readonly visible?: boolean;
  /** Called once the toolbar has flipped in, when its controls can take screen reader focus. */
  readonly onShown?: () => void;
  /** Called once the toolbar has flipped out and the draft row is back. */
  readonly onHidden?: () => void;
}) {
  // Android can drop the reduced-motion flip's final frame, leaving the toolbar invisible.
  const reducedMotion = useReducedMotion();
  const animatesExit = !reducedMotion && (ANIMATES_DICTATION_EXIT || !props.showsDictation);
  const entering = props.showsDictation
    ? settled(DICTATION_TOOLBAR_ENTERING, props.onShown)
    : DRAFT_TOOLBAR_ENTERING;
  const exiting = props.showsDictation
    ? settled(DICTATION_TOOLBAR_EXITING, props.onHidden)
    : DRAFT_TOOLBAR_EXITING;
  const dictationVisible = props.showsDictation && props.visible !== false;
  const reportShown = useEffectEvent(() => props.onShown?.());
  const reportHidden = useEffectEvent(() => props.onHidden?.());
  // Without the flip, report when it would have ended: sooner, TalkBack hasn't yet seen the
  // swapped controls. Callers that mount the toolbar only while dictating hide it by unmounting.
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- screen reader focus follows the toolbar's native visibility
  useEffect(() => {
    if (!dictationVisible) return;
    const shownTimeout = reducedMotion
      ? setTimeout(reportShown, TOOLBAR_FLIP_TIMING.duration)
      : undefined;
    return () => {
      clearTimeout(shownTimeout);
      if (reducedMotion || !ANIMATES_DICTATION_EXIT) {
        setTimeout(reportHidden, TOOLBAR_FLIP_TIMING.duration);
      }
    };
  }, [reducedMotion, dictationVisible]);

  return (
    <Animated.View
      className="relative overflow-hidden"
      layout={COMPOSER_LAYOUT_TRANSITION}
      style={{ height: composerDictationToolbarHeight(props.showsDictation) }}
    >
      {props.visible !== false ? (
        <Animated.View
          key={props.showsDictation ? "dictation" : "draft"}
          className="absolute inset-0"
          entering={reducedMotion ? undefined : entering}
          exiting={animatesExit ? exiting : undefined}
          style={{ backfaceVisibility: "hidden" }}
        >
          {props.children}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

const WaveformBar = memo(function WaveformBar(props: {
  readonly audioLevels: SharedValue<ReadonlyArray<number>>;
  readonly sampleIndex: number;
  readonly height: number;
}) {
  const { audioLevels, sampleIndex, height } = props;
  const animatedStyle = useAnimatedStyle(() => {
    const level = audioLevels.value[sampleIndex] ?? 0;
    return {
      opacity: withTiming(0.22 + level * 0.78, WAVEFORM_TIMING),
      transform: [
        {
          scaleY: withTiming(
            (WAVEFORM_MIN_BAR_HEIGHT + level * (height - WAVEFORM_MIN_BAR_HEIGHT)) / height,
            WAVEFORM_TIMING,
          ),
        },
      ],
    };
  });

  return (
    <Animated.View
      className="w-0.5 rounded-full bg-foreground"
      style={[{ height }, animatedStyle]}
    />
  );
});

const COMPACT_WAVEFORM_BAR_COUNT = 8;
const COMPACT_WAVEFORM_BAR_HEIGHT = 14;

export const CompactVoiceWaveform = memo(function CompactVoiceWaveform(props: {
  readonly audioLevels: SharedValue<ReadonlyArray<number>>;
}) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="flex-row items-center gap-0.5"
      style={{ height: COMPACT_WAVEFORM_BAR_HEIGHT }}
    >
      {Array.from({ length: COMPACT_WAVEFORM_BAR_COUNT }, (_, index) => (
        <WaveformBar
          key={index}
          audioLevels={props.audioLevels}
          height={COMPACT_WAVEFORM_BAR_HEIGHT}
          sampleIndex={VOICE_WAVEFORM_SAMPLE_COUNT - COMPACT_WAVEFORM_BAR_COUNT + index}
        />
      ))}
    </View>
  );
});

const VoiceWaveform = memo(function VoiceWaveform(props: {
  readonly audioLevels: SharedValue<ReadonlyArray<number>>;
  readonly height?: number;
}) {
  const height = Math.max(
    WAVEFORM_MIN_BAR_HEIGHT,
    Math.min(MAX_WAVEFORM_BAR_HEIGHT, props.height ?? WAVEFORM_BAR_HEIGHT),
  );
  const [barCount, setBarCount] = useState(0);
  const handleLayout = (event: LayoutChangeEvent) => {
    setBarCount(
      Math.max(
        1,
        Math.min(
          VOICE_WAVEFORM_SAMPLE_COUNT,
          Math.floor(event.nativeEvent.layout.width / WAVEFORM_BAR_SPACING),
        ),
      ),
    );
  };

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="min-w-0 flex-1 flex-row items-center justify-between overflow-hidden"
      style={{ height }}
      onLayout={handleLayout}
    >
      {Array.from({ length: barCount }, (_, index) => (
        <WaveformBar
          key={index}
          audioLevels={props.audioLevels}
          height={height}
          sampleIndex={VOICE_WAVEFORM_SAMPLE_COUNT - barCount + index}
        />
      ))}
    </View>
  );
});

export function useMicrophoneLabel(microphone: VoiceRecordingInput | null): string | null {
  const m = useMessages();
  if (!microphone) return null;
  // Android names the built-in microphone after the phone model.
  return microphoneInputKind(microphone) === "builtIn"
    ? m(msg("Built-in microphone"))
    : microphone.name;
}

function useDictationMicrophoneName(): string | null {
  const { session } = useAtomValue(voiceInputAtom);
  return useMicrophoneLabel(
    useSyncExternalStore(session.subscribe, () => session.getSnapshot().microphone),
  );
}

/** Keeps its line while the name is unknown, so the waveform above it never moves. */
export function DictationMicrophoneName(props: { readonly name: string | null }) {
  return (
    <View className="min-h-4 max-w-full flex-row items-center gap-1">
      {props.name ? (
        <>
          <View className="pt-px">
            <SymbolView
              name="mic"
              size={10}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          </View>
          <Text
            className="min-w-0 shrink text-3xs text-foreground-muted"
            maxFontSizeMultiplier={1.2}
            numberOfLines={1}
          >
            {props.name}
          </Text>
        </>
      ) : null}
    </View>
  );
}

export function DictationLevels(props: {
  readonly audioLevels: SharedValue<ReadonlyArray<number>>;
  readonly height?: number;
}) {
  const microphoneName = useDictationMicrophoneName();
  return (
    <View className="min-w-0 flex-1 gap-0.5">
      <View className="flex-row">
        <VoiceWaveform audioLevels={props.audioLevels} height={props.height} />
      </View>
      <DictationMicrophoneName name={microphoneName} />
    </View>
  );
}

const LEVEL_PILL_WIDTH = 160;
const LEVEL_PILL_BAR_HEIGHT = 16;

export function ComposerDictationLevelPill(props: {
  readonly audioLevels: SharedValue<ReadonlyArray<number>>;
}) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      className="items-center"
    >
      <ComposerSurface
        animateLayout={false}
        style={{ borderRadius: 24, borderCurve: "circular", paddingHorizontal: 16 }}
      >
        <View className="h-12 flex-row items-center" style={{ width: LEVEL_PILL_WIDTH }}>
          <DictationLevels audioLevels={props.audioLevels} height={LEVEL_PILL_BAR_HEIGHT} />
        </View>
      </ComposerSurface>
    </View>
  );
}

/** Use system tabular figures; DM Sans lacks them and would jitter. */
export function DictationElapsedTime(props: {
  readonly seconds: number;
  readonly className?: string;
}) {
  return (
    <SystemText
      className={cn("text-xs", props.className)}
      numberOfLines={1}
      style={{ fontVariant: ["tabular-nums"] }}
    >
      {Math.floor(props.seconds / 60)}:{String(props.seconds % 60).padStart(2, "0")}
    </SystemText>
  );
}

function VoiceActionButton({
  ref,
  ...props
}: {
  readonly ref?: Ref<ViewInstance>;
  readonly size?: "regular" | "large";
  readonly accessibilityLabel: string;
  readonly disabled?: boolean;
  readonly icon: AppSymbolName;
  readonly variant?: "ghost" | "secondary";
  readonly loading?: boolean;
  readonly onPress: () => void;
  readonly onCancel?: (() => void) | undefined;
}) {
  const { scale } = useAndroidControlSizing();
  const gt = useGT();
  const loading = props.loading === true;
  const touchIcon = useRef<AppSymbolName | null>(null);
  const secondary = props.variant === "secondary";
  const iconSize = Math.round(
    (props.size === "large" ? (secondary ? 20 : 24) : secondary ? 16 : 20) * scale,
  );
  const circleSize = Math.round((props.size === "large" ? 44 : 30) * scale);

  return (
    <Pressable
      ref={ref}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ busy: props.loading, disabled: props.disabled && !loading }}
      className={cn(
        "size-[44px] shrink-0 items-center justify-center android:size-[48px]",
        !props.disabled && "active:opacity-70",
      )}
      accessibilityActions={
        props.onCancel ? [{ name: "cancel", label: gt`Cancel dictation` }] : undefined
      }
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === "cancel") props.onCancel?.();
      }}
      onLongPress={props.onCancel}
      disabled={props.disabled && !loading}
      onTouchStart={() => {
        touchIcon.current = props.disabled ? null : props.icon;
      }}
      onPress={(event) => {
        // Keep the native button focused, but never let a cancelled Stop gesture start the mic.
        if (typeof event.nativeEvent.identifier === "number" && touchIcon.current !== props.icon)
          return;
        if (!props.disabled) props.onPress();
      }}
      style={{ opacity: props.disabled && !props.loading ? 0.4 : 1 }}
    >
      {props.loading ? (
        <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
      ) : (
        <View
          style={{ width: circleSize, height: circleSize }}
          className={cn(
            "items-center justify-center rounded-full",
            secondary && "border border-secondary-border bg-secondary",
          )}
        >
          <SymbolView
            name={props.icon}
            size={iconSize}
            tintColorClassName={secondary ? "accent-secondary-foreground" : "accent-icon"}
            type="monochrome"
          />
        </View>
      )}
    </Pressable>
  );
}

export function ComposerDictationError(props: {
  readonly error: string | null;
  readonly code?: VoiceInputErrorCode | undefined;
  readonly floating?: boolean;
  readonly onRetry?: (() => void) | undefined;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const heardNothing = props.error !== null && props.code === "no-speech";
  const { session } = useAtomValue(voiceInputAtom);
  const note = heardNothing ? props.error : null;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- notify the session and VoiceOver when the note first becomes visible
  useEffect(() => {
    if (note === null || !session.showSilenceNote()) return;
    // Live regions reach TalkBack; VoiceOver needs an explicit announcement.
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(note);
  }, [note, session]);
  if (!props.error) return null;
  return (
    <View
      className={cn(
        "min-w-0 flex-row items-center gap-2 px-4 py-3",
        props.floating && "rounded-3xl border border-border bg-card",
      )}
    >
      <Text
        accessibilityLiveRegion="polite"
        accessibilityRole={heardNothing ? undefined : "alert"}
        className={cn(
          "min-w-0 flex-1 text-sm",
          heardNothing ? "text-foreground-muted" : "text-danger-foreground",
        )}
      >
        {props.error}
      </Text>
      {props.onRetry ? (
        <View>
          <Button label={gt`Retry`} size="compact" onPress={props.onRetry} />
        </View>
      ) : null}
      {heardNothing ? null : (
        <Pressable
          accessibilityLabel={gt`Dismiss voice input error`}
          accessibilityRole="button"
          className="size-7 items-center justify-center active:opacity-70"
          hitSlop={8}
          onPress={props.onDismiss}
        >
          <SymbolView
            name="xmark"
            size={12}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </Pressable>
      )}
    </View>
  );
}

export function ComposerDictationButton({
  ref,
  ...props
}: {
  readonly ref?: Ref<ViewInstance>;
  readonly size?: "regular" | "large";
  readonly state: VoiceInputState;
  readonly statusLabel?: string | null;
  readonly isAvailable: boolean;
  readonly disabled?: boolean;
  readonly onStart: () => void;
  readonly onStop?: () => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const phase = props.state.phase;
  if (!props.isAvailable) {
    if (phase !== "error" || props.state.errorCode === "no-speech") return null;
    const closeInspectorSheet = use(InspectorSheetContext);
    const openVoice = () => navigation.navigate("SettingsVoice");
    return (
      <VoiceActionButton
        size={props.size}
        accessibilityLabel={gt`Voice`}
        icon="gearshape"
        onPress={closeInspectorSheet ? () => closeInspectorSheet(openVoice) : openVoice}
      />
    );
  }

  const openSettings = phase === "error" && props.state.errorAction === "settings";
  const busy =
    phase === "sending" ||
    phase === "preparing" ||
    phase === "transcribing" ||
    phase === "post-processing";
  const recording = phase === "recording";
  if (!props.onStop && (busy || recording)) return null;

  return (
    <VoiceActionButton
      ref={ref}
      size={props.size}
      accessibilityLabel={
        busy
          ? (props.statusLabel ?? gt`Preparing voice input`)
          : recording
            ? gt`Stop voice input`
            : openSettings
              ? gt`Open microphone settings`
              : props.state.hasRetainedRetry
                ? gt`Retry dictation`
                : gt`Start dictation`
      }
      disabled={busy || (!recording && props.disabled)}
      icon={recording ? "stop.fill" : "mic"}
      variant={recording ? "secondary" : "ghost"}
      loading={busy}
      onCancel={busy || recording ? props.onCancel : undefined}
      onPress={
        recording && props.onStop
          ? props.onStop
          : openSettings
            ? () => {
                props.onCancel();
                void Linking.openSettings();
              }
            : props.onStart
      }
    />
  );
}

function ComposerDictationStatus(props: {
  readonly audioLevels: SharedValue<ReadonlyArray<number>>;
  readonly elapsedSeconds: number;
  readonly phase: VoiceInputPhase;
  readonly presentation: VoiceComposerPresentation;
}) {
  const recording = props.phase === "recording";
  const microphoneName = useDictationMicrophoneName();
  const waveformStyle = useAnimatedStyle(() => ({
    opacity: withTiming(recording ? 1 : 0, DICTATION_TIMING),
  }));
  const labelStyle = useAnimatedStyle(() => ({
    opacity: withTiming(recording ? 0 : 1, DICTATION_TIMING),
  }));

  if (!props.presentation.statusLabel || props.presentation.statusKind === "error") return null;
  return (
    <View className="relative min-w-0 flex-1 justify-center" style={SESSION_CAPSULE_STYLE}>
      <GlassSurface
        accessible
        accessibilityLabel={props.presentation.statusLabel}
        accessibilityValue={recording && microphoneName ? { text: microphoneName } : undefined}
        accessibilityLiveRegion={props.phase === "recording" ? "none" : "polite"}
        style={SESSION_CAPSULE_STYLE}
      >
        <Animated.View
          className="absolute inset-0 min-w-0 justify-center px-4"
          style={waveformStyle}
        >
          <View className="flex-row items-center gap-2">
            <DictationElapsedTime
              className="text-base font-medium text-foreground"
              seconds={props.elapsedSeconds}
            />
            <VoiceWaveform audioLevels={props.audioLevels} height={20} />
          </View>
          <DictationMicrophoneName name={microphoneName} />
        </Animated.View>
        <Animated.View className="absolute inset-0 justify-center px-2" style={labelStyle}>
          <Text className="text-center text-sm text-foreground-muted" numberOfLines={1}>
            {props.presentation.statusLabel}
          </Text>
        </Animated.View>
      </GlassSurface>
    </View>
  );
}

function SessionCapsuleButton({
  ref,
  ...props
}: {
  readonly ref?: Ref<ViewInstance>;
  readonly accessibilityLabel: string;
  readonly disabled?: boolean;
  readonly icon: AppSymbolName;
  readonly loading?: boolean;
  readonly onPress: () => void;
  readonly variant: "secondary" | "primary";
}) {
  const isPrimary = props.variant === "primary";
  const loading = props.loading === true;
  const content = loading ? (
    <AppActivityIndicator
      size="small"
      colorClassName={isPrimary ? "accent-screen" : "accent-icon-muted"}
    />
  ) : (
    <SymbolView
      name={props.icon}
      size={22}
      weight="semibold"
      tintColorClassName={isPrimary ? "accent-screen" : "accent-icon"}
      type="monochrome"
    />
  );

  return (
    <Pressable
      ref={ref}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ busy: loading, disabled: props.disabled && !loading }}
      className={cn(
        "shrink-0 items-center justify-center",
        !props.disabled && "active:opacity-70",
        isPrimary && "bg-foreground",
      )}
      // A busy control stays enabled for screen readers so focus can rest on it; presses still no-op.
      disabled={props.disabled && !loading}
      onPress={props.disabled ? undefined : props.onPress}
      style={[
        SESSION_CAPSULE_STYLE,
        { width: isPrimary ? 72 : SESSION_HEIGHT, opacity: props.disabled && !loading ? 0.4 : 1 },
      ]}
    >
      {isPrimary ? (
        content
      ) : (
        <GlassSurface className="w-full items-center justify-center" style={SESSION_CAPSULE_STYLE}>
          {content}
        </GlassSurface>
      )}
    </Pressable>
  );
}

export function ComposerDictationSession({
  finishRef,
  presentation,
  disabled,
  voice,
  onSubmit,
  sendsVoiceMessage,
}: {
  readonly finishRef?: Ref<ViewInstance>;
  readonly presentation: VoiceComposerPresentation;
  readonly disabled?: boolean;
  readonly voice: {
    readonly state: VoiceInputState;
    readonly audioLevels: SharedValue<ReadonlyArray<number>>;
    readonly elapsedSeconds: number;
    readonly stop: () => void;
    readonly cancel: () => void;
  };
  readonly onSubmit?: () => void;
  readonly sendsVoiceMessage?: boolean;
}) {
  const gt = useGT();
  const phase = voice.state.phase;
  const recording = phase === "recording";
  const label = !onSubmit
    ? gt`Finish dictation`
    : sendsVoiceMessage
      ? gt`Send voice message`
      : gt`Transcribe and send`;
  return (
    <View className="flex-row gap-2">
      {phase !== "sending" ? (
        <SessionCapsuleButton
          accessibilityLabel={
            recording
              ? gt({ context: "verb, discards the voice recording" })`Discard recording`
              : gt`Cancel dictation`
          }
          icon="xmark"
          onPress={voice.cancel}
          variant="secondary"
        />
      ) : null}
      {onSubmit && recording ? (
        <SessionCapsuleButton
          accessibilityLabel={gt`Stop dictation and review`}
          icon="square.and.pencil"
          onPress={voice.stop}
          variant="secondary"
        />
      ) : null}
      <ComposerDictationStatus
        audioLevels={voice.audioLevels}
        elapsedSeconds={voice.elapsedSeconds}
        phase={phase}
        presentation={presentation}
      />
      <SessionCapsuleButton
        ref={finishRef}
        accessibilityLabel={
          recording ? label : (presentation.statusLabel ?? gt`Preparing voice input`)
        }
        disabled={disabled || !recording}
        icon={onSubmit ? "arrow.up" : "checkmark"}
        loading={!recording}
        onPress={onSubmit ?? voice.stop}
        variant="primary"
      />
    </View>
  );
}
