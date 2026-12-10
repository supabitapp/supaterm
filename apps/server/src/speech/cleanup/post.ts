// Ported from Hex (https://github.com/anomalyco/hex), MIT License, Copyright (c) 2026 Christopher Langton.

const EMAIL_HANDLE =
  /(?<![\p{Alphabetic}\p{M}\p{Nd}\p{Pc}\p{Join_Control}])([A-Za-z]+)\.([A-Za-z]{4,})@([A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?)/gu;

const MIXED_DOT_EMAIL =
  /([A-Za-z][A-Za-z0-9_-]*(?:\.[A-Za-z][A-Za-z0-9_-]*)+)[ \t]+[Aa][Tt][ \t]+([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:(?:\.|[ \t]+[Dd][Oo][Tt][ \t]+)[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+)/gu;

const SPOKEN_DOT = /[ \t]+[Dd][Oo][Tt][ \t]+/gu;

const EMAIL_TLDS = new Set([
  "com",
  "org",
  "net",
  "io",
  "dev",
  "ai",
  "co",
  "app",
  "edu",
  "gov",
  "ly",
  "gg",
  "xyz",
  "me",
  "uk",
  "ca",
  "de",
  "fr",
  "jp",
  "us",
  "au",
  "eu",
  "nl",
  "ch",
  "se",
  "nz",
  "in",
  "br",
  "es",
  "it",
  "info",
  "biz",
]);

const LOCAL_BLOCKED_SUFFIXES = new Set([
  "rs",
  "ts",
  "tsx",
  "js",
  "jsx",
  "py",
  "go",
  "sh",
  "zsh",
  "so",
  "md",
  "mdx",
  "json",
  "jsonl",
  "ndjson",
  "toml",
  "yaml",
  "yml",
  "txt",
  "html",
  "css",
  "scss",
  "sql",
  "swift",
  "kt",
  "java",
  "rb",
  "php",
  "cpp",
  "hpp",
  "c",
  "h",
  "wgsl",
  "onnx",
  "gguf",
  "plist",
  "xcprivacy",
  "proto",
  "graphql",
  "tf",
  "nix",
  "lua",
  "zig",
  "csv",
  "xml",
  "pdf",
  "png",
  "jpg",
  "jpeg",
  "svg",
  "gif",
  "mp3",
  "mp4",
  "wav",
  "zip",
  "tar",
  "gz",
  "dmg",
  "pkg",
  "app",
  "exe",
  "dll",
  "log",
  "env",
  "lock",
  "bak",
  "tmp",
  "cfg",
  "ini",
  "conf",
  "com",
  "org",
  "net",
  "io",
  "dev",
  "ai",
  "edu",
  "gov",
  "xyz",
  "gg",
]);

const OPEN_QUOTES_BRACKETS = "([{\"'“‘";
const CLOSE_PUNCT = ",.?!;:)]}\"'”’";
const COMPOUND_TRAIL = ',.?!;:)]}"”';

const KEBAB_MAX_CHARS = 32;

const KEBAB_PREFIX_STOPLIST = new Set([
  "re",
  "pre",
  "post",
  "non",
  "sub",
  "co",
  "de",
  "un",
  "anti",
  "auto",
  "bi",
  "inter",
  "intra",
  "macro",
  "micro",
  "mid",
  "mini",
  "multi",
  "over",
  "under",
  "out",
  "self",
  "cross",
  "semi",
  "super",
  "ultra",
  "hyper",
  "meta",
  "pseudo",
  "quasi",
  "vice",
  "ex",
  "pro",
  "all",
  "well",
  "ill",
  "high",
  "low",
  "long",
  "short",
  "full",
  "part",
  "real",
  "end",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "twenty",
  "thirty",
  "forty",
  "fifty",
  "sixty",
  "seventy",
  "eighty",
  "ninety",
  "first",
  "second",
  "third",
  "next",
  "last",
  "old",
  "new",
  "good",
  "bad",
  "hard",
  "soft",
  "fast",
  "slow",
  "open",
  "closed",
  "free",
  "read",
  "write",
  "opt",
  "log",
  "sign",
  "check",
  "set",
  "follow",
  "stand",
  "start",
  "break",
  "roll",
  "drop",
  "pick",
  "pop",
  "pull",
  "push",
  "put",
  "cut",
  "run",
  "hand",
  "hands",
  "side",
  "step",
  "day",
  "year",
  "time",
  "user",
  "client",
  "server",
  "fine",
  "top",
  "bottom",
  "left",
  "right",
  "front",
  "back",
  "in",
  "on",
  "up",
  "off",
  "by",
  "to",
  "for",
  "of",
  "at",
  "no",
  "so",
  "as",
]);

const KEBAB_SUFFIX_STOPLIST = new Set([
  "in",
  "out",
  "up",
  "down",
  "on",
  "off",
  "by",
  "to",
  "for",
  "of",
  "at",
  "into",
  "onto",
  "over",
  "under",
  "away",
  "back",
  "through",
  "around",
  "along",
  "apart",
  "aside",
  "ahead",
  "only",
  "free",
  "safe",
  "wise",
  "like",
  "wide",
  "based",
  "driven",
  "oriented",
  "aware",
  "friendly",
  "ready",
  "specific",
  "related",
  "bound",
  "first",
  "last",
  "most",
  "less",
  "more",
  "known",
  "made",
  "built",
  "born",
  "grown",
  "held",
  "kept",
  "left",
  "sent",
  "seen",
  "done",
  "gone",
  "run",
  "set",
  "cut",
  "put",
  "led",
  "fed",
  "paid",
  "said",
  "read",
  "time",
  "term",
  "scale",
  "level",
  "grade",
  "style",
  "type",
  "kind",
  "side",
  "hand",
  "way",
  "day",
  "days",
  "week",
  "weeks",
  "month",
  "months",
  "year",
  "years",
  "hour",
  "hours",
  "minute",
  "minutes",
  "second",
  "seconds",
  "old",
  "new",
  "offs",
  "ups",
  "ins",
  "outs",
  "ons",
]);

const KEBAB_NUMBER_WORDS = new Set([
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
  "twenty",
  "thirty",
  "forty",
  "fifty",
  "sixty",
  "seventy",
  "eighty",
  "ninety",
  "hundred",
  "thousand",
  "half",
  "quarter",
  "first",
  "second",
  "third",
  "fourth",
  "fifth",
]);

const KEBAB_THREE_PART_MIDDLES = new Set([
  "to",
  "by",
  "of",
  "in",
  "on",
  "or",
  "and",
  "for",
  "the",
  "a",
  "an",
  "as",
  "at",
]);

const KNOWN_SHORT_TECH_TERMS = new Set(
  (
    "abi aot api asr ast awk cdn cli cpp cpu cuda deno dns dom env eof ffi gguf git gpu grpc hmac " +
    "hpp ide ipc itn jest jit json jsx jwt lldb llm lua mcp mdx nan nix npm nvim nvme oidc onnx orm " +
    "pnpm rgba rocm rpc saml scp sdk sed simd sql srgb ssh ssl tcp tdt tls tmux toml totp trpc tsx " +
    "udp ulid uri url utf8 uuid vad vite wasm wer wgsl yaml yml zer zig zod zsh zstd"
  ).split(" "),
);

const SHORT_ENGLISH_STOPWORDS = new Set(
  (
    "a act add age ago aid aim air all also am an and any are area arm army art as ask at away " +
    "baby back bad bag ball band bank bar base bath be bear beat bed been bell belt best bet bid " +
    "big bill bird bit blow blue boat body bond bone book born boss both bowl box boy bug burn bus " +
    "busy but buy by cab call calm came camp can cap car card care case cash cast cat cell chat " +
    "chip city club coal coat code cold come cook cool cope copy core cost cow crew crop cry cup " +
    "cut dad dark data date dawn day days dead deal dear debt deep deny desk dial did die diet dig " +
    "dim dip dirt disc disk do does dog done door dose dot down draw drew drop dry dual due dust " +
    "duty each ear earn ease east easy eat edge edit egg else end era even ever exit eye face fact " +
    "fail fair fall fan far farm fast fat fate fear fed fee feed feel feet fell felt few file fill " +
    "film find fine fire firm fish fit five fix flat flew flow fly fog folk food foot for form " +
    "fort four fox free from fuel full fun fund fur gain game gap gas gate gave gear gene get gift " +
    "girl give glad go goal goes gold gone good got gray grew grey grow gulf gum gun guy gym had " +
    "hair half hall ham hand hang hard harm has hat hate have he head hear heat held help hen her " +
    "here hero hey hi high hill him hip hire his hit hold hole home hop hope host hot hour how hug " +
    "huge hung hunt hurt hut i iam ice idea if ill in inch info ink inn into iron is it item its " +
    "jam jar jaw jet job join joy jug jump jury just keen keep kept key kick kid kind king knee " +
    "knew know lack lady laid lake land lane last late law lay lead left leg less let lie life " +
    "lift like line link lip list live load loan lock log long look lose loss lost lot love low " +
    "luck mad made mail main make male man many map mass may me meal mean meat meet men menu mere " +
    "mile milk mill mind mine miss mix mode mom mood moon more most move much mud must my name " +
    "navy near neck need net new news next nice nine no none noon nor nose not note now of off " +
    "oil ok okay old on once one only onto open or oral our out over own pace pack pad page paid " +
    "pain pair palm pan park part pass past path pay peak pen per pet pick pie pig pin pink pipe " +
    "pit plan play plot plug plus poem poet poll pool poor pop port post pot pull pure push put " +
    "quit race rail rain rank rare rate raw read real rear red rely rent rest rice rich rid ride " +
    "ring rise risk road rock rod role roll roof room root rope rose row rub rule run rush sad " +
    "safe said sake sale salt same sand save say sea seat see seed seek seem seen self sell send " +
    "sent set she ship shop shot show shut sick side sign sir sit site six size skin sky slip " +
    "slow snow so soft soil sold sole some son song soon sort soul spot star stay step stop such " +
    "suit sum sun sure sync tab tabs tail take tale talk tall tank tap tape task tax tea team tell " +
    "ten tend term test text than that the them then they thin this thus tide tie tier till time " +
    "tiny tip to toe told toll ton tone too took tool top tour town toy tree trip true try tune " +
    "turn twin two type unit up upon us use used user uses van vary vast very via view vote wage " +
    "wait wake walk wall want war ward warm warn was wash wave way ways we weak wear week well " +
    "went were west wet what when who whom why wide wife wild will win wind wine wing wire wise " +
    "wish with won wood word wore work worn wrap yard yeah year yes yet you your zero zip zone"
  ).split(" "),
);

const SHORT_ALNUM_EXCLUDED_SUFFIXES =
  "st nd rd th am pm ms hz db px kb mb gb tb cm mm km kg mg ml ns us ps s x p m g h w v k b".split(
    " ",
  );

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

const WHITESPACE = /\p{White_Space}/u;
const WHITESPACE_RUN = /\P{White_Space}+/gu;
const EDGE_WHITESPACE = /^\p{White_Space}+|\p{White_Space}+$/gu;
const ALPHABETIC = /\p{Alphabetic}/u;
const ALPHANUMERIC = /[\p{Alphabetic}\p{N}]/u;
const PLAIN_ALNUM = /^[\p{Alphabetic}\p{N}]+$/u;
const UPPERCASE = /\p{Uppercase}/u;
const LOWERCASE = /\p{Lowercase}/u;
const SPOKEN_DOT_PRESENT = /[Dd][Oo][Tt]/;

const chars = (text: string) => Array.from(text);

const trimWhitespace = (text: string) => text.replace(EDGE_WHITESPACE, "");

const asciiLower = (text: string) =>
  text.replace(/[A-Z]/g, (letter) => String.fromCharCode(letter.charCodeAt(0) + 32));

const trimStart = (text: string, set: string) => {
  let start = 0;
  while (start < text.length && set.includes(text[start]!)) start++;
  return text.slice(start);
};

const trimEnd = (text: string, set: string) => {
  let end = text.length;
  while (end > 0 && set.includes(text[end - 1]!)) end--;
  return text.slice(0, end);
};

const charBefore = (text: string, index: number) => {
  if (index <= 0) return undefined;
  const unit = text.charCodeAt(index - 1);
  return unit >= 0xdc00 && unit <= 0xdfff && index >= 2
    ? String.fromCodePoint(text.codePointAt(index - 2)!)
    : text[index - 1];
};

const charAt = (text: string, index: number) => {
  const point = text.codePointAt(index);
  return point === undefined ? undefined : String.fromCodePoint(point);
};

const isTechnicalKebab = (text: string) => {
  if (text.length < 5 || text.length > KEBAB_MAX_CHARS || !text.includes("-")) return false;
  const parts = text.split("-");
  if (parts.length < 2 || parts.length > 3) return false;
  if (!parts.every((part) => /^[a-z]{2,}$/.test(part))) return false;
  if (!parts.some((part) => part.length >= 3)) return false;
  if (parts.some((part) => KEBAB_NUMBER_WORDS.has(part))) return false;
  if (KEBAB_PREFIX_STOPLIST.has(parts[0]!) || KEBAB_SUFFIX_STOPLIST.has(parts.at(-1)!)) {
    return false;
  }
  return !(parts.length === 3 && KEBAB_THREE_PART_MIDDLES.has(parts[1]!));
};

const vocabularyLetters = (text: string) => {
  let out = "";
  for (const ch of text) {
    if (/^[A-Za-z]$/.test(ch)) out += ch.toLowerCase();
    else if (/^[0-9]$/.test(ch) || ch.codePointAt(0)! > 0x7f) out += ch;
  }
  return out;
};

const isShortEnglishStopword = (word: string) => {
  const trimmed = trimWhitespace(word);
  if (trimmed === "") return true;
  if (SHORT_ENGLISH_STOPWORDS.has(asciiLower(trimmed))) return true;
  const letters = vocabularyLetters(trimmed);
  return chars(letters).length <= 1 || SHORT_ENGLISH_STOPWORDS.has(letters);
};

const isKnownShortTechTerm = (word: string) => {
  const trimmed = trimWhitespace(word);
  return (
    /^[A-Za-z0-9]{3,4}$/.test(trimmed) &&
    /[A-Za-z]/.test(trimmed) &&
    KNOWN_SHORT_TECH_TERMS.has(asciiLower(trimmed))
  );
};

const plausibleShortAlnum = (lowerLetters: string) => {
  if (/^[0-9a-fA-F]*$/.test(lowerLetters)) return false;
  return !SHORT_ALNUM_EXCLUDED_SUFFIXES.some((suffix) => {
    if (!lowerLetters.endsWith(suffix)) return false;
    return /^[0-9]+$/.test(lowerLetters.slice(0, -suffix.length));
  });
};

const isCorroboratedShortIdentifier = (term: string) => {
  const trimmed = trimWhitespace(term);
  if (trimmed === "" || WHITESPACE.test(trimmed)) return false;
  const letters = vocabularyLetters(trimmed);
  const len = chars(letters).length;
  const termChars = chars(trimmed);
  const alphaCount = termChars.filter((ch) => ALPHABETIC.test(ch)).length;
  if (len < 3 || len > 4 || alphaCount === 0 || isShortEnglishStopword(trimmed)) return false;
  if (isKnownShortTechTerm(trimmed)) return true;
  const hasUpper = termChars.some((ch) => UPPERCASE.test(ch));
  const hasLower = termChars.some((ch) => LOWERCASE.test(ch));
  const innerUpper = termChars.slice(1).some((ch) => UPPERCASE.test(ch));
  if ((innerUpper && hasLower) || (hasUpper && !hasLower && alphaCount >= 3)) return true;
  return /[0-9]/.test(trimmed) ? plausibleShortAlnum(letters) : false;
};

const isPlainAlnum = (token: string) => PLAIN_ALNUM.test(token);

const alnumLower = (text: string) =>
  chars(text)
    .filter((ch) => ALPHANUMERIC.test(ch))
    .map((ch) => ch.toLowerCase())
    .join("");

const addTerm = (byAlnum: Map<string, string>, raw: string, saved: boolean) => {
  const term = trimWhitespace(raw);
  if (term === "" || WHITESPACE.test(term) || /[@/\\:]/.test(term)) return;
  const termChars = chars(term);
  const mixedCase =
    termChars.slice(1).some((ch) => UPPERCASE.test(ch)) &&
    termChars.some((ch) => LOWERCASE.test(ch));
  const shortAlnumId =
    /[0-9]/.test(term) &&
    termChars.some((ch) => ALPHABETIC.test(ch)) &&
    isCorroboratedShortIdentifier(term);
  if (!saved && !(shortAlnumId && isPlainAlnum(term))) return;
  const hyphenated =
    term.includes("-") &&
    !term.startsWith("-") &&
    !term.endsWith("-") &&
    (mixedCase || isTechnicalKebab(term));
  if (!mixedCase && !hyphenated && !shortAlnumId) return;
  const key = alnumLower(term);
  const len = chars(key).length;
  if (len >= 5 || (len >= 3 && len <= 4 && !isShortEnglishStopword(key))) {
    if (!byAlnum.has(key)) byAlnum.set(key, term);
  }
};

export class CompoundVocabulary {
  private readonly byAlnum: ReadonlyMap<string, string>;

  private constructor(byAlnum: ReadonlyMap<string, string>) {
    this.byAlnum = byAlnum;
  }

  static of(saved: Iterable<string>, screen: Iterable<string> = []): CompoundVocabulary {
    const byAlnum = new Map<string, string>();
    for (const raw of saved) addTerm(byAlnum, raw, true);
    for (const raw of screen) addTerm(byAlnum, raw, false);
    return new CompoundVocabulary(byAlnum);
  }

  join(rendered: string): string {
    if (this.byAlnum.size === 0 || rendered === "") return rendered;
    return rendered
      .split("\n")
      .map((subline) => this.joinSubline(subline))
      .join("\n");
  }

  private joinSubline(line: string) {
    const trimmed = trimStart(line, " ");
    if (trimmed === "") return line;
    const tokens = trimmed.split(" ");
    const out: string[] = [];
    let index = 0;
    while (index < tokens.length) {
      let matched: readonly [string, number] | undefined;
      for (const span of [3, 2]) {
        if (index + span > tokens.length) continue;
        const joined = this.trySpan(tokens.slice(index, index + span));
        if (joined !== undefined) {
          matched = [joined, span];
          break;
        }
      }
      if (matched === undefined) {
        out.push(tokens[index]!);
        index += 1;
      } else {
        out.push(matched[0]);
        index += matched[1];
      }
    }
    return line.slice(0, line.length - trimmed.length) + out.join(" ");
  }

  private trySpan(span: readonly string[]) {
    const first = span[0]!;
    const firstCore = trimStart(first, OPEN_QUOTES_BRACKETS);
    const lead = first.slice(0, first.length - firstCore.length);
    if (!isPlainAlnum(firstCore)) return undefined;
    const middles = span.slice(1, -1);
    if (!middles.every(isPlainAlnum)) return undefined;
    const last = span.at(-1)!;
    const trimmedLast = trimEnd(last, COMPOUND_TRAIL);
    const trail = last.slice(trimmedLast.length);
    const possessive = trimmedLast.endsWith("'s") ? "'s" : trimmedLast.endsWith("’s") ? "’s" : "";
    const lastCore = trimmedLast.slice(0, trimmedLast.length - possessive.length);
    if (!isPlainAlnum(lastCore)) return undefined;
    const cores = [firstCore, ...middles, lastCore];
    const key = cores.map(alnumLower).join("");
    if (chars(key).length < 5) {
      const hasProseWord = cores.some(
        (core) => chars(core).length >= 2 && isShortEnglishStopword(core),
      );
      const allSingleChars = cores.every((core) => chars(core).length === 1);
      if (hasProseWord || (allSingleChars && cores.length < 3)) return undefined;
    }
    const canonical = this.byAlnum.get(key);
    return canonical === undefined ? undefined : `${lead}${canonical}${possessive}${trail}`;
  }
}

const isTitleName = (word: string, minChars: number) => {
  const [first, ...rest] = chars(word);
  if (first === undefined || !ALPHABETIC.test(first) || !UPPERCASE.test(first)) return false;
  if (!rest.every((ch) => ALPHABETIC.test(ch) && LOWERCASE.test(ch))) return false;
  return rest.length + 1 >= minChars;
};

const editDistance = (left: string, right: string) => {
  const rightChars = chars(right);
  let prev = Array.from({ length: rightChars.length + 1 }, (_, index) => index);
  let curr = Array.from({ length: rightChars.length + 1 }, () => 0);
  chars(left).forEach((lc, i) => {
    curr[0] = i + 1;
    rightChars.forEach((rc, j) => {
      const cost = lc === rc ? 0 : 1;
      curr[j + 1] = Math.min(prev[j + 1]! + 1, curr[j]! + 1, prev[j]! + cost);
    });
    [prev, curr] = [curr, prev];
  });
  return prev[rightChars.length]!;
};

const matchCase = (template: string, lowerValue: string) => {
  const templateChars = chars(template);
  if (templateChars.every((ch) => UPPERCASE.test(ch))) return lowerValue.toUpperCase();
  const [head, ...tail] = templateChars;
  if (head !== undefined && UPPERCASE.test(head) && tail.every((ch) => LOWERCASE.test(ch))) {
    const [first, ...others] = chars(lowerValue);
    if (first !== undefined) return first.toUpperCase() + others.join("");
  }
  return lowerValue;
};

export const normalizeMixedDotEmails = (text: string) => {
  if (!text.includes(".")) return text;
  let out = "";
  let last = 0;
  for (const caps of text.matchAll(MIXED_DOT_EMAIL)) {
    const start = caps.index;
    const end = start + caps[0].length;
    const before = charBefore(text, start);
    const after = charAt(text, end);
    const leftOk =
      before === undefined || WHITESPACE.test(before) || OPEN_QUOTES_BRACKETS.includes(before);
    const rightOk = after === undefined || WHITESPACE.test(after) || CLOSE_PUNCT.includes(after);
    if (!leftOk || !rightOk) continue;
    const localLower = caps[1]!.toLowerCase();
    const segments = localLower.split(".");
    if (!segments.some((segment) => segment.length >= 2)) continue;
    if (LOCAL_BLOCKED_SUFFIXES.has(segments.at(-1)!)) continue;
    const domainLower = caps[2]!.replace(SPOKEN_DOT, ".").toLowerCase();
    const dot = domainLower.lastIndexOf(".");
    if (dot === -1 || !EMAIL_TLDS.has(domainLower.slice(dot + 1))) continue;
    out += `${text.slice(last, start)}${localLower}@${domainLower}`;
    last = end;
  }
  return last === 0 ? text : out + text.slice(last);
};

export const alignEmailHandles = (text: string) => {
  if (!text.includes("@")) return text;
  const tokens = Array.from(text.matchAll(WHITESPACE_RUN), (match) => match[0]);
  const spokenNames: (readonly [string, string])[] = [];
  for (let index = 1; index < tokens.length; index++) {
    const firstRaw = trimStart(tokens[index - 1]!, OPEN_QUOTES_BRACKETS);
    if (!isTitleName(firstRaw, 3)) continue;
    const secondTrimmed = trimEnd(tokens[index]!, CLOSE_PUNCT);
    const secondRaw =
      secondTrimmed.endsWith("'s") || secondTrimmed.endsWith("’s")
        ? secondTrimmed.slice(0, -2)
        : secondTrimmed;
    if (!isTitleName(secondRaw, 4)) continue;
    const first = firstRaw.toLowerCase();
    const second = secondRaw.toLowerCase();
    if (!spokenNames.some(([f, l]) => f === first && l === second)) {
      spokenNames.push([first, second]);
    }
  }
  if (spokenNames.length === 0) return text;
  return text.replace(
    EMAIL_HANDLE,
    (whole: string, rawFirst: string, rawLast: string, domain: string) => {
      const firstLower = rawFirst.toLowerCase();
      const lastLower = rawLast.toLowerCase();
      if (spokenNames.some(([f, l]) => f === firstLower && l === lastLower)) return whole;
      let candidate: string | undefined;
      for (const [f, l] of spokenNames) {
        if (f === firstLower && editDistance(lastLower, l) === 1) {
          if (candidate !== undefined && candidate !== l) return whole;
          candidate = l;
        }
      }
      return candidate === undefined
        ? whole
        : `${rawFirst}.${matchCase(rawLast, candidate)}@${domain}`;
    },
  );
};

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

export function finishCleanup(text: string): string {
  return normalizeDeveloperTokens(alignEmailHandles(normalizeMixedDotEmails(text)));
}
