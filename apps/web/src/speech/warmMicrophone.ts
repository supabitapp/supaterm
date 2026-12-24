import type { ClientSettings, VoiceMicrophoneWarmth } from "@supaterm/contracts/settings";
import { getClientSettings, subscribeClientSettings } from "../hooks/useSettings";
import { chooseRecordingMicrophone } from "./browserMicrophones";
import { microphoneEntryKey, microphoneOrder } from "./microphoneOrder";
import { requestMicrophone } from "./requestMicrophone";

const AFTER_DICTATION_WARM_MS = 90_000;

export const microphoneWarmth = (
  settings: Pick<ClientSettings, "voiceMicrophoneWarmth" | "voiceKeepMicrophoneWarm">,
): VoiceMicrophoneWarmth =>
  settings.voiceMicrophoneWarmth ?? (settings.voiceKeepMicrophoneWarm ? "always" : "off");

export type MicrophoneLease = {
  readonly stream: MediaStream;
  readonly release: () => void;
};

type WarmCache =
  | { readonly kind: "idle" }
  | { readonly kind: "opening"; readonly done: Promise<void>; readonly abort: AbortController }
  | {
      readonly kind: "ready";
      readonly microphoneId: string;
      readonly stream: MediaStream;
      readonly unwatch: AbortController;
    };

const IDLE: WarmCache = { kind: "idle" };

let holders = 0;
let leased = 0;
let generation = 0;
let cache: WarmCache = IDLE;
let stopWatching: (() => void) | null = null;

const isLive = (stream: MediaStream) =>
  stream.getAudioTracks().some((track) => track.readyState === "live");

const stopStream = (stream: MediaStream) => stream.getTracks().forEach((track) => track.stop());

const currentWarmth = () => microphoneWarmth(getClientSettings());

const selectionKey = () =>
  [currentWarmth(), ...microphoneOrder(getClientSettings()).map(microphoneEntryKey)].join("\n");

function close() {
  if (cache.kind === "opening") cache.abort.abort();
  if (cache.kind === "ready") {
    cache.unwatch.abort();
    stopStream(cache.stream);
  }
  cache = IDLE;
}

function park(microphoneId: string, stream: MediaStream, at: number): boolean {
  const warmth = currentWarmth();
  if (warmth === "off" || holders === 0 || cache.kind !== "idle" || at !== generation) return false;
  if (!isLive(stream)) return false;
  const unwatch = new AbortController();
  const ready: WarmCache = { kind: "ready", microphoneId, stream, unwatch };
  for (const track of stream.getAudioTracks())
    track.addEventListener(
      "ended",
      () => {
        if (cache === ready) close();
      },
      { signal: unwatch.signal },
    );
  if (warmth === "after-dictation") {
    const expire = setTimeout(() => {
      if (cache === ready) close();
    }, AFTER_DICTATION_WARM_MS);
    unwatch.signal.addEventListener("abort", () => clearTimeout(expire));
  }
  cache = ready;
  return true;
}

async function microphoneGranted() {
  const desktop = window.desktopBridge;
  // Electron reports browser permission as granted before macOS itself consents.
  if (desktop?.getClientPlatform() === "darwin") return desktop.checkSystemPermission("microphone");
  try {
    const status = await navigator.permissions.query({ name: "microphone" as PermissionName });
    return status.state === "granted";
  } catch {
    return false;
  }
}

async function openWarm(signal: AbortSignal) {
  // Opening the microphone unprompted must never trigger a permission prompt.
  if (!(await microphoneGranted())) return null;
  const microphoneId = await chooseRecordingMicrophone();
  signal.throwIfAborted();
  return { microphoneId, stream: await requestMicrophone(microphoneId, signal) };
}

function warm() {
  if (holders === 0 || currentWarmth() !== "always" || cache.kind !== "idle" || leased > 0) return;
  const at = generation;
  const abort = new AbortController();
  const settle = () => {
    if (cache === opening) cache = IDLE;
  };
  const opening: WarmCache = {
    kind: "opening",
    abort,
    done: openWarm(abort.signal).then((opened) => {
      settle();
      if (opened && !park(opened.microphoneId, opened.stream, at)) stopStream(opened.stream);
    }, settle),
  };
  cache = opening;
}

function reopen() {
  generation += 1;
  close();
  warm();
}

function watchSelection() {
  let selection = selectionKey();
  const unsubscribe = subscribeClientSettings(() => {
    const next = selectionKey();
    if (next === selection) return;
    selection = next;
    reopen();
  });
  navigator.mediaDevices?.addEventListener("devicechange", reopen);
  return () => {
    unsubscribe();
    navigator.mediaDevices?.removeEventListener("devicechange", reopen);
  };
}

/** While any holder remains, keeps the microphone open as the warmth setting allows: always, or for a while after each recording. */
export function retainWarmMicrophone(): () => void {
  holders += 1;
  if (holders === 1) stopWatching = watchSelection();
  warm();
  return () => {
    holders -= 1;
    if (holders > 0) return;
    stopWatching?.();
    stopWatching = null;
    close();
  };
}

/** Reuses the warm stream for `microphoneId` when one is open; otherwise opens the microphone. */
export async function acquireMicrophone(
  microphoneId: string,
  signal: AbortSignal,
): Promise<MicrophoneLease> {
  leased += 1;
  const at = generation;
  let stream: MediaStream;
  try {
    if (cache.kind === "opening") await cache.done;
    signal.throwIfAborted();
    if (cache.kind === "ready" && cache.microphoneId === microphoneId) {
      cache.unwatch.abort();
      stream = cache.stream;
      cache = IDLE;
    } else {
      close();
      stream = await requestMicrophone(microphoneId, signal);
    }
  } catch (error) {
    leased -= 1;
    throw error;
  }
  return {
    stream,
    release: () => {
      leased -= 1;
      if (!park(microphoneId, stream, at)) {
        stopStream(stream);
        warm();
      }
    },
  };
}
