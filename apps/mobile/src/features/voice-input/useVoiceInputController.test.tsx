import { act, useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";
import { resetVoiceInputGlobalsForTests } from "../../../../../packages/client-runtime/src/voice-input/controller";

const harness = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let revision = 0;
  return {
    session: null as import("./voiceInputSession").VoiceInputSession | null,
    focused: true,
    disconnectedDestination: null as string | null,
    alert: vi.fn(),
    navigate: vi.fn(),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    snapshot: () => revision,
    notify() {
      revision += 1;
      for (const listener of listeners) listener();
    },
  };
});

vi.mock("react-native", () => ({ Keyboard: { dismiss: vi.fn() } }));
vi.mock("expo-haptics", () => ({ impactAsync: vi.fn(), ImpactFeedbackStyle: { Light: "light" } }));
vi.mock("../layout/workspace-inspector-sheet", async () => ({
  InspectorSheetContext: (await import("react")).createContext(null),
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: harness.alert }));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: harness.navigate }),
  createNavigationContainerRef: () => ({}),
  useRoute: () => ({ key: "test", name: "Thread" }),
  useFocusEffect: (callback: () => void | (() => void)) => {
    useSyncExternalStore(harness.subscribe, harness.snapshot);
    useEffect(() => (harness.focused ? callback() : undefined), [callback, harness.focused]);
  },
}));
vi.mock("./voiceDestination", () => ({ currentVoiceDestination: () => null }));
vi.mock("./VoiceInputProvider", () => ({
  useVoicePrewarm: () => {},
  useGlobalVoiceInput: () => {
    const session = harness.session!;
    const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
    return {
      ...snapshot,
      isAvailable: true,
      isBusy: false,
      disconnectedDestination: harness.disconnectedDestination,
      session,
      cancel: () => session.controller.cancel(),
    };
  },
}));

import { useVoiceInputController } from "./useVoiceInputController";
import { VoiceInputSession, type VoiceMessageRecording } from "./voiceInputSession";

function setup() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  resetVoiceInputGlobalsForTests();
  harness.focused = true;
  harness.disconnectedDestination = null;
  const drafts = new Map([
    ["first", "Draft"],
    ["second", "Other"],
  ]);
  const view = { ownerKey: "first", allowed: true, hidden: false };
  const recording = Promise.withResolvers<void>();
  const transcribing = Promise.withResolvers<void>();
  const settled = Promise.withResolvers<void>();
  const transcript = Promise.withResolvers<string>();
  const sends = vi.fn<(text: string) => void>();
  const reviews = vi.fn<() => void>();
  const voiceSends = vi.fn(async (_recording: VoiceMessageRecording) => {});
  const transcribe = vi.fn(() => {
    transcribing.resolve();
    return transcript.promise;
  });
  const session = new VoiceInputSession({
    inputTailMillis: 0,
    canStart: () => true,
    recorder: {
      uri: "file:///recording.m4a",
      prepareToRecordAsync: async () => {},
      record: () => {},
      stop: async () => {},
    },
    getTranscriber: () => ({ prepare: async () => ({ locale: "en-US", transcribe }) }),
    requestPermission: async () => ({ granted: true, canAskAgain: true }),
    configureRecording: async () => {},
    releaseRecording: async () => {},
    deleteRecording: () => {},
    sampleRecording: () => ({ durationMillis: 12_345, metering: undefined }),
    readMicrophone: async () => null,
    publishAudioLevels: () => {},
    keepAwake: () => () => {},
  });
  harness.session = session;
  session.subscribe(() => {
    const { phase } = session.getSnapshot().state;
    if (phase === "recording") recording.resolve();
    if (phase === "idle" || phase === "error") settled.resolve();
  });
  let control!: ReturnType<typeof useVoiceInputController>;

  function Probe() {
    useSyncExternalStore(harness.subscribe, harness.snapshot);
    const key = view.ownerKey;
    const text = drafts.get(key) ?? "";
    const voice = useVoiceInputController({
      ownerKey: key,
      label: key,
      readDraftMessage: () => drafts.get(key) ?? null,
      selection: { start: text.length, end: text.length },
      hidden: view.hidden,
      onChangeDraftMessage: (value) => {
        drafts.set(key, value);
        harness.notify();
      },
      onChangeSelection: () => {},
      onSubmit: () => {
        if (view.allowed && !control.blocksSubmission) sends(drafts.get(key) ?? "");
      },
      onReviewTranscript: reviews,
      voiceMessage: { accepts: () => (drafts.get(key) ?? "") === "", send: voiceSends },
    });
    useLayoutEffect(() => {
      control = voice;
    });
    return null;
  }

  const root = createRoot(document.createElement("div"));
  act(() => root.render(<Probe />));
  return {
    drafts,
    view,
    sends,
    reviews,
    voiceSends,
    transcribe,
    control: () => control,
    isFocused: () => session.getSnapshot().focusedOwners.has("first"),
    update: () => act(() => harness.notify()),
    remount: () => {
      act(() => root.render(null));
      act(() => root.render(<Probe />));
    },
    start: () =>
      act(async () => {
        control.start();
        await recording.promise;
      }),
    stop: () =>
      act(async () => {
        control.stop();
        await transcribing.promise;
      }),
    send: () =>
      act(async () => {
        control.stopAndSubmit();
        await transcribing.promise;
      }),
    finish: (text = "spoken words") =>
      act(async () => {
        transcript.resolve(text);
        await settled.promise;
      }),
    fail: () =>
      act(async () => {
        transcript.reject(new Error("Transcription failed"));
        await settled.promise;
      }),
    settled: () => act(() => settled.promise),
    [Symbol.dispose]: () => {
      act(() => root.unmount());
      session.dispose();
    },
  };
}

describe("dictation submission", () => {
  it("sends the committed transcript once, after the composer can submit again", async () => {
    using voice = setup();
    await voice.start();
    await voice.send();
    act(() => voice.control().stopAndSubmit());
    expect(voice.sends).not.toHaveBeenCalled();
    await voice.finish();
    expect(voice.sends.mock.calls).toEqual([["Draft spoken words"]]);
    expect(voice.reviews).not.toHaveBeenCalled();
  });

  it("queues an empty draft's recording as the message without transcribing it", async () => {
    using voice = setup();
    voice.drafts.set("first", "");
    voice.update();
    expect(voice.control().canSendVoiceMessage?.()).toBe(true);
    await voice.start();
    act(() => voice.control().stopAndSubmit());
    await voice.settled();
    expect(voice.voiceSends.mock.calls).toEqual([
      [
        {
          uri: "file:///recording.m4a",
          locale: "en-US",
          durationMs: 12_345,
          destination: null,
          draft: { text: "", selection: expect.anything() },
        },
      ],
    ]);
    expect(voice.transcribe).not.toHaveBeenCalled();
    expect(voice.sends).not.toHaveBeenCalled();
    expect(voice.control().state.phase).toBe("idle");
  });

  it("explains an offline destination before dictating, but still records a voice message", async () => {
    using voice = setup();
    harness.disconnectedDestination = "Studio";
    voice.update();
    act(() => voice.control().start());
    expect(voice.control().state.phase).toBe("idle");
    expect(harness.alert).toHaveBeenCalledWith(
      "Studio is not connected.",
      expect.any(String),
      expect.any(Array),
    );
    harness.alert.mock.lastCall?.[2][1].onPress();
    expect(harness.navigate).toHaveBeenCalledWith("SettingsVoice");

    harness.alert.mockClear();
    voice.drafts.set("first", "");
    voice.update();
    await voice.start();
    expect(voice.control().state.phase).toBe("recording");
    expect(harness.alert).not.toHaveBeenCalled();
  });

  it("retries a kept recording while its destination is not connected", async () => {
    using voice = setup();
    await voice.start();
    expect(voice.control().retry).toBeUndefined();
    await voice.send();
    await voice.fail();
    harness.disconnectedDestination = "Studio";
    harness.alert.mockClear();
    voice.update();

    voice.transcribe.mockResolvedValue("spoken words");
    await act(async () => voice.control().retry!());
    expect(harness.alert).not.toHaveBeenCalled();
    expect(voice.transcribe).toHaveBeenCalledTimes(2);
    expect(voice.drafts.get("first")).toBe("Draft spoken words");
    expect(voice.sends).not.toHaveBeenCalled();
    expect(voice.control().retry).toBeUndefined();
  });

  it("transcribes a voice message that could not be saved when it is retried", async () => {
    using voice = setup();
    voice.drafts.set("first", "");
    voice.update();
    voice.voiceSends.mockRejectedValueOnce(new Error("Storage is full"));
    await voice.start();
    act(() => voice.control().stopAndSubmit());
    await voice.settled();
    expect(voice.control().state.phase).toBe("error");

    voice.transcribe.mockResolvedValue("spoken words");
    await act(async () => voice.control().retry!());
    expect(voice.voiceSends).toHaveBeenCalledOnce();
    expect(voice.transcribe).toHaveBeenCalledOnce();
    expect(voice.drafts.get("first")).toBe("spoken words");
  });

  it.each(["same", "remounted"] as const)(
    "stops for review without sending in the %s composer",
    async (composer) => {
      using voice = setup();
      await voice.start();
      if (composer === "remounted") voice.remount();
      await voice.stop();
      await voice.finish();
      expect(voice.drafts.get("first")).toBe("Draft spoken words");
      expect(voice.sends).not.toHaveBeenCalled();
      expect(voice.reviews).toHaveBeenCalledTimes(1);
    },
  );

  it("can send after returning to a recording in a remounted composer", async () => {
    using voice = setup();
    await voice.start();
    voice.remount();
    await voice.send();
    await voice.finish();
    expect(voice.sends.mock.calls).toEqual([["Draft spoken words"]]);
  });

  it.each(["blur", "owner", "permission"] as const)(
    "preserves the transcript without sending after a %s change",
    async (change) => {
      using voice = setup();
      await voice.start();
      await voice.send();
      if (change === "blur") harness.focused = false;
      if (change === "owner") voice.view.ownerKey = "second";
      if (change === "permission") voice.view.allowed = false;
      voice.update();
      await voice.finish();
      expect(voice.drafts.get("first")).toBe("Draft spoken words");
      expect(voice.drafts.get("second")).toBe("Other");
      expect(voice.sends).not.toHaveBeenCalled();
      expect(voice.reviews).not.toHaveBeenCalled();
    },
  );

  it.each(["cancel", "empty", "error", "edited"] as const)(
    "does not send after %s transcription",
    async (outcome) => {
      using voice = setup();
      await voice.start();
      await voice.send();
      if (outcome === "cancel") act(() => voice.control().cancel());
      if (outcome === "edited") {
        voice.drafts.set("first", "Changed draft");
        voice.update();
      }
      if (outcome === "error") await voice.fail();
      else await voice.finish(outcome === "empty" ? " " : "spoken words");
      expect(voice.sends).not.toHaveBeenCalled();
      expect(voice.drafts.get("first")).toBe(outcome === "edited" ? "Changed draft" : "Draft");
    },
  );
});

// GlobalVoiceInputControl hides its dictation pill while the recording owner is focused, so a
// composer that stays mounted under display: none (e.g. behind an agent question) must unfocus.
it("unfocuses a hidden composer so the global dictation controls can show", () => {
  using voice = setup();
  expect(voice.isFocused()).toBe(true);

  voice.view.hidden = true;
  voice.update();
  expect(voice.isFocused()).toBe(false);

  voice.view.hidden = false;
  voice.update();
  expect(voice.isFocused()).toBe(true);
});
