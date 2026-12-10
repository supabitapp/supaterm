// Ported from Hex (https://github.com/anomalyco/hex), MIT License, Copyright (c) 2026 Christopher Langton.

export type ItnKind = "number" | "email" | "url" | "code" | "unit";

const U128_MAX = (1n << 128n) - 1n;

const ONES = new Map<string, bigint>([
  ["zero", 0n],
  ["oh", 0n],
  ["one", 1n],
  ["two", 2n],
  ["three", 3n],
  ["four", 4n],
  ["five", 5n],
  ["six", 6n],
  ["seven", 7n],
  ["eight", 8n],
  ["nine", 9n],
  ["ten", 10n],
  ["eleven", 11n],
  ["twelve", 12n],
  ["thirteen", 13n],
  ["fourteen", 14n],
  ["fifteen", 15n],
  ["sixteen", 16n],
  ["seventeen", 17n],
  ["eighteen", 18n],
  ["nineteen", 19n],
]);

const TENS = new Map<string, bigint>([
  ["twenty", 20n],
  ["thirty", 30n],
  ["forty", 40n],
  ["fifty", 50n],
  ["sixty", 60n],
  ["seventy", 70n],
  ["eighty", 80n],
  ["ninety", 90n],
]);

const SCALES = new Map<string, bigint>([
  ["thousand", 1_000n],
  ["million", 1_000_000n],
  ["billion", 1_000_000_000n],
]);

const ORDINALS = new Map<string, readonly [bigint, string]>([
  ["first", [1n, "st"]],
  ["second", [2n, "nd"]],
  ["third", [3n, "rd"]],
  ["fourth", [4n, "th"]],
  ["fifth", [5n, "th"]],
  ["sixth", [6n, "th"]],
  ["seventh", [7n, "th"]],
  ["eighth", [8n, "th"]],
  ["ninth", [9n, "th"]],
  ["tenth", [10n, "th"]],
  ["eleventh", [11n, "th"]],
  ["twelfth", [12n, "th"]],
  ["thirteenth", [13n, "th"]],
  ["fourteenth", [14n, "th"]],
  ["fifteenth", [15n, "th"]],
  ["sixteenth", [16n, "th"]],
  ["seventeenth", [17n, "th"]],
  ["eighteenth", [18n, "th"]],
  ["nineteenth", [19n, "th"]],
  ["twentieth", [20n, "th"]],
  ["thirtieth", [30n, "th"]],
  ["fortieth", [40n, "th"]],
  ["fiftieth", [50n, "th"]],
  ["sixtieth", [60n, "th"]],
  ["seventieth", [70n, "th"]],
  ["eightieth", [80n, "th"]],
  ["ninetieth", [90n, "th"]],
]);

const CURRENCIES = new Map([
  ["dollar", "$"],
  ["dollars", "$"],
  ["buck", "$"],
  ["bucks", "$"],
  ["euro", "€"],
  ["euros", "€"],
  ["pound", "£"],
  ["pounds", "£"],
]);

const UNITS = new Map([
  ["millisecond", "millisecond"],
  ["milliseconds", "milliseconds"],
  ["ms", "ms"],
  ["second", "second"],
  ["seconds", "seconds"],
  ["sec", "s"],
  ["secs", "s"],
  ["minute", "minute"],
  ["minutes", "minutes"],
  ["min", "min"],
  ["mins", "min"],
  ["hour", "hour"],
  ["hours", "hours"],
  ["hr", "hr"],
  ["hrs", "hrs"],
  ["kilogram", "kg"],
  ["kilograms", "kg"],
  ["kilo", "kg"],
  ["kilos", "kg"],
  ["gram", "g"],
  ["grams", "g"],
  ["milligram", "milligram"],
  ["milligrams", "milligrams"],
  ["pound", "lb"],
  ["pounds", "lb"],
  ["ounce", "oz"],
  ["ounces", "oz"],
  ["kilometer", "km"],
  ["kilometers", "km"],
  ["kilometre", "km"],
  ["kilometres", "km"],
  ["meter", "m"],
  ["meters", "m"],
  ["metre", "m"],
  ["metres", "m"],
  ["centimeter", "cm"],
  ["centimeters", "cm"],
  ["millimeter", "mm"],
  ["millimeters", "mm"],
  ["mile", "mi"],
  ["miles", "mi"],
  ["foot", "ft"],
  ["feet", "ft"],
  ["inch", "in"],
  ["inches", "in"],
  ["byte", "B"],
  ["bytes", "B"],
  ["kilobyte", "KB"],
  ["kilobytes", "KB"],
  ["megabyte", "MB"],
  ["megabytes", "MB"],
  ["meg", "MB"],
  ["megs", "MB"],
  ["gigabyte", "GB"],
  ["gigabytes", "GB"],
  ["gig", "GB"],
  ["gigs", "GB"],
  ["terabyte", "TB"],
  ["terabytes", "TB"],
  ["hertz", "Hz"],
  ["kilohertz", "kHz"],
  ["megahertz", "MHz"],
  ["gigahertz", "GHz"],
  ["watt", "W"],
  ["watts", "W"],
  ["kilowatt", "kW"],
  ["kilowatts", "kW"],
  ["volt", "V"],
  ["volts", "V"],
  ["amp", "A"],
  ["amps", "A"],
  ["pixel", "px"],
  ["pixels", "px"],
  ["mph", "mph"],
]);

const SYMBOLS = new Map([
  ["at", "@"],
  ["dot", "."],
  ["period", "."],
  ["point", "."],
  ["slash", "/"],
  ["backslash", "\\"],
  ["colon", ":"],
  ["dash", "-"],
  ["hyphen", "-"],
  ["minus", "-"],
  ["underscore", "_"],
  ["plus", "+"],
  ["hash", "#"],
  ["pound", "#"],
  ["question", "?"],
  ["equals", "="],
  ["ampersand", "&"],
  ["tilde", "~"],
]);

const WEB_TLDS = new Set([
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
  "sh",
  "so",
  "to",
]);

const INTEGER = /^(?:\p{Nd}{1,3}(?:,\p{Nd}{3})+|\p{Nd}+)$/u;
const DIGITS = /^\p{Nd}+$/u;
const DIGIT = /^\p{Nd}$/u;
const DECIMAL = /^(?:\p{Nd}{1,3}(?:,\p{Nd}{3})+|\p{Nd}+)\.\p{Nd}+$/u;
const WRITTEN =
  /^(?:[$€£]?\p{Nd}[\p{Nd},]*(?:\.\p{Nd}+)?(?:%|k|st|nd|rd|th)?|\p{Nd}{1,2}:\p{Nd}{2}(?:am|pm)?)$/u;
const HOST_TLD = /[a-z0-9]\.([a-z]{2,})$/u;
const CODE_MARK = /[_/\-.:@#=~+]/u;
const IDENTIFIER = /^[a-z][a-z0-9]*$/u;
const LEAD = /^[([{"“‘—–]+/u;
const TRAIL = /[,.?!:;)\]}”’"]+$/u;
const ALPHABETIC = /^\p{Alphabetic}$/u;

const NORM_EDGES = "\"'()[]{}“”‘’`";
const NORM_TRAIL = ",.?!;:";

const checked = (value: bigint) => (value > U128_MAX ? undefined : value);

const parseU128 = (text: string) => (/^[0-9]+$/.test(text) ? checked(BigInt(text)) : undefined);

const ones = (word: string) => ONES.get(word);

const isDigitWord = (word: string) => {
  const value = ones(word);
  return value !== undefined && value < 10n;
};

const digitWord = (word: string) => (isDigitWord(word) ? ones(word) : undefined);

export const isAmountWord = (word: string) => UNITS.has(word) || CURRENCIES.has(word);

const trimStart = (text: string, chars: string) => {
  let start = 0;
  while (start < text.length && chars.includes(text[start]!)) start++;
  return text.slice(start);
};

const trimEnd = (text: string, chars: string) => {
  let end = text.length;
  while (end > 0 && chars.includes(text[end - 1]!)) end--;
  return text.slice(0, end);
};

export function norm(token: string): string {
  return trimEnd(trimEnd(trimStart(token, NORM_EDGES), NORM_EDGES), NORM_TRAIL).toLowerCase();
}

const norms = (tokens: readonly string[]) =>
  tokens.flatMap((token) => {
    const word = norm(token);
    return word === "" ? [] : [word];
  });

const parseDigits = (text: string) => parseU128(text.replaceAll(",", ""));

const grouped = (value: bigint) => {
  const digits = value.toString();
  let out = "";
  for (let index = 0; index < digits.length; index++) {
    if (index > 0 && (digits.length - index) % 3 === 0) out += ",";
    out += digits[index];
  }
  return out;
};

const pad2 = (value: bigint) => value.toString().padStart(2, "0");

const isDigitString = (words: readonly string[]) =>
  words.length >= 2 && words.every((word) => isDigitWord(word) || DIGIT.test(word));

const digitString = (words: readonly string[]) =>
  words.map((word) => digitWord(word)?.toString() ?? word).join("");

type Last = "one" | "teen" | "ten" | "hundred" | "scale" | "num";

const intWords = (words: readonly string[]): bigint | undefined => {
  if (words.length === 0) return undefined;
  if (words.length === 1 && INTEGER.test(words[0]!)) return parseDigits(words[0]!);
  if (isDigitString(words)) return undefined;
  let total = 0n;
  let current = 0n;
  let last: Last | undefined;
  let any = false;
  for (const word of words) {
    if (word === "and") {
      if (!any || (last !== "hundred" && last !== "scale")) return undefined;
      continue;
    }
    const one = ones(word);
    const ten = TENS.get(word);
    if (DIGITS.test(word)) {
      if (last !== undefined) return undefined;
      const value = parseU128(word);
      if (value === undefined) return undefined;
      current = value;
      last = "num";
    } else if (one !== undefined) {
      if (word === "oh" || last === "one" || last === "teen" || last === "num") return undefined;
      if (last === "ten" && one >= 10n) return undefined;
      const sum = checked(current + one);
      if (sum === undefined) return undefined;
      current = sum;
      last = one >= 10n ? "teen" : "one";
    } else if (ten !== undefined) {
      if (last === "one" || last === "teen" || last === "ten" || last === "num") return undefined;
      const sum = checked(current + ten);
      if (sum === undefined) return undefined;
      current = sum;
      last = "ten";
    } else if (word === "hundred") {
      if (last === "hundred") return undefined;
      if (current === 0n) current = 100n;
      else if (current < 100n) current *= 100n;
      else return undefined;
      last = "hundred";
    } else {
      const scale = SCALES.get(word);
      if (scale === undefined || last === "scale") return undefined;
      const scaled = checked((current > 1n ? current : 1n) * scale);
      if (scaled === undefined) return undefined;
      const sum = checked(total + scaled);
      if (sum === undefined) return undefined;
      total = sum;
      current = 0n;
      last = "scale";
    }
    any = true;
  }
  return any ? checked(total + current) : undefined;
};

interface Parsed {
  readonly whole: bigint | undefined;
  readonly written: string;
}

const numberValue = (words: readonly string[]): Parsed | undefined => {
  if (words.length === 0) return undefined;
  if (words.length === 1 && DECIMAL.test(words[0]!)) {
    return { whole: undefined, written: words[0]!.replaceAll(",", "") };
  }
  const point = words.indexOf("point");
  if (point !== -1) {
    const left = words.slice(0, point);
    const right = words.slice(point + 1);
    if (right.length === 0) return undefined;
    const leftValue = left.length === 0 ? 0n : intWords(left);
    if (leftValue === undefined) return undefined;
    let fraction = "";
    for (const word of right) {
      const digit = digitWord(word);
      if (digit !== undefined) fraction += digit.toString();
      else if (DIGITS.test(word)) fraction += word;
      else return undefined;
    }
    return { whole: undefined, written: `${leftValue}.${fraction}` };
  }
  const value = intWords(words);
  return value === undefined ? undefined : { whole: value, written: value.toString() };
};

const amount = (symbol: string, parsed: Parsed) => {
  if (parsed.whole === undefined) return `${symbol}${parsed.written}`;
  return parsed.whole >= 1000n ? `${symbol}${grouped(parsed.whole)}` : `${symbol}${parsed.whole}`;
};

const hour = (word: string) => {
  const value = intWords([word]);
  return value !== undefined && value >= 1n && value <= 12n ? value : undefined;
};

const time = (words: readonly string[]): string | undefined => {
  if (words.length < 2) return undefined;
  const core = [...words];
  let ampm = "";
  const final = core.at(-1);
  if (final === "am" || final === "pm" || final === "a.m" || final === "p.m") {
    ampm = (core.pop() ?? "").replaceAll(".", "");
  } else if (
    core.length >= 3 &&
    core.at(-1) === "m" &&
    (core.at(-2) === "a" || core.at(-2) === "p")
  ) {
    ampm = `${core.at(-2)}m`;
    core.length -= 2;
  }
  if (core.length === 0) return undefined;
  const anchor = core.at(-1);
  const clockAnchor =
    anchor === "hours" || anchor === "local" || anchor === "utc" || anchor === "gmt";
  if (clockAnchor) core.pop();
  const suffixed = (text: string) => (ampm === "" ? text : `${text} ${ampm}`);
  if (core.length === 2 && core[1] === "o'clock") {
    const hh = hour(core[0]!);
    return hh === undefined ? undefined : suffixed(`${hh}:00`);
  }
  if (ampm !== "" && core.length === 1) {
    const hh = hour(core[0]!);
    return hh === undefined ? undefined : `${hh} ${ampm}`;
  }
  if (core.length < 2) return undefined;
  const split =
    core.length >= 3 && core[0] === "twenty" && ["one", "two", "three"].includes(core[1]!) ? 2 : 1;
  let hh: bigint | undefined;
  if (ampm === "") {
    hh = intWords(core.slice(0, split));
    if (hh !== undefined && hh > 23n) hh = undefined;
  } else {
    hh = hour(core[0]!);
  }
  if (hh === undefined) return undefined;
  if (ampm === "" && !clockAnchor && (hh === 19n || hh === 20n)) return undefined;
  const rest = core.slice(split);
  if (rest[0] === "oh" && rest.length === 2) {
    if (ampm === "") return undefined;
    const mm = intWords(rest.slice(1));
    if (mm === undefined || mm < 1n || mm > 9n) return undefined;
    return `${hh}:${pad2(mm)} ${ampm}`;
  }
  const explicitMinutes = rest.length === 1 && /^[0-9]{2}$/.test(rest[0]!);
  const mm = intWords(rest);
  if (mm === undefined || mm > 59n || !(explicitMinutes || mm >= 10n)) return undefined;
  return suffixed(`${hh}:${pad2(mm)}`);
};

const number = (tokens: readonly string[]): string | undefined => {
  const words = norms(tokens);
  const count = words.length;
  if (count === 0) return undefined;
  if (count === 1 && WRITTEN.test(words[0]!)) return tokens[0];
  const lastWord = words[count - 1]!;
  if (count >= 4 && (lastWord === "cent" || lastWord === "cents")) {
    const at = words.findIndex((word) => CURRENCIES.has(word));
    if (at > 0) {
      const symbol = CURRENCIES.get(words[at]!) ?? "";
      let cents = words.slice(at + 1, count - 1);
      if (cents[0] === "and") cents = cents.slice(1);
      const whole = intWords(words.slice(0, at));
      const centsValue = intWords(cents);
      if (whole !== undefined && centsValue !== undefined && centsValue < 100n) {
        const written = whole >= 1000n ? grouped(whole) : whole.toString();
        return `${symbol}${written}.${pad2(centsValue)}`;
      }
    }
  }
  const currency = CURRENCIES.get(lastWord);
  if (count >= 2 && currency !== undefined) {
    const parsed = numberValue(words.slice(0, count - 1));
    if (parsed !== undefined) return amount(currency, parsed);
  }
  if (count >= 2 && (lastWord === "percent" || lastWord === "percentage")) {
    const parsed = numberValue(words.slice(0, count - 1));
    if (parsed !== undefined) return `${parsed.written}%`;
  }
  const clock = time(words);
  if (clock !== undefined) return clock;
  const ordinal = ORDINALS.get(lastWord);
  if (ordinal !== undefined) {
    const [value, suffix] = ordinal;
    if (count === 1) return `${value}${suffix}`;
    const prefix = intWords(words.slice(0, count - 1));
    if (prefix !== undefined) {
      const sum = checked(prefix + value);
      return sum === undefined ? undefined : `${sum}${suffix}`;
    }
  }
  if (count >= 2 && (lastWord === "k" || lastWord === "grand")) {
    const value = intWords(words.slice(0, count - 1));
    if (value !== undefined) return `${value}k`;
  }
  if (isDigitString(words)) return digitString(words);
  if (count >= 3 && words[count - 2] === "oh") {
    const digit = digitWord(lastWord) ?? (DIGIT.test(lastWord) ? parseU128(lastWord) : undefined);
    const prefix = intWords(words.slice(0, count - 2));
    if (prefix !== undefined && digit !== undefined && prefix >= 10n && prefix <= 99n) {
      return `${prefix}0${digit}`;
    }
  }
  return numberValue(words)?.written;
};

const unit = (tokens: readonly string[]): string | undefined => {
  const words = norms(tokens);
  const count = words.length;
  if (count < 2) return undefined;
  const lastWord = words[count - 1]!;
  if (
    count >= 3 &&
    (words[count - 2] === "degree" || words[count - 2] === "degrees") &&
    (lastWord === "fahrenheit" || lastWord === "celsius")
  ) {
    const parsed = numberValue(words.slice(0, count - 2));
    if (parsed !== undefined) {
      return `${parsed.written} ${lastWord === "fahrenheit" ? "°F" : "°C"}`;
    }
  }
  const written = UNITS.get(lastWord);
  if (written === undefined) return undefined;
  const parsed = numberValue(words.slice(0, count - 1));
  if (parsed === undefined) return undefined;
  if (
    ["second", "minute", "hour", "milligram"].includes(lastWord) &&
    parsed.whole !== undefined &&
    parsed.whole !== 1n
  ) {
    return undefined;
  }
  return `${parsed.written} ${written}`;
};

const symbolJoin = (words: readonly string[]) => {
  let out = "";
  let index = 0;
  while (index < words.length) {
    const word = words[index]!;
    const next = words[index + 1];
    if (word === "forward" && next === "slash") {
      out += "/";
      index += 2;
      continue;
    }
    if (word === "colon" && next === "colon") {
      out += "::";
      index += 2;
      continue;
    }
    out += SYMBOLS.get(word) ?? word;
    index += 1;
  }
  return out;
};

const email = (tokens: readonly string[]): string | undefined => {
  const words = norms(tokens);
  if (words.length === 0) return undefined;
  const at = words.indexOf("at");
  if (at === -1 && !words.join("").includes("@")) return undefined;
  if (at !== -1) {
    const local = words.slice(0, at);
    const prose = local.some(
      (word, index) => index > 0 && !SYMBOLS.has(local[index - 1]!) && !SYMBOLS.has(word),
    );
    if (local.length === 0 || prose) return undefined;
  }
  const joined = symbolJoin(words);
  if (joined.split("@").length !== 2) return undefined;
  const sign = joined.indexOf("@");
  const localPart = joined.slice(0, sign);
  const domain = joined.slice(sign + 1);
  if (localPart === "" || !domain.includes(".")) return undefined;
  const tld = Array.from(domain.slice(domain.lastIndexOf(".") + 1));
  if (tld.length < 2 || !tld.every((ch) => ALPHABETIC.test(ch))) return undefined;
  return joined;
};

const url = (tokens: readonly string[]): string | undefined => {
  const words = norms(tokens);
  if (words.length === 0) return undefined;
  const joined = symbolJoin(words);
  const scheme = ["http://", "https://", "www."].some((prefix) => joined.startsWith(prefix));
  const host = joined.split("/")[0] ?? "";
  const tld = HOST_TLD.exec(host)?.[1];
  const bare =
    tld !== undefined && WEB_TLDS.has(tld) && (joined.includes("/") || words.includes("dot"));
  return scheme || bare ? joined : undefined;
};

const code = (tokens: readonly string[]): string | undefined => {
  const words = norms(tokens);
  if (words.length === 0) return undefined;
  if (words.some((word) => SYMBOLS.has(word) || word === "forward")) {
    const joined = symbolJoin(words);
    return CODE_MARK.test(joined) ? joined : undefined;
  }
  if (words.length >= 2 && words.length <= 6 && words.every((word) => IDENTIFIER.test(word))) {
    return words
      .slice(1)
      .reduce((out, word) => out + word[0]!.toUpperCase() + word.slice(1), words[0]!);
  }
  return undefined;
};

export function formatSpan(kind: ItnKind, tokens: readonly string[]): string | undefined {
  switch (kind) {
    case "number":
      return number(tokens);
    case "unit":
      return unit(tokens);
    case "email":
      return email(tokens);
    case "url":
      return url(tokens);
    case "code":
      return code(tokens);
  }
}

export function formatWithPunctuation(
  kind: ItnKind,
  tokens: readonly string[],
): string | undefined {
  const cores = [...tokens];
  const first = cores[0];
  if (first === undefined) return formatSpan(kind, cores);
  let lead = "";
  const leadFound = LEAD.exec(first)?.[0];
  if (leadFound !== undefined && leadFound.length < first.length) {
    lead = leadFound;
    cores[0] = first.slice(leadFound.length);
  }
  const lastIndex = cores.length - 1;
  const last = cores[lastIndex]!;
  let trail = "";
  const trailFound = TRAIL.exec(last);
  if (trailFound !== null && trailFound[0].length < last.length) {
    trail = trailFound[0];
    cores[lastIndex] = last.slice(0, trailFound.index);
  }
  const formatted = formatSpan(kind, cores);
  return formatted === undefined ? undefined : `${lead}${formatted}${trail}`;
}
