import { logDiagnostic } from "../../lib/diagnosticLog";
import { runAtomCommand } from "@supaterm/client-runtime/state/runtime";
import { useFocusEffect } from "@react-navigation/native";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomValue } from "@effect/atom-react";
import {
  AudioModule,
  AudioQuality,
  IOSOutputFormat,
  RecordingPresets,
  type RecordingStatus,
} from "expo-audio";
import { File } from "expo-file-system";
import * as Haptics from "expo-haptics";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { useCallback, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import * as Effect from "effect/Effect";
import { Atom, AtomRegistry, AsyncResult } from "effect/reactivity";
import { makeMutable } from "react-native-reanimated";

import {
  type MicrophoneEntry,
  microphoneOrder,
  preferredMicrophoneInput,
  ranksBluetoothAboveBuiltIn,
  rememberMicrophones,
} from "../../lib/microphonePriority";
import { createVoiceRecorder } from "../../native/voiceRecorder";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { getNativeShowcaseScene } from "../showcase/nativeShowcaseScene";
import {
  resolveVoiceInputState,
  voiceInputBlocksSubmission,
  voiceInputCue,
  type VoiceInputCue,
} from "@supaterm/client-runtime/voice-input";
import { createLazyVoiceRecorder } from "./lazyVoiceRecorder";
import { VOICE_WAVEFORM_SAMPLE_COUNT } from "./voiceInputMetering";
import { playVoiceInputCue } from "./voiceInputCues";
import { VoiceInputSession } from "./voiceInputSession";
import { createVoiceRecordingPermission } from "./voiceRecordingPermission";
import { subscribeAppActive } from "../../lib/appState";
import {
  cloudVoiceKeysAtom,
  dictationActiveAtom,
  localVoiceTranscriberAtom,
  voiceGrantAtom,
  voiceRouteAtom,
  voiceSpeechStatusAtom,
  voicePrewarmConnectionAtom,
  prewarmVoiceDestination,
} from "./voiceDestination";
import {
  acquireAudioSession,
  activateAudioSession,
  releaseAudioSession,
} from "../../lib/audioSession";
import { useMessages } from "gt-react-native";

// The native constructor expects platform-flattened options, as built by useAudioRecorder.
const { extension, sampleRate, numberOfChannels, bitRate, android } = RecordingPresets.HIGH_QUALITY;
const VOICE_RECORDING_OPTIONS = {
  isMeteringEnabled: true,
  ...(Platform.OS === "ios"
    ? {
        extension: ".wav",
        sampleRate: 16_000,
        numberOfChannels: 1,
        bitRate: 256_000,
        outputFormat: IOSOutputFormat.LINEARPCM,
        audioQuality: AudioQuality.MAX,
        linearPCMBitDepth: 16,
        linearPCMIsBigEndian: false,
        linearPCMIsFloat: false,
      }
    : { extension, sampleRate, numberOfChannels, bitRate, ...android }),
};

function keepScreenAwake(tag: string): () => void {
  const activation = activateKeepAwakeAsync(tag);
  void activation.catch(() => {});
  // Release after activation settles, even if the recording ends immediately.
  return () => void activation.then(() => deactivateKeepAwake(tag)).catch(() => {});
}

export const deviceMicrophoneOrder = (saved?: ReadonlyArray<MicrophoneEntry>) =>
  microphoneOrder(saved, Platform.OS === "android" ? "android" : "ios");

const dictationEnabledAtom = Atom.make((get) => {
  const preferences = get(mobilePreferencesAtom);
  if (!AsyncResult.isSuccess(preferences) || preferences.value.dictationEnabled === false)
    return false;
  const destination = get(voiceGrantAtom)?.destination;
  if (!destination) return true;
  if (destination.kind === "cloud") {
    const keysAtom = cloudVoiceKeysAtom(destination.environmentId);
    const keys = get(keysAtom);
    if (!AsyncResult.isSuccess(keys) || !keys.value || keys.value[destination.provider])
      return true;
    if (!keys.waiting) get.addFinalizer(subscribeAppActive(() => get.refresh(keysAtom)));
    return false;
  }
  const statusAtom = voiceSpeechStatusAtom(destination.environmentId);
  const result = get(statusAtom);
  const status = AsyncResult.getOrElse(result, () => null);
  if (!status?.supported || status.state !== "missing-model") return status?.supported ?? true;
  if (!result.waiting) get.addFinalizer(subscribeAppActive(() => get.refresh(statusAtom)));
  return false;
});

const voiceInputAvailableAtom = Atom.make((get) => {
  if (!get(dictationEnabledAtom)) return false;
  if (getNativeShowcaseScene() !== null) return true;
  const route = get(voiceRouteAtom);
  if (route) return route.transcriber !== null;
  const transcriber = get(localVoiceTranscriberAtom);
  return transcriber !== null && transcriber !== "checking";
});

/**
 * The app has one microphone and one dictation at a time, so the session
 * lives for the registry's lifetime rather than any screen's.
 */
export const voiceInputAtom = Atom.make((get) => {
  const registry = get.registry;
  // Mounted so the recorder can read known microphones synchronously.
  get.mount(mobilePreferencesAtom);
  const audioLevels = makeMutable<ReadonlyArray<number>>(
    Array<number>(VOICE_WAVEFORM_SAMPLE_COUNT).fill(0),
  );
  let keepAwakeSequence = 0;
  let audioToken: ReturnType<typeof acquireAudioSession> | null = null;
  let cueAfterRecording: VoiceInputCue | null = null;
  let recordingMicrophoneOrder: ReadonlyArray<MicrophoneEntry> | null = null;
  const permission = createVoiceRecordingPermission(() => {
    void session.controller.appMovedToBackground();
  });
  const recorder = createLazyVoiceRecorder({
    getDestination: () => (registry.get(voiceRouteAtom) === null ? "local" : "environment"),
    create: (destination) =>
      destination === "local"
        ? createVoiceRecorder(VOICE_RECORDING_OPTIONS)
        : new AudioModule.AudioRecorder(VOICE_RECORDING_OPTIONS),
    onStatus: (status: RecordingStatus) => {
      session.controller.handleRecorderStatus({
        isFinished: status.isFinished,
        hasError: status.hasError || status.mediaServicesDidReset === true,
        error: status.error,
        url: status.url,
      });
    },
    selectInput: (inputs) => {
      const known = recordingMicrophoneOrder;
      if (!known) return null;
      const order = rememberMicrophones(known, inputs);
      if (order !== known) {
        void runAtomCommand(registry, saveMobilePreferences, {
          transform: (current) => ({
            microphoneOrder: rememberMicrophones(
              deviceMicrophoneOrder(current.microphoneOrder),
              inputs,
            ),
          }),
        });
      }
      return preferredMicrophoneInput(inputs, order);
    },
  });
  const session: VoiceInputSession = new VoiceInputSession({
    recorder,
    canStart: () => registry.get(voiceInputAvailableAtom),
    getTranscriber: () => {
      const route = registry.get(voiceRouteAtom);
      if (route) return route.transcriber;
      const transcriber = registry.get(localVoiceTranscriberAtom);
      return transcriber === "checking" ? null : transcriber;
    },
    requestPermission: permission.requestPermission,
    configureRecording: async () => {
      const token = acquireAudioSession("recording");
      audioToken = token;
      try {
        const current = registry.get(mobilePreferencesAtom);
        const preferences = AsyncResult.isSuccess(current)
          ? current.value
          : await Effect.runPromise(
              AtomRegistry.getResult(registry, mobilePreferencesAtom).pipe(
                Effect.orElseSucceed(() => null),
              ),
            );
        recordingMicrophoneOrder = preferences
          ? deviceMicrophoneOrder(preferences.microphoneOrder)
          : null;
        // iOS doNotMix adds ~800 ms to AVAudioSession.setActive(true) even when idle.
        await activateAudioSession(token, {
          allowBluetoothRecording:
            Platform.OS !== "ios" ||
            recordingMicrophoneOrder === null ||
            ranksBluetoothAboveBuiltIn(recordingMicrophoneOrder),
          mixWithOthers: Platform.OS === "ios",
        });
      } catch (error) {
        await releaseAudioSession(token).catch(() => {});
        throw error;
      }
    },
    releaseRecording: async () => {
      if (audioToken) {
        const cue = cueAfterRecording;
        cueAfterRecording = null;
        await playVoiceInputCue(cue, audioToken);
        await releaseAudioSession(audioToken);
      }
      audioToken = null;
    },
    deleteRecording: (uri) => new File(uri).delete(),
    sampleRecording: () => {
      const status = recorder.getStatus();
      return status?.isRecording
        ? { durationMillis: status.durationMillis, metering: status.metering }
        : null;
    },
    publishAudioLevels: (levels) => audioLevels.set(levels),
    keepAwake: () => keepScreenAwake(`voice-input:${++keepAwakeSequence}`),
  });
  get.subscribe(voiceRouteAtom, () => session.controller.cancel());
  let phase = session.getSnapshot().state.phase;
  const finishSubscription = session.subscribe(() => {
    const { phase: next, errorCode } = session.getSnapshot().state;
    const cue = errorCode === "no-speech" ? null : voiceInputCue(phase, next);
    if (cue === "error") {
      logDiagnostic("voice.failed");
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } else if (cue === "stop" || cue === "discard") {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    if (cue === "start" && audioToken) void playVoiceInputCue(cue, audioToken);
    else if (cue && audioToken) cueAfterRecording = cue;
    phase = next;
    registry.set(dictationActiveAtom, next !== "idle" && next !== "error");
  });
  get.subscribe(voiceInputAvailableAtom, (available) => {
    if (!available && session.controller.currentState.phase === "preparing") {
      session.controller.cancel();
    }
  });
  get.addFinalizer(() => {
    finishSubscription();
    permission.dispose();
    session.dispose();
    recorder.release();
  });
  return { session, audioLevels };
}).pipe(Atom.keepAlive, Atom.withLabel("mobile:voice-input"));

export function useVoicePrewarm(micVisible: boolean) {
  const connection = useAtomValue(voicePrewarmConnectionAtom);
  useFocusEffect(
    useCallback(() => {
      if (micVisible && connection) {
        prewarmVoiceDestination(connection, () => appAtomRegistry.get(voiceInputAvailableAtom));
      }
    }, [micVisible, connection]),
  );
}

export function useGlobalVoiceInput() {
  const { session, audioLevels } = useAtomValue(voiceInputAtom);
  const isTranscriberAvailable = useAtomValue(voiceInputAvailableAtom);
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const m = useMessages();
  return {
    ...snapshot,
    state: resolveVoiceInputState(snapshot.state, m),
    ownerFocused: snapshot.ownerKey !== null && snapshot.focusedOwners.has(snapshot.ownerKey),
    isAvailable: isTranscriberAvailable,
    audioLevels,
    isBusy: voiceInputBlocksSubmission(snapshot.state),
    session,
    stop: () => session.controller.stop(),
    cancel: useCallback(() => {
      if (snapshot.state.phase === "error" && session.getSnapshot().state !== snapshot.state)
        return;
      session.cancel(snapshot.ownerKey);
    }, [session, snapshot.ownerKey, snapshot.state]),
  };
}
