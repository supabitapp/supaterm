import type { VoiceInputCue } from "@supaterm/client-runtime/voice-input";
import type { NotificationSound } from "@supaterm/contracts/settings";
import type { ThreadNotificationKind } from "./components/ThreadNotificationCoordinator.logic";

type SoundCue = `${NotificationSound}_${ThreadNotificationKind}` | `voice_input_${VoiceInputCue}`;

let context: AudioContext | undefined;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
const buffers = new Map<SoundCue, Promise<AudioBuffer>>();

function loadCue(audio: AudioContext, name: SoundCue) {
  const cached = buffers.get(name);
  if (cached) return cached;
  const url = new URL(`../../../assets/sounds/${name}.wav`, import.meta.url);
  const buffer = fetch(url)
    .then(async (response) => {
      if (!response.ok) throw new Error(response.statusText);
      return audio.decodeAudioData(await response.arrayBuffer());
    })
    .catch((error: unknown) => {
      buffers.delete(name);
      throw error;
    });
  buffers.set(name, buffer);
  return buffer;
}

export async function prepareSoundCues(names: readonly SoundCue[] = []) {
  try {
    const requested = performance.now();
    if (!context || context.state === "closed") context = new AudioContext();
    const audio = context;
    if (audio.state !== "running") await audio.resume();
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => void audio.suspend().catch(() => undefined), 5_000);
    const samples = await Promise.all(names.map((name) => loadCue(audio, name)));
    // A blocked resume can settle on a much later gesture.
    if (audio.state !== "running" || (names.length && performance.now() - requested > 2_000))
      return;
    return { audio, samples };
  } catch {
    // Sound is optional when playback is blocked or a sample can't be loaded.
    return;
  }
}

type PreparedCues = NonNullable<Awaited<ReturnType<typeof prepareSoundCues>>>;

export function playSoundCues({ audio, samples }: PreparedCues, gap = 0) {
  if (!samples.length) return;
  try {
    const gain = audio.createGain();
    gain.connect(audio.destination);
    let at = audio.currentTime;
    const sources = samples.map((buffer) => {
      const source = audio.createBufferSource();
      source.buffer = buffer;
      source.connect(gain);
      source.start(at);
      at += buffer.duration + gap;
      return source;
    });
    let playing = true;
    sources.at(-1)!.onended = () => {
      playing = false;
      gain.disconnect();
    };
    return {
      get playing() {
        return playing;
      },
      stop() {
        if (!playing || audio.state === "closed") return;
        playing = false;
        const now = audio.currentTime;
        gain.gain.setValueAtTime(1, now);
        gain.gain.linearRampToValueAtTime(0, now + 0.012);
        for (const source of sources) source.stop(now + 0.012);
      },
    };
  } catch {
    return;
  }
}

export function playInterruptibleCues(names: readonly SoundCue[], gap = 0) {
  let cancelled = false;
  let playback: ReturnType<typeof playSoundCues>;
  void prepareSoundCues(names).then((prepared) => {
    if (prepared && !cancelled) playback = playSoundCues(prepared, gap);
  });
  return () => {
    cancelled = true;
    playback?.stop();
  };
}
