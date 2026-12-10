// Ported from Hex (https://github.com/anomalyco/hex), MIT License, Copyright (c) 2026 Christopher Langton.
import { asciiLower, EMAIL_TLDS, trimEnd, trimStart } from "./post.ts";

const SPOKEN_DOT_PRESENT = /[Dd][Oo][Tt]/;

const DEV_FILE_EXTENSIONS = new Set([
  "c",
  "cpp",
  "css",
  "env",
  "gguf",
  "go",
  "graphql",
  "h",
  "hpp",
  "html",
  "java",
  "js",
  "json",
  "jsonl",
  "jsx",
  "kt",
  "lock",
  "lua",
  "md",
  "mdx",
  "ndjson",
  "nix",
  "onnx",
  "plist",
  "proto",
  "py",
  "rb",
  "rs",
  "scss",
  "sh",
  "sql",
  "swift",
  "tf",
  "toml",
  "ts",
  "tsx",
  "wgsl",
  "xcprivacy",
  "yaml",
  "yml",
  "zig",
  "zsh",
]);

const COMPOUND_FILE_MIDDLES = new Set([
  "config",
  "d",
  "gen",
  "generated",
  "min",
  "module",
  "pb",
  "spec",
  "stories",
  "test",
]);

const PROSE_STEM_STOPLIST = new Set(
  (
    "a all also am an and any are as at be been big black blue both but by can connect could did " +
    "do does each eight even every five for four from get got green had has have he her here him " +
    "his how if in into is it its just let little may me might must my nine no nor not of on one " +
    "only onto or our over polka put red say see set seven she should single six small so some " +
    "ten than that the their them then there these they this those three tiny to too two under " +
    "up us use very was we were what when where white who why will with would yet you your"
  ).split(" "),
);

const OPEN_DEV_WRAPPERS = "([{\"'“‘`";
const CLOSE_DEV_PUNCT = ",.?!;:)]}\"'”’`";

const SPOKEN_ONES = new Map([
  ["one", 1],
  ["two", 2],
  ["three", 3],
  ["four", 4],
  ["five", 5],
  ["six", 6],
  ["seven", 7],
  ["eight", 8],
  ["nine", 9],
]);

const SPOKEN_CARDINALS = new Map([
  ["zero", 0],
  ...SPOKEN_ONES,
  ["ten", 10],
  ["eleven", 11],
  ["twelve", 12],
  ["thirteen", 13],
  ["fourteen", 14],
  ["fifteen", 15],
  ["sixteen", 16],
  ["seventeen", 17],
  ["eighteen", 18],
  ["nineteen", 19],
  ["twenty", 20],
  ["thirty", 30],
  ["forty", 40],
  ["fifty", 50],
  ["sixty", 60],
  ["seventy", 70],
  ["eighty", 80],
  ["ninety", 90],
]);

type Piece = readonly [gap: string, token: string];

const splitPreservingSpaces = (line: string) => {
  const pieces: Piece[] = [];
  let cursor = 0;
  const isGap = (index: number) => line[index] === " " || line[index] === "\t";
  while (cursor < line.length) {
    const gapStart = cursor;
    while (cursor < line.length && isGap(cursor)) cursor++;
    const tokStart = cursor;
    while (cursor < line.length && !isGap(cursor)) cursor++;
    if (tokStart < cursor)
      pieces.push([line.slice(gapStart, tokStart), line.slice(tokStart, cursor)]);
    else if (gapStart < cursor) pieces.push([line.slice(gapStart, cursor), ""]);
  }
  return pieces;
};

const isBareDot = (piece: Piece | undefined) =>
  piece !== undefined && piece[0] === " " && asciiLower(piece[1]) === "dot";

const startsWithWrapper = (token: string) => token !== "" && OPEN_DEV_WRAPPERS.includes(token[0]!);

const isNumericVersionSegment = (core: string) => {
  const parts = core.split(".");
  return parts.length <= 2 && parts.every((part) => /^[0-9]{1,4}$/.test(part));
};

const spokenOnesNonzero = (word: string) => SPOKEN_ONES.get(asciiLower(word));

const spokenCardinal = (word: string): readonly [number, boolean] | undefined => {
  const lower = asciiLower(word);
  const hyphen = lower.indexOf("-");
  if (hyphen !== -1) {
    const tens = spokenCardinal(lower.slice(0, hyphen));
    if (tens === undefined || !tens[1]) return undefined;
    const ones = spokenOnesNonzero(lower.slice(hyphen + 1));
    return ones === undefined ? undefined : [tens[0] + ones, false];
  }
  const value = SPOKEN_CARDINALS.get(lower);
  return value === undefined ? undefined : [value, value >= 20];
};

const parseVersionNumberAt = (
  pieces: readonly Piece[],
  at: number,
): readonly [string, number, string] | undefined => {
  const piece = pieces[at];
  if (piece === undefined) return undefined;
  const [gap, raw] = piece;
  if (gap !== " " || raw === "" || startsWithWrapper(raw)) return undefined;
  const core = trimEnd(raw, CLOSE_DEV_PUNCT);
  const trail = raw.slice(core.length);
  if (core === "") return undefined;
  if (isNumericVersionSegment(core)) return [core, 1, trail];
  const cardinal = spokenCardinal(core);
  const next = pieces[at + 1];
  if (
    cardinal !== undefined &&
    cardinal[1] &&
    trail === "" &&
    next !== undefined &&
    next[0] === " " &&
    !startsWithWrapper(next[1])
  ) {
    const nextCore = trimEnd(next[1], CLOSE_DEV_PUNCT);
    const ones = spokenOnesNonzero(nextCore);
    if (ones !== undefined) return [`${cardinal[0] + ones}`, 2, next[1].slice(nextCore.length)];
  }
  return cardinal === undefined ? undefined : [`${cardinal[0]}`, 1, trail];
};

const trySpokenVersion = (
  pieces: readonly Piece[],
  at: number,
): readonly [string, number] | undefined => {
  const firstTok = pieces[at]?.[1];
  if (firstTok === undefined || firstTok === "") return undefined;
  const head = trimStart(firstTok, OPEN_DEV_WRAPPERS);
  const lead = firstTok.slice(0, firstTok.length - head.length);
  let prefix: string;
  let cursor: number;
  const segments: string[] = [];
  if (head === "v" || head === "V" || asciiLower(head) === "version") {
    const major = parseVersionNumberAt(pieces, at + 1);
    if (major === undefined || major[2] !== "") return undefined;
    prefix = head.length === 1 ? head : `${head} `;
    cursor = 1 + major[1];
    segments.push(major[0]);
  } else if (
    (head.startsWith("v") || head.startsWith("V")) &&
    isNumericVersionSegment(head.slice(1))
  ) {
    prefix = head.slice(0, 1);
    cursor = 1;
    segments.push(head.slice(1));
  } else {
    return undefined;
  }
  let dots = 0;
  let finalTrail = "";
  while (dots < 3 && isBareDot(pieces[at + cursor])) {
    const segment = parseVersionNumberAt(pieces, at + cursor + 1);
    if (segment === undefined) break;
    segments.push(segment[0]);
    cursor += 1 + segment[1];
    dots += 1;
    finalTrail = segment[2];
    if (finalTrail !== "") break;
  }
  if (dots === 0) return undefined;
  return [`${lead}${prefix}${segments.join(".")}${finalTrail}`, cursor];
};

const followedBySpokenDomainTld = (pieces: readonly Piece[], dotAt: number, trail: string) => {
  if (trail !== "") return false;
  const tld = pieces[dotAt + 1];
  if (!isBareDot(pieces[dotAt]) || tld === undefined || tld[0] !== " ") return false;
  return EMAIL_TLDS.has(asciiLower(trimEnd(tld[1], CLOSE_DEV_PUNCT)));
};

const isValidFilenameStem = (stem: string) => {
  if (stem === "" || stem.includes("@") || stem.includes("://") || stem.includes("..")) {
    return false;
  }
  const slash = stem.lastIndexOf("/");
  let base = stem;
  if (slash !== -1) {
    if (!/^[A-Za-z0-9_\-./]+$/.test(stem.slice(0, slash))) return false;
    base = stem.slice(slash + 1);
  }
  if (base.length < 2 || base.length > 64) return false;
  if (!/^[A-Za-z0-9_][A-Za-z0-9_\-.]*[A-Za-z0-9]$/.test(base) || !/[A-Za-z]/.test(base)) {
    return false;
  }
  return !PROSE_STEM_STOPLIST.has(asciiLower(base));
};

const isExtensionToken = (piece: Piece | undefined): piece is Piece =>
  piece !== undefined && piece[0] === " " && piece[1] !== "" && !startsWithWrapper(piece[1]);

const trySpokenExtension = (
  pieces: readonly Piece[],
  at: number,
): readonly [string, number] | undefined => {
  const firstTok = pieces[at]?.[1];
  if (firstTok === undefined || firstTok === "") return undefined;
  const stem = trimStart(firstTok, OPEN_DEV_WRAPPERS);
  const lead = firstTok.slice(0, firstTok.length - stem.length);
  const second = pieces[at + 2];
  if (!isValidFilenameStem(stem) || !isBareDot(pieces[at + 1]) || !isExtensionToken(second)) {
    return undefined;
  }
  const tok2 = second[1];
  const midLower = asciiLower(tok2);
  const fourth = pieces[at + 4];
  if (
    COMPOUND_FILE_MIDDLES.has(midLower) &&
    isBareDot(pieces[at + 3]) &&
    isExtensionToken(fourth)
  ) {
    const extCore = trimEnd(fourth[1], CLOSE_DEV_PUNCT);
    const trail = fourth[1].slice(extCore.length);
    const extLower = asciiLower(extCore);
    if (DEV_FILE_EXTENSIONS.has(extLower) && !followedBySpokenDomainTld(pieces, at + 5, trail)) {
      return [`${lead}${stem}.${midLower}.${extLower}${trail}`, 5];
    }
  }
  const extCore = trimEnd(tok2, CLOSE_DEV_PUNCT);
  const trail = tok2.slice(extCore.length);
  const extLower = asciiLower(extCore);
  if (!DEV_FILE_EXTENSIONS.has(extLower) || followedBySpokenDomainTld(pieces, at + 3, trail)) {
    return undefined;
  }
  return [`${lead}${stem}.${extLower}${trail}`, 3];
};

const normalizeDeveloperLine = (line: string) => {
  const pieces = splitPreservingSpaces(line);
  if (pieces.length < 3) return line;
  let out = "";
  let index = 0;
  while (index < pieces.length) {
    const [gap, token] = pieces[index]!;
    const joined = trySpokenVersion(pieces, index) ?? trySpokenExtension(pieces, index);
    if (joined === undefined) {
      out += gap + token;
      index += 1;
    } else {
      out += gap + joined[0];
      index += joined[1];
    }
  }
  return out;
};

export const normalizeDeveloperTokens = (text: string) =>
  SPOKEN_DOT_PRESENT.test(text) ? text.split("\n").map(normalizeDeveloperLine).join("\n") : text;
