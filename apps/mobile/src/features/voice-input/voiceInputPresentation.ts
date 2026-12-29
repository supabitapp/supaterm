import type { VoiceInputState } from "@supaterm/client-runtime/voice-input";
import { msg, mSource } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

export type VoiceComposerPresentation = {
  readonly statusKind: "active" | "error" | null;
  readonly statusLabel: string | null;
};

export function resolveVoiceComposerPresentation(
  state: VoiceInputState,
  elapsedSeconds: number,
  resolve: MessageResolver = mSource,
): VoiceComposerPresentation {
  switch (state.phase) {
    case "idle":
      return {
        statusKind: null,
        statusLabel: null,
      };
    case "error":
      return {
        statusKind: "error",
        statusLabel: state.error,
      };
    case "preparing":
      return {
        statusKind: "active",
        statusLabel: resolve(msg({ context: "voice input status" })`Preparing`),
      };
    case "recording": {
      const seconds = Math.max(0, Math.floor(elapsedSeconds));
      return {
        statusKind: "active",
        statusLabel: resolve(
          msg`Recording ${{ time: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` }}`,
        ),
      };
    }
    case "transcribing":
    case "post-processing":
      return {
        statusKind: "active",
        statusLabel: resolve(msg({ context: "voice input status" })`Transcribing`),
      };
    case "sending":
      return {
        statusKind: "active",
        statusLabel: resolve(msg({ context: "voice input status" })`Saving`),
      };
  }
}
