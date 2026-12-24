import { DEFAULT_CLIENT_SETTINGS, type VoiceMicrophoneWarmth } from "@supaterm/contracts/settings";
import { expect, it, vi } from "vite-plus/test";
import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
} from "../hooks/useSettings";
import { acquireMicrophone, retainWarmMicrophone } from "./warmMicrophone";

class FakeTrack extends EventTarget {
  readyState: MediaStreamTrackState = "live";
  stop() {
    this.readyState = "ended";
  }
}

function setup(
  permission: PermissionState = "granted",
  voiceMicrophoneWarmth: VoiceMicrophoneWarmth = "always",
) {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    voiceMicrophoneWarmth,
    voiceMicrophones: [{ kind: "default" }, { kind: "device", deviceId: "usb", label: "USB" }],
  });
  const opened: FakeTrack[] = [];
  const held: Array<PromiseWithResolvers<void>> = [];
  let hold = false;
  const requested = Promise.withResolvers<void>();
  const devices = new EventTarget();
  const getUserMedia = vi.fn(async () => {
    const track = new FakeTrack();
    opened.push(track);
    requested.resolve();
    if (hold) {
      const request = Promise.withResolvers<void>();
      held.push(request);
      await request.promise;
    }
    return { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream;
  });
  const navigator = vi.spyOn(globalThis, "navigator", "get").mockReturnValue({
    permissions: { query: async () => ({ state: permission }) },
    mediaDevices: {
      getUserMedia,
      enumerateDevices: async () => [{ kind: "audioinput", deviceId: "usb", label: "USB" }],
      addEventListener: devices.addEventListener.bind(devices),
      removeEventListener: devices.removeEventListener.bind(devices),
    },
  } as unknown as Navigator);
  vi.stubGlobal("window", {});
  return {
    opened,
    getUserMedia,
    requested: requested.promise,
    holdRequests: () => {
      hold = true;
    },
    releaseRequests: (error?: Error) => {
      hold = false;
      held.splice(0).forEach((request) => (error ? request.reject(error) : request.resolve()));
    },
    changeDevices: () => devices.dispatchEvent(new Event("devicechange")),
    [Symbol.dispose]() {
      __resetClientSettingsPersistenceForTests();
      navigator.mockRestore();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    },
  };
}

const signal = new AbortController().signal;
// Acquiring with an aborted signal waits for background warm-up, then opens nothing.
const backgroundSettled = () => acquireMicrophone("", AbortSignal.abort()).catch(() => undefined);

it("opens the microphone in the background and reuses it across recordings", async () => {
  using env = setup();
  const release = retainWarmMicrophone();
  await backgroundSettled();
  expect(env.opened.map((track) => track.readyState)).toEqual(["live"]);
  const first = await acquireMicrophone("", signal);
  first.release();
  const second = await acquireMicrophone("", signal);
  expect(second.stream).toBe(first.stream);
  second.release();
  expect(env.getUserMedia).toHaveBeenCalledOnce();
  release();
  expect(env.opened[0]?.readyState).toBe("ended");
});

it("keeps the microphone open only for 90 seconds after each recording", async () => {
  using env = setup("granted", "after-dictation");
  vi.useFakeTimers();
  const release = retainWarmMicrophone();
  await backgroundSettled();
  expect(env.getUserMedia).not.toHaveBeenCalled();
  (await acquireMicrophone("", signal)).release();
  vi.advanceTimersByTime(89_999);
  (await acquireMicrophone("", signal)).release();
  vi.advanceTimersByTime(89_999);
  expect(env.opened.map((track) => track.readyState)).toEqual(["live"]);
  vi.advanceTimersByTime(1);
  expect(env.opened.map((track) => track.readyState)).toEqual(["ended"]);
  release();
});

it("never opens the microphone in the background before access is granted", async () => {
  using env = setup("prompt");
  const release = retainWarmMicrophone();
  await backgroundSettled();
  expect(env.getUserMedia).not.toHaveBeenCalled();
  release();
});

it("closes the microphone after each recording when nothing keeps it warm", async () => {
  using env = setup();
  const lease = await acquireMicrophone("", signal);
  lease.release();
  expect(env.opened.map((track) => track.readyState)).toEqual(["ended"]);
});

it("reopens the warm microphone when devices change, even while it is opening", async () => {
  using env = setup();
  env.holdRequests();
  const release = retainWarmMicrophone();
  await env.requested;
  env.changeDevices();
  env.releaseRequests();
  await backgroundSettled();
  expect(env.opened.map((track) => track.readyState)).toEqual(["ended", "live"]);
  env.changeDevices();
  await backgroundSettled();
  expect(env.opened.map((track) => track.readyState)).toEqual(["ended", "ended", "live"]);
  release();
  expect(env.opened[2]?.readyState).toBe("ended");
});

it("stops opening microphones once nothing keeps them warm", async () => {
  using env = setup();
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    voiceMicrophoneWarmth: "always",
    voiceMicrophones: [{ kind: "device", deviceId: "usb", label: "USB" }],
  });
  env.holdRequests();
  const release = retainWarmMicrophone();
  await env.requested;
  release();
  env.releaseRequests(new DOMException("Unplugged", "NotFoundError"));
  await backgroundSettled();
  expect(env.getUserMedia).toHaveBeenCalledOnce();
});

it("does not keep a recording's microphone warm after devices changed during it", async () => {
  using env = setup();
  const release = retainWarmMicrophone();
  await backgroundSettled();
  env.holdRequests();
  const acquiring = acquireMicrophone("usb", signal);
  await Promise.resolve();
  env.changeDevices();
  env.releaseRequests();
  (await acquiring).release();
  await backgroundSettled();
  expect(env.opened.map((track) => track.readyState)).toEqual(["ended", "ended", "live"]);
  release();
});
