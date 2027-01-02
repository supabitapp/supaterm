import { parseMarkdownFileLink, SCRIPT_PUNCTUATION } from "./markdownLinks.ts";
import { trimMessageText } from "./messageText.ts";

export type ComposerTriggerKind =
  | "path"
  | "pull-request"
  | "slash-command"
  | "skill"
  | "slash-skill";
export type ComposerSlashCommand =
  | "model"
  | "secret"
  | "side"
  | "btw"
  | "clear"
  | "fork"
  | "captain";

export interface ComposerTrigger {
  kind: ComposerTriggerKind;
  query: string;
  /** What to search for while no result shows that `query`, typed on across a space, is still a name. */
  searchQuery?: string;
  rangeStart: number;
  rangeEnd: number;
}

function composerFileLinkBasename(path: string): string {
  const separatorIndex = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return separatorIndex >= 0 ? path.slice(separatorIndex + 1) : path;
}

// Numeric bracket entities avoid TeX `\[…\]` math delimiters; inline formatting, HTML and autolink starts stay escaped.
function escapeMarkdownLinkLabel(label: string): string {
  return label.replace(/[\\[\]*_~&`<]/g, (char) =>
    char === "[" ? "&#91;" : char === "]" ? "&#93;" : `\\${char}`,
  );
}

function encodeMarkdownLinkDestination(path: string): string {
  return encodeURI(path)
    .replaceAll("(", "%28")
    .replaceAll(")", "%29")
    .replaceAll("&", "%26")
    .replaceAll("#", "%23")
    .replaceAll("?", "%3F")
    .replaceAll("\\", "%5C");
}

const DRIVE_OR_ROOTED_PATH_PATTERN = /^(?:[a-z]:[\\/]|[\\/])/i;
const URI_SCHEME_PREFIX_PATTERN = /^[a-z][a-z\d+.-]*:/i;

// Relative paths need `./` when the parser rejects them or reads their prefix as a URI scheme.
function needsDotSlashPrefix(path: string): boolean {
  return (
    path.length > 0 &&
    !DRIVE_OR_ROOTED_PATH_PATTERN.test(path) &&
    (URI_SCHEME_PREFIX_PATTERN.test(path) ||
      !parseMarkdownFileLink(encodeMarkdownLinkDestination(path)))
  );
}

export function serializeComposerFileLink(path: string): string {
  const label = escapeMarkdownLinkLabel(composerFileLinkBasename(path));
  const destination = encodeMarkdownLinkDestination(path);
  return `[${label}](${needsDotSlashPrefix(path) ? `./${destination}` : destination})`;
}

/** The file a composer link names. Drops only the `./` serializeComposerFileLink adds, not one the author wrote. */
export function composerFileLinkPath(encodedDestination: string, decodedPath: string): string {
  if (!encodedDestination.startsWith("./")) return decodedPath;
  const bare = decodedPath.slice(2);
  return needsDotSlashPrefix(bare) &&
    encodeMarkdownLinkDestination(bare) === encodedDestination.slice(2)
    ? bare
    : decodedPath;
}

function clampCursor(text: string, cursor: number): number {
  if (!Number.isFinite(cursor)) return text.length;
  return Math.max(0, Math.min(text.length, Math.floor(cursor)));
}

function isWhitespace(char: string): boolean {
  return /\s/.test(char);
}

const WHITESPACE_SCAN_CHUNK = 1024;

function tokenStartForCursor(text: string, cursor: number): number {
  let index = cursor - 1;
  while (
    index >= WHITESPACE_SCAN_CHUNK - 1 &&
    !/\s/.test(text.slice(index - WHITESPACE_SCAN_CHUNK + 1, index + 1))
  )
    index -= WHITESPACE_SCAN_CHUNK;
  while (index >= 0 && !isWhitespace(text[index] ?? "")) {
    index -= 1;
  }
  return index + 1;
}

function tokenEndForCursor(text: string, cursor: number): number {
  let index = cursor;
  while (index < text.length && !isWhitespace(text[index] ?? "")) {
    index += 1;
  }
  return index;
}

// News style writes millions, billions and trillions as `$40mn`, `£1.2bn` and `$3tn`.
// The lookahead stops a long run of separators from being retried at every length.
const NUMBER = String.raw`\p{Nd}[\p{Nd},._٫٬]*(?![\p{Nd},._٫٬])`;
const AMOUNT = String.raw`${NUMBER}(?:[kK]|[mMbBtT]n?|[eE]\p{Nd}+)?`;
const CURRENCY_AMOUNT_QUERY = new RegExp(
  String.raw`^[.٫]?${AMOUNT}(?:[-–]\p{Sc}?(?:${AMOUNT})?)?(?:\+[\p{L}\p{M}]*|%)?(?:\/\p{Sc}?(?:${NUMBER})?[\p{L}\p{M}]*)*[.,;:!?\p{Pe}*~"'«“‘‹’”»›…]*$`,
  "u",
);

/**
 * `$5`, `€9.99` and `$10k` are money, not skills, as are prices as prose writes them
 * (`$5-10`, `$1,000+`, `$5+tax`, `$20/month`, `$3/1M`, `$3/$15`, `$8/user/month`) and the
 * punctuation after one (`$10k.`, `($5)`). Partial forms (`$5-`, `$20/`) match so the menu doesn't
 * flash.
 */
function isCurrencyAmountQuery(query: string): boolean {
  return CURRENCY_AMOUNT_QUERY.test(query);
}

/** `@table.tsx:266-271` and `@terminal-1:12` already name lines, so there is no file left to search for. */
export function isLineReferenceQuery(query: string): boolean {
  return /[^:]:\d+(?:[-\u2013]\d+)?[^\w/\\]*$/u.test(query);
}

const PULL_REQUEST_QUERY = String.raw`([\p{L}\p{N}][\p{L}\p{M}\p{N}_-]*)?$`;

// Pull request chips also start right after full-width punctuation, as in `请看，#123`.
const PULL_REQUEST_TRIGGER_PATTERN = new RegExp(
  String.raw`(?:^|\p{Ps}|${SCRIPT_PUNCTUATION.source})#${PULL_REQUEST_QUERY}`,
  "u",
);

// In a word that starts with a mention or path, a bracket may belong to the name still being
// spelled (`@docs/a(#123`, `@【需求】#12.md`) and a full-width currency sign starts a skill, so only
// the other full-width marks start a pull request there.
const MENTION_SEPARATOR = String.raw`(?![\p{Ps}\p{Pe}\p{Sc}])${SCRIPT_PUNCTUATION.source}`;
const SEPARATED_PULL_REQUEST = `#(?<=${MENTION_SEPARATOR}#)`;
const SEPARATED_PULL_REQUEST_TRIGGER_PATTERN = new RegExp(
  `${SEPARATED_PULL_REQUEST}${PULL_REQUEST_QUERY}`,
  "u",
);

// An `@` or `#` mention that starts right after full-width punctuation inside a word. Each branch
// reads its own character first, so long words are scanned quickly.
const SEPARATED_REFERENCE = String.raw`@(?<=${SCRIPT_PUNCTUATION.source}@)|${SEPARATED_PULL_REQUEST}`;
const SEPARATED_REFERENCE_PATTERN = new RegExp(SEPARATED_REFERENCE, "u");

/**
 * A mention that starts right after full-width punctuation inside a word. It ends the `@` mention
 * before it, which does not come back once the new one is finished (`@src，#123。`). A currency
 * sign or the `:` of a skill counts only before a letter, so a price stays in a file name
 * (`@报价，￥100`).
 */
export const SEPARATED_MENTION_PATTERN = new RegExp(
  String.raw`${SEPARATED_REFERENCE}|\p{Sc}(?=[a-zA-Z])(?<=${MENTION_SEPARATOR}.)|:(?=\p{L})(?<=${MENTION_SEPARATOR}:)`,
  "u",
);

function detectComposerPullRequestTrigger(token: string, cursor: number) {
  const pattern = /^[/@\p{Sc}]/u.test(token)
    ? SEPARATED_PULL_REQUEST_TRIGGER_PATTERN
    : PULL_REQUEST_TRIGGER_PATTERN;
  const match = pattern.exec(token);
  if (!match) return null;
  const query = match[1] ?? "";
  return {
    kind: "pull-request" as const,
    query,
    rangeStart: cursor - query.length - 1,
    rangeEnd: cursor,
  };
}

// Skill chips also start right after full-width punctuation, as in `请用，$review`.
const SKILL_TRIGGER_PATTERN = new RegExp(
  String.raw`(?:^|(?<=${SCRIPT_PUNCTUATION.source}))\p{Sc}((?:(?!${SCRIPT_PUNCTUATION.source})\S)*)$`,
  "u",
);

// `:skill-name` expands a local skill into prompt text; `:` alone or before a letter, digit, `_` or `-`.
const COLON_SKILL_TRIGGER_PATTERN = new RegExp(
  String.raw`(?:^|(?<=${SCRIPT_PUNCTUATION.source})):(?=[\p{L}\p{N}_-]|$)((?:(?!${SCRIPT_PUNCTUATION.source})\S)*)$`,
  "u",
);

/** The skill trigger in a word, `null` for a money amount, or `undefined` when the word has none. */
function detectComposerSkillTrigger(token: string, tokenStart: number, cursor: number) {
  const colonMatch = COLON_SKILL_TRIGGER_PATTERN.exec(token);
  const match = colonMatch ?? SKILL_TRIGGER_PATTERN.exec(token);
  if (!match) return undefined;
  const query = match[1] ?? "";
  if (!colonMatch && isCurrencyAmountQuery(query)) return null;
  return {
    kind: "skill" as const,
    query,
    rangeStart: tokenStart + match.index,
    rangeEnd: cursor,
  };
}

// File chips also start after a word-leading `(` or full-width punctuation, as in `请看，@src`,
// so a later `，@` or `，#` begins the next mention while other full-width marks stay in the file name.
const PATH_TRIGGER_PATTERN = new RegExp(
  String.raw`(?:^|(?<=^\()|(?<=${SCRIPT_PUNCTUATION.source}))@((?:(?!${SEPARATED_MENTION_PATTERN.source})\S)*)$`,
  "u",
);

function detectComposerPathTrigger(token: string, tokenStart: number, cursor: number) {
  const match = PATH_TRIGGER_PATTERN.exec(token);
  if (!match) return null;
  const query = match[1] ?? "";
  if (isLineReferenceQuery(query)) return null;
  // The `)` that closes `(@src/a.ts)` ends the mention; `(@app/(home)/a.ts` keeps its own pair.
  if (token[match.index - 1] === "(" && query.split(")").length > query.split("(").length) {
    return null;
  }
  return {
    kind: "path" as const,
    query,
    rangeStart: tokenStart + match.index,
    rangeEnd: cursor,
  };
}

function detectComposerMentionTrigger(token: string, tokenStart: number, cursor: number) {
  const pullRequestTrigger = detectComposerPullRequestTrigger(token, cursor);
  if (pullRequestTrigger) return pullRequestTrigger;
  const skillTrigger = detectComposerSkillTrigger(token, tokenStart, cursor);
  if (skillTrigger !== undefined) return skillTrigger;
  return detectComposerPathTrigger(token, tokenStart, cursor);
}

/**
 * Detect an active trigger (@path, #pull-request, $skill, /command at prompt
 * start, /skill or /secret elsewhere) at the cursor position.
 */
export function detectComposerTrigger(text: string, cursorInput: number): ComposerTrigger | null {
  const cursor = clampCursor(text, cursorInput);
  const tokenStart = tokenStartForCursor(text, cursor);
  const token = text.slice(tokenStart, cursor);
  if (token.startsWith("/")) {
    // `/tmp/log，@src` mentions a file right after the path.
    const mention = SEPARATED_REFERENCE_PATTERN.test(token)
      ? detectComposerMentionTrigger(token, tokenStart, cursor)
      : null;
    if (mention) return mention;
    const word = text.slice(tokenStart, tokenEndForCursor(text, cursor));
    if (/[/\\]/.test(word.slice(1))) return null;
    if (Array.from(text.slice(0, tokenStart)).every(isWhitespace)) {
      return {
        kind: "slash-command",
        query: token.slice(1),
        rangeStart: tokenStart,
        rangeEnd: cursor,
      };
    }
    return {
      kind: "slash-skill",
      query: token.slice(1),
      rangeStart: tokenStart,
      rangeEnd: cursor,
    };
  }

  return detectComposerMentionTrigger(token, tokenStart, cursor);
}

/** `/secret` adds to a message, so unlike other commands it also completes after the prompt start. */
export function isInlineSecretCommandTrigger(trigger: ComposerTrigger): boolean {
  return (
    trigger.kind === "slash-skill" &&
    trigger.query !== "" &&
    "secret".startsWith(trigger.query.toLowerCase())
  );
}

/**
 * A replacement ending in a space swallows one space already after the range, so inserting
 * `@file ` before existing text does not leave a double space.
 */
export function extendReplacementRangeForTrailingSpace(
  text: string,
  rangeEnd: number,
  replacement: string,
): number {
  if (!replacement.endsWith(" ")) {
    return rangeEnd;
  }
  return text[rangeEnd] === " " ? rangeEnd + 1 : rangeEnd;
}

/**
 * `/side [prompt]`, or its alias `/btw [prompt]`, as the whole message. A `/btw` repeated on the
 * same line counts once: Claude Code refuses a prompt that opens with `/btw` without calling the
 * model. After `/side` it stays in the prompt, where it may name a path such as a `/btw` route.
 */
export function parseSideChatCommand(text: string): { prompt: string } | null {
  const match = /^\/(?:side|btw(?:[^\S\n]+\/btw)*)(?=\s|$)[^\S\n]*([\s\S]*)$/i.exec(text.trim());
  return match ? { prompt: trimMessageText(match[1] ?? "") } : null;
}

export function replaceTextRange(
  text: string,
  rangeStart: number,
  rangeEnd: number,
  replacement: string,
): { text: string; cursor: number } {
  const safeStart = Math.max(0, Math.min(text.length, rangeStart));
  const safeEnd = Math.max(safeStart, Math.min(text.length, rangeEnd));
  const nextText = `${text.slice(0, safeStart)}${replacement}${text.slice(safeEnd)}`;
  return { text: nextText, cursor: safeStart + replacement.length };
}

/** A message that only invokes a slash command, such as `/context all`, not a path like `/src/a.ts`. */
export function isSlashCommand(message: {
  readonly text: string;
  readonly attachments: ReadonlyArray<unknown>;
}): boolean {
  return message.attachments.length === 0 && /^\/[\w:-]+(?:\s|$)/u.test(message.text.trim());
}

/** `/clear` as the whole message arms a fresh session instead of sending. */
export function isClearComposerCommand(text: string): boolean {
  return /^\/clear\s*$/i.test(text.trim());
}

/**
 * `/captain [prompt]` as the whole message: the thread becomes a captain, or starts as one, and
 * the prompt is sent to it.
 */
export function parseCaptainCommand(text: string): { prompt: string } | null {
  const match = /^\/captain(?=\s|$)([\s\S]*)$/i.exec(text.trim());
  return match ? { prompt: trimMessageText(match[1] ?? "") } : null;
}

/** `/fork` as the whole message forks the thread instead of sending. */
export function isForkComposerCommand(text: string): boolean {
  return /^\/fork\s*$/i.test(text.trim());
}
