import { play, type BuiltinCue, type PlayOptions } from "@anaarsonist/ruido";
import type { VoiceInputCue } from "@supaterm/client-runtime/voice-input";

export const VOICE_INPUT_CUE_SOUNDS = {
  start: ["open", { volume: 0.7, stretch: 0.65 }],
  stop: ["close", { volume: 0.7, stretch: 0.75 }],
  discard: ["close", { emphasis: "subtle", pitch: -5, volume: 0.7, stretch: 0.6 }],
  error: ["error", { volume: 0.5, stretch: 0.6 }],
} as const satisfies Record<VoiceInputCue, readonly [BuiltinCue, PlayOptions]>;

export function playVoiceInputCue(cue: VoiceInputCue) {
  const [sound, options] = VOICE_INPUT_CUE_SOUNDS[cue];
  play(sound, options);
}
