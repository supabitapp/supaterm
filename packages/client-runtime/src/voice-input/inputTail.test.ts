import { expect, it, vi } from "vite-plus/test";

import { VoiceInputController, type VoiceRecordingHandOff } from "./controller.ts";

// Supaterm-only guard, kept apart from controller.test.ts so an upstream port cannot overwrite it.
// Microphones deliver sound late, so stopping the recorder at once dropped people's last 1-3 words.
// The wait lives in the shared controller to cover web, desktop and mobile. If a port moves it,
// change this test to follow the behavior, never delete it.
it("REGRESSION GUARD: Stop and Send keep recording 400 ms so the last words are not cut off", async () => {
  vi.useFakeTimers();
  using _timers = { [Symbol.dispose]: () => vi.useRealTimers() };
  const stopRecorder = vi.fn(async () => undefined);
  const commitDraft = vi.fn();
  const controller = new VoiceInputController({
    recorder: {
      uri: "file:///voice.wav",
      prepareToRecordAsync: async () => undefined,
      record: () => undefined,
      stop: stopRecorder,
    },
    getTranscriber: () => ({
      prepare: async () => ({ locale: "en", transcribe: async () => "the last word" }),
    }),
    requestPermission: async () => ({ granted: true, canAskAgain: true }),
    configureRecording: async () => undefined,
    releaseRecording: async () => undefined,
    deleteRecording: () => undefined,
    readDraft: () => ({ ownerKey: "draft", text: "", selection: { start: 0, end: 0 } }),
    commitDraft,
    onStateChange: () => undefined,
  });

  const deliver = vi.fn(async (_recording: VoiceRecordingHandOff) => undefined);
  for (const finish of [() => controller.stop(), () => controller.send(deliver)]) {
    stopRecorder.mockClear();
    await controller.start();
    const finished = finish();
    await vi.advanceTimersByTimeAsync(399);
    expect(stopRecorder).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await finished;
    expect(stopRecorder).toHaveBeenCalled();
  }
  expect(commitDraft).toHaveBeenCalledOnce();
  expect(deliver).toHaveBeenCalledOnce();

  // Cancelling must not wait: the microphone closes as soon as someone discards.
  await controller.start();
  const cancelled = controller.stop();
  controller.cancel();
  await cancelled;
  expect(commitDraft).toHaveBeenCalledOnce();

  // Sending and switching apps at once must still send: timers can pause in the background.
  await controller.start();
  const sent = controller.send(deliver);
  void controller.appMovedToBackground();
  await sent;
  expect(deliver).toHaveBeenCalledTimes(2);
});
