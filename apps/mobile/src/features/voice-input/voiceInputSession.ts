import {
  VoiceInputController,
  retriesKeptDictation,
  voiceInputBlocksSubmission,
  type VoiceDraftSnapshot,
  type VoiceInputControllerDependencies,
  type VoiceInputPhase,
  type VoiceInputState,
  type VoiceRecordingHandOff,
} from "@supaterm/client-runtime/voice-input";
import type { VoiceTranscriptionDestination } from "@supaterm/contracts/settings";

import type { VoiceRecordingInput } from "./lazyVoiceRecorder";
import { normalizeVoiceInputDecibels, VOICE_WAVEFORM_SAMPLE_COUNT } from "./voiceInputMetering";

const VOICE_METERING_INTERVAL_MS = 80;
const NO_SPEECH_NOTE_MS = 2_500;
const IDLE_STATE: VoiceInputState = { phase: "idle", error: null, errorAction: null };
const SILENT_LEVELS: ReadonlyArray<number> = Array<number>(VOICE_WAVEFORM_SAMPLE_COUNT).fill(0);

export type VoiceInputTarget = {
  readonly ownerKey: string;
  readonly label?: string;
  readonly open?: () => void;
  readonly readDraft: () => VoiceDraftSnapshot | null;
  readonly waitForDraft?: VoiceInputControllerDependencies["waitForDraft"];
  readonly readResetGeneration?: (() => number) | undefined;
  readonly commitDraft: VoiceInputControllerDependencies["commitDraft"];
};

export type VoiceInputSnapshot = {
  readonly state: VoiceInputState;
  readonly ownerKey: string | null;
  readonly label: string | null;
  readonly elapsedSeconds: number;
  readonly microphone: VoiceRecordingInput | null;
  readonly draftHadText: boolean;
  readonly focusedOwners: ReadonlySet<string>;
};

export type VoiceRecordingSample = {
  readonly durationMillis: number;
  readonly metering: number | undefined;
};

export type VoiceMessageRecording = VoiceRecordingHandOff & {
  readonly durationMs: number;
  /** Where the recording was made to be transcribed; null on this device. */
  readonly destination: VoiceTranscriptionDestination | null;
};

export type VoiceInputSessionDependencies = Omit<
  VoiceInputControllerDependencies,
  "readDraft" | "commitDraft" | "onStateChange"
> & {
  readonly canStart: () => boolean;
  /** Reads the live recorder, or null when it is not capturing. */
  readonly sampleRecording: () => VoiceRecordingSample | null;
  readonly readMicrophone: () => Promise<VoiceRecordingInput | null>;
  /** Levels change every metering tick, so they bypass React state. */
  readonly publishAudioLevels: (levels: ReadonlyArray<number>) => void;
  /** Holds the screen awake while recording; returns the release. */
  readonly keepAwake: () => () => void;
};

export function createVoiceInputTarget(
  ownerKey: string,
  readText: () => string | null,
  commitDraft: VoiceInputTarget["commitDraft"],
  selection: VoiceDraftSnapshot["selection"] | (() => VoiceDraftSnapshot["selection"]),
): VoiceInputTarget {
  return {
    ownerKey,
    readDraft: () => {
      const text = readText();
      return text === null
        ? null
        : { ownerKey, text, selection: typeof selection === "function" ? selection() : selection };
    },
    commitDraft,
  };
}

/**
 * The app's single voice input: it owns the controller, the recording-only
 * side effects (keep-awake, metering) and publishes what the UI renders.
 */
export class VoiceInputSession {
  readonly controller: VoiceInputController;
  private readonly dependencies: VoiceInputSessionDependencies;
  private target: VoiceInputTarget | null = null;
  private startText: string | null = null;
  private startRevision: string | number | null = null;
  private onCommit: VoiceInputTarget["commitDraft"] | undefined;
  private recordedMillis = 0;
  private snapshot: VoiceInputSnapshot = {
    state: IDLE_STATE,
    ownerKey: null,
    label: null,
    elapsedSeconds: 0,
    microphone: null,
    draftHadText: false,
    focusedOwners: new Set(),
  };
  private readonly listeners = new Set<() => void>();
  private audioLevels = SILENT_LEVELS;
  private releaseKeepAwake: (() => void) | null = null;
  private meteringInterval: ReturnType<typeof setInterval> | null = null;
  private silenceTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(dependencies: VoiceInputSessionDependencies) {
    this.dependencies = dependencies;
    this.controller = new VoiceInputController({
      ...dependencies,
      retryFailedRecording: true,
      onStateChange: (state) => this.handleStateChange(state),
      waitForDraft: (signal) => this.target?.waitForDraft?.(signal),
      readDraft: () => {
        const draft = this.target?.readDraft() ?? null;
        const revision = this.target?.readResetGeneration?.() ?? draft?.text;
        return revision === this.startRevision ? draft : null;
      },
      commitDraft: (text, selection) => {
        this.target?.commitDraft(text, selection);
        this.onCommit?.(text, selection);
      },
    });
  }

  get ownerKey(): string | null {
    return this.target?.ownerKey ?? null;
  }

  get label(): string | null {
    return this.target?.label ?? null;
  }

  openDraft(): void {
    this.target?.open?.();
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = (): VoiceInputSnapshot => this.snapshot;

  setOwnerFocused(ownerKey: string, focused: boolean): void {
    if (this.snapshot.focusedOwners.has(ownerKey) === focused) return;
    const focusedOwners = new Set(this.snapshot.focusedOwners);
    if (focused) focusedOwners.add(ownerKey);
    else focusedOwners.delete(ownerKey);
    this.publish({ ...this.snapshot, focusedOwners });
  }

  cancel(ownerKey: string | null): void {
    if (ownerKey !== null && this.ownerKey === ownerKey) this.controller.cancel();
  }

  // The first visible note starts the deadline. Moving between the composer and pill
  // must not restart it or announce the same result twice.
  showSilenceNote(): boolean {
    const { state } = this.snapshot;
    if (state.errorCode !== "no-speech" || this.silenceTimer !== undefined) return false;
    this.silenceTimer = setTimeout(
      () => this.controller.dismissTransientError(state),
      NO_SPEECH_NOTE_MS,
    );
    return true;
  }

  retry(): Promise<void> {
    return this.target ? this.start(this.target) : Promise.resolve();
  }

  /** `onCommit` hears the transcript this stop puts in the draft. */
  stop(onCommit?: VoiceInputTarget["commitDraft"]): Promise<void> {
    if (this.controller.currentState.phase !== "recording") return Promise.resolve();
    this.onCommit = onCommit;
    return this.controller.stop();
  }

  /** Hands the finished recording to `deliver` as the user's message, untranscribed. */
  send(
    deliver: (recording: VoiceMessageRecording) => Promise<void>,
    destination: VoiceTranscriptionDestination | null,
  ): Promise<void> {
    this.sampleRecording();
    const durationMs = this.recordedMillis;
    return this.controller.send((recording) => deliver({ ...recording, durationMs, destination }));
  }

  start(target: VoiceInputTarget): Promise<void> {
    if (!this.dependencies.canStart()) return Promise.resolve();
    if (voiceInputBlocksSubmission(this.controller.currentState)) return Promise.resolve();
    this.target = target;
    this.startText = target.readDraft()?.text ?? null;
    this.startRevision = target.readResetGeneration?.() ?? this.startText;
    return this.controller.start();
  }

  dispose(): void {
    clearTimeout(this.silenceTimer);
    this.controller.dispose();
    this.stopRecordingActivity();
    this.listeners.clear();
  }

  private handleStateChange(state: VoiceInputState): void {
    if (!voiceInputBlocksSubmission(state)) this.onCommit = undefined;
    if (this.silenceTimer !== undefined && this.snapshot.state !== state) {
      clearTimeout(this.silenceTimer);
      this.silenceTimer = undefined;
    }
    const previousPhase = this.snapshot.state.phase;
    let { elapsedSeconds, microphone } = this.snapshot;
    if (state.phase !== previousPhase) {
      if (previousPhase === "recording") this.stopRecordingActivity();
      if (capturesAudio(state.phase)) {
        if (this.audioLevels.some((level) => level !== 0)) this.setAudioLevels(SILENT_LEVELS);
        elapsedSeconds = 0;
        microphone = null;
        this.recordedMillis = 0;
      }
    }
    this.publish({
      ...this.snapshot,
      state,
      ownerKey: this.ownerKey,
      label: this.label,
      draftHadText: Boolean(this.startText?.trim()),
      elapsedSeconds,
      microphone,
    });
    if (state.phase === "recording" && previousPhase !== "recording") {
      this.startRecordingActivity();
    }
  }

  private startRecordingActivity(): void {
    this.releaseKeepAwake = this.dependencies.keepAwake();
    this.sampleRecording();
    this.meteringInterval = setInterval(() => this.sampleRecording(), VOICE_METERING_INTERVAL_MS);
    void this.refreshMicrophone();
  }

  private stopRecordingActivity(): void {
    if (this.meteringInterval !== null) clearInterval(this.meteringInterval);
    this.meteringInterval = null;
    this.releaseKeepAwake?.();
    this.releaseKeepAwake = null;
  }

  private sampleRecording(): void {
    if (this.controller.currentState.phase !== "recording") return;
    const sample = this.dependencies.sampleRecording();
    if (!sample) return;
    this.recordedMillis = Math.max(this.recordedMillis, Math.round(sample.durationMillis));

    const level = normalizeVoiceInputDecibels(sample.metering);
    if (level !== 0 || this.audioLevels.some((sample) => sample !== 0)) {
      this.setAudioLevels([...this.audioLevels.slice(1), level]);
    }

    const elapsedSeconds = Math.max(0, Math.floor(sample.durationMillis / 1_000));
    if (elapsedSeconds !== this.snapshot.elapsedSeconds) {
      this.publish({ ...this.snapshot, elapsedSeconds });
      // Unplugging a headset moves the recording to another microphone without an event.
      void this.refreshMicrophone();
    }
  }

  private async refreshMicrophone(): Promise<void> {
    const recording = this.meteringInterval;
    if (recording === null) return;
    const microphone = await this.dependencies.readMicrophone();
    if (this.meteringInterval !== recording) return;
    const shown = this.snapshot.microphone;
    if (shown?.uid === microphone?.uid && shown?.name === microphone?.name) return;
    this.publish({ ...this.snapshot, microphone });
  }

  private setAudioLevels(levels: ReadonlyArray<number>): void {
    this.audioLevels = levels;
    this.dependencies.publishAudioLevels(levels);
  }

  private publish(snapshot: VoiceInputSnapshot): void {
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener();
  }
}

function capturesAudio(phase: VoiceInputPhase): boolean {
  return phase === "preparing" || phase === "recording";
}
