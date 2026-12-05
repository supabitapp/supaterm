import { shouldRetryThreadOutboxDelivery } from "@supaterm/client-runtime/thread-outbox";
import { VoiceTranscriptionError } from "@supaterm/client-runtime/voice-input";
import { EnvironmentInternalError } from "@supaterm/contracts";
import * as Schema from "effect/Schema";
import { HttpClientError } from "effect/http";
import { msg } from "gt-react";

import { m } from "../i18n/messages";
import type { OutboxTurn, OutboxVoice } from "./threadOutboxSchema";

export class VoiceMessageError extends Schema.TaggedError<VoiceMessageError>()(
  "VoiceMessageError",
  { message: Schema.String, retryable: Schema.Boolean },
) {}

export const isVoiceMessageError = Schema.is(VoiceMessageError);
const isVoiceTranscriptionError = Schema.is(VoiceTranscriptionError);
const isEnvironmentInternalError = Schema.is(EnvironmentInternalError);

export type QueuedVoiceTranscriber = {
  readonly transcribe: (voice: OutboxVoice) => Promise<string>;
  /** Null skips cleanup for this message; a rejection keeps the raw transcript. */
  readonly cleanUp: (
    transcript: string,
    voice: OutboxVoice,
    environmentId: OutboxTurn["environmentId"],
  ) => Promise<string> | null;
};

function hasTag(error: unknown, tag: string): error is { readonly _tag: string } {
  return typeof error === "object" && error !== null && "_tag" in error && error._tag === tag;
}

/** Only an unreachable destination is worth retrying; anything it answered needs the user. */
export function isRetryableVoiceTranscriptionFailure(error: unknown): boolean {
  if (isVoiceMessageError(error)) return error.retryable;
  if (hasTag(error, "RemoteEnvironmentAuthTimeoutError")) return true;
  if (hasTag(error, "RemoteEnvironmentAuthFetchError")) {
    const cause = "cause" in error ? error.cause : undefined;
    return HttpClientError.isHttpClientError(cause) && cause.reason._tag === "TransportError";
  }
  return shouldRetryThreadOutboxDelivery(error);
}

function transcriptionFailure(error: unknown): VoiceMessageError {
  if (isVoiceMessageError(error)) return error;
  const retryable = isRetryableVoiceTranscriptionFailure(error);
  const detail = isVoiceTranscriptionError(error)
    ? error.message
    : isEnvironmentInternalError(error)
      ? error.detail
      : undefined;
  const summary = retryable
    ? m(msg("Waiting for the voice destination to transcribe this message."))
    : m(msg("Could not transcribe this voice message."));
  return new VoiceMessageError({
    message: detail ? `${summary} ${detail}` : summary,
    retryable,
  });
}

/** The turn with its recording replaced by the transcript, ready to send as text. */
export async function transcribeQueuedVoiceTurn(
  payload: OutboxTurn,
  transcriber: QueuedVoiceTranscriber,
): Promise<OutboxTurn> {
  const { voice, ...turn } = payload;
  if (!voice) return payload;
  let transcript: string;
  try {
    transcript = (await transcriber.transcribe(voice)).trim();
  } catch (error) {
    throw transcriptionFailure(error);
  }
  if (!transcript)
    throw new VoiceMessageError({
      message: m(msg("No speech was detected in this recording.")),
      retryable: false,
    });
  const cleanup = transcriber.cleanUp(transcript, voice, payload.environmentId);
  const text = cleanup
    ? await cleanup.then(
        (cleaned) => cleaned.trim() || transcript,
        () => transcript,
      )
    : transcript;
  return { ...turn, input: { ...turn.input, message: { ...turn.input.message, text } } };
}
