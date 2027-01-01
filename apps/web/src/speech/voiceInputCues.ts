import type { VoiceInputCue } from "@supaterm/client-runtime/voice-input";

import { playInterruptibleCues, prepareSoundCues } from "../soundCues";

let stopCue: (() => void) | undefined;

export function prepareVoiceInputCues() {
  playVoiceInputCue(null);
  void prepareSoundCues([
    "voice_input_start",
    "voice_input_stop",
    "voice_input_discard",
    "voice_input_error",
  ]);
}

export function playVoiceInputCue(cue: VoiceInputCue | null) {
  stopCue?.();
  stopCue = cue ? playInterruptibleCues([`voice_input_${cue}`]) : undefined;
}
