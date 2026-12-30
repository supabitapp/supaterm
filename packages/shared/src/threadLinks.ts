import { parser as markdown, Table, TaskList } from "@lezer/markdown";
import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Nodes } from "mdast";
import { parse, preprocess } from "micromark";
import { subtokenize } from "micromark-util-subtokenize";
import type { Event } from "micromark-util-types";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";

import {
  remarkKeepWindowsPathDestinations,
  UNFINISHED_DRIVE_PATH,
} from "./markdownWindowsPaths.ts";
import { PROMPT_LINK_ORIGIN, readThreadPath } from "./promptLinks.ts";
import { parseUrl } from "./url.ts";

export const THREAD_LINK_PROTOCOL = "supaterm-thread";
const V1_PREFIX = `${THREAD_LINK_PROTOCOL}://v1/`;
const V2_PREFIX = `${THREAD_LINK_PROTOCOL}://v2/`;
const THREAD_HREF = String.raw`supaterm-thread:\/\/v[12]\/`;
// Unescaped brackets end a label, so consecutive unclosed brackets cannot restart a long scan.
// Code spans and autolinks bind tighter than brackets, so a label holding ` or < is left to the parser.
const LABEL = String.raw`(?:\\[^\n]|[^\\[\]\n<\`])*`;
const FLAT_LABEL = new RegExp(`^${LABEL}$`);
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
const LABEL_MARKER = new RegExp(String.raw`${ESCAPED_CHARACTER}|[[\]\n<\`]`, "g");
// A labeled link's destination may be angle-bracketed, as CommonMark allows: [label](<href>).
const DESTINATION_PADDING = String.raw`[ \t]*(?:(?:\r\n?|\n)[ \t]*)?`;
const DESTINATION_END = String.raw`${DESTINATION_PADDING}\)`;
const PADDED_DESTINATION_END = new RegExp(`^${DESTINATION_END}`);
const THREAD_DESTINATION = String.raw`(?:(?:<(?<angleHref>${THREAD_HREF}[^\s<>]+)>)${DESTINATION_END}|(?<customHref>${THREAD_HREF}))`;
const PARSED_THREAD_DESTINATION = new RegExp(`^${THREAD_DESTINATION}`);
const TITLE_BREAK = String.raw`(?:\r\n?|\n)(?![ \t]*(?:\r|\n))`;
const titleChars = (forbidden: string) =>
  String.raw`(?:\\(?:[^\r\n]|(?=\r|\n))|[^${forbidden}\\\r\n]|${TITLE_BREAK})*`;
const LINK_TITLE = String.raw`(?:"${titleChars('"')}"|'${titleChars("'")}'|\(${titleChars("()")}\))`;
const TITLE_SEPARATOR = String.raw`(?=[ \t\r\n])${DESTINATION_PADDING}`;
const LINK_TITLE_END = new RegExp(`^${TITLE_SEPARATOR}${LINK_TITLE}${DESTINATION_END}`);
// GFM autolinks drop these after a URL, so a `?` followed only by them ends a sentence.
const TRAILING_PUNCTUATION = String.raw`[?!.,:;*_~'")]`;
// A redirect target belongs to the surrounding URL. Do not shorten an unrecognized URL
// to a thread ID just because its first characters match one.
const BARE_START = /(?<![A-Za-z0-9%/?#=&@+<\\-])(?<![\]/?#=&\\]\()/y;
const BARE_END = String.raw`(?!(?:\\?${TRAILING_PUNCTUATION}|&[A-Za-z]+;)*(?:[\w%/#+=@$(-]|\\(?!${TRAILING_PUNCTUATION})|&(?![A-Za-z]+;)))`;
// Custom IDs can contain colons and thread IDs can span path segments. Keep sentence punctuation out.
const CUSTOM_SEGMENT = "[A-Za-z0-9_%-]+(?:[.:]+[A-Za-z0-9_%-]+)*";
const CUSTOM_LINK = String.raw`${THREAD_LINK_PROTOCOL}://(?:v1/|v2/${CUSTOM_SEGMENT}/)${CUSTOM_SEGMENT}(?:/${CUSTOM_SEGMENT})*`;
const WHOLE_CUSTOM_LINK = new RegExp(`^${CUSTOM_LINK}$`);
const HOSTED_AUTOLINK = new RegExp(`^${HOSTED_LINK}${BARE_END}`);
const BARE_LINK = new RegExp(
  `${BARE_START.source}(?:${HOSTED_LINK}|${CUSTOM_LINK})${BARE_END}`,
  "g",
);
const BARE_CUSTOM_LINK = new RegExp(`${BARE_START.source}${CUSTOM_LINK}${BARE_END}`, "g");

/** Plain text nodes only. Markdown source goes through replaceThreadLinks to skip code and links. */
export function bareThreadLinkMatches(text: string) {
  return text.matchAll(BARE_CUSTOM_LINK);
}

// Markdown can split thread:_review_:0 into text, emphasis, then text. Only
// rejoin underscores inside the ID, preserving emphasis around the whole URI.
export function joinThreadLinkEmphasis(children: Nodes[], source: string) {
  let write = 0;
  for (let read = 0; read < children.length; read++) {
    const child = children[read]!;
    const previous = children[write - 1];
    const start = child.position?.start.offset;
    if (
      previous?.type === "text" &&
      (child.type === "emphasis" || child.type === "strong") &&
      start !== undefined &&
      source[start] === "_"
    ) {
      const prefix = previous.value.lastIndexOf(`${THREAD_LINK_PROTOCOL}://`);
      const raw = source.slice(start, child.position?.end.offset);
      if (prefix >= 0 && WHOLE_CUSTOM_LINK.test(previous.value.slice(prefix) + raw)) {
        previous.value += raw;
        const next = children[read + 1];
        if (next?.type === "text") {
          previous.value += next.value;
          read++;
        }
        const end = children[read]!.position?.end;
        if (previous.position && end) previous.position.end = end;
        continue;
      }
    }
    if (write !== read) children[write] = child;
    write++;
  }
  if (write < children.length) children.length = write;
}

export function autolinkBareThreads(markdown: string): string {
  if (!markdown.includes(THREAD_LINK_PROTOCOL) || !MAY_HAVE_BARE_CUSTOM_LINK.test(markdown))
    return markdown;
  let result = "";
  let cursor = 0;
  for (const [start, { label, href, end }] of parsedLinkSource(markdown).links) {
    if (label !== undefined || !href || !parseThreadLinkHref(href)) continue;
    result += markdown.slice(cursor, start) + "<" + href + ">";
    cursor = end;
  }
  return cursor ? result + markdown.slice(cursor) : markdown;
}

const LINK_PATTERNS = [
  String.raw`\[(?<label>${LABEL})\]\(${DESTINATION_PADDING}${THREAD_DESTINATION}`,
  // A bare destination is read by readDestination, which balances nested parentheses and escapes.
  String.raw`\[${LABEL}\]\((?:${DESTINATION_PADDING}(?:<[^<>\r\n]*>(?:${TITLE_SEPARATOR}${LINK_TITLE})?${DESTINATION_END}|${LINK_TITLE}${DESTINATION_END}|(?<siteHref>(?=[^\s)])))|${DESTINATION_END})`,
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

// A link on app.supaterm.com keeps its thread's web address in the fragment; one with a query
// fills a draft, so it is a prompt link and not a mention of the thread.
function parseAppThreadLink(href: string, appOrigins: ReadonlyArray<string>): ThreadLink | null {
  const url = parseUrl(href);
  if (!url || url.origin === "null" || url.search) return null;
  if (url.hash && url.origin !== PROMPT_LINK_ORIGIN) return null;
  if (!appOrigins.some((origin) => parseUrl(origin)?.origin === url.origin)) return null;
  const path = readThreadPath(url.pathname);
  if (!path) return null;
  const environmentId = Option.getOrNull(decodeEnvironmentId(path.environmentId));
  const threadId = Option.getOrNull(decodeThreadId(path.threadId));
  return environmentId === null || threadId === null ? null : { environmentId, threadId };
}

export function parseThreadLinkHref(
  href: string,
  appOrigins: ReadonlyArray<string> = [],
): ThreadLink | null {
  if (appOrigins.length > 0 && /^https?:/i.test(href)) return parseAppThreadLink(href, appOrigins);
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

export function bareThreadLinkHref(ref: ScopedThreadRef): string {
  const href = threadLinkHref(ref);
  return WHOLE_CUSTOM_LINK.test(href)
    ? href
    : V2_PREFIX +
        ref.environmentId +
        "/" +
        encodeURIComponent(ref.threadId).replace(
          /[!'()*~.]/g,
          (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
        );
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
  markdown: string | ParsedThreadLinks,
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

const extensions = unified().use(remarkGfm).use(remarkMath).freeze().data().micromarkExtensions;
// GFM attempts an email autolink at every letter. Without an @ it can never succeed.
const withoutEmail = extensions?.map((extension) => ({
  ...extension,
  text: Object.fromEntries(
    Object.entries(extension.text ?? {}).flatMap(([key, value]) => {
      if (!value) return [];
      const rules = (Array.isArray(value) ? value : [value]).filter(
        (rule) => rule.name !== "emailAutolink",
      );
      return rules.length ? [[key, rules]] : [];
    }),
  ),
}));

// For long unformatted paragraphs use the parser's own trigger characters. A GFM web
// address starts with a scheme or www, so ordinary words starting in h or w are cheap.
const inlineMarkers = Object.entries(parse({ extensions: withoutEmail }).constructs.text)
  .filter(
    ([code, rules]) =>
      Number(code) > 0 &&
      [rules]
        .flat()
        .some((rule) => rule && rule.name !== "protocolAutolink" && rule.name !== "wwwAutolink"),
  )
  .map(([code]) => "\\x" + Number(code).toString(16));
const inlineSyntax = new RegExp(`[${inlineMarkers.join("")}@]|https?://|www\\.`, "i");

// Let Lezer find blocks cheaply even in long lists. Only the final tree decides which
// inline ranges to read (e.g. a tentative table header can become an ordinary paragraph).
const blocks = markdown.configure([
  Table,
  TaskList,
  {
    defineNodes: ["ThreadProse"],
    parseInline: [
      {
        name: "ThreadProse",
        before: "Escape",
        parse(cx) {
          return hasThreadLinks(cx.text) || cx.text.includes("<")
            ? cx.addElement(cx.elt("ThreadProse", cx.offset, cx.end))
            : cx.end;
        },
      },
    ],
  },
]);

function* threadLinkNodes(source: string) {
  const nodes: InlineNode[] = [];
  const parser = parse({ extensions: source.includes("@") ? extensions : withoutEmail });
  // Use the renderer's full document grammar for definitions and math blocks.
  if (
    source.includes("]:") ||
    source.includes("$$") ||
    source.includes("\\[") ||
    (source.includes("|") && source.includes("$"))
  ) {
    appendInlineNodes(nodes, source, documentEvents(parser, source));
    return nodes;
  }
  // Lezer splits lines on LF. Keep CRLF at its original width and read inline text from source.
  const blocksSource = source.includes("\r")
    ? source.replace(/\r\n?/g, (end) => (end.length === 2 ? " \n" : "\n"))
    : source;
  const partial = blocks.startParse(blocksSource);
  let steps = 0;
  let tree;
  while (!(tree = partial.advance())) {
    if (++steps % 16 === 0) yield;
  }
  yield;
  const range = tree.cursor();
  do {
    if (++steps % 32 === 0) yield;
    if (range.name !== "ThreadProse") continue;
    if (!inlineSyntax.test(source.slice(range.from, range.to))) {
      nodes.push({ type: "text", start: range.from, end: range.to });
      continue;
    }
    let text = "";
    let cursor = range.from;
    // Preserve offsets across quote continuations without passing their markers to micromark.
    for (const mark of range.node.getChildren("QuoteMark")) {
      text += source.slice(cursor, mark.from) + " ";
      cursor = mark.to;
    }
    text += source.slice(cursor, range.to);
    const offset = range.from + (text.charCodeAt(0) === 0xfeff ? 1 : 0);
    const events = parser
      .text({ line: 1, column: 1, offset })
      .write(preprocess()(text, undefined, true));
    if (text.includes("\\")) subtokenize(events);
    appendInlineNodes(nodes, source, events);
  } while (range.next());
  return nodes;
}

function documentEvents(parser: ReturnType<typeof parse>, source: string) {
  const events = parser.document().write(preprocess()(source, undefined, true));
  // Resolve blocks and definitions first. Only tokenize inline content in paragraphs, headings
  // and cells that can contain a thread link or an HTML anchor around one.
  subtokenize(events);
  const inline: Event[] = [];
  let include = false;
  for (const event of events) {
    const [kind, token] = event;
    if (token.type !== "chunkText") continue;
    if (kind === "enter" && !token.previous) {
      let last = token;
      while (last.next) last = last.next;
      const text = source.slice(token.start.offset, last.end.offset);
      include = hasThreadLinks(text) || text.includes("<");
    }
    if (include) inline.push(event);
  }
  subtokenize(inline);
  // Destination strings only need their own tokens to locate Markdown escapes in custom ids.
  if (source.includes("\\")) subtokenize(inline);
  return inline;
}

interface ThreadLinkSpan {
  start: number;
  end: number;
  href: string;
  label?: string | undefined;
}

type InlineNode =
  | { type: "html"; value: string }
  | { type: "text"; start: number; end: number; autolink?: boolean }
  | { type: "link"; span?: ThreadLinkSpan };

function labeledLink(source: string, events: Event[], index: number): InlineNode {
  const link = events[index]![1];
  let label = "";
  let href = "";
  let cursor = 0;
  let destinationEnd = 0;
  let labelEnd = 0;
  for (let i = index + 1; i < events.length; i++) {
    const [kind, token] = events[i]!;
    if (token === link) break;
    // An image in the label can have a destination and title of its own.
    if (kind !== "enter" || token.start.offset < labelEnd) continue;
    if (token.type === "labelText") {
      labelEnd = token.end.offset;
      label = source.slice(token.start.offset, labelEnd);
    } else if (token.type === "resourceTitle") {
      return { type: "link" };
    } else if (token.type === "resourceDestinationString") {
      if (source.startsWith(HOSTED_PREFIX, token.start.offset)) {
        href = decodeMarkdownString(source.slice(token.start.offset, token.end.offset));
      } else {
        cursor = token.start.offset;
        destinationEnd = token.end.offset;
      }
    } else if (token.type === "escapeMarker" && token.start.offset < destinationEnd) {
      // Custom ids keep character references verbatim, but escapes name the escaped character.
      href += source.slice(cursor, token.start.offset);
      cursor = token.end.offset;
    }
    if (node.type === "link" || node.type === "image") {
      if (!scanLabels) continue;
      const resource = resourceStarts.get(node);
      if (start !== undefined && end !== undefined && resource !== undefined) {
        const opening = node.type === "image" ? start + 1 : start;
        const label = markdown.slice(opening + 1, resource - 1);
        if (!FLAT_LABEL.test(label)) {
          // Keep the image's leading !, matching the existing flat-label behavior.
          const range = destinationRanges.get(node);
          const href =
            node.title == null && range
              ? readParsedThreadDestination(markdown.slice(range.start, range.end))
              : undefined;
          links.set(opening, { end, href, label });
        }
      }
    } else if ((type === "emphasis" || type === "strong") && source[start] === "_") {
      // Markdown can split thread:_review_:0. Keep underscores inside IDs, but leave
      // emphasis around a whole URI to the renderer.
      const previous = nodes.at(-1);
      if (previous?.type !== "text" || previous.autolink || previous.end !== start) continue;
      const text = source.slice(previous.start, end);
      const prefix = text.lastIndexOf(`${THREAD_LINK_PROTOCOL}://`, start - previous.start);
      if (prefix >= 0 && WHOLE_CUSTOM_LINK.test(text.slice(prefix))) {
        previous.end = end;
        skipUntil = end;
      }
    } else if (type === "htmlText") {
      nodes.push({ type: "html", value: source.slice(start, end) });
    } else if (type === "data" || type === "characterEscape" || type === "characterReference") {
      // Micromark can split plain text at punctuation, including underscores in an id.
      const previous = nodes.at(-1);
      if (previous?.type === "text" && !previous.autolink && previous.end === start)
        previous.end = end;
      else nodes.push({ type: "text", start, end });
    }
  }
}

type ParsedSpan = Omit<ThreadLinkSpan, "href"> & { link: ThreadLink };

export interface ParsedThreadLinks {
  readonly markdown: string;
  readonly spans: ReadonlyArray<ParsedSpan>;
}

/** Mobile yields between batches of blocks so large lists don't occupy the render thread. */
export function* parseThreadLinks(markdown: string): Generator<void, ParsedThreadLinks> {
  if (!hasThreadLinks(markdown)) return { markdown, spans: [] };
  // Micromark omits a leading byte order mark from its offsets.
  const bom = markdown.startsWith("\uFEFF") ? 1 : 0;
  const source = markdown.slice(bom);
  let nodes: InlineNode[];
  try {
    nodes = yield* threadLinkNodes(source);
  } catch (error) {
    // Deeply nested Markdown can exceed the parser's stack. Leave it as written.
    if (error instanceof RangeError) return { markdown, spans: [] };
    throw error;
  }
  yield;
  const { insideAnchor } = scanRawHtmlAnchors("html")({ children: nodes });
  const spans: ParsedSpan[] = [];
  const add = ({ start, end, href, label }: ThreadLinkSpan) => {
    const link = parseThreadLinkHref(href);
    if (link) spans.push({ start: start + bom, end: end + bom, link, label });
  };
  let count = 0;
  for (const node of nodes) {
    if (++count % 32 === 0) yield;
    if (node.type === "link" && node.span) add(node.span);
    if (node.type !== "text" || insideAnchor(node)) continue;
    const text = source.slice(node.start, node.end);
    if (node.autolink) {
      // GFM may include a closing quote or CJK punctuation in the URL.
      BARE_START.lastIndex = node.start;
      // GFM can leave the backslash in the URL while dropping the punctuation it escapes.
      const candidate = text.endsWith("\\") ? source.slice(node.start, node.end + 1) : text;
      const href = BARE_START.test(source) && HOSTED_AUTOLINK.exec(candidate)?.[0];
      if (href) add({ start: node.start, end: node.start + href.length, href });
      continue;
    }
    for (const match of text.matchAll(BARE_LINK)) {
      const start = node.start + match.index;
      add({ start, end: start + match[0].length, href: match[0] });
    }
  }
  return { markdown, spans };
}

function readParsedThreadDestination(destination: string) {
  const source = destination + ")";
  const match = PARSED_THREAD_DESTINATION.exec(source);
  return match?.groups?.customHref ? readDestination(source, match).href : match?.groups?.angleHref;
}

/** Rewrites each link outside code `replace` answers for. `label` is a Markdown link's own text. */
export function replaceThreadLinks(
  input: string | ParsedThreadLinks,
  replace: (link: ThreadLink, label: string | undefined) => string | undefined,
): string {
  const { markdown, spans } = typeof input === "string" ? readThreadLinks(input) : input;
  let result = "";
  let cursor = 0;
  let lines: ReturnType<typeof codeSpanLines> | undefined;
  let lineIndex = 0;
  let rangeIndex = 0;
  for (let match = pattern.exec(source); match !== null; match = pattern.exec(source)) {
    while (skippedRanges?.[rangeIndex] && skippedRanges[rangeIndex]!.end <= match.index) {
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
    const parsed = links.get(match.index);
    let href = match.groups?.angleHref ?? match.groups?.autolink;
    if (parsed) ({ href, end: pattern.lastIndex } = parsed);
    else if (match.groups?.customHref)
      ({ href, end: pattern.lastIndex } = readDestination(markdown, match));
    else if (match.groups?.siteHref !== undefined)
      pattern.lastIndex = readDestination(markdown, match).end;
    const link = href === undefined ? null : parseThreadLinkHref(href);
    const flatLabel = match.groups?.label;
    const label =
      parsed?.label ??
      (flatLabel && markdown.slice(match.index + 1, match.index + 1 + flatLabel.length));
    const rewritten = link === null ? undefined : replace(link, label);
    if (rewritten === undefined) continue;
    result += markdown.slice(cursor, start) + rewritten;
    cursor = end;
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
