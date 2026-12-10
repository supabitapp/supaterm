// Ported from Hex (https://github.com/anomalyco/hex), MIT License, Copyright (c) 2026 Christopher Langton.
import { isCjk } from "./atoms.ts";
import { norm } from "./itn.ts";

export type Action = "keep" | "opener" | "filler" | "restart" | "correction";

export const isDelete = (action: Action): boolean => action !== "keep";

export type ProtectedTerms = ReadonlySet<string>;

const WORD_CHARACTER = /[\p{Alphabetic}\p{N}_]/u;

const bare = (word: string) => {
  const chars = Array.from(word.toLowerCase().normalize("NFC"));
  let start = 0;
  let end = chars.length;
  while (start < end && !(WORD_CHARACTER.test(chars[start]!) || "$#".includes(chars[start]!)))
    start += 1;
  while (end > start && !(WORD_CHARACTER.test(chars[end - 1]!) || chars[end - 1] === "%")) end -= 1;
  return chars.slice(start, end).join("");
};

/** Custom vocabulary as the guard compares it: word by word, ignoring single letters. */
export const protectedTerms = (terms: Iterable<string>): ProtectedTerms =>
  new Set(
    Array.from(terms)
      .flatMap((term) => term.split(/\s+/u))
      .map(bare)
      .filter((word) => Array.from(word).length >= 2),
  );

const NUMERIC = /\p{N}/u;
const ALPHANUMERIC = /[\p{Alphabetic}\p{N}]/u;
const CAMEL = /\p{Lowercase}\p{Uppercase}/u;

export function surfaceLocked(word: string): boolean {
  return (
    Array.from(word).some(isCjk) ||
    /[。、，！？：；@/\\_`-]/u.test(word) ||
    (NUMERIC.test(word) && !/^[0-9]*$/.test(norm(word))) ||
    CAMEL.test(word) ||
    (word.includes(".") && word.split(".").filter((part) => ALPHANUMERIC.test(part)).length > 1)
  );
}

export const caseLocked = (word: string) => surfaceLocked(word) || NUMERIC.test(word);

const NEGATIONS = new Set([
  "no",
  "not",
  "never",
  "none",
  "nothing",
  "nobody",
  "cannot",
  "neither",
  "nor",
  "without",
]);

const apostrophes = (word: string) => norm(word).replaceAll("’", "'");

const isProtected = (word: string, terms: ProtectedTerms) => {
  const plain = apostrophes(word);
  return (
    terms.has(bare(word)) ||
    caseLocked(word) ||
    word.includes("-") ||
    NEGATIONS.has(plain) ||
    plain.endsWith("n't")
  );
};

const QUOTATIVE_LEFT = new Set([
  "am",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "i'm",
  "he's",
  "she's",
  "it's",
  "we're",
  "they're",
  "you're",
  "say",
  "says",
  "said",
  "go",
  "goes",
  "went",
]);
const QUOTATIVE_RIGHT = new Set([
  "i",
  "we",
  "you",
  "he",
  "she",
  "they",
  "it",
  "let's",
  "wait",
  "stop",
  "hey",
  "wow",
  "oh",
  "what",
  "why",
  "how",
]);

const quotative = (words: readonly string[], i: number) =>
  i > 0 &&
  i + 1 < words.length &&
  norm(words[i]!) === "like" &&
  QUOTATIVE_LEFT.has(apostrophes(words[i - 1]!)) &&
  (/^["“‘]/u.test(words[i + 1]!) || QUOTATIVE_RIGHT.has(apostrophes(words[i + 1]!)));

const SUBORDINATORS = new Set(["when", "whenever", "what", "whatever", "if"]);

const subordinateIMean = (words: readonly string[], actions: readonly Action[], i: number) =>
  i > 0 &&
  i + 1 < words.length &&
  actions[i] === "filler" &&
  actions[i + 1] === "filler" &&
  norm(words[i]!) === "i" &&
  norm(words[i + 1]!) === "mean" &&
  ALPHANUMERIC.test(Array.from(words[i - 1]!).at(-1) ?? "") &&
  SUBORDINATORS.has(norm(words[i - 1]!));

/**
 * Reverts a whole deleted run when it would lose a protected word, and restores an
 * all-deleted line. `paired` marks a structurally complete reparandum and cue.
 * Returns how many words were kept back.
 */
export function enforceSafety(
  words: readonly string[],
  actions: Action[],
  paired: readonly boolean[],
  terms: ProtectedTerms,
): number {
  let restored = 0;
  let start = 0;
  while (start < actions.length) {
    if (!isDelete(actions[start]!)) {
      start += 1;
      continue;
    }
    let end = start;
    while (end < actions.length && isDelete(actions[end]!)) end += 1;
    let repeatEnd: number | undefined;
    for (let split = end; split > start; split -= 1) {
      const n = split - start;
      if (
        end + n <= words.length &&
        actions.slice(split, end).every((action) => action === "filler") &&
        actions.slice(end, end + n).every((action) => !isDelete(action)) &&
        words.slice(start, split).every((word, k) => {
          const plain = norm(word);
          return plain !== "" && plain === norm(words[end + k]!);
        }) &&
        !(n === 1 && ["no", "not", "never"].includes(norm(words[start]!)))
      ) {
        repeatEnd = split;
        break;
      }
    }
    let veto = false;
    for (let i = start; i < end && !veto; i += 1) {
      veto =
        (quotative(words, i) && actions[i] === "filler") ||
        (!paired[i] &&
          !(repeatEnd !== undefined && i < repeatEnd) &&
          isProtected(words[i]!, terms));
    }
    if (veto) {
      actions.fill("keep", start, end);
      restored += end - start;
    } else {
      for (let i = start; i < end; i += 1) {
        if (subordinateIMean(words, actions, i)) {
          actions.fill("keep", i, i + 2);
          restored += 2;
        }
      }
    }
    start = end;
  }
  if (actions.every(isDelete)) {
    restored += actions.length;
    actions.fill("keep");
  }
  return restored;
}
