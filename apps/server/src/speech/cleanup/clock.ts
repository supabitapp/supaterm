// Ported from Hex (https://github.com/anomalyco/hex), MIT License, Copyright (c) 2026 Christopher Langton.

import { isAmountWord, norm } from "./itn.ts";

const CLOCK_DOT = /^([("'[]*)(\p{Nd}{1,2})\.([0-5]\p{Nd})(am|pm)?([,.?!;:)"'\]]*)$/iu;
const WORD = /\P{White_Space}+/gu;

const LEADS = new Set([
  "at",
  "by",
  "around",
  "until",
  "till",
  "til",
  "before",
  "after",
  "from",
  "between",
]);
const MERIDIEMS = new Set(["am", "pm", "a.m", "p.m", "a.m.", "p.m."]);
const AMOUNT_LEADS = new Set([
  "priced",
  "trading",
  "trades",
  "traded",
  "valued",
  "sold",
  "selling",
  "costs",
  "cost",
  "rated",
  "capped",
  "pegged",
  "peaked",
  "pinned",
  "locked",
  "measured",
  "clocked",
  "benchmarked",
  "stayed",
]);
const AMOUNT_FOLLOWERS = new Set([
  "percent",
  "percentage",
  "per",
  "times",
  "x",
  "a",
  "an",
  "each",
  "apiece",
  "points",
  "point",
  "gb",
  "mb",
  "kb",
  "tb",
  "ms",
  "ns",
  "us",
  "ghz",
  "mhz",
  "khz",
  "hz",
  "fps",
  "db",
  "px",
  "rem",
  "em",
  "people",
  "words",
  "lines",
  "items",
  "requests",
  "records",
  "users",
  "files",
  "rows",
  "columns",
  "ports",
  "years",
  "dollars",
]);
const NON_TIME_LEADS = new Set(["in", "since", "year", "port", "rfc", "iso", "over", "under"]);
const TIME_ANCHORS = new Set(["hours", "local", "utc", "gmt", "est", "pst", "cet"]);
const SENTENCE_CLOSERS = "\"'()[]}”’";
const MINUTE_TRAIL = ",.?!;:";

const trimEnd = (text: string, chars: string) => {
  let end = text.length;
  while (end > 0 && chars.includes(text[end - 1]!)) end--;
  return text.slice(0, end);
};

const ASCII_DIGITS = /^[0-9]+$/;

const parseU8 = (text: string) => {
  if (!/^\+?[0-9]+$/.test(text)) return undefined;
  const value = Number(text);
  return value <= 255 ? value : undefined;
};

const endsSentence = (word: string) => /[.?!]$/.test(trimEnd(word, SENTENCE_CLOSERS));

const clockTime = (beforeLead: string, lead: string, word: string, next: string) => {
  const found = CLOCK_DOT.exec(word);
  if (found === null) return undefined;
  const [, open = "", hourText = "", minute = "", meridiem = "", trail = ""] = found;
  if (!ASCII_DIGITS.test(hourText)) return undefined;
  const hour = Number(hourText);
  if (hour < 1 || hour > 23) return undefined;
  const follows = trail === "" ? norm(next) : "";
  if (isAmountWord(follows) || AMOUNT_FOLLOWERS.has(follows)) return undefined;
  const timed = meridiem !== "" || MERIDIEMS.has(follows) || follows === "o'clock";
  if (!timed && (!LEADS.has(norm(lead)) || AMOUNT_LEADS.has(norm(beforeLead)))) return undefined;
  return `${open}${hourText}:${minute}${meridiem}${trail}`;
};

const amount = (word: string) => {
  const normalized = norm(word);
  return isAmountWord(normalized) || AMOUNT_FOLLOWERS.has(normalized);
};

const timeAnchor = (next: string, following: string) => {
  const normalized = norm(next);
  return (
    TIME_ANCHORS.has(normalized) ||
    ((normalized === "your" || normalized === "my" || normalized === "our") &&
      norm(following) === "time")
  );
};

const timeContext = (before: string, lead: string, next: string, following: string) => {
  const normalizedLead = norm(lead);
  return (
    !NON_TIME_LEADS.has(normalizedLead) &&
    !NON_TIME_LEADS.has(norm(before)) &&
    !AMOUNT_LEADS.has(norm(before)) &&
    !amount(next) &&
    (LEADS.has(normalizedLead) || timeAnchor(next, following))
  );
};

const militaryTime = (word: string, anchored: boolean) => {
  const core = trimEnd(word, MINUTE_TRAIL);
  if (!/^[0-9]{4}$/.test(core)) return undefined;
  const hour = Number(core.slice(0, 2));
  const minute = Number(core.slice(2));
  return hour <= 23 && minute <= 59 && (anchored || (hour !== 19 && hour !== 20))
    ? `${core.slice(0, 2)}:${core.slice(2)}${word.slice(core.length)}`
    : undefined;
};

const clockTimes = (words: string[]) => {
  const read = [...words];
  for (let at = 0; at < read.length; at++) {
    let lead = read[at - 1] ?? "";
    let beforeLead = read[at - 2] ?? "";
    if (lead !== "" && endsSentence(lead)) {
      lead = "";
      beforeLead = "";
    }
    const next = read[at + 1] ?? "";
    const following = read[at + 2] ?? "";
    const military = timeContext(beforeLead, lead, next, following)
      ? militaryTime(read[at]!, timeAnchor(next, following))
      : undefined;
    const written = military ?? clockTime(beforeLead, lead, read[at]!, next);
    if (written !== undefined) words[at] = written;
  }
};

export function formatClockText(text: string): string {
  const matches = Array.from(text.matchAll(WORD));
  const raw = matches.map((match) => match[0]);
  const words = [...raw];
  clockTimes(words);
  let i = 0;
  while (i + 3 < raw.length) {
    const first = raw[i]!;
    const second = raw[i + 2]!;
    const h1 = parseU8(first);
    const h2 = second.endsWith(",") ? parseU8(second.slice(0, -1)) : undefined;
    const minute = trimEnd(raw[i + 3]!, MINUTE_TRAIL);
    const mm = parseU8(minute);
    const lead = raw[i - 1] ?? "";
    const before = raw[i - 2] ?? "";
    const next = raw[i + 4] ?? "";
    const following = raw[i + 5] ?? "";
    const joiner = raw[i + 1];
    if (
      (joiner === "to" || joiner === "until" || joiner === "through") &&
      ASCII_DIGITS.test(first) &&
      h1 !== undefined &&
      h1 <= 23 &&
      h2 !== undefined &&
      h2 <= 23 &&
      /^[0-9]{2}$/.test(minute) &&
      mm !== undefined &&
      mm <= 55 &&
      mm % 5 === 0 &&
      !endsSentence(lead) &&
      timeContext(before, lead, next, following)
    ) {
      words[i] = `${first}:00`;
      words[i + 2] = `${trimEnd(second, ",")}:${minute}${raw[i + 3]!.slice(minute.length)}`;
      words[i + 3] = "";
      i += 4;
      continue;
    }
    i += 1;
  }
  let out = "";
  let end = 0;
  matches.forEach((match, index) => {
    const start = match.index;
    if (words[index] !== "") out += text.slice(end, start) + words[index];
    end = start + match[0].length;
  });
  return out + text.slice(end);
}
