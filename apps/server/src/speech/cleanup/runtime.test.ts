// @effect-diagnostics-next-line nodeBuiltinImport:off -- reads the opt-in model folder.
import * as NodeFS from "node:fs";
import { expect, it } from "vite-plus/test";
import { openCleanupInference } from "./inference.ts";
import { CompoundVocabulary } from "./post.ts";
import { makeCleanupRuntime } from "./runtime.ts";
import { protectedTerms } from "./safety.ts";
import { cleanTranscript } from "./transcript.ts";

const folder = process.env.SUPATERM_CLEANUP_MODEL_DIR;

it.skipIf(!folder)("the published model cleans dictation through the ONNX worker", async () => {
  const read = (name: string) => NodeFS.readFileSync(`${folder}/${name}`, "utf8");
  const runtime = makeCleanupRuntime({
    tokenizer: read("tokenizer.json"),
    runtime: read("runtime.json"),
  });
  const inference = await openCleanupInference(`${folder}/cleanup_tagger_v3.int8.onnx`, () => {});
  try {
    const keep = ["useState", "CloudSync"];
    const clean = (text: string) =>
      cleanTranscript(
        text,
        {
          asr: "qwen3",
          config: runtime.config,
          terms: protectedTerms(keep),
          compounds: CompoundVocabulary.of(keep),
        },
        (lines) => runtime.score(inference, lines, "qwen3", new AbortController().signal),
      );
    for (const [said, written] of [
      [
        "Hey Tim, um, are you available on Friday at 3pm, actually 4pm?",
        "Hey Tim, are you available on Friday at 4pm?",
      ],
      ["We can, uh, ship today.", "We can ship today."],
      ["Keep useState and --no-verify unchanged.", "Keep useState and --no-verify unchanged."],
      ["Switch the Cloud sync client.", "Switch the CloudSync client."],
    ] as const) {
      expect(await clean(said)).toBe(written);
    }
  } finally {
    await inference.close();
  }
});
