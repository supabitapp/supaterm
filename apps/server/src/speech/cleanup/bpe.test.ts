// @effect-diagnostics-next-line nodeBuiltinImport:off -- reads an optional model folder outside the repo.
import * as NodeFS from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { encodeWindows, encodeWord, parseBpe, tokenId } from "./bpe.ts";
import parity from "./fixtures/tokenizer-parity.json" with { type: "json" };

const byteChars = () => {
  let next = 256;
  return Array.from({ length: 256 }, (_, byte) =>
    (byte >= 0x21 && byte <= 0x7e) || (byte >= 0xa1 && byte <= 0xac) || byte >= 0xae
      ? String.fromCodePoint(byte)
      : String.fromCodePoint(next++),
  );
};

const tinyJson = ({ prefixSpace = false } = {}) => {
  const vocab = Object.fromEntries([
    ...byteChars().map((ch, id) => [ch, id] as const),
    ...["he", "hel", "lo", "hello", "[CLS]", "[SEP]", "[MASK]"].map(
      (token, offset) => [token, 256 + offset] as const,
    ),
  ]);
  return JSON.stringify({
    added_tokens: [
      { id: 260, content: "[CLS]" },
      { id: 261, content: "[SEP]" },
      { id: 262, content: "[MASK]" },
    ],
    normalizer: { type: "NFC" },
    pre_tokenizer: { type: "ByteLevel", add_prefix_space: prefixSpace, use_regex: true },
    model: { type: "BPE", vocab, merges: [["h", "e"], "he l", ["l", "o"], ["hel", "lo"]] },
  });
};

const code = (ch: string) => ch.charCodeAt(0);

describe("parseBpe", () => {
  it("merges a word by rank and splits it like GPT-2", () => {
    const bpe = parseBpe(tinyJson());
    expect(encodeWord(bpe, "hello")).toEqual([259]);
    expect(encodeWord(bpe, "helo")).toEqual([257, code("o")]);
    expect(encodeWord(bpe, "hello's,")).toEqual([259, code("'"), code("s"), code(",")]);
    expect(encodeWord(bpe, "é")).toEqual([0xc3, 0xa9]);
    expect(encodeWord(bpe, "hello[MASK]lo")).toEqual([259, 262, 258]);
    expect(tokenId(bpe, "[MASK]")).toBe(262);
    expect(tokenId(bpe, "hel")).toBeUndefined();
  });

  it("reads a long line in windows of whole words", () => {
    const bpe = parseBpe(tinyJson());
    const words = ["hello", "helo", "hello", "lo"];
    expect(encodeWindows(bpe, words, 5, [], 0)).toEqual([
      { words: { start: 0, end: 2 }, inputIds: [260, 259, 257, 111, 261], first: [1, 2] },
      { words: { start: 2, end: 4 }, inputIds: [260, 259, 258, 261], first: [1, 2] },
    ]);
    expect(encodeWindows(bpe, words, 5, [], 1).map((window) => window.words)).toEqual([
      { start: 0, end: 2 },
      { start: 1, end: 3 },
      { start: 2, end: 4 },
    ]);
    expect(encodeWindows(bpe, ["hello", "lo"], 5, [262], 0)).toEqual([
      { words: { start: 0, end: 2 }, inputIds: [260, 262, 259, 258, 261], first: [2, 3] },
    ]);
    expect(encodeWindows(bpe, [], 512, [], 0)).toEqual([]);
    expect(encodeWindows(bpe, ["helohelohelo"], 5, [], 0)[0]?.inputIds).toHaveLength(5);
  });

  it("refuses a tokenizer the model was not trained with", () => {
    expect(() => parseBpe(tinyJson({ prefixSpace: true }))).toThrow("pre-tokenizer");
    expect(() => parseBpe("{}")).toThrow("unreadable");
    expect(() => parseBpe("not json")).toThrow("unreadable");
  });

  it.skipIf(!process.env.SUPATERM_CLEANUP_MODEL_DIR)(
    "matches Hugging Face on the model's tokenizer",
    () => {
      const bpe = parseBpe(
        NodeFS.readFileSync(`${process.env.SUPATERM_CLEANUP_MODEL_DIR}/tokenizer.json`, "utf8"),
      );
      expect(parity.cases).toHaveLength(20);
      for (const { words, input_ids, first } of parity.cases) {
        expect(encodeWindows(bpe, words, 512, [], 0), JSON.stringify(words)).toEqual([
          { words: { start: 0, end: words.length }, inputIds: input_ids, first },
        ]);
      }
      for (const token of [
        "<asr:qwen3>",
        "<asr:parakeet>",
        "<asr:apple>",
        "<style:prose>",
        "<style:casual>",
      ]) {
        expect(tokenId(bpe, token), token).toBeTypeOf("number");
      }
    },
  );
});
