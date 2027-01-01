import type { VoiceInputCue } from "@supaterm/client-runtime/voice-input";
import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import { AppState, Platform } from "react-native";

import {
  disposeAudioPlayer,
  isAudioSessionOwner,
  pauseAudioPlayer,
  type AudioSessionToken,
} from "../../lib/audioSession";

const CUE_SOURCES: Record<VoiceInputCue, number> = {
  start: require("../../../../../assets/sounds/voice_input_start.wav"),
  stop: require("../../../../../assets/sounds/voice_input_stop.wav"),
  discard: require("../../../../../assets/sounds/voice_input_discard.wav"),
  error: require("../../../../../assets/sounds/voice_input_error.wav"),
};

// A cue loads and plays in under half a second; this bounds a player that never reports its end.
const CUE_LIMIT_MS = 1_000;

let recordingCue: { player: AudioPlayer; finish: () => void } | null = null;

async function playUntilFinished(player: AudioPlayer, finished: PromiseWithResolvers<void>) {
  const subscription = player.addListener("playbackStatusUpdate", (status) => {
    if (status.didJustFinish || status.error) finished.resolve();
  });
  const limit = setTimeout(finished.resolve, CUE_LIMIT_MS);
  try {
    player.play();
    await finished.promise;
  } finally {
    clearTimeout(limit);
    subscription.remove();
  }
}

/**
 * Plays only inside the session a recording holds: taking a session of its own would
 * interrupt other audio. Silences the recording's earlier cue first; a null cue only does
 * that. Never rejects, so a cue cannot hold up releasing the recording.
 */
export async function playVoiceInputCue(
  cue: VoiceInputCue | null,
  recording: AudioSessionToken,
): Promise<void> {
  const previous = recordingCue;
  recordingCue = null;
  let player: AudioPlayer | null = null;
  try {
    if (previous) {
      previous.finish();
      pauseAudioPlayer(previous.player);
    }
    if (!cue || AppState.currentState !== "active" || !isAudioSessionOwner(recording)) return;
    const keepAudioSessionActive = Platform.OS === "android" && cue === "start";
    player = createAudioPlayer(CUE_SOURCES[cue], { keepAudioSessionActive });
    const finished = Promise.withResolvers<void>();
    recordingCue = { player, finish: finished.resolve };
    await playUntilFinished(player, finished);
    if (keepAudioSessionActive && recordingCue?.player === player) {
      pauseAudioPlayer(player);
      return;
    }
  } catch {
  } finally {
    if (previous) disposeAudioPlayer(previous.player);
  }
  if (player && recordingCue?.player === player) {
    recordingCue = null;
    disposeAudioPlayer(player);
  }
}
