import { nextCodeFence } from "./composerCodeFence.ts";
import { collectComposerContextReferences } from "./composerContextReferences.ts";
import { collectComposerMentionTokens, FILE_LINK_TRAILING_CHARS } from "./composerMentionTokens.ts";
import { markdownCodeRanges, SCRIPT_PUNCTUATION } from "./markdownLinks.ts";
import { markdownMathRanges } from "./markdownMath.ts";

// A transcript can shift an open chip. Only follow it if exactly one side still anchors it.
export function resolveComposerChipRange(
  original: string,
  current: string,
  { source, start, end }: { readonly source: string; readonly start: number; readonly end: number },
) {
  if (original.slice(start, end) !== source) return null;
  if (current === original) return { current, start, end };
  const before = current.startsWith(original.slice(0, end));
  const after = current.endsWith(original.slice(start));
  if (before === after) return null;
  const offset = after ? current.length - original.length : 0;
  return { current, start: start + offset, end: end + offset };
}

export type ComposerInlineToken =
  | {
      readonly type: "mention";
      readonly value: string;
      readonly source: string;
      readonly start: number;
      readonly end: number;
    }
  | {
      readonly type: "skill";
      readonly value: string;
      readonly source: string;
      readonly start: number;
      readonly end: number;
    };

export interface CollectComposerInlineTokensOptions {
  readonly preserveTrailingFrom?: ReadonlyArray<ComposerInlineToken>;
  /** The text's own `collectComposerContextReferences` result, when the caller already has it. */
  readonly contextReferences?: ReadonlyArray<{ start: number; end: number }> | undefined;
}

export const SKILL_TRAILING_PUNCTUATION = `*~.,;:!?…)]}"'’”»`;
const SKILL_TRAILING_END = String.raw`\s|$|${SCRIPT_PUNCTUATION.source}`;
export const SKILL_TRAILING_BOUNDARY = String.raw`(?=${SKILL_TRAILING_END}|[${SKILL_TRAILING_PUNCTUATION.replace("]", "\\]")}]+(?=${SKILL_TRAILING_END}))`;
// Amounts and ranges of them (`$20k`, `$40mn`, `$50-100k`) are money, as in composerTrigger.ts.
const AMOUNT = String.raw`[0-9][0-9_]*(?:[kK]|[mMbBtT]n?|[eE][0-9]+)?`;
// Bold, italic and strikethrough markers may wrap a skill (`**$review**`), as they do a file link.
const SKILL_MENTION_SOURCE = String.raw`((?:^|\s|${SCRIPT_PUNCTUATION.source})[*~]*)\p{Sc}(?!${AMOUNT}(?:-${AMOUNT})?(?![a-zA-Z0-9_-]|:[a-zA-Z0-9_-]))(?=[a-zA-Z0-9:_-]*[a-zA-Z])([a-zA-Z0-9][a-zA-Z0-9_-]*(?::[a-zA-Z0-9_-]+)*)`;
// Keep bare `$name` and `$name:` unchipped at end-of-input while typing.
const SKILL_TOKEN_REGEX = new RegExp(
  `${SKILL_MENTION_SOURCE}(?!(?::)?$)${SKILL_TRAILING_BOUNDARY}`,
  "gu",
);
export const SKILL_MENTION_PATTERN = new RegExp(
  `${SKILL_MENTION_SOURCE}${SKILL_TRAILING_BOUNDARY}`,
  "gu",
);
/** `items` must be in text order. */
function excludeMarkdownCode<T extends { readonly start: number; readonly end: number }>(
  text: string,
  items: ReadonlyArray<T>,
): T[] {
  const last = items.at(-1);
  if (!last) return [];
  const lineEnd = text.indexOf("\n", last.end);
  const source = lineEnd === -1 ? text : text.slice(0, lineEnd);
  return excludeOverlappingRanges(items, markdownCodeRanges(source));
}

/** Skills named in Markdown source. In code, `$name` is a variable. */
export function matchSkillMentions(text: string) {
  return excludeMarkdownCode(
    text,
    Array.from(text.matchAll(SKILL_MENTION_PATTERN), (match) => ({
      name: match[2] ?? "",
      start: match.index + (match[1]?.length ?? 0),
      end: match.index + match[0].length,
    })),
  );
}

/** Rewrites the skills `matchSkillMentions` finds; `undefined` keeps one as written. */
export function replaceSkillMentions(text: string, replace: (name: string) => string | undefined) {
  let result = "";
  let cursor = 0;
  for (const { name, start, end } of matchSkillMentions(text)) {
    result += text.slice(cursor, start) + (replace(name) ?? text.slice(start, end));
    cursor = end;
  }
  return result + text.slice(cursor);
}

// One class, disjoint from SCRIPT_PUNCTUATION, so the repetition cannot backtrack exponentially.
const TRAILING_TOKEN_DELIMITER_REGEX = new RegExp(
  `^(?:[${FILE_LINK_TRAILING_CHARS}]|${SCRIPT_PUNCTUATION.source})*$`,
  "u",
);

/**
 * Formulas in composer text, ignoring `$` and `\[` inside file links such as `posts.$postId.tsx`
 * and `supaterm-context://` references. Links are masked with letters, not spaces, so a leading link
 * cannot become an indented code block. Bare `@path` mentions stay unmasked so `@README.md$` can
 * still close a formula.
 */
export function composerMathRanges(
  text: string,
  mentions: ReadonlyArray<ComposerInlineToken> = collectComposerMentionTokens(text),
  contextReferences: ReadonlyArray<{
    start: number;
    end: number;
  }> = collectComposerContextReferences(text),
) {
  const links = [
    ...mentions.filter((mention) => mention.type === "mention" && mention.source.startsWith("[")),
    ...contextReferences,
  ];
  let masked = "";
  let maskedThrough = 0;
  for (const { start, end } of links.sort((a, b) => a.start - b.start)) {
    if (end <= maskedThrough) continue;
    masked += text.slice(maskedThrough, start) + "x".repeat(end - Math.max(start, maskedThrough));
    maskedThrough = end;
  }
  masked += text.slice(maskedThrough);
  // CJK writes `$a，$b` without an ASCII space; after a `$` on the same line, read the mark as one
  // so the skill's `$` cannot close a formula (the earlier `$` keeps the line from indenting).
  masked = masked.replace(SKILL_MENTION_PATTERN, (match, prefix: string, _: string, at: number) => {
    if (!/^[^ \r\n]/.test(prefix) || match[prefix.length] !== "$") return match;
    const opener = masked.lastIndexOf("$", at);
    return opener >= 0 && !/[\r\n]/.test(masked.slice(opener, at)) ? ` ${match.slice(1)}` : match;
  });
  // A `$` after emphasis markers opens a skill (`*$review*`), so a formula closing on it is prose.
  const markedSkills = new Set(
    [...text.matchAll(SKILL_MENTION_PATTERN)].flatMap((match) => {
      const prefix = match[1] ?? "";
      return /[*~]$/.test(prefix) ? [match.index + prefix.length] : [];
    }),
  );
  const ranges = markdownMathRanges(masked).filter(({ end }) => !markedSkills.has(end - 1));
  return ranges.map(({ start, end }) => ({
    start,
    end,
    source: text.slice(start, end),
  }));
}

export function collectComposerInlineTokens(
  text: string,
  options: CollectComposerInlineTokensOptions = {},
): ReadonlyArray<ComposerInlineToken> {
  const found = collectComposerMentionTokens(text);

  if (/\p{Sc}/u.test(text)) {
    for (const match of text.matchAll(SKILL_TOKEN_REGEX)) {
      const fullMatch = match[0];
      const prefix = match[1] ?? "";
      const value = match[2] ?? "";
      if (!value) {
        continue;
      }
      const start = (match.index ?? 0) + prefix.length;
      const end = start + fullMatch.length - prefix.length;
      found.push({
        type: "skill",
        value,
        source: text.slice(start, end),
        start,
        end,
      });
    }
  }

  for (const token of options.preserveTrailingFrom ?? []) {
    if (
      token.end === text.length &&
      text.slice(token.start, token.end) === token.source &&
      !found.some(
        (match) =>
          match.type === token.type && match.start === token.start && match.end === token.end,
      )
    ) {
      found.push(token);
    }
  }

  // Before the formula scan, which a text whose only tokens are variables in code then skips.
  const matches = [
    ...found.filter((token) => token.type !== "skill"),
    ...excludeMarkdownCode(
      text,
      found.filter((token) => token.type === "skill"),
    ),
  ];

  // TeX can contain literal skill and file tokens, especially inside \text{}.
  // They remain formula source rather than becoming composer context chips.
  // Confirmed trailing file links are masked too, so a kept chip is not read as TeX.
  const math =
    matches.length > 0 ? composerMathRanges(text, matches, options.contextReferences) : [];
  const sorted = excludeOverlappingRanges(matches, math).sort(
    (left, right) => left.start - right.start || right.end - left.end,
  );
  const resolved: ComposerInlineToken[] = [];
  let cursor = 0;
  let lineStart = 0;
  let fence: string | undefined;
  for (const token of sorted) {
    if (token.start < cursor) {
      continue;
    }
    // A quoted path opened inside a code block must not swallow the closing fence, while
    // fence lines inside a real multi-line chip are part of its path.
    if (token.source.includes("\n")) {
      for (
        let lineEnd = text.indexOf("\n", lineStart);
        lineEnd !== -1 && lineEnd < token.start;
        lineEnd = text.indexOf("\n", lineStart)
      ) {
        fence = nextCodeFence(text.slice(lineStart, lineEnd), fence);
        lineStart = lineEnd + 1;
      }
      if (fence) continue;
      const nextBreak = text.indexOf("\n", token.end);
      lineStart = nextBreak === -1 ? text.length : nextBreak + 1;
    }
    resolved.push(token);
    cursor = token.end;
  }
  return resolved;
}

/** Items that overlap none of the `excluded` ranges, in their original order. */
export function excludeOverlappingRanges<
  T extends { readonly start: number; readonly end: number },
>(
  items: ReadonlyArray<T>,
  excluded: ReadonlyArray<{ readonly start: number; readonly end: number }>,
): T[] {
  if (items.length === 0 || excluded.length === 0) return [...items];
  const sorted = [...excluded].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Array<{ start: number; end: number }> = [];
  for (const range of sorted) {
    const last = merged.at(-1);
    if (last && range.start < last.end) {
      if (range.end > last.end) last.end = range.end;
    } else {
      merged.push({ start: range.start, end: range.end });
    }
  }
  return items.filter((item) => {
    let low = 0;
    let high = merged.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (merged[mid]!.end > item.start) high = mid;
      else low = mid + 1;
    }
    const range = merged[low];
    return range === undefined || range.start >= item.end;
  });
}

/**
 * Sending trims the space that confirms a trailing chip, so a sent prompt reopened for editing
 * gets it back. `collect` is the composer's own token reader, which waits for that space.
 */
export function restoreTrailingTokenSpace(
  text: string,
  collect: (text: string) => ReadonlyArray<{ readonly end: number }>,
): string {
  const endsInToken = (value: string) =>
    collect(value).some((token) => TRAILING_TOKEN_DELIMITER_REGEX.test(text.slice(token.end)));
  return !endsInToken(text) && endsInToken(`${text} `) ? `${text} ` : text;
}
