import { VoiceTranscriptionError } from "@supaterm/client-runtime/voice-input";
import { CommandId, EnvironmentId, MessageId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { EnvironmentInternalError } from "@supaterm/contracts/environmentHttp";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import { describe, expect, it } from "vite-plus/test";

import type { OutboxTurn } from "./threadOutboxSchema";
import { transcribeQueuedVoiceTurn, VoiceMessageError } from "./threadOutboxVoice";

const turn: OutboxTurn = {
  environmentId: EnvironmentId.make("environment"),
  input: {
    commandId: CommandId.make("command"),
    threadId: ThreadId.make("thread"),
    message: { messageId: MessageId.make("message"), role: "user", text: "", attachments: [] },
    runtimeMode: "full-access",
  },
  localAttachments: [],
  voice: {
    audio: new Blob([new Uint8Array(64)]),
    durationMs: 1,
    locale: "en-US",
    grantId: "grant",
    destination: { kind: "device" },
    transcription: {
      speechLanguage: "auto",
      speechTranslateToEnglish: false,
      speechCustomWords: [],
      speechRemoveFillerWords: true,
      speechSilenceFiltering: true,
    },
    cleanup: null,
  },
};

function transportFailure() {
  return {
    _tag: "RemoteEnvironmentAuthFetchError",
    message: "fetch failed",
    cause: new HttpClientError.HttpClientError({
      reason: new HttpClientError.TransportError({
        request: HttpClientRequest.post("https://environment.example/api/voice/transcribe"),
        description: "offline",
      }),
    }),
  };
}

describe("queued voice transcription", () => {
  it.each([
    ["an unreachable destination", transportFailure(), true],
    [
      "a timeout",
      { _tag: "RemoteEnvironmentAuthTimeoutError", requestUrl: "u", timeoutMs: 1 },
      true,
    ],
    [
      "a refusal from the destination",
      {
        _tag: "RemoteEnvironmentAuthFetchError",
        message: "refused",
        cause: new EnvironmentInternalError({
          code: "internal_error",
          reason: "internal_error",
          traceId: "trace",
        }),
      },
      false,
    ],
    [
      "an unsupported language",
      new VoiceTranscriptionError({ code: "unsupported-locale", message: "no" }),
      false,
    ],
    ["withdrawn consent", new VoiceMessageError({ message: "off", retryable: false }), false],
  ])("classifies %s", async (_name, error, retryable) => {
    await expect(
      transcribeQueuedVoiceTurn(turn, {
        transcribe: () => Promise.reject(error),
        cleanUp: () => null,
      }),
    ).rejects.toMatchObject({ _tag: "VoiceMessageError", retryable });
  });

  it("replaces the recording with its cleaned transcript, falling back to the raw one", async () => {
    const cleaned = await transcribeQueuedVoiceTurn(turn, {
      transcribe: async () => " raw words ",
      cleanUp: async () => "Raw words.",
    });
    expect(cleaned.voice).toBeUndefined();
    expect(cleaned.input.message.text).toBe("Raw words.");

    const raw = await transcribeQueuedVoiceTurn(turn, {
      transcribe: async () => "raw words",
      cleanUp: () => Promise.reject(new Error("cleanup provider down")),
    });
    expect(raw.input.message.text).toBe("raw words");
  });

  it("puts the transcript where the caret was in the text sent with it", async () => {
    const text = "Fix this: then test it";
    const sent = await transcribeQueuedVoiceTurn(
      {
        ...turn,
        input: { ...turn.input, message: { ...turn.input.message, text } },
        voice: { ...turn.voice!, draft: { text, selection: { start: 9, end: 9 } } },
      },
      { transcribe: async () => "the login bug", cleanUp: () => null },
    );
    expect(sent.input.message.text).toBe("Fix this: the login bug then test it");
  });

  it("reports silence as a voice message error the user must resolve", async () => {
    await expect(
      transcribeQueuedVoiceTurn(turn, { transcribe: async () => " ", cleanUp: () => null }),
    ).rejects.toMatchObject({
      _tag: "VoiceMessageError",
      message: "No speech was detected in this recording.",
      retryable: false,
    });
  });
});
