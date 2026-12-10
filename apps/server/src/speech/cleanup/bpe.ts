// Ported from Hex (https://github.com/anomalyco/hex), MIT License, Copyright (c) 2026 Christopher Langton.

export type Bpe = {
  readonly merges: ReadonlyMap<number, { readonly rank: number; readonly id: number }>;
  readonly pairBase: number;
  readonly bytes: readonly (number | undefined)[];
  readonly added: ReadonlyMap<string, number>;
  readonly addedPattern: RegExp | undefined;
  readonly cls: number;
  readonly sep: number;
};

export type Window = {
  readonly words: { readonly start: number; readonly end: number };
  readonly inputIds: readonly number[];
  readonly first: readonly number[];
};

const PIECES =
  /'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\p{White_Space}\p{L}\p{N}]+|\p{White_Space}+/gu;
const BLANK = /^\p{White_Space}*$/u;
const encoder = new TextEncoder();

const byteChars = () => {
  let next = 256;
  return Array.from({ length: 256 }, (_, byte) =>
    (byte >= 0x21 && byte <= 0x7e) || (byte >= 0xa1 && byte <= 0xac) || byte >= 0xae
      ? String.fromCodePoint(byte)
      : String.fromCodePoint(next++),
  );
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isId = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 0xffffffff;

const unreadable = (what: string) => new Error(`the cleanup tokenizer is unreadable: ${what}`);
const unsupported = (what: string) => new Error(`the cleanup tokenizer's ${what} is not supported`);

const field = (record: Record<string, unknown>, key: string) =>
  Object.hasOwn(record, key) ? record[key] : undefined;

const typeOf = (value: unknown) => (isRecord(value) ? field(value, "type") : undefined);

const readVocab = (value: unknown) => {
  if (!isRecord(value)) throw unreadable("model.vocab is not an object");
  const vocab = new Map<string, number>();
  let maxId = 0;
  for (const [token, id] of Object.entries(value)) {
    if (!isId(id)) throw unreadable(`model.vocab[${JSON.stringify(token)}] is not an id`);
    vocab.set(token, id);
    maxId = Math.max(maxId, id);
  }
  return { vocab, pairBase: maxId + 1 };
};

const readMerge = (value: unknown, rank: number): readonly [string, string] | undefined => {
  if (typeof value === "string") {
    const space = value.indexOf(" ");
    return space < 0 ? undefined : [value.slice(0, space), value.slice(space + 1)];
  }
  if (Array.isArray(value) && value.length === 2) {
    const [left, right] = value;
    if (typeof left === "string" && typeof right === "string") return [left, right];
  }
  throw unreadable(`model.merges[${rank}] is neither "a b" nor ["a", "b"]`);
};

const readAdded = (value: unknown) => {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw unreadable("added_tokens is not an array");
  return value.map((token, index) => {
    const id = isRecord(token) ? field(token, "id") : undefined;
    const content = isRecord(token) ? field(token, "content") : undefined;
    if (!isId(id) || typeof content !== "string") {
      throw unreadable(`added_tokens[${index}] needs an id and a content`);
    }
    return { id, content };
  });
};

const escapeRegExp = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");

export function parseBpe(tokenizerJson: string): Bpe {
  let file: unknown;
  try {
    file = JSON.parse(tokenizerJson);
  } catch (error) {
    throw unreadable(error instanceof Error ? error.message : String(error));
  }
  if (!isRecord(file)) throw unreadable("it is not an object");
  const model = field(file, "model");
  if (!isRecord(model)) throw unreadable("it has no model");
  const added = readAdded(field(file, "added_tokens"));
  const normalizer = field(file, "normalizer");
  const preTokenizer = field(file, "pre_tokenizer");
  if (typeOf(model) !== "BPE") throw unsupported("model");
  if (normalizer != null && typeOf(normalizer) !== "NFC") throw unsupported("normalizer");
  if (
    !isRecord(preTokenizer) ||
    typeOf(preTokenizer) !== "ByteLevel" ||
    field(preTokenizer, "add_prefix_space") === true ||
    field(preTokenizer, "use_regex") === false
  ) {
    throw unsupported("pre-tokenizer");
  }

  const { vocab, pairBase } = readVocab(field(model, "vocab"));
  const bytes = byteChars().map((ch) => vocab.get(ch));
  if (bytes.slice(0, 0x80).includes(undefined)) {
    throw new Error("the cleanup tokenizer is missing a byte");
  }

  const rawMerges = field(model, "merges");
  if (!Array.isArray(rawMerges)) throw unreadable("model.merges is not an array");
  const merges = new Map<number, { rank: number; id: number }>();
  rawMerges.forEach((raw, rank) => {
    const merge = readMerge(raw, rank);
    if (merge === undefined) return;
    const left = vocab.get(merge[0]);
    const right = vocab.get(merge[1]);
    const id = vocab.get(merge[0] + merge[1]);
    if (left === undefined || right === undefined || id === undefined) return;
    const key = left * pairBase + right;
    if (!merges.has(key)) merges.set(key, { rank, id });
  });

  const special = (name: string) => {
    const token = added.find((candidate) => candidate.content === name);
    if (token === undefined) throw new Error(`the cleanup tokenizer has no ${name}`);
    return token.id;
  };
  const cls = special("[CLS]");
  const sep = special("[SEP]");

  const findable = added
    .filter((token) => !BLANK.test(token.content))
    .map((token) => ({ ...token, size: encoder.encode(token.content).length }))
    .toSorted((a, b) => b.size - a.size);
  const addedIds = new Map<string, number>();
  for (const token of findable) {
    if (!addedIds.has(token.content)) addedIds.set(token.content, token.id);
  }
  const addedPattern =
    findable.length === 0
      ? undefined
      : new RegExp(findable.map((token) => escapeRegExp(token.content)).join("|"), "u");

  return { merges, pairBase, bytes, added: addedIds, addedPattern, cls, sep };
}

const encodePiece = (bpe: Bpe, piece: string, ids: number[]) => {
  const symbols: number[] = [];
  for (const byte of encoder.encode(piece)) {
    const id = bpe.bytes[byte];
    if (id !== undefined) symbols.push(id);
  }
  for (;;) {
    let bestAt = -1;
    let bestRank = Infinity;
    let bestId = 0;
    for (let at = 0; at + 1 < symbols.length; at++) {
      const merge = bpe.merges.get(symbols[at]! * bpe.pairBase + symbols[at + 1]!);
      if (merge !== undefined && merge.rank < bestRank) {
        bestAt = at;
        bestRank = merge.rank;
        bestId = merge.id;
      }
    }
    if (bestAt < 0) break;
    symbols.splice(bestAt, 2, bestId);
  }
  for (const id of symbols) ids.push(id);
};

const encodeText = (bpe: Bpe, text: string, ids: number[]) => {
  for (const piece of text.match(PIECES) ?? []) encodePiece(bpe, piece, ids);
};

export function encodeWord(bpe: Bpe, word: string): number[] {
  const ids: number[] = [];
  let rest = word.normalize("NFC");
  for (;;) {
    const found = bpe.addedPattern?.exec(rest);
    if (found == null) {
      encodeText(bpe, rest, ids);
      return ids;
    }
    encodeText(bpe, rest.slice(0, found.index), ids);
    ids.push(bpe.added.get(found[0])!);
    rest = rest.slice(found.index + found[0].length);
  }
}

export function tokenId(bpe: Bpe, token: string): number | undefined {
  return bpe.added.get(token);
}

export function encodeWindows(
  bpe: Bpe,
  words: readonly string[],
  maxTokens: number,
  prefix: readonly number[],
  overlap: number,
): Window[] {
  const room = Math.max(1, maxTokens - 2 - prefix.length);
  const encoded = words.map((word) => encodeWord(bpe, word).slice(0, room));
  const windows: Window[] = [];
  let start = 0;
  while (start < words.length) {
    const inputIds = [bpe.cls, ...prefix];
    const first: number[] = [];
    let end = start;
    let used = 0;
    while (end < words.length && used + encoded[end]!.length <= room) {
      first.push(inputIds.length);
      inputIds.push(...encoded[end]!);
      used += encoded[end]!.length;
      end++;
    }
    inputIds.push(bpe.sep);
    windows.push({ words: { start, end }, inputIds, first });
    if (end === words.length) break;
    start = Math.max(start + 1, end - Math.min(overlap, Math.max(0, end - start - 1)));
  }
  return windows;
}
