import { parser as markdown, Table, TaskList } from "@lezer/markdown";
import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Nodes } from "mdast";
import { parse, preprocess } from "micromark";
import { subtokenize } from "micromark-util-subtokenize";
import type {
  Code,
  Construct,
  Effects,
  Event,
  Extension,
  State,
  TokenizeContext,
} from "micromark-util-types";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";

import {
  remarkKeepWindowsPathDestinations,
  UNFINISHED_DRIVE_PATH,
} from "./markdownWindowsPaths.ts";
import { SCRIPT_PUNCTUATION } from "./markdownLinks.ts";
import { scanRawHtmlAnchors } from "./markdownRawHtmlAnchors.ts";
import { PROMPT_LINK_ORIGIN, readThreadPath } from "./promptLinks.ts";
import { parseUrl } from "./url.ts";

export const THREAD_LINK_PROTOCOL = "supaterm-thread";
const V1_PREFIX = `${THREAD_LINK_PROTOCOL}://v1/`;
const V2_PREFIX = `${THREAD_LINK_PROTOCOL}://v2/`;
// GFM autolinks drop these after a URL, so a `?` followed only by them ends a sentence.
const TRAILING_PUNCTUATION = String.raw`[?!.,:;*_~'")]`;
// A redirect target belongs to the surrounding URL. Do not shorten an unrecognized URL
// to a thread ID just because its first characters match one.
const BARE_START = String.raw`(?<![A-Za-z0-9%/?#=&@+<\\-])(?<![\]/?#=&\\]\()`;
const BARE_END = String.raw`(?!(?:\\?${TRAILING_PUNCTUATION}|&[A-Za-z]+;)*(?:[\w%/#+=@$(-]|\\(?!${TRAILING_PUNCTUATION})|&(?![A-Za-z]+;)))`;
// Custom IDs can contain colons and thread IDs can span path segments. Keep sentence punctuation out.
const CUSTOM_SEGMENT = "[A-Za-z0-9_%-]+(?:[.:]+[A-Za-z0-9_%-]+)*";
const CUSTOM_LINK = String.raw`${THREAD_LINK_PROTOCOL}://(?:v1/|v2/${CUSTOM_SEGMENT}/)${CUSTOM_SEGMENT}(?:/${CUSTOM_SEGMENT})*`;
const WHOLE_CUSTOM_LINK = new RegExp(`^${CUSTOM_LINK}$`);
const MAY_HAVE_BARE_CUSTOM_LINK = new RegExp(String.raw`(?<!<|\]\()${CUSTOM_LINK}`);
const BARE_CUSTOM_LINK = new RegExp(`${BARE_START}${CUSTOM_LINK}${BARE_END}`, "g");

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
  if (!hasThreadLinks(markdown) || !MAY_HAVE_BARE_CUSTOM_LINK.test(markdown)) return markdown;
  let result = "";
  let cursor = 0;
  for (const { start, end } of readThreadLinks(markdown).spans) {
    if (!markdown.startsWith(`${THREAD_LINK_PROTOCOL}://`, start)) continue;
    result += markdown.slice(cursor, start) + "<" + markdown.slice(start, end) + ">";
    cursor = end;
  }
  return cursor ? result + markdown.slice(cursor) : markdown;
}

const decodeThreadId = Schema.decodeUnknownOption(ThreadId);
const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);

/** A v1 link names no environment; the message's own, or a unique match, stands in. */
export interface ThreadLink {
  readonly environmentId: EnvironmentId | null;
  readonly threadId: ThreadId;
}

// An app origin can serve other two-segment paths, such as files behind the same proxy. Servers
// name their environment with a UUID, which tells `/$env/$thread` from those without a lookup.
const ENVIRONMENT_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// A link on app.supaterm.com keeps its thread's web address in the fragment; one with a query
// fills a draft, so it is a prompt link and not a mention of the thread.
function parseAppThreadLink(href: string, appOrigins: ReadonlyArray<string>): ThreadLink | null {
  const url = parseUrl(href);
  if (!url || url.origin === "null" || url.search) return null;
  if (url.hash && url.origin !== PROMPT_LINK_ORIGIN) return null;
  if (!appOrigins.some((origin) => parseUrl(origin)?.origin === url.origin)) return null;
  const path = readThreadPath(url.pathname);
  if (!path) return null;
  if (url.origin !== PROMPT_LINK_ORIGIN && !ENVIRONMENT_UUID.test(path.environmentId)) return null;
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

const isScriptPunctuationCode = (code: Code) =>
  code !== null &&
  code >= 0x060c &&
  code <= 0xffef &&
  SCRIPT_PUNCTUATION.test(String.fromCharCode(code));

// Renderers end a bare URL where its ASCII text meets script punctuation
// (`scriptPunctuationAfterAscii`). Showing GFM's tokenizer an end of file there does the same in
// one pass. The URL is read by nested attempts and checks, so each of those is wrapped too.
function endAutolinkAtScriptPunctuation(construct: Construct): Construct {
  return {
    ...construct,
    tokenize(effects, ok, nok) {
      let allAscii = true;
      let currentCode: Code = null;
      const wrapped = new Set<State>();
      const wrapOne = (value: Construct | Array<Construct> | undefined, restore: boolean) =>
        Array.isArray(value)
          ? value.map((item) => wrapConstruct(item, restore))
          : value && wrapConstruct(value, restore);
      const wrapTarget = (
        child: Parameters<Effects["attempt"]>[0],
        restore: boolean,
      ): Parameters<Effects["attempt"]>[0] =>
        Array.isArray(child) || ("tokenize" in child && typeof child.tokenize === "function")
          ? wrapOne(child as Construct | Array<Construct>, restore)!
          : Object.fromEntries(Object.entries(child).map(([k, v]) => [k, wrapOne(v, restore)]));
      const wrapConstruct = (sub: Construct, restoreOnOk: boolean): Construct => ({
        ...sub,
        tokenize(this: TokenizeContext, subEffects, subOk, subNok) {
          const saved = allAscii;
          let exited = false;
          const finish =
            (restore: boolean, next: State): State =>
            () => {
              exited = true;
              if (restore) allAscii = saved;
              return next(currentCode);
            };
          const cache = new Map<State, State>();
          const wrap = (state: State | undefined): State | undefined => {
            if (!state || wrapped.has(state)) return state;
            let fn = cache.get(state);
            if (!fn) {
              fn = (code) => {
                currentCode = code;
                const next = state(allAscii && isScriptPunctuationCode(code) ? null : code);
                return exited || !next ? next : wrap(next);
              };
              cache.set(state, fn);
              wrapped.add(fn);
            }
            return fn;
          };
          const hook =
            (kind: "attempt" | "check"): Effects["attempt"] =>
            (child, onOk, onNok) => {
              const state = subEffects[kind](
                wrapTarget(child, kind === "check"),
                wrap(onOk)!,
                wrap(onNok),
              );
              wrapped.add(state);
              return state;
            };
          const scopedEffects: Effects = {
            ...subEffects,
            consume(code) {
              if (code === null || code < 0x21 || code > 0x7e) allAscii = false;
              subEffects.consume(code);
            },
            attempt: hook("attempt"),
            check: hook("check"),
          };
          return wrap(
            sub.tokenize.call(
              this,
              scopedEffects,
              finish(restoreOnOk, subOk),
              finish(true, subNok),
            ),
          )!;
        },
      });
      return wrapConstruct(construct, false).tokenize.call(this, effects, ok, nok);
    },
  };
}

function mapTextConstructs(
  list: ReadonlyArray<Extension> | undefined,
  transform: (rule: Construct) => Construct | undefined,
): Array<Extension> | undefined {
  return list?.map((extension) => ({
    ...extension,
    text: Object.fromEntries(
      Object.entries(extension.text ?? {}).flatMap(([key, value]) => {
        const rules = (Array.isArray(value) ? value : value ? [value] : [])
          .map(transform)
          .filter((rule): rule is Construct => rule !== undefined);
        return rules.length ? [[key, rules]] : [];
      }),
    ),
  }));
}

const extensions = unified().use(remarkGfm).use(remarkMath).freeze().data().micromarkExtensions;

const withoutEmail = mapTextConstructs(extensions, (rule) =>
  rule.name === "emailAutolink" ? undefined : rule,
);
const withScriptPunctuation = (rule: Construct) =>
  rule.name === "protocolAutolink" || rule.name === "wwwAutolink"
    ? endAutolinkAtScriptPunctuation(rule)
    : rule;
const scriptPunctuationExtensions = mapTextConstructs(extensions, withScriptPunctuation);
const scriptPunctuationWithoutEmail = mapTextConstructs(withoutEmail, withScriptPunctuation);
// The wrapped rules are slower, so only text where a URL meets such a mark uses them.
// Looking back from the mark reads each run once, however many schemes it repeats.
const URL_BEFORE_SCRIPT_PUNCTUATION = new RegExp(
  `${SCRIPT_PUNCTUATION.source}(?<=(?:https?://|www\\.)[!-~]+.)`,
  "iu",
);

function parserExtensions(source: string) {
  const email = source.includes("@");
  if (URL_BEFORE_SCRIPT_PUNCTUATION.test(source)) {
    return email ? scriptPunctuationExtensions : scriptPunctuationWithoutEmail;
  }
  return email ? extensions : withoutEmail;
}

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
  const parser = parse({ extensions: parserExtensions(source) });

  if (
    source.includes("]:") ||
    source.includes("$$") ||
    source.includes("\\[") ||
    (source.includes("|") && source.includes("$"))
  ) {
    appendInlineNodes(nodes, source, documentEvents(parser, source));
    return nodes;
  }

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
  | { type: "text"; start: number; end: number }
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

    if (kind !== "enter" || token.start.offset < labelEnd) continue;
    if (token.type === "labelText") {
      labelEnd = token.end.offset;
      label = source.slice(token.start.offset, labelEnd);
    } else if (token.type === "resourceTitle") {
      return { type: "link" };
    } else if (token.type === "resourceDestinationString") {
      cursor = token.start.offset;
      destinationEnd = token.end.offset;
    } else if (token.type === "escapeMarker" && token.start.offset < destinationEnd) {
      href += source.slice(cursor, token.start.offset);
      cursor = token.end.offset;
    }
  }
  href += source.slice(cursor, destinationEnd);
  if (!href) return { type: "link" };
  return { type: "link", span: { start: link.start.offset, end: link.end.offset, href, label } };
}

function appendInlineNodes(nodes: InlineNode[], source: string, events: Event[]) {
  let skipUntil = 0;
  for (const [index, [kind, token]] of events.entries()) {
    const start = token.start.offset;
    const end = token.end.offset;
    if (kind !== "enter" || start < skipUntil) continue;

    const type: string = token.type;
    if (type === "link" || type === "image" || type === "gfmFootnoteCall") {
      skipUntil = end;
      if (type === "link") nodes.push(labeledLink(source, events, index));
    } else if (type === "autolink") {
      nodes.push({ type: "link", span: { start, end, href: source.slice(start + 1, end - 1) } });
    } else if (type === "literalAutolink") {
      skipUntil = end;
      nodes.push({ type: "link" });
    } else if ((type === "emphasis" || type === "strong") && source[start] === "_") {
      const previous = nodes.at(-1);
      if (previous?.type !== "text" || previous.end !== start) continue;
      const text = source.slice(previous.start, end);
      const prefix = text.lastIndexOf(`${THREAD_LINK_PROTOCOL}://`, start - previous.start);
      if (prefix >= 0 && WHOLE_CUSTOM_LINK.test(text.slice(prefix))) {
        previous.end = end;
        skipUntil = end;
      }
    } else if (type === "htmlText") {
      nodes.push({ type: "html", value: source.slice(start, end) });
    } else if (type === "data" || type === "characterEscape" || type === "characterReference") {
      const previous = nodes.at(-1);
      if (previous?.type === "text" && previous.end === start) previous.end = end;
      else nodes.push({ type: "text", start, end });
    }
  }
}

type ParsedSpan = Omit<ThreadLinkSpan, "href"> & { link: ThreadLink };

export interface ParsedThreadLinks {
  readonly markdown: string;
  readonly spans: ReadonlyArray<ParsedSpan>;
}

export function* parseThreadLinks(markdown: string): Generator<void, ParsedThreadLinks> {
  if (!hasThreadLinks(markdown)) return { markdown, spans: [] };

  const bom = markdown.startsWith("\uFEFF") ? 1 : 0;
  const source = markdown.slice(bom);
  let nodes: InlineNode[];
  try {
    nodes = yield* threadLinkNodes(source);
  } catch (error) {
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
    for (const match of bareThreadLinkMatches(text)) {
      const start = node.start + match.index;
      add({ start, end: start + match[0].length, href: match[0] });
    }
  }
  return { markdown, spans };
}

function readThreadLinks(markdown: string) {
  const task = parseThreadLinks(markdown);
  let step = task.next();
  while (!step.done) step = task.next();
  return step.value;
}

/** Rewrites each link outside code `replace` answers for. `label` is a Markdown link's own text. */
export function replaceThreadLinks(
  input: string | ParsedThreadLinks,
  replace: (link: ThreadLink, label: string | undefined) => string | undefined,
): string {
  const { markdown, spans } = typeof input === "string" ? readThreadLinks(input) : input;
  let result = "";
  let cursor = 0;
  for (const { start, end, link, label } of spans) {
    const rewritten = replace(link, label);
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
  markdown: string | ParsedThreadLinks,
  messageEnvironmentId: EnvironmentId,
  title: (ref: ScopedThreadRef, label: string | undefined) => string | undefined,
  unknownLabel: (
    link: ThreadLink,
    messageEnvironmentId: EnvironmentId,
  ) => string = unknownThreadLinkLabel,
): string {
  return replaceThreadLinks(markdown, (written, label) => {
    // A title is plain text; the written label is Markdown, read as text so it is escaped once.
    const text = label === undefined ? undefined : threadLinkLabelText(label);
    for (const ref of threadLinkCandidates(written, messageEnvironmentId)) {
      const current = title(ref, text);
      if (current === undefined) continue;
      return formatThreadLink(
        { environmentId: written.environmentId, threadId: ref.threadId },
        current.trim() || text || ref.threadId,
      );
    }
    if (label !== undefined && written.environmentId === null) return undefined;
    return label?.trim() || unknownLabel(written, messageEnvironmentId);
  });
}
