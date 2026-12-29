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
  start: require("../../../assets/sounds/voice-input-start.wav"),
  stop: require("../../../assets/sounds/voice-input-stop.wav"),
  discard: require("../../../assets/sounds/voice-input-discard.wav"),
  error: require("../../../assets/sounds/voice-input-error.wav"),
};

// A cue loads and plays in under half a second; this bounds a player that never reports its end.
const CUE_LIMIT_MS = 1_000;

let recordingCue: AudioPlayer | null = null;
let focusKeeper: AudioPlayer | null = null;

function untilFinished(player: AudioPlayer): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(limit);
      subscription.remove();
      resolve();
    };
    const limit = setTimeout(finish, CUE_LIMIT_MS);
    const subscription = player.addListener("playbackStatusUpdate", (status) => {
      if (status.didJustFinish || status.error) finish();
    });
  });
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
  const held = focusKeeper;
  focusKeeper = null;
  let player: AudioPlayer | null = null;
  try {
    if (recordingCue) pauseAudioPlayer(recordingCue);
    recordingCue = null;
    if (!cue || AppState.currentState !== "active" || !isAudioSessionOwner(recording)) return;
    const keepAudioSessionActive = Platform.OS === "android" && cue === "start";
    player = createAudioPlayer(CUE_SOURCES[cue], { keepAudioSessionActive });
    recordingCue = player;
    const finished = untilFinished(player);
    player.play();
    await finished;
    if (keepAudioSessionActive && recordingCue === player) {
      pauseAudioPlayer(player);
      focusKeeper = player;
    }
  } catch {
  } finally {
    if (held) disposeAudioPlayer(held);
    if (player) {
      if (recordingCue === player) recordingCue = null;
      if (player !== focusKeeper) disposeAudioPlayer(player);
    }
  }
}
