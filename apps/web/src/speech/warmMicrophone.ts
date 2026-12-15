import { chooseRecordingMicrophone } from "./browserMicrophones";
import { requestMicrophone } from "./requestMicrophone";

export type MicrophoneLease = {
  readonly stream: MediaStream;
  readonly release: () => void;
};

type Parked = {
  readonly microphoneId: string;
  readonly stream: MediaStream;
  readonly generation: number;
  readonly unwatch: AbortController;
};

let holders = 0;
let leased = 0;
let generation = 0;
let parked: Parked | null = null;
let warming: Promise<void> | null = null;

const isLive = (stream: MediaStream) =>
  stream.getAudioTracks().some((track) => track.readyState === "live");

const stopStream = (stream: MediaStream) => stream.getTracks().forEach((track) => track.stop());

function closeParked() {
  const current = parked;
  parked = null;
  if (!current) return;
  current.unwatch.abort();
  stopStream(current.stream);
}

function park(microphoneId: string, stream: MediaStream, at: number): boolean {
  if (holders === 0 || parked || at !== generation || !isLive(stream)) return false;
  const unwatch = new AbortController();
  const entry: Parked = { microphoneId, stream, generation: at, unwatch };
  for (const track of stream.getAudioTracks())
    track.addEventListener(
      "ended",
      () => {
        if (parked === entry) closeParked();
      },
      { signal: unwatch.signal },
    );
  parked = entry;
  return true;
}

async function microphoneGranted() {
  try {
    const status = await navigator.permissions.query({ name: "microphone" as PermissionName });
    return status.state === "granted";
  } catch {
    return false;
  }
}

function warm() {
  if (holders === 0 || parked || warming || leased > 0) return;
  const at = generation;
  warming = (async () => {
    // Opening the microphone unprompted must never trigger a permission prompt.
    if (!(await microphoneGranted()) || holders === 0) return;
    const microphoneId = await chooseRecordingMicrophone();
    if (holders === 0) return;
    const stream = await requestMicrophone(microphoneId);
    if (!park(microphoneId, stream, at)) stopStream(stream);
  })()
    .catch(() => undefined)
    .finally(() => {
      warming = null;
    });
}

function onDeviceChange() {
  generation += 1;
  closeParked();
  warm();
}

/** Keeps the microphone open between recordings while any holder remains. */
export function retainWarmMicrophone(): () => void {
  holders += 1;
  if (holders === 1) navigator.mediaDevices?.addEventListener("devicechange", onDeviceChange);
  warm();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holders -= 1;
    if (holders > 0) return;
    navigator.mediaDevices?.removeEventListener("devicechange", onDeviceChange);
    closeParked();
  };
}

/** Reuses the warm stream for `microphoneId` when one is open; otherwise opens the microphone. */
export async function acquireMicrophone(
  microphoneId: string,
  signal: AbortSignal,
): Promise<MicrophoneLease> {
  leased += 1;
  let stream: MediaStream;
  try {
    if (warming) await warming;
    signal.throwIfAborted();
    const current = parked;
    if (current && current.microphoneId === microphoneId && isLive(current.stream)) {
      current.unwatch.abort();
      parked = null;
      stream = current.stream;
    } else {
      closeParked();
      stream = await requestMicrophone(microphoneId, signal);
    }
  } catch (error) {
    leased -= 1;
    throw error;
  }
  const at = generation;
  let released = false;
  return {
    stream,
    release: () => {
      if (released) return;
      released = true;
      leased -= 1;
      if (!park(microphoneId, stream, at)) {
        stopStream(stream);
        warm();
      }
    },
  };
}
