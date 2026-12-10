// Ported from Hex (https://github.com/anomalyco/hex), MIT License, Copyright (c) 2026 Christopher Langton.
import { atomize } from "./atoms.ts";
import type { Asr, RuntimeConfig } from "./config.ts";
import { decodeLine, type Logits } from "./decode.ts";
import { normalizeDeveloperTokens } from "./developerTokens.ts";
import { alignEmailHandles, type CompoundVocabulary, normalizeMixedDotEmails } from "./post.ts";
import type { ProtectedTerms } from "./safety.ts";

export type TranscriptCleanup = {
  readonly asr: Asr;
  readonly config: RuntimeConfig;
  readonly terms: ProtectedTerms;
  readonly compounds: CompoundVocabulary;
};

/** Lines are cleaned one by one, keeping blank lines and the space around each line. */
export async function cleanTranscript(
  text: string,
  cleanup: TranscriptCleanup,
  score: (lines: readonly string[]) => Promise<ReadonlyArray<readonly Logits[]>>,
): Promise<string> {
  const lines = text.split("\n");
  const spoken = lines.filter((line) => /\S/u.test(line));
  if (spoken.length === 0) return text;
  const scores = await score(spoken);
  if (scores.length !== spoken.length)
    throw new Error("The cleanup model scored a different number of lines.");
  let next = 0;
  const cleaned = lines.map((line) => {
    if (!/\S/u.test(line)) return line;
    const logits = scores[next]!;
    next += 1;
    const { text: rendered } = decodeLine(
      atomize(line),
      logits,
      cleanup.config,
      cleanup.asr,
      cleanup.terms,
    );
    return cleanup.compounds.join(rendered);
  });
  return normalizeDeveloperTokens(alignEmailHandles(normalizeMixedDotEmails(cleaned.join("\n"))));
}
