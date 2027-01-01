import { translatableMessage } from "@supaterm/client-runtime/errors";
import { msg } from "gt-react-native";

import { shouldRetryVoiceTranscription } from "@supaterm/client-runtime/thread-outbox";
import {
  VoiceTranscriptionError,
  throwIfVoiceTranscriptionAborted,
  type VoiceTranscriber,
} from "@supaterm/client-runtime/voice-input";
import type { SpeechUpload } from "@supaterm/shared/speech";

export function createEnvironmentTranscriber(input: {
  readonly canSend: () => boolean;
  readonly prepare: (signal: AbortSignal) => Promise<string>;
  readonly readM4a?: ((path: string) => Promise<Uint8Array>) | undefined;
  readonly decode: (uri: string) => Promise<Uint8Array>;
  readonly upload: (pcm: SpeechUpload, signal: AbortSignal) => Promise<string>;
}): VoiceTranscriber {
  function check(signal: AbortSignal) {
    throwIfVoiceTranscriptionAborted(signal);
    if (!input.canSend()) {
      throw new VoiceTranscriptionError({
        code: "cancelled",
        ...translatableMessage(msg("Your transcription choice changed.")),
      });
    }
  }
  return {
    async prepare({ signal }) {
      check(signal);
      let locale = "auto";
      let unreachable = false;
      const ask = (signal: AbortSignal) => {
        unreachable = false;
        const answer = input.prepare(signal).then((resolved) => {
          check(signal);
          locale = resolved;
        });
        void answer.catch((error) => {
          unreachable = shouldRetryVoiceTranscription(error);
        });
        return answer;
      };
      let ready = ask(signal);
      return {
        get locale() {
          return locale;
        },
        async start(_uri, { signal }) {
          // A rejection discards the recording, and a lost connection is no reason to.
          await ready.catch((error) => {
            if (!shouldRetryVoiceTranscription(error)) throw error;
          });
          check(signal);
          return null;
        },
        async transcribe(uri, { signal }) {
          if (unreachable) ready = ask(signal);
          await ready;
          check(signal);
          const m4a = uri.endsWith(".m4a") ? input.readM4a : undefined;
          const decoded = await (m4a ?? input.decode)(uri);
          check(signal);
          if (!decoded.length || (!m4a && decoded.length % 2)) {
            throw new VoiceTranscriptionError({
              code: "transcription-failed",
              ...translatableMessage(msg("This recording couldn’t be read. Try recording again.")),
            });
          }
          const text = await input.upload(m4a ? { m4a: decoded } : { s16le: decoded }, signal);
          check(signal);
          return text;
        },
      };
    },
  };
}
