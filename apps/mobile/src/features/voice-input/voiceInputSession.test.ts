import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { PreparedVoiceTranscription } from "@supaterm/client-runtime/voice-input";
import { resetVoiceInputGlobalsForTests } from "../../../../../packages/client-runtime/src/voice-input/controller";
import {
  acquireAudioSession,
  activateAudioSession,
  isAudioSessionOwner,
  releaseAudioSession,
} from "../../lib/audioSession";

const audio = vi.hoisted(() => ({
  setMode: vi.fn(async (_mode: unknown) => {}),
  setActive: vi.fn(async (_active: boolean) => {}),
}));
vi.mock("expo-audio", () => ({
  AudioModule: {},
  setAudioModeAsync: audio.setMode,
  setIsAudioActiveAsync: audio.setActive,
}));

import {
  createVoiceInputTarget,
  VoiceInputSession,
  type VoiceInputSessionDependencies,
  type VoiceRecordingSample,
} from "./voiceInputSession";

function createSession(
  overrides?: Partial<
    Pick<
      VoiceInputSessionDependencies,
      | "canStart"
      | "configureRecording"
      | "deleteRecording"
      | "readMicrophone"
      | "releaseRecording"
      | "sampleRecording"
    >
  >,
) {
  const releaseKeepAwake = vi.fn();
  const keepAwake = vi.fn(() => releaseKeepAwake);
  const publishAudioLevels = vi.fn();
  const recorder = {
    uri: "file:///voice.m4a",
    prepareToRecordAsync: vi.fn(async () => {}),
    record: vi.fn(),
    stop: vi.fn(async () => {}),
  };
  const prepare = vi.fn(async (): Promise<PreparedVoiceTranscription> => ({
    locale: "en-US",
    transcribe: async () => "spoken text",
  }));
  const session = new VoiceInputSession({
    inputTailMillis: 0,
    recorder,
    canStart: () => true,
    getTranscriber: () => ({ prepare }),
    requestPermission: async () => ({ granted: true, canAskAgain: true }),
    configureRecording: async () => {},
    releaseRecording: vi.fn(async () => {}),
    deleteRecording: vi.fn(),
    sampleRecording: () => null,
    readMicrophone: async () => null,
    publishAudioLevels,
    keepAwake,
    ...overrides,
  });
  return { session, recorder, prepare, keepAwake, releaseKeepAwake, publishAudioLevels };
}

describe("global voice input", () => {
  beforeEach(() => resetVoiceInputGlobalsForTests());

  it("names the microphone again when a headset disconnects mid-recording", async () => {
    vi.useFakeTimers();
    try {
      let durationMillis = 0;
      let microphone = { uid: "airpods", name: "AirPods Pro", type: "BluetoothHFP" };
      const { session } = createSession({
        readMicrophone: async () => microphone,
        sampleRecording: () => ({ durationMillis, metering: undefined }),
      });
      await session.start(createVoiceInputTarget("first", () => "", vi.fn(), { start: 0, end: 0 }));
      await vi.advanceTimersByTimeAsync(0);
      expect(session.getSnapshot().microphone?.name).toBe("AirPods Pro");

      microphone = { uid: "built-in", name: "iPhone Microphone", type: "MicrophoneBuiltIn" };
      durationMillis = 1_000;
      await vi.advanceTimersByTimeAsync(80);
      expect(session.getSnapshot().microphone?.name).toBe("iPhone Microphone");
      session.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("protects recording from inline playback and releases its session after complete", async () => {
    const pause = vi.fn();
    const playback = acquireAudioSession("playback", pause);
    await activateAudioSession(playback);
    let recording!: ReturnType<typeof acquireAudioSession>;
    const { session, recorder } = createSession({
      configureRecording: async () => {
        recording = acquireAudioSession("recording");
        try {
          await activateAudioSession(recording, {
            allowBluetoothRecording: false,
            interruptionMode: "duckOthers",
          });
        } catch (error) {
          await releaseAudioSession(recording);
          throw error;
        }
      },
      releaseRecording: () => releaseAudioSession(recording),
    });

    await session.start(createVoiceInputTarget("first", () => "", vi.fn(), { start: 0, end: 0 }));
    expect(audio.setMode).toHaveBeenCalledWith(
      expect.objectContaining({
        allowsRecording: true,
        allowBluetoothRecording: false,
        interruptionMode: "duckOthers",
      }),
    );
    expect(pause).toHaveBeenCalledOnce();
    expect(isAudioSessionOwner(playback)).toBe(false);
    expect(recorder.record).toHaveBeenCalledOnce();
    expect(session.controller.currentState.phase).toBe("recording");
    audio.setMode.mockClear();
    audio.setActive.mockClear();
    await releaseAudioSession(playback);
    const blockedPlayback = acquireAudioSession("playback");
    expect(await activateAudioSession(blockedPlayback)).toBe(false);
    await releaseAudioSession(blockedPlayback);
    expect(audio.setMode).not.toHaveBeenCalled();
    expect(audio.setActive).not.toHaveBeenCalled();
    expect(isAudioSessionOwner(recording)).toBe(true);
    await session.controller.stop();
    expect(audio.setActive).toHaveBeenLastCalledWith(false);
    expect(audio.setActive).toHaveBeenCalledBefore(audio.setMode);
    expect(audio.setMode).toHaveBeenCalledWith({ allowsRecording: false });
    expect(isAudioSessionOwner(recording)).toBe(false);
    const replay = acquireAudioSession("playback");
    expect(await activateAudioSession(replay)).toBe(true);
    expect(audio.setMode).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ allowBluetoothRecording: false }),
    );
    expect(audio.setActive).toHaveBeenLastCalledWith(true);
    await releaseAudioSession(replay);
    vi.clearAllMocks();
  });

  it.each([{ selection: { start: 6, end: 6 }, expected: "hello spoken text world", cursor: 18 }])(
    "keeps the starting selection $selection after navigation",
    async ({ selection, expected, cursor }) => {
      const { session } = createSession();
      const commit = vi.fn();
      await session.start(createVoiceInputTarget("first", () => "hello world", commit, selection));
      await session.start(
        createVoiceInputTarget("second", () => "other prompt", vi.fn(), { start: 12, end: 12 }),
      );
      await session.controller.stop();
      expect(commit).toHaveBeenCalledWith(expected, {
        start: cursor,
        end: cursor,
      });
    },
  );

  it("appends to the starting draft after its screen leaves and another draft opens", async () => {
    const { session, recorder } = createSession();
    const drafts = new Map([
      ["first", "original prompt"],
      ["second", "other prompt"],
    ]);
    let visibleDraft = "first";
    const targetKey = visibleDraft;
    await session.start(
      createVoiceInputTarget(
        targetKey,
        () => drafts.get(targetKey) ?? null,
        (text) => drafts.set(targetKey, text),
        { start: 15, end: 15 },
      ),
    );
    visibleDraft = "second";
    expect(session.controller.currentState.phase).toBe("recording");
    expect(recorder.stop).not.toHaveBeenCalled();
    await session.controller.stop();

    expect(drafts.get("first")).toBe("original prompt spoken text");
    expect(drafts.get(visibleDraft)).toBe("other prompt");
    expect(session.controller.currentState.phase).toBe("idle");
  });

  it.each(["changed", "removed"] as const)(
    "does not overwrite a %s starting draft",
    async (change) => {
      const { session } = createSession();
      let text: string | null = "first";
      const commit = vi.fn();
      await session.start(
        createVoiceInputTarget("first", () => text, commit, { start: 5, end: 5 }),
      );
      text = change === "removed" ? null : "edited prompt";
      await session.controller.stop();
      expect(commit).not.toHaveBeenCalled();
      expect(session.controller.currentState.error).toContain("draft changed");
    },
  );

  it("abandons a prepared recorder when dictation was disabled during startup", async () => {
    let enabled = true;
    const releaseRecording = vi.fn(async () => {});
    const { session, recorder } = createSession({ canStart: () => enabled, releaseRecording });
    const preparing = Promise.withResolvers<void>();
    const prepared = Promise.withResolvers<void>();
    recorder.prepareToRecordAsync.mockImplementationOnce(() => {
      preparing.resolve();
      return prepared.promise;
    });
    const target = createVoiceInputTarget("first", () => "", vi.fn(), { start: 0, end: 0 });
    const starting = session.start(target);
    await preparing.promise;
    enabled = false;
    prepared.resolve();
    await starting;
    expect(recorder.record).not.toHaveBeenCalled();
    expect(releaseRecording).toHaveBeenCalledOnce();
    expect(session.getSnapshot().state.phase).toBe("idle");

    enabled = true;
    await session.start(target);
    expect(recorder.record).toHaveBeenCalledOnce();
    await session.controller.stop();
  });

  it("can stop while disabled but only retries after re-enabling dictation", async () => {
    let enabled = true;
    const { session, recorder, prepare } = createSession({ canStart: () => enabled });
    const transcribe = vi
      .fn<PreparedVoiceTranscription["transcribe"]>()
      .mockRejectedValue(new Error("Transcription failed"));
    prepare.mockResolvedValueOnce({ locale: "en-US", transcribe });
    const target = createVoiceInputTarget("first", () => "", vi.fn(), { start: 0, end: 0 });
    await session.start(target);
    enabled = false;
    await session.controller.stop();
    expect(recorder.stop).toHaveBeenCalledOnce();
    expect(session.getSnapshot().state.phase).toBe("error");

    await session.retry();
    await session.start(target);
    expect(recorder.record).toHaveBeenCalledOnce();
    expect(transcribe).toHaveBeenCalledOnce();
    expect(session.getSnapshot().state.phase).toBe("error");

    enabled = true;
    await session.retry();
    expect(recorder.record).toHaveBeenCalledOnce();
    expect(transcribe).toHaveBeenCalledTimes(2);
    session.cancel("first");
  });

  it("finishes the original draft at the recording limit while it is off screen", async () => {
    const { session, recorder } = createSession();
    const commit = vi.fn();
    await session.start(
      createVoiceInputTarget("first", () => "first", commit, { start: 5, end: 5 }),
    );
    await session.controller.handleRecorderStatus({
      isFinished: true,
      hasError: false,
      error: null,
      url: recorder.uri,
    });
    expect(commit).toHaveBeenCalledWith("first spoken text", { start: 17, end: 17 });
    expect(session.controller.currentState.phase).toBe("idle");
  });

  it("holds the screen awake and meters only while recording", async () => {
    vi.useFakeTimers();
    try {
      let sample: VoiceRecordingSample = { durationMillis: 0, metering: -100 };
      const { session, keepAwake, releaseKeepAwake, publishAudioLevels } = createSession({
        sampleRecording: () => sample,
      });
      const snapshots: number[] = [];
      session.subscribe(() => snapshots.push(session.getSnapshot().elapsedSeconds));

      await session.start(
        createVoiceInputTarget("first", () => "first", vi.fn(), { start: 5, end: 5 }),
      );
      expect(session.getSnapshot().state.phase).toBe("recording");
      expect(keepAwake).toHaveBeenCalledTimes(1);
      // Silence on a silent history publishes nothing.
      expect(publishAudioLevels).not.toHaveBeenCalled();

      sample = { durationMillis: 2_400, metering: 0 };
      vi.advanceTimersByTime(80);
      expect(session.getSnapshot().elapsedSeconds).toBe(2);
      expect(publishAudioLevels).toHaveBeenLastCalledWith(expect.arrayContaining([1]));

      await session.controller.stop();
      expect(releaseKeepAwake).toHaveBeenCalledTimes(1);
      const publishedLevels = publishAudioLevels.mock.calls.length;
      const publishedSnapshots = snapshots.length;
      vi.advanceTimersByTime(800);
      expect(publishAudioLevels).toHaveBeenCalledTimes(publishedLevels);
      expect(snapshots).toHaveLength(publishedSnapshots);
      // The finished recording's time stays readable until the next one starts.
      expect(session.getSnapshot().elapsedSeconds).toBe(2);

      sample = { durationMillis: 0, metering: -100 };
      await session.start(
        createVoiceInputTarget("first", () => "first", vi.fn(), { start: 5, end: 5 }),
      );
      expect(session.getSnapshot().elapsedSeconds).toBe(0);
      expect(publishAudioLevels).toHaveBeenLastCalledWith(expect.not.arrayContaining([1]));
      expect(keepAwake).toHaveBeenCalledTimes(2);
      session.dispose();
      expect(releaseKeepAwake).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a dictation whose transcription failed and retries the same audio", async () => {
    const deleteRecording = vi.fn();
    let dictationAvailable = true;
    const { session, recorder, prepare } = createSession({
      deleteRecording,
      canStart: (rawAudio) => rawAudio || dictationAvailable,
    });
    const transcribe = vi
      .fn<PreparedVoiceTranscription["transcribe"]>()
      .mockRejectedValueOnce(new Error("Voice transcription failed."))
      .mockRejectedValueOnce(new Error("Voice transcription failed."))
      .mockResolvedValue("spoken text");
    // The environment transcriber's start resolves null: the whole file is sent after Stop.
    prepare.mockResolvedValue({ locale: "en-US", start: async () => null, transcribe });
    const commit = vi.fn();
    const target = createVoiceInputTarget("draft", () => "", commit, { start: 0, end: 0 });
    await session.start(target);
    await session.controller.stop();
    expect(session.controller.currentState.phase).toBe("error");
    expect(deleteRecording).not.toHaveBeenCalled();

    await session.retry();
    expect(deleteRecording).not.toHaveBeenCalled();

    // The model chosen since then takes raw audio, which must not replace the kept dictation.
    const recordingHandler = vi.fn(async () => {});
    dictationAvailable = false;
    await session.start({ ...target, recordingHandler });
    expect(deleteRecording).not.toHaveBeenCalled();
    dictationAvailable = true;
    await session.start({ ...target, recordingHandler });
    expect(recordingHandler).not.toHaveBeenCalled();
    expect(recorder.record).toHaveBeenCalledOnce();
    expect(transcribe).toHaveBeenCalledTimes(3);
    expect(commit).toHaveBeenCalledOnce();
  });
});
