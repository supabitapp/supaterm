import { msg } from "gt-react-native";

import { translatableError } from "@supaterm/client-runtime/errors";
import {
  throwIfVoiceTranscriptionAborted,
  type VoiceRecorder,
} from "@supaterm/client-runtime/voice-input";

type Subscription = { remove(): void };
type RecordingDestination = "local" | "environment";

export interface VoiceRecordingInput {
  readonly uid: string;
  readonly name: string;
  readonly type: string;
}

export interface NativeVoiceRecorder<TStatus, TRecorderState> {
  readonly uri: string | null;
  prepareToRecordAsync(): Promise<void>;
  record(): void;
  stop(): Promise<void>;
  getStatus(): TRecorderState;
  addListener(
    eventName: "recordingStatusUpdate",
    listener: (status: TStatus) => void,
  ): Subscription;
  getAvailableInputs(): ReadonlyArray<VoiceRecordingInput>;
  setInput(uid: string): void | Promise<void>;
  cancelInputSelection?(): void;
  getCurrentInput?(): VoiceRecordingInput | Promise<VoiceRecordingInput>;
  release(): void;
}

export interface LazyVoiceRecorder<TRecorderState> extends VoiceRecorder {
  getStatus(): TRecorderState | null;
  /** The microphone in use, or null when it can't be known. Without live input, the selected one while connected. */
  readInput(): Promise<VoiceRecordingInput | null>;
  release(): void;
}

/** Construct lazily: cold startup blocks JS for tens of milliseconds and most composers never record. */
export function createLazyVoiceRecorder<TStatus, TRecorderState>(input: {
  readonly getDestination: () => RecordingDestination;
  readonly create: (
    destination: RecordingDestination,
  ) => NativeVoiceRecorder<TStatus, TRecorderState>;
  readonly onStatus: (status: TStatus) => void;
  /** False on Android, where asking for the current input can switch the recording to another one. */
  readonly readsLiveInput: boolean;
  readonly selectInput?: (inputs: ReadonlyArray<VoiceRecordingInput>) => VoiceRecordingInput | null;
}): LazyVoiceRecorder<TRecorderState> {
  let recorder: NativeVoiceRecorder<TStatus, TRecorderState> | null = null;
  let destination: RecordingDestination | null = null;
  let subscription: Subscription | null = null;
  let retired: NativeVoiceRecorder<TStatus, TRecorderState> | null = null;
  let retiredUri: string | null = null;
  let pending: Promise<unknown> = Promise.resolve();
  let abandonInputSelection: (() => void) | null = null;
  let selectedInput: VoiceRecordingInput | null = null;

  const track = <T>(promise: Promise<T>): Promise<T> => {
    pending = Promise.allSettled([pending, promise]).then(() => undefined);
    return promise;
  };

  const release = () => {
    const released = recorder;
    if (!released) return;
    abandonInputSelection?.();
    recorder = null;
    selectedInput = null;
    subscription?.remove();
    subscription = null;
    retired = released;
    void pending.then(() => {
      if (retired === released) {
        retiredUri = released.uri;
        retired = null;
      }
      released.release();
    });
  };

  return {
    get uri() {
      if (recorder) return recorder.uri;
      return retired ? retired.uri : retiredUri;
    },
    prepareToRecordAsync(signal) {
      const next = input.getDestination();
      if (next !== destination) release();
      if (!recorder) {
        recorder = input.create(next);
        destination = next;
        subscription = recorder.addListener("recordingStatusUpdate", input.onStatus);
      }
      const prepared = recorder;
      selectedInput = null;
      return track(
        prepared.prepareToRecordAsync().then(async () => {
          if (signal) throwIfVoiceTranscriptionAborted(signal);
          if (!input.selectInput) return;
          let selected: VoiceRecordingInput | null;
          try {
            selected = input.selectInput(prepared.getAvailableInputs());
          } catch {
            return;
          }
          if (!selected) return;
          const candidate = selected;
          // Expo never settles a canceled coroutine function's promise, so stop waiting on abort.
          const abandoned = Promise.withResolvers<void>();
          const abandon = () => {
            prepared.cancelInputSelection?.();
            abandoned.resolve();
          };
          signal?.addEventListener("abort", abandon, { once: true });
          abandonInputSelection = abandon;
          try {
            await Promise.race([
              new Promise<void>((resolve) => resolve(prepared.setInput(candidate.uid))).then(
                () => {
                  if (recorder === prepared) selectedInput = candidate;
                },
                () => {},
              ),
              abandoned.promise,
            ]);
            if (signal) throwIfVoiceTranscriptionAborted(signal);
          } finally {
            signal?.removeEventListener("abort", abandon);
            if (abandonInputSelection === abandon) abandonInputSelection = null;
          }
        }),
      );
    },
    record() {
      if (!recorder) throw translatableError(msg("The voice recorder isn’t ready. Try again."));
      recorder.record();
    },
    stop() {
      return recorder ? track(recorder.stop()) : Promise.resolve();
    },
    getStatus() {
      return recorder ? recorder.getStatus() : null;
    },
    async readInput() {
      if (!recorder) return null;
      try {
        if (input.readsLiveInput) return (await recorder.getCurrentInput?.()) ?? null;
        const uid = selectedInput?.uid;
        return recorder.getAvailableInputs().find((candidate) => candidate.uid === uid) ?? null;
      } catch {
        return null;
      }
    },
    release,
  };
}
