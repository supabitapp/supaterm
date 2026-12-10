import { it } from "@effect/vitest";
import { DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS } from "@supaterm/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { expect } from "vite-plus/test";
import * as SpeechCleanup from "./SpeechCleanup.ts";

const said = "Um, so we, uh, ship it";
const options = {
  ...DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
  speechCustomWords: [{ term: "kubectl", aliases: ["cube cuddle"] }],
  speechHints: ["Supaterm"],
  speechCorrectionWord: "scratch that",
};

const finalize = (
  request: Partial<SpeechCleanup.SpeechCleanupRequest>,
  answer: Option.Option<string> = Option.some("So we ship it."),
  text = ` ${said} `,
) => {
  const asked: Array<{ asr: string; words: object }> = [];
  return SpeechCleanup.SpeechCleanup.use((cleanup) =>
    cleanup.finalize(text, { options, language: "en", modelId: undefined, ...request }),
  ).pipe(
    Effect.map((text) => ({ text, asked })),
    Effect.provide(
      SpeechCleanup.layerTest((_text, asr, words) =>
        Effect.sync(() => {
          asked.push({ asr, words });
          return answer;
        }),
      ),
    ),
  );
};

it.effect("cleans English with the tagger, keeping the person's words", () =>
  Effect.gen(function* () {
    const { text, asked } = yield* finalize({
      modelId: "handy-computer/parakeet-unified-en-0.6b-gguf",
    });
    expect(text).toBe("So we ship it.");
    expect(asked).toEqual([
      {
        asr: "parakeet",
        words: { spellings: ["kubectl"], kept: ["Supaterm", "kubectl"] },
      },
    ]);
    expect((yield* finalize({ language: "en-GB", modelId: "x/Qwen3-ASR" })).asked[0]?.asr).toBe(
      "qwen3",
    );
  }),
);

it.effect(
  "falls back to the word lists when the tagger cannot answer or the language is not English",
  () =>
    Effect.gen(function* () {
      for (const [language, expected] of [
        ["en", "so we, ship it"],
        [undefined, "Um, so we, ship it"],
        ["de", "Um, so we, ship it"],
      ] as const) {
        expect((yield* finalize({ language }, Option.none())).text).toBe(expected);
      }
      const { asked } = yield* finalize({ language: undefined });
      expect(asked).toEqual([]);
    }),
);

it.effect("keeps word lists for a transcript of fillers or one that says the correction cue", () =>
  Effect.gen(function* () {
    for (const [heard, written] of [
      ["um", ""],
      ["Monday, scratch that, Tuesday", "Monday, scratch that, Tuesday"],
      ["Monday, Scratch  that, uh, Tuesday", "Monday, Scratch that, Tuesday"],
    ] as const) {
      const { text, asked } = yield* finalize({}, undefined, heard);
      expect(text).toBe(written);
      expect(asked).toEqual([]);
    }
  }),
);

it.effect("leaves the transcript as heard when filler removal is off", () =>
  Effect.gen(function* () {
    const { text, asked } = yield* finalize({
      options: { ...options, speechRemoveFillerWords: false },
    });
    expect(text).toBe(said);
    expect(asked).toEqual([]);
  }),
);
