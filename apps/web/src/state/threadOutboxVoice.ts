import { deriveThreadTitleSeed } from "@supaterm/client-runtime/operations";
import { shouldRetryVoiceTranscription } from "@supaterm/client-runtime/thread-outbox";
import { richTextAppendBoundary } from "@supaterm/client-runtime/composer-editor/rich-text-doc";
import {
  insertQueuedTranscript,
  VoiceTranscriptionError,
} from "@supaterm/client-runtime/voice-input";
import { EnvironmentInternalError } from "@supaterm/contracts/environmentHttp";
import { stripClaudePromptEffortPrefix } from "@supaterm/shared/model";
import * as Schema from "effect/Schema";
import { getMessages, msg, type M } from "gt-react";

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

function transcriptionFailure(error: unknown, m: M): VoiceMessageError {
  if (isVoiceMessageError(error)) return error;
  const retryable = shouldRetryVoiceTranscription(error);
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

export async function transcribeQueuedVoiceTurn(
  payload: OutboxTurn,
  transcriber: QueuedVoiceTranscriber,
): Promise<OutboxTurn> {
  const { voice, ...turn } = payload;
  if (!voice) return payload;
  const m = await getMessages();
  let transcript: string;
  try {
    transcript = (await transcriber.transcribe(voice)).trim();
  } catch (error) {
    throw transcriptionFailure(error, m);
  }
  if (!transcript)
    throw new VoiceMessageError({
      message: m(msg("No speech was detected in this recording.")),
      retryable: false,
    });
  const cleanup = transcriber.cleanUp(transcript, voice, payload.environmentId);
  const spoken = cleanup
    ? await cleanup.then(
        (cleaned) => cleaned.trim() || transcript,
        () => transcript,
      )
    : transcript;
  const text = insertQueuedTranscript({
    text: turn.input.message.text,
    draft: voice.draft,
    transcript: spoken,
    locale: voice.locale,
    appendBoundary: voice.draft?.richText ? richTextAppendBoundary : undefined,
  });
  const input = { ...turn.input, message: { ...turn.input.message, text } };
  const title = deriveThreadTitleSeed(
    { text: stripClaudePromptEffortPrefix(text), attachments: input.message.attachments },
    m,
  );
  const { bootstrap } = input;
  return {
    ...turn,
    input: {
      ...input,
      titleSeed: title,
      ...(bootstrap?.createThread
        ? { bootstrap: { ...bootstrap, createThread: { ...bootstrap.createThread, title } } }
        : {}),
    },
  };
}
