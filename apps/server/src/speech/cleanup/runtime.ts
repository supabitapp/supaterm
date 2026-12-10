// Ported from Hex (https://github.com/anomalyco/hex), MIT License, Copyright (c) 2026 Christopher Langton.
import { atomize, modelWords } from "./atoms.ts";
import { encodeWindows, parseBpe, tokenId } from "./bpe.ts";
import { type Asr, parseRuntimeConfig, WIDTHS } from "./config.ts";
import type { Logits } from "./decode.ts";
import type { CleanupInference } from "./inference.ts";

const PREFIXES = [
  "<asr:qwen3>",
  "<asr:parakeet>",
  "<asr:apple>",
  "<style:prose>",
  "<style:casual>",
] as const;
const MAX_WINDOW_TOKENS = 256;
const WINDOW_OVERLAP = 16;
export const WARM_UP =
  "Um, so I was going to send the notes at two thirty, actually let's meet tomorrow.";

const atomLogits = (heads: readonly Float32Array[], at: number): Logits => {
  const [action, left, right, caseRow, span] = heads.map((head, i) =>
    head.subarray(at * WIDTHS[i]!, (at + 1) * WIDTHS[i]!),
  );
  return { action: action!, left: left!, right: right!, case: caseRow!, span: span! };
};

export function makeCleanupRuntime(files: {
  readonly tokenizer: string;
  readonly runtime: string;
}) {
  const config = parseRuntimeConfig(files.runtime);
  const bpe = parseBpe(files.tokenizer);
  const prefixIds = new Map(
    PREFIXES.map((token) => {
      const id = tokenId(bpe, token);
      if (config.prefixTokens && id === undefined)
        throw new Error(`The cleanup tokenizer lacks ${token}.`);
      return [token, id ?? 0];
    }),
  );
  const maxTokens = Math.min(config.maxSeqLen, MAX_WINDOW_TOKENS);

  const scoreLine = async (
    inference: CleanupInference,
    line: string,
    asr: Asr,
    signal: AbortSignal,
  ): Promise<Logits[]> => {
    const words = modelWords(atomize(line));
    const prefix = config.prefixTokens
      ? [prefixIds.get(`<asr:${asr}>`)!, prefixIds.get("<style:prose>")!]
      : [];
    const logits: Logits[] = [];
    const margins = Array<number>(words.length).fill(0);
    for (const window of encodeWindows(bpe, words, maxTokens, prefix, WINDOW_OVERLAP)) {
      signal.throwIfAborted();
      const heads = await inference.run(window.inputIds);
      const tokens = window.inputIds.length;
      if (
        heads.length !== WIDTHS.length ||
        heads.some((head, i) => head.length !== tokens * WIDTHS[i]! || !head.every(Number.isFinite))
      )
        throw new Error("The cleanup model returned malformed scores.");
      window.first.forEach((at, local) => {
        const index = window.words.start + local;
        const margin = Math.min(local, window.first.length - 1 - local) + 1;
        if (margin > margins[index]!) {
          logits[index] = atomLogits(heads, at);
          margins[index] = margin;
        }
      });
    }
    if (margins.includes(0)) throw new Error("The cleanup model skipped a word.");
    return logits;
  };

  return {
    config,
    score: async (
      inference: CleanupInference,
      lines: readonly string[],
      asr: Asr,
      signal: AbortSignal,
    ) => {
      const scored: Logits[][] = [];
      for (const line of lines) scored.push(await scoreLine(inference, line, asr, signal));
      return scored;
    },
  };
}
export type CleanupRuntime = ReturnType<typeof makeCleanupRuntime>;
