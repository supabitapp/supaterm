import { expect, it, vi } from "vite-plus/test";
import { acquireMicrophone, retainWarmMicrophone } from "./warmMicrophone";

class FakeTrack extends EventTarget {
  readyState: MediaStreamTrackState = "live";
  stop() {
    this.readyState = "ended";
  }
}

function fakeStream() {
  const track = new FakeTrack();
  return {
    track,
    stream: { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream,
  };
}

function setup(permission: PermissionState = "granted") {
  const opened: FakeTrack[] = [];
  const devices = new EventTarget();
  const getUserMedia = vi.fn(async () => {
    const { track, stream } = fakeStream();
    opened.push(track);
    return stream;
  });
  const navigator = vi.spyOn(globalThis, "navigator", "get").mockReturnValue({
    permissions: { query: async () => ({ state: permission }) },
    mediaDevices: {
      getUserMedia,
      enumerateDevices: async () => [],
      addEventListener: devices.addEventListener.bind(devices),
      removeEventListener: devices.removeEventListener.bind(devices),
    },
  } as unknown as Navigator);
  vi.stubGlobal("window", {});
  return {
    opened,
    getUserMedia,
    changeDevices: () => devices.dispatchEvent(new Event("devicechange")),
    [Symbol.dispose]() {
      navigator.mockRestore();
      vi.unstubAllGlobals();
    },
  };
}

const signal = new AbortController().signal;

it("reuses one open microphone across recordings and closes it with the last holder", async () => {
  using env = setup();
  const release = retainWarmMicrophone();
  const first = await acquireMicrophone("", signal);
  first.release();
  const second = await acquireMicrophone("", signal);
  expect(second.stream).toBe(first.stream);
  second.release();
  expect(env.getUserMedia).toHaveBeenCalledOnce();
  expect(env.opened[0]?.readyState).toBe("live");
  release();
  expect(env.opened[0]?.readyState).toBe("ended");
});

it("closes the microphone after each recording when nothing keeps it warm", async () => {
  using env = setup();
  const lease = await acquireMicrophone("", signal);
  lease.release();
  expect(env.opened.map((track) => track.readyState)).toEqual(["ended"]);
});

it("reopens the warm microphone when devices change", async () => {
  using env = setup();
  const release = retainWarmMicrophone();
  (await acquireMicrophone("", signal)).release();
  env.changeDevices();
  const lease = await acquireMicrophone("", signal);
  expect(env.opened.map((track) => track.readyState)).toEqual(["ended", "live"]);
  expect(lease.stream.getAudioTracks()[0]).toBe(env.opened[1]);
  lease.release();
  release();
  expect(env.opened[1]?.readyState).toBe("ended");
});

it("never opens the microphone unprompted before access is granted", async () => {
  using env = setup("prompt");
  const release = retainWarmMicrophone();
  const lease = await acquireMicrophone("", signal);
  expect(env.getUserMedia).toHaveBeenCalledOnce();
  lease.release();
  expect(env.opened[0]?.readyState).toBe("live");
  release();
  expect(env.opened[0]?.readyState).toBe("ended");
});
