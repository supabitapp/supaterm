import {
  postProcessEnvironmentTranscript,
  VoiceInputController,
  voiceConnectionLost,
  resolveVoiceInputState,
  voiceInputBlocksSubmission,
  voiceInputCue,
  type VoiceDraftSnapshot,
  type VoiceInputControllerDependencies,
  type VoiceInputFailure,
  type VoiceInputState,
} from "@supaterm/client-runtime/voice-input";
import type { PreparedConnection } from "@supaterm/client-runtime/connection";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { EnvironmentInternalError } from "@supaterm/contracts/environmentHttp";
import { type ClientSettings, DEFAULT_CLIENT_SETTINGS } from "@supaterm/contracts/settings";
import type {
  CloudSpeechModelId,
  CloudSpeechProvider,
  EnvironmentSpeechStatus,
  SpeechCustomWords,
  SpeechPostProcessingOptions,
  SpeechStreamText,
  SpeechTranscriptionOptions,
} from "@supaterm/contracts/speech";
import { resolveSpeechVocabulary } from "@supaterm/shared/speech";
import * as Schema from "effect/Schema";
import { useEffect, useSyncExternalStore } from "react";

import { toastManager } from "../components/ui/toast";
import { readPreparedConnection } from "../state/session";
import type { OutboxVoice } from "../state/threadOutboxSchema";
import { setCapturePreload } from "./browserPcmCapture";
import { chooseRecordingMicrophone, recordingMicrophoneName } from "./browserMicrophones";
import {
  createAppleSpeechVoiceInputPlatform,
  createBrowserVoiceInputPlatform,
} from "./browserVoiceInput";
import { runEnvironmentSpeech } from "./runEnvironmentSpeech";
import { bindAudioGrant, readCleanupGrant } from "./voiceConsent";
import { cleanupContext, type DraftInput } from "./cleanupContext";
import { playVoiceInputCue } from "./voiceInputCues";
import { msg, getMessages, useMessages } from "gt-react";
import { translatableError } from "@supaterm/client-runtime/errors";

const isEnvironmentInternalError = Schema.is(EnvironmentInternalError);

export const IDLE_VOICE_STATE: VoiceInputState = { phase: "idle", error: null, errorAction: null };

/** What a recording needs from its editor, read once when it starts. */
export type VoiceRecordingContext = {
  readonly environmentId: EnvironmentId;
  readonly projectName: string | null;
  readonly projectWords: SpeechCustomWords;
  readonly clientSettings: ClientSettings;
  readonly cleanup: boolean;
  readonly cleanupPrepared: PreparedConnection | null;
  readonly partialText: boolean;
};

export type VoiceInputTarget = {
  readonly ownerKey: string;
  /** Names the draft in the indicator shown while its editor is off screen. */
  readonly label: string | null;
  /** A target that can outlive its editor (a thread draft) keeps recording when the owner changes. */
  readonly persistent: boolean;
  readonly open: (() => void) | null;
  readonly waitForDraft?: VoiceInputControllerDependencies["waitForDraft"];
  readonly waitForSubmission?: VoiceInputControllerDependencies["waitForDraft"];
  readonly readDraft: () => DraftInput | null;
  readonly commitDraft: (text: string, selection: DraftInput["selection"]) => void;
  readonly readContext: () => VoiceRecordingContext;
};

export type VoiceInputSessionSnapshot = {
  readonly state: VoiceInputState;
  readonly target: VoiceInputTarget | null;
  /** Wall-clock start of the current recording, so every view shows the same elapsed time. */
  readonly recordingStartedAt: number | null;
  readonly microphone: string | null;
  readonly sendPending: boolean;
};

export type VoiceInputSessionActivity = {
  readonly level: number;
  readonly preview: SpeechStreamText | null;
};

type SessionKey = {
  /** Null is Apple Speech, which transcribes on this Mac without an environment. */
  readonly environmentId: EnvironmentId | null;
  readonly grantId: string;
  readonly cloudProvider: CloudSpeechProvider | undefined;
  readonly cloudModel: CloudSpeechModelId | undefined;
};

type RecordingOptions = Pick<OutboxVoice, "transcription" | "cleanup">;

const FLOAT32_PCM_16KHZ_BYTES_PER_MS = 64;

export const SILENT_ACTIVITY: VoiceInputSessionActivity = { level: 0, preview: null };

/**
 * The browser has one microphone, so every editor shares one dictation per destination. The
 * recording belongs to the target that started it, not to whichever editor is mounted now.
 */
export class VoiceInputSession {
  readonly key: SessionKey;
  private readonly controller: VoiceInputController;
  private target: VoiceInputTarget | null = null;
  private pendingSubmission: {
    readonly ownerKey: string;
    readonly submit: (text: string) => void;
    text?: string;
  } | null = null;
  private snapshot: VoiceInputSessionSnapshot = {
    state: IDLE_VOICE_STATE,
    target: null,
    recordingStartedAt: null,
    microphone: null,
    sendPending: false,
  };
  private microphoneStream: MediaStream | null = null;
  private activity = SILENT_ACTIVITY;
  private readonly listeners = new Set<() => void>();
  private readonly activityListeners = new Set<() => void>();
  private disposed = false;
  private prepared: PreparedConnection | null = null;
  private recordingOptions: RecordingOptions | null = null;
  private onSpeechStatus: ((status: EnvironmentSpeechStatus) => void) | undefined;

  constructor(key: SessionKey) {
    this.key = key;
    const hasAudioConsent = bindAudioGrant(key.grantId);
    let recordingPreferences:
      | {
          readonly cleanup: SpeechPostProcessingOptions | null;
          readonly cleanupGrant: string | null;
          readonly cleanupEnvironmentId: EnvironmentId | null;
        }
      | undefined;
    const platformInput = {
      hasAudioConsent,
      getStatusListener: () => this.onSpeechStatus,
      getStreamingEnabled: () =>
        this.target?.readContext().clientSettings.speechStreaming ??
        DEFAULT_CLIENT_SETTINGS.speechStreaming,
      getPartialText: () => this.target?.readContext().partialText ?? true,
      getTranscriptionOptions: (): SpeechTranscriptionOptions => {
        const context = this.target?.readContext();
        if (!context) throw translatableError(msg("Voice input has no draft to record into."));
        const settings = context.clientSettings;
        const cleanupGrant = context.cleanup ? readCleanupGrant() : null;
        const cleanupEnabled = cleanupGrant !== null;
        const cue = cleanupEnabled && context.cleanupPrepared ? settings.speechCorrectionWord : "";
        const { speechCustomWords, speechHints } = resolveSpeechVocabulary({
          personal: settings.speechCustomWords,
          project: context.projectWords,
          hints: [cue, context.projectName ?? ""],
        });
        recordingPreferences = {
          cleanupGrant,
          cleanupEnvironmentId: context.cleanupPrepared?.environmentId ?? null,
          cleanup: cleanupEnabled
            ? {
                speechCustomWords,
                speechPostProcessingPrompt: settings.speechPostProcessingPrompt,
                ...(cue.trim() ? { speechCorrectionWord: cue } : {}),
              }
            : null,
        };
        const transcription: SpeechTranscriptionOptions = {
          speechLanguage: settings.speechLanguage,
          speechTranslateToEnglish: settings.speechTranslateToEnglish,
          speechCustomWords,
          ...(speechHints.length > 0 ? { speechHints } : {}),
          speechRemoveFillerWords: settings.speechRemoveFillerWords,
          ...(cue.trim() ? { speechCorrectionWord: cue } : {}),
          speechSilenceFiltering: settings.speechSilenceFiltering,
        };
        const { cleanup } = recordingPreferences;
        this.recordingOptions = {
          transcription,
          cleanup: cleanup && cleanupGrant ? { options: cleanup, grantId: cleanupGrant } : null,
        };
        return transcription;
      },
      getMicrophoneId: chooseRecordingMicrophone,
      onLevel: (level: number) => this.publishActivity({ ...this.activity, level }),
      onMicrophone: (stream: MediaStream) => void this.nameMicrophone(stream),
      onError: (failure: VoiceInputFailure) => {
        if (!this.disposed) void this.controller.interruptRecording(failure);
      },
    };
    const platform = key.environmentId
      ? createBrowserVoiceInputPlatform({
          ...platformInput,
          getPrepared: () => {
            if (!this.prepared) throw voiceConnectionLost();
            return this.prepared;
          },
          cloudProvider: key.cloudProvider,
          cloudModel: key.cloudModel,
          onText: (preview) => {
            if (!this.disposed) this.publishActivity({ ...this.activity, preview });
          },
        })
      : createAppleSpeechVoiceInputPlatform(platformInput);
    const postProcess: NonNullable<VoiceInputControllerDependencies["postProcess"]> = (
      transcript,
      options,
    ) => {
      const preferences = recordingPreferences;
      if (
        !preferences?.cleanup ||
        !hasAudioConsent() ||
        preferences.cleanupGrant !== readCleanupGrant() ||
        this.target?.ownerKey !== options.draft.ownerKey
      )
        return null;
      // A reconnect since the recording started has replaced the connection.
      const cleanupPrepared =
        preferences.cleanupEnvironmentId &&
        readPreparedConnection(preferences.cleanupEnvironmentId);
      if (!cleanupPrepared)
        return Promise.reject(
          translatableError(msg("The draft's environment is unavailable for transcript cleanup.")),
        );
      return runEnvironmentSpeech(
        postProcessEnvironmentTranscript(
          cleanupPrepared,
          transcript,
          cleanupContext(options.draft),
          preferences.cleanup,
          () => hasAudioConsent() && preferences.cleanupGrant === readCleanupGrant(),
        ),
        options,
      ).then((result) => result.text);
    };
    let stopCuePending = false;
    this.controller = new VoiceInputController({
      retryFailedRecording: true,
      recorder: platform.recorder,
      getTranscriber: () => platform.transcriber,
      requestPermission: async () => ({ granted: true, canAskAgain: true }),
      configureRecording: async () => undefined,
      releaseRecording: async () => {
        platform.cancelRecording();
        if (stopCuePending && !this.disposed) playVoiceInputCue("stop");
        stopCuePending = false;
      },
      deleteRecording: platform.deleteRecording,
      postProcess,
      onPostProcessingError: async (error) => {
        const m = await getMessages();
        const added = m(msg("The original transcript was added."));
        const detail = isEnvironmentInternalError(error) ? error.detail : undefined;
        toastManager.add({
          type: "warning",
          title: m(msg("Transcript cleanup failed")),
          description: detail ? `${detail} ${added}` : added,
        });
      },
      waitForDraft: (signal) => {
        const target = this.target;
        const waiting = this.pendingSubmission && target?.waitForSubmission?.(signal);
        if (!waiting) return target?.waitForDraft?.(signal);
        return waiting.then(() =>
          signal.aborted ? undefined : this.target?.waitForDraft?.(signal),
        );
      },
      readDraft: (): VoiceDraftSnapshot | null => {
        const target = this.target;
        const draft = target?.readDraft();
        return target && draft ? { ownerKey: target.ownerKey, ...draft } : null;
      },
      commitDraft: (text, selection) => {
        const ownerKey = this.target?.ownerKey ?? null;
        this.target?.commitDraft(text, selection);
        if (ownerKey !== null && this.pendingSubmission?.ownerKey === ownerKey) {
          this.pendingSubmission.text = text;
        }
      },
      onStateChange: (state) => {
        if (this.disposed) return;
        const cue = voiceInputCue(this.snapshot.state.phase, state.phase);
        // The microphone still listens for a moment after Stop and would record the cue.
        if (cue) {
          stopCuePending = cue === "stop";
          playVoiceInputCue(stopCuePending ? null : cue);
        }
        const recordingStartedAt =
          state.phase !== "recording" ? null : (this.snapshot.recordingStartedAt ?? Date.now());
        this.publish({
          ...this.snapshot,
          state,
          recordingStartedAt,
          microphone: state.phase === "preparing" ? null : this.snapshot.microphone,
          sendPending: voiceInputBlocksSubmission(state) && this.pendingSubmission !== null,
        });
        if (state.phase !== "recording" && state.phase !== "transcribing")
          this.publishActivity(SILENT_ACTIVITY);
        if (state.phase === "error") {
          this.pendingSubmission = null;
          return;
        }
        if (state.phase === "idle" && this.pendingSubmission !== null) {
          const pending = this.pendingSubmission;
          this.pendingSubmission = null;
          if (pending.text !== undefined) pending.submit(pending.text);
        }
      },
    });
  }

  get state(): VoiceInputState {
    return this.controller.currentState;
  }

  get ownerKey(): string | null {
    return this.target?.ownerKey ?? null;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = (): VoiceInputSessionSnapshot => this.snapshot;

  readonly subscribeActivity = (listener: () => void): (() => void) => {
    this.activityListeners.add(listener);
    return () => this.activityListeners.delete(listener);
  };

  readonly getActivity = (): VoiceInputSessionActivity => this.activity;

  setConnection(prepared: PreparedConnection | null): void {
    if (prepared === this.prepared) return;
    this.prepared = prepared;
    this.controller.connectionChanged();
  }

  /** Starts recording into `target`, or does nothing while another draft holds the microphone. */
  start(
    target: VoiceInputTarget,
    onSpeechStatus?: (status: EnvironmentSpeechStatus) => void,
  ): Promise<void> {
    if (this.disposed) return Promise.resolve();
    const busyElsewhere =
      voiceInputBlocksSubmission(this.controller.currentState) &&
      this.target?.ownerKey !== target.ownerKey;
    if (busyElsewhere) return Promise.resolve();
    this.pendingSubmission = null;
    this.recordingOptions = null;
    this.target = target;
    this.onSpeechStatus = onSpeechStatus;
    this.publishActivity(SILENT_ACTIVITY);
    this.publish({ ...this.snapshot, target, sendPending: false });
    return this.controller.start();
  }

  /** A newly mounted editor for the recording's draft replaces the target that started it. */
  adopt(target: VoiceInputTarget): void {
    if (this.disposed || this.target?.ownerKey !== target.ownerKey) return;
    this.target = target;
    this.publish({ ...this.snapshot, target });
  }

  /** Queues a submission to run once the active dictation commits its transcript. */
  queueSubmission(ownerKey: string, submit: (text: string) => void): boolean {
    if (
      this.disposed ||
      this.target?.ownerKey !== ownerKey ||
      !voiceInputBlocksSubmission(this.controller.currentState)
    ) {
      return false;
    }
    this.pendingSubmission = { ownerKey, submit };
    this.publish({ ...this.snapshot, sendPending: true });
    if (this.controller.currentState.phase === "recording") {
      void this.controller.stop();
    }
    return true;
  }

  stop(): Promise<void> {
    return this.controller.stop();
  }

  /** Hands the recording to `deliver` as a voice message instead of transcribing it into the draft. */
  send(
    ownerKey: string,
    deliver: (recording: Omit<OutboxVoice, "destination">) => Promise<void>,
  ): Promise<void> {
    if (
      this.disposed ||
      this.target?.ownerKey !== ownerKey ||
      this.controller.currentState.phase !== "recording"
    )
      return Promise.resolve();
    this.pendingSubmission = null;
    const options = this.recordingOptions;
    const { grantId } = this.key;
    return this.controller.send(async ({ uri, locale, draft }) => {
      if (!options) throw new Error("The recording has no transcription options.");
      const audio = await (await fetch(uri)).blob();
      await deliver({
        audio,
        durationMs: Math.round(audio.size / FLOAT32_PCM_16KHZ_BYTES_PER_MS),
        locale,
        grantId,
        draft,
        ...options,
      });
    });
  }

  dismissTransientError(shown: VoiceInputState): void {
    this.controller.dismissTransientError(shown);
  }

  cancel(): void {
    this.pendingSubmission = null;
    this.controller.cancel();
  }

  skipPostProcessing(): void {
    this.controller.skipPostProcessing();
  }

  /** The editor for `ownerKey` now shows another draft; only a persistent target whose stored draft still exists keeps going. */
  ownerChanged(ownerKey: string): void {
    if (this.target?.ownerKey !== ownerKey) return;
    if (this.target.persistent && this.target.readDraft() !== null) return;
    this.pendingSubmission = null;
    this.controller.ownerChanged();
  }

  dispose(): void {
    this.disposed = true;
    if (this.state.phase === "recording") playVoiceInputCue(null);
    this.pendingSubmission = null;
    this.controller.dispose();
    this.listeners.clear();
    this.activityListeners.clear();
  }

  private async nameMicrophone(stream: MediaStream): Promise<void> {
    this.microphoneStream = stream;
    const microphone = await recordingMicrophoneName(stream);
    if (this.disposed || this.microphoneStream !== stream) return;
    this.publish({ ...this.snapshot, microphone });
  }

  private publish(snapshot: VoiceInputSessionSnapshot): void {
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener();
  }

  private publishActivity(activity: VoiceInputSessionActivity): void {
    if (activity.level === this.activity.level && activity.preview === this.activity.preview)
      return;
    this.activity = activity;
    for (const listener of this.activityListeners) listener();
  }
}

const sessions = new Map<VoiceInputSession, number>();
const registryListeners = new Set<() => void>();

export function hasActiveVoiceInput(ownerKey: string): boolean {
  for (const session of sessions.keys()) {
    if (session.ownerKey === ownerKey && voiceInputBlocksSubmission(session.state)) return true;
  }
  return false;
}

export function hasActiveVoiceInputMatching(predicate: (ownerKey: string) => boolean): boolean {
  for (const session of sessions.keys()) {
    if (
      session.ownerKey !== null &&
      voiceInputBlocksSubmission(session.state) &&
      predicate(session.ownerKey)
    ) {
      return true;
    }
  }
  return false;
}

function sameKey(session: VoiceInputSession, key: SessionKey): boolean {
  return (
    session.key.environmentId === key.environmentId &&
    session.key.grantId === key.grantId &&
    session.key.cloudProvider === key.cloudProvider &&
    session.key.cloudModel === key.cloudModel
  );
}

function findSession(key: SessionKey): VoiceInputSession | null {
  for (const session of sessions.keys()) if (sameKey(session, key)) return session;
  return null;
}

/** Every holder of a destination shares one session; the last release disposes it. */
function retainVoiceInputSession(key: SessionKey): () => void {
  const session = findSession(key) ?? new VoiceInputSession(key);
  if (sessions.size === 0) setCapturePreload(true);
  sessions.set(session, (sessions.get(session) ?? 0) + 1);
  for (const listener of registryListeners) listener();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const count = (sessions.get(session) ?? 1) - 1;
    if (count > 0) {
      sessions.set(session, count);
      return;
    }
    sessions.delete(session);
    if (sessions.size === 0) setCapturePreload(false);
    session.dispose();
    for (const listener of registryListeners) listener();
  };
}

function subscribeRegistry(listener: () => void): () => void {
  registryListeners.add(listener);
  return () => registryListeners.delete(listener);
}

/** Holds the destination's shared session while mounted; null until it is retained. */
export function useRetainedVoiceInputSession(input: {
  readonly environmentId: EnvironmentId | null;
  readonly prepared: PreparedConnection | null;
  readonly grantId: string | null;
  readonly onDevice?: boolean | undefined;
  readonly cloudProvider?: CloudSpeechProvider | undefined;
  readonly cloudModel?: CloudSpeechModelId | undefined;
}): VoiceInputSession | null {
  const { prepared, grantId, cloudProvider, cloudModel } = input;
  const environmentId = input.onDevice ? null : input.environmentId;
  const ready = (input.onDevice === true || environmentId !== null) && grantId !== null;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- retains the shared recording session for this destination while mounted
  useEffect(() => {
    if (!ready || !grantId || typeof navigator === "undefined") return;
    return retainVoiceInputSession({ environmentId, grantId, cloudProvider, cloudModel });
  }, [ready, environmentId, grantId, cloudProvider, cloudModel]);
  const session = useSyncExternalStore(subscribeRegistry, () =>
    ready && grantId ? findSession({ environmentId, grantId, cloudProvider, cloudModel }) : null,
  );
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- a reconnect replaces the connection the shared session sends on
  useEffect(() => session?.setConnection(prepared), [session, prepared]);
  return session;
}

const IDLE_SNAPSHOT: VoiceInputSessionSnapshot = {
  state: IDLE_VOICE_STATE,
  target: null,
  recordingStartedAt: null,
  microphone: null,
  sendPending: false,
};
const noSubscription = () => () => {};

export function useVoiceInputSessionSnapshot(
  session: VoiceInputSession | null,
): VoiceInputSessionSnapshot {
  const m = useMessages();
  const snapshot = useSyncExternalStore(
    session?.subscribe ?? noSubscription,
    session ? session.getSnapshot : () => IDLE_SNAPSHOT,
  );
  const state = resolveVoiceInputState(snapshot.state, m);
  return state === snapshot.state ? snapshot : { ...snapshot, state };
}

// Editors register the owner they show, so the indicator appears only while its draft is off screen.
const presentedOwners = new Map<string, number>();
const presentationListeners = new Set<() => void>();

export function presentVoiceOwner(ownerKey: string): () => void {
  presentedOwners.set(ownerKey, (presentedOwners.get(ownerKey) ?? 0) + 1);
  for (const listener of presentationListeners) listener();
  return () => {
    const count = (presentedOwners.get(ownerKey) ?? 1) - 1;
    if (count > 0) presentedOwners.set(ownerKey, count);
    else presentedOwners.delete(ownerKey);
    for (const listener of presentationListeners) listener();
  };
}

function subscribePresentation(listener: () => void): () => void {
  presentationListeners.add(listener);
  return () => presentationListeners.delete(listener);
}

export function useVoiceOwnerPresented(ownerKey: string | null): boolean {
  return useSyncExternalStore(
    subscribePresentation,
    () => ownerKey !== null && presentedOwners.has(ownerKey),
  );
}

export function hasPresentedActiveVoiceInput(): boolean {
  for (const session of sessions.keys()) {
    if (
      session.ownerKey !== null &&
      presentedOwners.has(session.ownerKey) &&
      voiceInputBlocksSubmission(session.state)
    ) {
      return true;
    }
  }
  return false;
}
