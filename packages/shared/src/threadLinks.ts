import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Nodes } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

import {
  remarkKeepWindowsPathDestinations,
  UNFINISHED_DRIVE_PATH,
} from "./markdownWindowsPaths.ts";
import { NON_THREAD_SEGMENTS, readHostedThreadLink } from "./promptLinks.ts";
import { parseUrl } from "./url.ts";

export const THREAD_LINK_PROTOCOL = "supaterm-thread";
const V1_PREFIX = `${THREAD_LINK_PROTOCOL}://v1/`;
const V2_PREFIX = `${THREAD_LINK_PROTOCOL}://v2/`;
const THREAD_HREF = String.raw`supaterm-thread:\/\/v[12]\/`;
// Unescaped brackets end a label, so consecutive unclosed brackets cannot restart a long scan.
// Code spans and autolinks bind tighter than brackets, so a label holding ` or < is left to the parser.
const LABEL = String.raw`(?:\\[^\n]|[^\\[\]\n<\`])*`;
const LIST_MARKERS = String.raw`(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*`;
const QUOTE_PREFIX = new RegExp(String.raw`^([ \t]*${LIST_MARKERS})(>(?:[ \t]*>)+)`, "gm");
// Move inter-marker spacing before the quote so fence depth matches and offsets stay intact. A label
// may span \r or U+2028, which multiline `^` follows, so labels and output are read from the original.
const threadLinkSource = (markdown: string) =>
  markdown.replace(QUOTE_PREFIX, (_source, indent: string, quote: string) => {
    const markers = quote.replace(/[ \t]/g, "");
    return indent + " ".repeat(quote.length - markers.length) + markers;
  });
// CommonMark fences start on their own line (optional blockquotes, indentation, or list markers)
// and close on a line with at least as many of the same marker; backtick info strings hold no `.
// Quote markers are compared from the first `>`, so lines may indent them differently.
// Space after the markers is matched only after a `>`: two adjacent `[ \t]*` backtrack quadratically.
const AFTER_QUOTE = String.raw`(?:(?<=>)[ \t]*)?`;
const OPENER_LIST_MARKERS = String.raw`(?:(?:[-*+]|\d{1,9}[.)])[ \t]{1,4}(?![ \t]))*`;
const fencedCode = (char: "`" | "~", name: string) => {
  const bq = `${name}Bq`;
  const info = char === "`" ? "[^`\\r\\n]*" : "[^\\r\\n]*";
  const closer = String.raw`[ \t]*\k<${bq}>${AFTER_QUOTE}\k<${name}>${char}*(?!${char})[ \t]*\r?$`;
  return String.raw`^[ \t]*${OPENER_LIST_MARKERS}(?<${bq}>(?:>(?:[ \t]*>)*)?)(?:(?<=>)[ \t]{0,4}(?![ \t])${OPENER_LIST_MARKERS})?(?<${name}>${char}{3,}(?!${char}))${info}(?=\r?$)(?:(?:\r\n?|\n)(?!${closer})[ \t]*\k<${bq}>[^\r\n]*)*(?:(?:\r\n?|\n)${closer})?`;
};
// A code span may wrap lines until its paragraph ends: a blank line, heading, list item, fence, rule,
// setext underline, or deeper blockquote.
const SPAN_BREAK_LINE =
  /[ \t>]*(?:\r?$|#{1,6}(?:[ \t]|\r?$)|(?:[-*+]|\d{1,9}[.)])[ \t]|`{3,}[^`\r\n]*\r?$|~{3,})/my;
const LINE_PREFIX = /([ \t]*)(>|(?:[-*+]|\d{1,9}[.)])[ \t]+)?/y;
const THEMATIC_BREAK = /^(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})\r?$/;
const SETEXT_UNDERLINE = /^(?:-+|=+)[ \t]*\r?$/;
// Earlier alternatives claim text so later ones cannot match inside it: an escaped character opens
// nothing, code is literal, and a link to anywhere else keeps a thread URL in its label or href.
const ESCAPED_CHARACTER = String.raw`\\[!-/:-@[-\`{-~]`;
const LINK_PATTERNS = [
  // A labeled link's destination may be angle-bracketed, as CommonMark allows: [label](<href>).
  String.raw`\[(?<label>${LABEL})\]\((?:<(?<angleHref>${THREAD_HREF}[^\s<>]+)>\)|(?<customHref>${THREAD_HREF}))`,
  String.raw`\[${LABEL}\]\((?:<[^<>\n]*>|[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'))?\)`,
  String.raw`<(?<autolink>${THREAD_HREF}[^\s<>]+)>`,
].join("|");
const THREAD_LINK = new RegExp(`${ESCAPED_CHARACTER}|${LINK_PATTERNS}`, "gm");
const THREAD_LINK_OUTSIDE_CODE = new RegExp(
  [
    ESCAPED_CHARACTER,
    fencedCode("`", "bt"),
    fencedCode("~", "tl"),
    String.raw`(?<spanTicks>\`+)`,
    LINK_PATTERNS,
  ].join("|"),
  "gm",
);

function codeSpanLines(markdown: string) {
  const lines: Array<{ start: number; depth: number; breaksSpan: boolean }> = [];
  const listIndents: number[] = [];
  let paragraphDepth: number | undefined;
  let start = 0;
  const endings = /\r\n?|\n/g;
  while (start < markdown.length) {
    const ending = endings.exec(markdown);
    const line = markdown.slice(start, ending?.index);
    let offset = 0;
    let depth = 0;
    let hasList = false;
    let listOffset = 0;
    while (offset < line.length) {
      LINE_PREFIX.lastIndex = offset;
      const prefix = LINE_PREFIX.exec(line);
      if (prefix === null) break;
      const indent = prefix[1]!.replace(/\t/g, "    ").length;
      if (
        listOffset === 0 &&
        paragraphDepth === undefined &&
        indent < (listIndents[depth] ?? 0) &&
        line.trim()
      ) {
        listIndents.length = depth;
      }
      const containerIndent = listIndents[depth] ?? 0;
      const continuedIndent = indent >= containerIndent ? containerIndent : 0;
      if (prefix[2] === undefined || indent - continuedIndent > 3) break;
      offset = LINE_PREFIX.lastIndex;
      if (prefix[2] === ">") {
        depth++;
        listOffset = 0;
        if (line[offset] === " " || line[offset] === "\t") offset++;
      } else {
        listOffset += indent + prefix[2]!.replace(/\t/g, "    ").length;
        listIndents[depth] = listOffset;
        hasList = true;
      }
    }
    const content = line.slice(offset);
    const text = content.trimStart();
    const indent = content.slice(0, content.length - text.length).replace(/\t/g, "    ").length;
    const containerIndent = hasList ? 0 : (listIndents[depth] ?? 0);
    const lazy = indent < containerIndent || depth < (paragraphDepth ?? 0);
    // Rules and setext underlines end a paragraph unless indented as code; a lazy line is never an underline.
    const breaksSpan =
      !hasList &&
      (lazy ? indent : indent - containerIndent) <= 3 &&
      (THEMATIC_BREAK.test(text) ||
        (paragraphDepth !== undefined && !lazy && SETEXT_UNDERLINE.test(text)));
    const endsParagraph =
      breaksSpan ||
      /^(?:[ \t\r]*$|[ \t]*#{1,6}(?:[ \t]|$)|[ \t]*`{3,}[^`]*$|[ \t]*~{3,})/.test(content);
    const effectiveDepth = endsParagraph || hasList ? depth : Math.max(depth, paragraphDepth ?? 0);
    lines.push({ start, depth: effectiveDepth, breaksSpan });
    paragraphDepth = endsParagraph ? undefined : effectiveDepth;
    start = ending ? endings.lastIndex : markdown.length;
  }
  return lines;
}

function findCodeSpanEnd(
  markdown: string,
  openIndex: number,
  tickCount: number,
  lines: ReturnType<typeof codeSpanLines>,
  lineIndex: number,
): number {
  const openDepth = lines[lineIndex]!.depth;
  for (let i = openIndex + tickCount; i < markdown.length; i++) {
    if (markdown[i] === "`") {
      let runEnd = i + 1;
      while (markdown[runEnd] === "`") runEnd++;
      if (runEnd - i === tickCount) return runEnd;
      i = runEnd - 1;
    } else if (i + 1 === lines[lineIndex + 1]?.start) {
      lineIndex++;
      SPAN_BREAK_LINE.lastIndex = i + 1;
      const line = lines[lineIndex]!;
      if (SPAN_BREAK_LINE.test(markdown) || line.breaksSpan || line.depth > openDepth) return -1;
    }
  }
  return -1;
}

const decodeThreadId = Schema.decodeUnknownOption(ThreadId);
const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);

/** A v1 link names no environment; the message's own, or a unique match, stands in. */
export interface ThreadLink {
  readonly environmentId: EnvironmentId | null;
  readonly threadId: ThreadId;
}

function parseAppThreadLink(href: string, appOrigins: ReadonlyArray<string>): ThreadLink | null {
  const url = parseUrl(href);
  if (!url || url.origin === "null" || url.search || url.hash) return null;
  if (!appOrigins.some((origin) => parseUrl(origin)?.origin === url.origin)) return null;
  const match = /^\/([^/]+)\/([^/]+)\/?$/.exec(url.pathname);
  if (!match) return null;
  try {
    const environmentId = Option.getOrNull(decodeEnvironmentId(decodeURIComponent(match[1]!)));
    const threadId = Option.getOrNull(decodeThreadId(decodeURIComponent(match[2]!)));
    return environmentId === null || threadId === null || NON_THREAD_SEGMENTS.has(environmentId)
      ? null
      : { environmentId, threadId };
  } catch {
    return null;
  }
}

// A hosted link carrying a prompt fills a draft: it is a prompt link, not a mention of the thread.
function parseHostedThreadLink(href: string): ThreadLink | null {
  const hosted = readHostedThreadLink(href);
  if (hosted === null || hosted.search !== "") return null;
  const environmentId = Option.getOrNull(decodeEnvironmentId(hosted.environmentId));
  const threadId = Option.getOrNull(decodeThreadId(hosted.threadId));
  return environmentId === null || threadId === null ? null : { environmentId, threadId };
}

export function parseThreadLinkHref(
  href: string,
  appOrigins: ReadonlyArray<string> = [],
): ThreadLink | null {
  if (/^https?:/i.test(href)) {
    return (
      parseHostedThreadLink(href) ??
      (appOrigins.length > 0 ? parseAppThreadLink(href, appOrigins) : null)
    );
  }
  if (href.startsWith(V1_PREFIX)) {
    const threadId = Option.getOrNull(decodeThreadId(href.slice(V1_PREFIX.length)));
    return threadId === null ? null : { environmentId: null, threadId };
  }
  if (!href.startsWith(V2_PREFIX)) return null;
  const path = href.slice(V2_PREFIX.length);
  const slash = path.indexOf("/");
  if (slash < 0) return null;
  const environmentId = Option.getOrNull(decodeEnvironmentId(path.slice(0, slash)));
  const threadId = Option.getOrNull(decodeThreadId(path.slice(slash + 1)));
  return environmentId === null || threadId === null ? null : { environmentId, threadId };
}

function percentDecodedThreadLinkId(threadId: ThreadId): ThreadId | null {
  try {
    const decoded = decodeURIComponent(threadId);
    return decoded === threadId ? null : Option.getOrNull(decodeThreadId(decoded));
  } catch {
    return null;
  }
}

/** The threads a link can name, in its own environment or else the message's: as written, then decoded. */
export function threadLinkCandidates(
  link: ThreadLink,
  messageEnvironmentId: EnvironmentId,
): ReadonlyArray<ScopedThreadRef> {
  const environmentId = link.environmentId ?? messageEnvironmentId;
  const decodedId = percentDecodedThreadLinkId(link.threadId);
  const written = { environmentId, threadId: link.threadId };
  return decodedId === null ? [written] : [written, { environmentId, threadId: decodedId }];
}

/** A v1 link its message's environment lacks opens a unique match elsewhere; a v2 link never does. */
export function guessThreadLinkRef(
  link: ThreadLink,
  refs: ReadonlyArray<ScopedThreadRef>,
): ScopedThreadRef | null {
  if (link.environmentId !== null) return null;
  const decodedId = percentDecodedThreadLinkId(link.threadId);
  for (const threadId of decodedId === null ? [link.threadId] : [link.threadId, decodedId]) {
    let match: ScopedThreadRef | null = null;
    for (const ref of refs) {
      if (ref.threadId !== threadId) continue;
      if (match !== null) return null;
      match = ref;
    }
    if (match !== null) return match;
  }
  return null;
}

// A Markdown destination cannot hold these verbatim. Thread ids may be escaped because their
// readers also try decoding.
const UNSAFE_HREF = /[\s<>\\\p{Cc}]/u;

function threadLinkHref({ environmentId, threadId }: ThreadLink): string {
  const id = UNSAFE_HREF.test(threadId) ? encodeURIComponent(threadId) : threadId;
  return environmentId === null ? `${V1_PREFIX}${id}` : `${V2_PREFIX}${environmentId}/${id}`;
}

// A label is plain text, such as a thread's title: escaped, its brackets, backslashes and inline
// markup show as written. A label already written as Markdown is read with `threadLinkLabelText`.
// Renderers keep escapes inside a drive path literally (`remarkKeepWindowsPathDestinations`), so there
// characters are written as character references instead.
const linkLabel = (label: string | undefined) =>
  label
    ?.replace(/\s+/g, " ")
    .trim()
    .replace(/[[\]\\*_`~<&|$]/g, (character, index: number, text: string) =>
      UNFINISHED_DRIVE_PATH.test(text.slice(text.lastIndexOf(" ", index) + 1, index))
        ? `&#${character.charCodeAt(0)};`
        : `\\${character}`,
    );

const LABEL_SYNTAX = /[\\&*_`~<[]/;
const plainText = (node: Nodes): string =>
  node.type === "break"
    ? " "
    : "value" in node
      ? node.value
      : "children" in node
        ? node.children.map(plainText).join("")
        : "alt" in node
          ? (node.alt ?? "")
          : "";

function createLabelParser() {
  return unified().use(remarkParse).use(remarkGfm).use(remarkKeepWindowsPathDestinations);
}
let labelParser: ReturnType<typeof createLabelParser> | undefined;

/** A written label as the text a Markdown renderer shows: escapes, entities and emphasis resolved. */
export function threadLinkLabelText(label: string): string {
  if (!LABEL_SYNTAX.test(label)) return label;
  // Parsed as link text, as the renderer reads it, so a label starting `#` or `-` stays inline.
  const link = (labelParser ??= createLabelParser()).parse(`[${label}](x)`).children[0];
  const text = link?.type === "paragraph" ? link.children[0] : undefined;
  return text?.type === "link" ? plainText(text) : label;
}

/** Without a label, an autolink: clients show the thread's current title. */
export function formatThreadLink(ref: ThreadLink, label?: string): string {
  const cleaned = linkLabel(label);
  const href = threadLinkHref(ref);
  const destination = /[()]/.test(href) ? `<${href}>` : href;
  return cleaned ? `[${cleaned}](${destination})` : `<${href}>`;
}

export function hasThreadLinks(markdown: string): boolean {
  return markdown.includes(`${THREAD_LINK_PROTOCOL}://v`);
}

/** Every thread the markdown's links can name, so their titles are keyed reads. */
export function threadLinkRefs(
  markdown: string,
  messageEnvironmentId: EnvironmentId,
): ReadonlyArray<ScopedThreadRef> {
  const refs = new Map<string, ScopedThreadRef>();
  replaceThreadLinks(markdown, (link) => {
    for (const ref of threadLinkCandidates(link, messageEnvironmentId)) {
      refs.set(`${ref.environmentId}/${ref.threadId}`, ref);
    }
    return undefined;
  });
  return [...refs.values()];
}

// GFM like the chat renderer, so footnotes and other GFM containers hold prose, not code.
function createMarkdownParser() {
  return unified().use(remarkParse).use(remarkGfm);
}
function createCommonMarkParser() {
  return unified().use(remarkParse);
}
let markdownParser: ReturnType<typeof createMarkdownParser> | undefined;
let commonMarkParser: ReturnType<typeof createCommonMarkParser> | undefined;
const INDENTED_CODE_LINE = /^[ \t>*+\-\d.)]*(?: {4}|\t)/m;
const FENCE_LIKE_LINE = /^[ \t>*+\-\d.)]*(?:`{3}|~{3})/m;
const LIST_ITEM_LINE = /^[ \t>]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|\r?$)/m;

function parseMarkdown(markdown: string) {
  // GFM walks the tree recursively. Plain CommonMark can still parse deeply nested input.
  for (const parser of [
    (markdownParser ??= createMarkdownParser()),
    (commonMarkParser ??= createCommonMarkParser()),
  ]) {
    try {
      return parser.parse(markdown);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
  }
  return undefined;
}

function listMayAffectCode(markdown: string) {
  // Column-one fences cannot belong to list items. Keep the parser for nested fences,
  // code spans that may cross a list boundary, and HTML blocks that may absorb a fence.
  const rest = markdown.replace(/(^|[\r\n])(?:`{3,}|~{3,})/g, "$1");
  return /`|~~~|<(?!supaterm-thread:\/\/|https?:\/\/)/.test(rest);
}

function parsedSkippedRanges(markdown: string) {
  // Parse only when an indented line could be code, when a list could end an unclosed fence,
  // or when a footnote or link reference definition may appear.
  if (
    !markdown.includes("]:") &&
    !INDENTED_CODE_LINE.test(markdown) &&
    !(
      LIST_ITEM_LINE.test(markdown) &&
      FENCE_LIKE_LINE.test(markdown) &&
      listMayAffectCode(markdown)
    )
  ) {
    return undefined;
  }

  const root = parseMarkdown(markdown);
  if (!root) return undefined;

  const ranges: Array<{ start: number; end: number }> = [];
  const pending: Nodes[] = [root];
  while (pending.length > 0) {
    const node = pending.pop()!;
    if (node.type === "code" || node.type === "inlineCode" || node.type === "definition") {
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (start !== undefined && end !== undefined) ranges.push({ start, end });
    } else if ("children" in node) {
      for (let index = node.children.length - 1; index >= 0; index--) {
        pending.push(node.children[index]!);
      }
    }
  }
  return ranges;
}

// An HTML tag's quoted attribute may hold a backtick, which must not open a code span. As in
// CommonMark, escapes and code are read left to right first, so only real tags are masked.
const BACKTICK_TAG_SCAN = new RegExp(
  String.raw`${ESCAPED_CHARACTER}|${fencedCode("`", "bt")}|${fencedCode("~", "tl")}|(?<ticks>\`+)|<[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:[^\s"'=<>\`]+|'[^']*'|"[^"]*"))?)*\s*\/?>`,
  "gm",
);

// Masks whole tags, attribute links included, keeping offsets and line breaks.
function maskBacktickTags(markdown: string) {
  if (!markdown.includes("<") || !markdown.includes("`")) return markdown;
  const pattern = new RegExp(BACKTICK_TAG_SCAN);
  let lines: ReturnType<typeof codeSpanLines> | undefined;
  let lineIndex = 0;
  let masked = "";
  let cursor = 0;
  for (let match = pattern.exec(markdown); match !== null; match = pattern.exec(markdown)) {
    const ticks = match.groups?.ticks;
    if (ticks !== undefined) {
      lines ??= codeSpanLines(markdown);
      while (lineIndex + 1 < lines.length && lines[lineIndex + 1]!.start <= match.index)
        lineIndex++;
      const spanEnd = findCodeSpanEnd(markdown, match.index, ticks.length, lines, lineIndex);
      if (spanEnd !== -1) pattern.lastIndex = spanEnd;
    } else if (match[0].startsWith("<") && match[0].includes("`")) {
      masked += markdown.slice(cursor, match.index) + match[0].replace(/[^\r\n]/g, "x");
      cursor = pattern.lastIndex;
    }
  }
  return masked + markdown.slice(cursor);
}

function readDestination(markdown: string, match: RegExpExecArray) {
  const start = match.index + match[0].length - match.groups!.customHref!.length;
  for (let i = start, depth = 0; i < markdown.length; i++) {
    const ch = markdown[i]!;
    if (ch === "\\" && /[!-/:-@[-`{-~]/.test(markdown[i + 1] ?? "")) i++;
    // micromark rejects deeper nesting; the cap also bounds rescans of repeated `[x](` openers.
    else if (ch === "(" && ++depth > 32) break;
    else if (ch === ")" && depth-- === 0)
      return { href: markdown.slice(start, i).replace(/\\([!-/:-@[-`{-~])/g, "$1"), end: i + 1 };
    else if (/[\s\p{Cc}]/u.test(ch)) {
      const skip = depth === 0 ? /^[ \t]+(?:"[^"\n]*"|'[^'\n]*')\)/.exec(markdown.slice(i)) : null;
      return { href: undefined, end: skip ? i + skip[0].length : match.index + 1 };
    }
  }
  return { href: undefined, end: match.index + 1 };
}

/** Rewrites each link outside code `replace` answers for. `label` is a Markdown link's own text. */
export function replaceThreadLinks(
  markdown: string,
  replace: (link: ThreadLink, label: string | undefined) => string | undefined,
): string {
  if (!hasThreadLinks(markdown)) return markdown;
  // A leading BOM is not content: Markdown blocks such as fences start after it.
  if (markdown.startsWith("\uFEFF"))
    return `\uFEFF${replaceThreadLinks(markdown.slice(1), replace)}`;
  // Hermes' matchAll yields matches without `groups`; exec keeps them.
  const text = maskBacktickTags(markdown);
  const skippedRanges = parsedSkippedRanges(markdown);
  const pattern = new RegExp(skippedRanges ? THREAD_LINK : THREAD_LINK_OUTSIDE_CODE);
  const source = skippedRanges ? text : threadLinkSource(text);
  let result = "";
  let cursor = 0;
  let lines: ReturnType<typeof codeSpanLines> | undefined;
  let lineIndex = 0;
  let rangeIndex = 0;
  for (let match = pattern.exec(source); match !== null; match = pattern.exec(source)) {
    while ((skippedRanges?.[rangeIndex]?.end ?? Infinity) <= match.index) {
      rangeIndex++;
    }
    const range = skippedRanges?.[rangeIndex];
    if (range && range.start <= match.index) {
      pattern.lastIndex = range.end;
      continue;
    }
    const spanTicks = match.groups?.spanTicks;
    if (spanTicks !== undefined) {
      lines ??= codeSpanLines(text);
      while (lineIndex + 1 < lines.length && lines[lineIndex + 1]!.start <= match.index)
        lineIndex++;
      const spanEnd = findCodeSpanEnd(text, match.index, spanTicks.length, lines, lineIndex);
      if (spanEnd !== -1) pattern.lastIndex = spanEnd;
      continue;
    }
    let href = match.groups?.angleHref ?? match.groups?.autolink;
    if (match.groups?.customHref)
      ({ href, end: pattern.lastIndex } = readDestination(markdown, match));
    const link = href === undefined ? null : parseThreadLinkHref(href);
    const label = match.groups?.label;
    const rewritten =
      link === null
        ? undefined
        : replace(link, label && markdown.slice(match.index + 1, match.index + 1 + label.length));
    if (rewritten === undefined) continue;
    result += markdown.slice(cursor, match.index) + rewritten;
    cursor = pattern.lastIndex;
  }
  return cursor === 0 ? markdown : result + markdown.slice(cursor);
}

function unknownThreadLinkLabel(link: ThreadLink, messageEnvironmentId: EnvironmentId): string {
  return link.environmentId === null || link.environmentId === messageEnvironmentId
    ? "Thread no longer available"
    : "Thread on another machine";
}

/**
 * Writes each link with its thread's current title. A link `title` cannot resolve becomes plain
 * text, its written label or a neutral one, except a labeled v1 link, which may open elsewhere.
 */
export function relabelThreadLinks(
  markdown: string,
  messageEnvironmentId: EnvironmentId,
  title: (ref: ScopedThreadRef) => string | undefined,
  unknownLabel: (
    link: ThreadLink,
    messageEnvironmentId: EnvironmentId,
  ) => string = unknownThreadLinkLabel,
): string {
  return replaceThreadLinks(markdown, (written, label) => {
    const environmentId = written.environmentId ?? messageEnvironmentId;
    const decoded = percentDecodedThreadLinkId(written.threadId);
    const threadId =
      title({ environmentId, threadId: written.threadId }) === undefined &&
      decoded !== null &&
      title({ environmentId, threadId: decoded }) !== undefined
        ? decoded
        : written.threadId;
    const current = title({ environmentId, threadId });
    if (current === undefined) {
      if (label !== undefined && written.environmentId === null) return undefined;
      return label?.trim() || unknownLabel(written, messageEnvironmentId);
    }
    // A title is plain text; the written label is Markdown, read as text so it is escaped once.
    const text = label === undefined ? undefined : threadLinkLabelText(label);
    return formatThreadLink(
      { environmentId: written.environmentId, threadId },
      current.trim() || text || threadId,
    );
  });
}
