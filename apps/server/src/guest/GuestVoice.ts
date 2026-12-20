import { DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS } from "@supaterm/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as SpeechService from "../speech/SpeechService.ts";

/**
 * Speech to text for a guest's draft, with the speech model the host already has. A guest never
 * starts a model download and never spends the owner's cloud speech key.
 */
export class GuestVoice extends Context.Service<
  GuestVoice,
  {
    /** Whether the host has a speech model to hear a guest with. */
    readonly ready: Effect.Effect<boolean>;
    /** The words in a 16 kHz mono 16-bit PCM recording. */
    readonly transcribe: (audio: Uint8Array) => Effect.Effect<string, SpeechService.SpeechError>;
  }
>()("supaterm/guest/GuestVoice") {}

const make = Effect.gen(function* () {
  const speech = yield* SpeechService.SpeechService;
  return GuestVoice.of({
    ready: speech.status.pipe(
      Effect.map((status) => status.supported && status.state !== "missing-model"),
      Effect.orElseSucceed(() => false),
    ),
    transcribe: Effect.fn("GuestVoice.transcribe")(function* (audio: Uint8Array) {
      return yield* speech.transcribe(audio, DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS, "pcm16");
    }),
  });
});

export const layer = Layer.effect(GuestVoice, make);

/** A host that hears `heard` in every recording, or has no speech model when it is null. */
export const layerTest = (heard: string | null) => {
  const words = Effect.succeed(heard ?? "");
  return Layer.succeed(
    GuestVoice,
    GuestVoice.of({
      ready: Effect.succeed(heard !== null),
      transcribe: Effect.fn("GuestVoice.transcribe")(function* () {
        return yield* words;
      }),
    }),
  );
};
