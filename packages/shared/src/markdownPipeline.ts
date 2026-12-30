import {
  THREAD_LINK_PROTOCOL,
  bareThreadLinkMatches,
  joinThreadLinkEmphasis,
} from "./threadLinks.ts";
import { isLocalEditorFileUrl, LOCAL_FILE_LINK_SCHEMES } from "@supaterm/contracts/editor";
import type { Paragraph, PhrasingContent, Root, RootContent } from "mdast";
import { ascendingRangeLookup, type MarkdownRange } from "./markdownRanges.ts";
import { remarkKeepWindowsPathDestinations } from "./markdownWindowsPaths.ts";
import {
  type Pluggable,
  type PluggableList,
  type Processor,
  type Transformer,
  unified,
} from "unified";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { find, html } from "property-information";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkCjkFriendly from "remark-cjk-friendly";
import remarkCjkFriendlyGfmStrikethrough from "remark-cjk-friendly-gfm-strikethrough";
import { remarkGithubAlerts } from "./markdownGithubAlerts.ts";
import { remarkNormalizeListItemIndentation } from "./markdownListIndentation.ts";
import { remarkKeepOrderedListNumbers } from "./markdownOrderedListNumbers.ts";
import {
  remarkEnableLeadingWhitespace,
  remarkKeepLeadingWhitespace,
} from "./markdownLeadingWhitespace.ts";
import {
  CODEX_ARTIFACT_TEMPLATE_HAST_PROPERTIES,
  remarkCodexDirectives,
} from "./codexMarkdownDirectives.ts";
import {
  visitMarkdownLines,
  absoluteFilePathMatches,
  isWindowsDrivePathHref,
  normalizeMarkdownLinkDestination,
  parseMarkdownFileLink,
  parseMarkdownSandboxFileLink,
} from "./markdownLinks.ts";
import { remarkEndAutolinksAtScriptPunctuation } from "./markdownScriptPunctuationAutolinks.ts";
import { CHAT_MARKDOWN_TAG_NAMES } from "./markdownSanitizeTags.ts";
import { isWindowsAbsolutePath } from "./path.ts";

export { remarkEnableOrderedListNumbers } from "./markdownOrderedListNumbers.ts";

type MarkdownImageHastNode = {
  type?: string;
  value?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: MarkdownImageHastNode[];
};

function meaningfulHastChildren(node: MarkdownImageHastNode): MarkdownImageHastNode[] {
  return (node.children ?? []).filter(
    (child) => !(child.type === "text" && (child as { value?: string }).value?.trim() === ""),
  );
}

const STANDALONE_IMAGE_BLOCKS = new Set([
  "p",
  "div",
  "li",
  "td",
  "th",
  "figure",
  "center",
  "blockquote",
]);

function soleImageDescendant(node: MarkdownImageHastNode): MarkdownImageHastNode | undefined {
  const children = meaningfulHastChildren(node);
  if (children.length !== 1) return undefined;
  const only = children[0];
  if (only?.type !== "element") return undefined;
  if (only.tagName === "img") return only;

  return only.tagName === "a" ||
    only.tagName === "strong" ||
    only.tagName === "em" ||
    only.tagName === "picture"
    ? soleImageDescendant(only)
    : undefined;
}

const BLOCK_ELEMENTS = new Set([
  ...STANDALONE_IMAGE_BLOCKS,
  "address",
  "article",
  "aside",
  "dd",
  "details",
  "dl",
  "dt",
  "figcaption",
  "footer",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "main",
  "nav",
  "ol",
  "pre",
  "section",
  "summary",
  "table",
  "ul",
]);

const isBlockOrEdge = (node: MarkdownImageHastNode | undefined) =>
  !node || (node.type === "element" && BLOCK_ELEMENTS.has(node.tagName ?? ""));

// A raw-HTML image block between other blocks sits directly under the root, with no paragraph of
// its own; it is standalone when nothing inline shares its line.
function markRootImageBlocks(root: MarkdownImageHastNode) {
  const children = meaningfulHastChildren(root).filter((child) => child.type !== "comment");
  children.forEach((child, index) => {
    if (isBlockOrEdge(child)) return;
    const image = soleImageDescendant({ children: [child] });
    if (image && isBlockOrEdge(children[index - 1]) && isBlockOrEdge(children[index + 1])) {
      image.properties = { ...image.properties, dataStandalone: true };
    }
  });
}

function markStandaloneImages(node: MarkdownImageHastNode) {
  if (node.type === "root") markRootImageBlocks(node);
  else if (node.tagName && STANDALONE_IMAGE_BLOCKS.has(node.tagName)) {
    const image = soleImageDescendant(node);
    if (image) image.properties = { ...image.properties, dataStandalone: true };
  }
  node.children?.forEach((child) => {
    if (child.type === "element") markStandaloneImages(child);
  });
}

// Whole tags, attributes, and comments, so closing-anchor text inside them never counts as a tag.
const RAW_HTML_TAG_PATTERN = /<!--[\s\S]*?(?:-->|$)|<\/?[A-Za-z](?:[^"'<>]|"[^"]*"|'[^']*')*>/g;

/**
 * Follows raw anchors the way the browser will: a bare `<a>` that never closes stays text, and
 * text inside any other open anchor already belongs to a link.
 */
function scanRawHtmlAnchors(rawType: "raw" | "html") {
  return (tree: MarkdownImageHastNode) => {
    const anchors: Array<MarkdownImageHastNode | null> = [];
    const anchorAt = new Map<MarkdownImageHastNode, MarkdownImageHastNode | null>();
    // A bare `<a>` opened in an attributed anchor closes it only if the bare one closes too.
    const nested = new Set<MarkdownImageHastNode>();
    const bare = new Set<MarkdownImageHastNode>();
    // An attributed anchor closes the open attributed one; bare anchors inside it stay text.
    const closeAttributed = () => {
      const outer = anchors.lastIndexOf(null);
      if (outer < 0) return;
      for (const anchor of anchors.splice(outer)) if (anchor) bare.add(anchor);
    };
    let rawTextTag: string | undefined;
    const visit = (node: MarkdownImageHastNode) => {
      if (node.type === rawType && typeof node.value === "string") {
        const tags = new RegExp(RAW_HTML_TAG_PATTERN);
        let offset = 0;
        while (rawTextTag !== "plaintext") {
          // Raw text ends at its closing tag even inside comment-looking text.
          const matcher = rawTextTag ? new RegExp(`</${rawTextTag}\\s*>`, "gi") : tags;
          matcher.lastIndex = offset;
          const match = matcher.exec(node.value);
          if (!match) break;
          const [tag] = match;
          offset = matcher.lastIndex;
          if (rawTextTag) {
            rawTextTag = undefined;
            continue;
          }
          if (tag.startsWith("<!--")) continue;
          const closing = /^<\/([a-z]+)\s*>$/i.exec(tag)?.[1]?.toLowerCase();
          const opening = /^<([a-z]+)(?:\s|\/?>)/i.exec(tag)?.[1]?.toLowerCase();
          if (
            opening &&
            /^(?:script|style|textarea|title|xmp|iframe|noembed|noframes|plaintext)$/.test(opening)
          ) {
            rawTextTag = opening;
          } else if (opening === "a") {
            const isBare = node.value === tag && /^<a\s*\/?>$/i.test(tag);
            if (!isBare) closeAttributed();
            else if (anchors.at(-1) === null) nested.add(node);
            anchors.push(isBare ? node : null);
          } else if (closing === "a") {
            const anchor = anchors.pop();
            if (anchor && nested.has(anchor)) anchors.pop();
          }
        }
      } else if (rawType === "html" && node.type === "text" && (rawTextTag || anchors.length > 0)) {
        anchorAt.set(node, rawTextTag || anchors.includes(null) ? null : anchors.at(-1)!);
      }
      // Markdown links render as anchors: they close raw ones, including any opened in their label.
      // The linker skips their labels.
      const link =
        node.type === "link" ||
        node.type === "linkReference" ||
        node.type === "footnoteReference" ||
        node.tagName === "a";
      if (link && !rawTextTag) closeAttributed();
      if (link && rawType === "html") return;
      node.children?.forEach(visit);
      if (link && !rawTextTag) closeAttributed();
    };

    visit(tree);
    for (const anchor of anchors) if (anchor) bare.add(anchor);
    return {
      bare,
      insideAnchor: (node: MarkdownImageHastNode) =>
        anchorAt.has(node) && !bare.has(anchorAt.get(node)!),
    };
  };
}

function rehypePreserveBareAnchorPlaceholders() {
  return (tree: MarkdownImageHastNode) => {
    for (const anchor of scanRawHtmlAnchors("raw")(tree).bare) anchor.type = "text";
  };
}

const COLOR_SCHEME_MEDIA =
  /^[\t\n\f\r ]*\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)[\t\n\f\r ]*$/i;
const FIRST_SRCSET_URL = /^[\t\n\f\r ]*([^\t\n\f\r ]+)/;

function normalizeUrlScheme(url: string): string {
  return url.replace(/^(?:https?|file):/i, (scheme) => scheme.toLowerCase());
}

/**
 * The renderer resolves an `<img>`'s `src` (workspace files, host media) but never a `<source>`'s
 * `srcset`, which would load unresolved whenever its media matched. A color-scheme source moves
 * onto the `<img>` for the renderer to pick by theme; every source is then dropped.
 */
function moveColorSchemeSourcesToImage(picture: MarkdownImageHastNode) {
  if (!picture.children) return;
  const image = picture.children.find((child) => child.tagName === "img");
  for (const source of picture.children) {
    if (source.tagName !== "source" || !image) continue;
    const media = source.properties?.media;
    const scheme = typeof media === "string" ? COLOR_SCHEME_MEDIA.exec(media)?.[1] : undefined;
    const srcSet = source.properties?.srcSet;
    const candidate = Array.isArray(srcSet) ? srcSet[0] : srcSet;
    // HTML srcset splits URLs on ASCII whitespace only, so U+00A0 in filenames stays intact.
    const url =
      typeof candidate === "string"
        ? (FIRST_SRCSET_URL.exec(candidate)?.[1]?.replace(/,+$/, "") ?? "")
        : "";
    const key = scheme?.toLowerCase() === "dark" ? "dataDarkSrc" : "dataLightSrc";
    // As in a browser, the first source that matches a scheme is the one shown.
    if (scheme && url && image.properties?.[key] === undefined) {
      // The sanitizer reads a drive letter as a protocol; as a file URL it resolves to the same path.
      const value = isWindowsDrivePathHref(url) ? `file:///${url.replaceAll("\\", "/")}` : url;
      image.properties = { ...image.properties, [key]: value };
    }
  }
  picture.children = picture.children.filter((child) => child.tagName !== "source");
}

function rehypePreserveImageSourceMeta() {
  return (tree: MarkdownImageHastNode) => {
    const visit = (node: MarkdownImageHastNode) => {
      const src = node.properties?.src;
      const title = node.properties?.title;
      if (node.type === "element" && node.tagName === "picture") {
        moveColorSchemeSourcesToImage(node);
      }
      if (node.type === "element" && node.tagName === "img") {
        node.properties = {
          ...node.properties,
          ...(typeof src === "string" && isWindowsDrivePathHref(src) ? { dataLocalSrc: src } : {}),
          ...(typeof title === "string" ? { dataMarkdownTitle: title } : {}),
        };
        for (const key of ["src", "dataDarkSrc", "dataLightSrc"]) {
          const value = node.properties[key];
          if (typeof value === "string") node.properties[key] = normalizeUrlScheme(value);
        }
      }
      node.children?.forEach(visit);
    };

    visit(tree);
    markStandaloneImages(tree);
  };
}

const IMAGE_SRC_PROTOCOLS = [...(defaultSchema.protocols?.src ?? []), "file", "supaterm-context"];
const NORMALIZED_HREF_SCHEMES = new Set([...(defaultSchema.protocols?.href ?? []), "file"]);

// The sanitizer compares schemes case-sensitively, so lowercase accepted link schemes first.
function normalizeHrefScheme(href: string): string {
  return href.replace(/^([a-z][a-z0-9+.-]*):/i, (match, scheme: string) => {
    const lower = scheme.toLowerCase();
    return NORMALIZED_HREF_SCHEMES.has(lower) ? `${lower}:` : match;
  });
}

function normalizeLocalFileHref(href: string): string {
  if (/^sandbox:/i.test(href)) {
    return parseMarkdownSandboxFileLink(href) ? href.replace(/^sandbox:/i, "sandbox:") : "";
  }
  if (!href.includes(":")) return href;
  // The sanitizer reads `.gitignore:3` or `README.md:3` as an unknown URL scheme and drops it;
  // `file:2026/a.md` has an allowed scheme and keeps its target.
  const prefix = /^([^/:]+):\d/.exec(href)?.[1];
  const keepsHref = !prefix || CHAT_MARKDOWN_SANITIZE_SCHEMA.protocols.href.includes(prefix);
  const file = !keepsHref && parseMarkdownFileLink(href);
  if (file) {
    // The parser reads `src\a.ts:3` and `~\a.md:3` with `/`; behind `./` the `\` would stay literal.
    const slashed = href.replace(/^[^:]+/, (path) => path.replace(/\\|%5c/gi, "/"));
    return slashed !== href && !/\\|%5c/i.test(file.path) ? slashed : `./${href}`;
  }
  try {
    const url = new URL(href);
    return isLocalEditorFileUrl(url) ? url.href : href;
  } catch {
    // Not an absolute URL; the sanitizer decides.
    return href;
  }
}

function rehypeNormalizeLocalFileLinks() {
  return (tree: MarkdownImageHastNode) => {
    const visit = (node: MarkdownImageHastNode) => {
      const href = node.properties?.href;
      if (node.type === "element" && node.tagName === "a" && typeof href === "string") {
        const normalized = normalizeLocalFileHref(normalizeHrefScheme(href));
        if (normalized !== href) node.properties = { ...node.properties, href: normalized };
      }
      node.children?.forEach(visit);
    };

    visit(tree);
  };
}

const CHAT_MARKDOWN_SANITIZE_SCHEMA = {
  ...defaultSchema,
  tagNames: CHAT_MARKDOWN_TAG_NAMES,
  attributes: {
    ...defaultSchema.attributes,
    "*": (defaultSchema.attributes?.["*"] ?? []).filter((attribute) => attribute !== "title"),
    // Fence languages plus the two math classes the web chat's math plugin emits.
    code: [
      ["className", /^language-./, "math-inline", "math-display"],
      "dataCodeMeta",
      "dataInlineCode",
    ],
    blockquote: [...(defaultSchema.attributes?.blockquote ?? []), "dataAlert"],
    div: [...(defaultSchema.attributes?.div ?? []), ...CODEX_ARTIFACT_TEMPLATE_HAST_PROPERTIES],
    a: [...(defaultSchema.attributes?.a ?? []), "dataPullRequestAutolink", "dataBareDrivePath"],
    img: [
      ...(defaultSchema.attributes?.img ?? []),
      "dataDarkSrc",
      "dataLightSrc",
      "dataLocalSrc",
      "dataMarkdownTitle",
      "dataStandalone",
    ],
  },
  protocols: {
    ...defaultSchema.protocols,
    href: [
      ...(defaultSchema.protocols?.href ?? []),
      "file",
      "sandbox",
      "supaterm-citation",
      "supaterm-context",
      THREAD_LINK_PROTOCOL,
      // Scheme only: the renderer's URL transform checks the rest of the link shape.
      ...LOCAL_FILE_LINK_SCHEMES,
    ],
    src: IMAGE_SRC_PROTOCOLS,
    dataDarkSrc: IMAGE_SRC_PROTOCOLS,
    dataLightSrc: IMAGE_SRC_PROTOCOLS,
  },
} satisfies Parameters<typeof rehypeSanitize>[0];

// CJK emphasis and strikethrough close next to CJK punctuation.
export const CHAT_MARKDOWN_MATH_REMARK_PLUGIN: Pluggable = [
  remarkMath,
  { singleDollarTextMath: true },
];

const DOLLAR_SIGN = "$".charCodeAt(0);

/** Forges read llm-math's `\(…\)` and `\[…\]` as escaped brackets, so this keeps only `$` math. */
function remarkDollarMath(this: Processor, options: Parameters<typeof remarkMath>[0]) {
  remarkMath.call(this, options);
  const extensions = this.data().micromarkExtensions ?? [];
  const { flow, text } = extensions.pop() ?? {};
  extensions.push({
    flow: { [DOLLAR_SIGN]: flow?.[DOLLAR_SIGN] },
    text: { [DOLLAR_SIGN]: text?.[DOLLAR_SIGN] },
  });
}

export const CHANGE_REQUEST_MATH_REMARK_PLUGIN: Pluggable = [
  remarkDollarMath,
  { singleDollarTextMath: true },
];

export const CHAT_MARKDOWN_REMARK_PLUGINS: PluggableList = [
  remarkGfm,
  remarkCjkFriendly,
  remarkCjkFriendlyGfmStrikethrough,
  remarkEndAutolinksAtScriptPunctuation,
  remarkKeepAutolinkSuffixes,
  remarkKeepWindowsPathDestinations,
  remarkGithubAlerts,
  remarkKeepOrderedListNumbers,
  remarkNormalizeListItemIndentation,
  remarkLinkProse,
  remarkCodexDirectives,
  remarkBreakAroundImageLines,
  remarkPreserveCodeMeta,
  remarkNormalizeLinksAndTagInlineCode,
];

// Leading whitespace is kept only where each line renders as a line.
export const CHAT_MARKDOWN_REMARK_PLUGINS_WITH_BREAKS: PluggableList = [
  remarkGfm,
  remarkCjkFriendly,
  remarkCjkFriendlyGfmStrikethrough,
  remarkEndAutolinksAtScriptPunctuation,
  remarkKeepAutolinkSuffixes,
  remarkKeepLeadingWhitespace,
  remarkKeepWindowsPathDestinations,
  remarkGithubAlerts,
  remarkKeepOrderedListNumbers,
  remarkNormalizeListItemIndentation,
  remarkLinkProse,
  remarkCodexDirectives,
  remarkBreakAroundImageLines,
  remarkBreaks,
  remarkPreserveCodeMeta,
  remarkNormalizeLinksAndTagInlineCode,
];

// Users type paths like ~/a and (~/b, which GFM's single-tilde strikethrough hides as <del>.
// Appended after the base list, this reconfigures its remark-gfm entry; ~~double~~ still strikes.
// Users also indent lines with spaces, which CommonMark drops from a paragraph.
// A Codex marker a user pastes is their text, not metadata.
export const CHAT_USER_MARKDOWN_REMARK_PLUGINS: PluggableList = [
  [remarkGfm, { singleTilde: false }],
  [remarkCjkFriendlyGfmStrikethrough, { singleTilde: false }],
  [remarkCodexDirectives, { hideMarkers: false }],
  remarkEnableLeadingWhitespace,
];

// Start tags an HTML parser closes an open `<p>` for.
const CLOSES_PARAGRAPH = new Set(
  "address article aside blockquote center details dialog dir div dl fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr li listing main menu nav ol p plaintext pre search section summary table ul xmp dd dt".split(
    " ",
  ),
);
const HEADING = /^h[1-6]$/;

interface HtmlScope {
  readonly anchor: boolean;
  readonly paragraph: boolean;
  readonly heading: boolean;
}

/**
 * Whether the tree needs the HTML parser: raw HTML, or nesting it repairs (a footnote call in a
 * link label nests `<a>`). Otherwise it only rewrites properties as hast-util-to-parse5 does and
 * drops `data`, both repeated here, and moves blank text that renders the same.
 */
function needsHtmlParser(node: MarkdownImageHastNode, scope: HtmlScope): boolean {
  if (node.type === "raw") return true;
  let inner = scope;
  if (node.type === "element" && node.tagName) {
    const { tagName } = node;
    const heading = HEADING.test(tagName);
    if (
      (tagName === "a" && scope.anchor) ||
      (scope.paragraph && CLOSES_PARAGRAPH.has(tagName)) ||
      (heading && scope.heading)
    ) {
      return true;
    }
    const nextAnchor = scope.anchor || tagName === "a";
    const nextParagraph = scope.paragraph || tagName === "p";
    const nextHeading = scope.heading || heading;
    if (
      nextAnchor !== scope.anchor ||
      nextParagraph !== scope.paragraph ||
      nextHeading !== scope.heading
    ) {
      inner = {
        anchor: nextAnchor,
        paragraph: nextParagraph,
        heading: nextHeading,
      };
    }
    const properties = node.properties;
    if (properties !== undefined) {
      // `delete` inside `for...in` is far slower in V8 than over a key snapshot.
      for (const key of Object.keys(properties)) {
        const value = properties[key];
        const info = find(html, key);
        if (
          value === false ||
          value === null ||
          value === undefined ||
          Number.isNaN(value) ||
          (!value && info.boolean)
        ) {
          delete properties[key];
        } else if (value === true && !info.boolean && !info.overloadedBoolean) {
          properties[key] = "";
        }
      }
    }
    if ("data" in node) delete (node as { data?: unknown }).data;
  }
  const children = node.children;
  if (children === undefined || children.length === 0) return false;
  for (let i = 0; i < children.length; i += 1) {
    if (needsHtmlParser(children[i]!, inner)) return true;
  }
  return false;
}

const TOP_SCOPE: HtmlScope = { anchor: false, paragraph: false, heading: false };

/** rehype-raw reparses the whole tree through an HTML parser, which most trees can skip. */
function rehypeRawWhenPresent(this: Processor) {
  const transform = rehypeRaw.call(this) as unknown as (
    tree: MarkdownImageHastNode,
    file: unknown,
  ) => unknown;
  return (tree: MarkdownImageHastNode, file: unknown) =>
    needsHtmlParser(tree, TOP_SCOPE) ? transform(tree, file) : undefined;
}

export const CHAT_MARKDOWN_REHYPE_PLUGINS: PluggableList = [
  rehypePreserveBareAnchorPlaceholders,
  rehypeRawWhenPresent,
  rehypePreserveImageSourceMeta,
  rehypeNormalizeLocalFileLinks,
  [rehypeSanitize, CHAT_MARKDOWN_SANITIZE_SCHEMA],
];

const isImageNode = (node: PhrasingContent | undefined): boolean =>
  node?.type === "image" ||
  node?.type === "imageReference" ||
  ((node?.type === "link" || node?.type === "linkReference") &&
    node.children.length === 1 &&
    isImageNode(node.children[0]));
const endsLine = (node: PhrasingContent | undefined) =>
  node === undefined ||
  node.type === "break" ||
  (node.type === "text" && /(?:\r\n|\r|\n)[ \t]*$/.test(node.value));
const startsLine = (node: PhrasingContent | undefined) =>
  node === undefined ||
  node.type === "break" ||
  (node.type === "text" && /^[ \t]*(?:\r\n|\r|\n)/.test(node.value));

// A caption line ending in a screenshot reads as a figure, so the trailing images get a line.
function trailingImagesStart(children: readonly PhrasingContent[]): number | undefined {
  let start: number | undefined;
  for (let index = children.length - 1; index >= 0; index--) {
    const child = children[index]!;
    if (isImageNode(child)) start = index;
    else if (child.type !== "break" && !(child.type === "text" && !child.value.trim()))
      return start;
  }
  return undefined;
}

function breakLinesAroundImages(paragraph: Paragraph) {
  const children = paragraph.children;
  if (!children.some(isImageNode)) return;
  const ownsLine = (index: number) =>
    isImageNode(children[index]) &&
    endsLine(children[index - 1]) &&
    startsLine(children[index + 1]);
  const trailingStart = trailingImagesStart(children);
  paragraph.children = children.flatMap((child, index): PhrasingContent[] => {
    // Kept indentation after a line ending already sits on a line of its own.
    const beforeTrailing =
      index + 1 === trailingStart &&
      !(child.type === "text" && !child.value.trim() && endsLine(children[index - 1]));
    if (child.type !== "text") {
      return beforeTrailing && child.type !== "break" ? [child, { type: "break" }] : [child];
    }
    const afterImage = ownsLine(index - 1);
    const beforeImage = ownsLine(index + 1);
    if (!afterImage && !beforeImage && !beforeTrailing) return [child];
    const parts: PhrasingContent[] = [];
    let value = child.value;
    if (afterImage) {
      value = value.replace(/^[ \t]*(?:\r\n|\r|\n)/, "");
      parts.push({ type: "break" });
    }
    const breakAfter = (beforeImage && /(?:\r\n|\r|\n)[ \t]*$/.test(value)) || beforeTrailing;
    if (breakAfter) value = value.replace(/[ \t]*(?:(?:\r\n|\r|\n)[ \t]*)?$/, "");
    if (value) parts.push({ type: "text", value });
    if (breakAfter) parts.push({ type: "break" });
    return parts;
  });
}

/**
 * Agents label screenshots with a line like `**Palette**` right above the image. CommonMark
 * joins those lines into one paragraph, which puts the image inline beside its label. An
 * image alone on its source line keeps that line; prose and inline badges still wrap.
 */
function remarkBreakAroundImageLines() {
  return (tree: Root) => {
    const visit = (node: Root | RootContent) => {
      if (node.type === "paragraph") breakLinesAroundImages(node);
      else if (node.type !== "heading" && node.type !== "table" && "children" in node)
        node.children.forEach(visit);
    };
    visit(tree);
  };
}

type MarkdownAstNode = {
  type?: string;
  meta?: unknown;
  url?: string;
  data?: {
    hProperties?: Record<string, unknown>;
  };
  children?: MarkdownAstNode[];
};

function remarkKeepAutolinkSuffixes(): Transformer<Root> {
  return (tree, file) => {
    const source = String(file).replace(/^\uFEFF/, "");
    const visit = (node: Root | RootContent) => {
      if (!("children" in node) || node.type === "link" || node.type === "linkReference") return;
      for (let index = 0; index < node.children.length; index++) {
        const child = node.children[index];
        const next = node.children[index + 1];
        if (child?.type === "link" && /^https?:\/\//i.test(child.url) && next?.type === "text") {
          const suffix = /^[_~]+/.exec(next.value)?.[0];
          if (!suffix) continue;
          const label = child.children.length === 1 ? child.children[0] : undefined;
          if (label?.type !== "text") continue;
          if (label.value !== child.url && `http://${label.value}` !== child.url) continue;
          const start = child.position?.start.offset;
          const end = child.position?.end.offset;
          const bare =
            !child.position ||
            (start !== undefined &&
              end !== undefined &&
              source.slice(start, end) === label.value &&
              source.slice(end, end + suffix.length) === suffix);
          if (bare) {
            child.url += suffix;
            label.value += suffix;
            next.value = next.value.slice(suffix.length);
            if (child.position && end !== undefined) {
              const boundary = {
                ...child.position.end,
                column: child.position.end.column + suffix.length,
                offset: end + suffix.length,
              };
              child.position.end = boundary;
              if (label.position) label.position.end = boundary;
              if (next.position) next.position.start = boundary;
            }
            if (!next.value) node.children.splice(index + 1, 1);
          }
        }
        if (child) visit(child);
      }
    };
    visit(tree);
  };
}

function remarkLinkProse(): Transformer<Root> {
  return (tree, file) => {
    const markdown = String(file);
    const linkThreads = markdown.includes(THREAD_LINK_PROTOCOL + "://");
    // Raw `<a>` tags are sibling html nodes, so text inside one is not under a link node.
    const { insideAnchor } = scanRawHtmlAnchors("html")(tree);
    const visit = (node: Root | RootContent) => {
      if (!("children" in node) || node.type === "link" || node.type === "linkReference") return;
      if (linkThreads) joinThreadLinkEmphasis(node.children, markdown);
      node.children = node.children.flatMap((child): typeof node.children => {
        if (child.type !== "text" || insideAnchor(child)) {
          visit(child);
          return [child];
        }
        const parts: PhrasingContent[] = [];
        let offset = 0;
        const files = absoluteFilePathMatches(child.value);
        const matches =
          linkThreads && child.value.includes(THREAD_LINK_PROTOCOL + "://")
            ? [
                ...files,
                ...Array.from(bareThreadLinkMatches(child.value), (match) => ({
                  index: match.index,
                  path: match[0],
                  href: match[0],
                  isDrivePath: false,
                })),
              ].sort((a, b) => a.index - b.index)
            : files;
        for (const { index, path, href, isDrivePath } of matches) {
          if (index < offset) continue;
          if (index > offset) parts.push({ type: "text", value: child.value.slice(offset, index) });
          parts.push({
            type: "link",
            url: href,
            children: [{ type: "text", value: path }],
            // Chat keeps a prose `C:\x` as text on a host that cannot open drive paths.
            ...(isDrivePath ? { data: { hProperties: { dataBareDrivePath: "" } } } : {}),
          });
          offset = index + path.length;
        }
        if (offset === 0) return [child];
        if (offset < child.value.length)
          parts.push({ type: "text", value: child.value.slice(offset) });
        return parts;
      });
    };
    visit(tree);
  };
}

function remarkPreserveCodeMeta() {
  return (tree: MarkdownAstNode) => {
    const visit = (node: MarkdownAstNode) => {
      if (node.type === "paragraph" || node.type === "heading" || node.type === "table") return;
      if (node.type === "code" && typeof node.meta === "string" && node.meta.trim().length > 0) {
        node.data = {
          ...node.data,
          hProperties: {
            ...node.data?.hProperties,
            dataCodeMeta: node.meta.trim(),
          },
        };
      }
      node.children?.forEach(visit);
    };

    visit(tree);
  };
}

function remarkNormalizeLinksAndTagInlineCode() {
  return (tree: MarkdownAstNode) => {
    const visit = (node: MarkdownAstNode, insideLink: boolean) => {
      if ((node.type === "link" || node.type === "definition") && typeof node.url === "string") {
        const path = node.url.replace(/%5C/gi, "\\");
        if (/^[A-Za-z]:[\\/]/.test(path)) {
          node.url = `file:///${path.replaceAll("\\", "/")}`;
        }
      }
      if (node.type === "inlineCode" && !insideLink) {
        node.data = {
          ...node.data,
          hProperties: {
            ...node.data?.hProperties,
            dataInlineCode: "",
          },
        };
      }
      const childInsideLink = insideLink || node.type === "link" || node.type === "linkReference";
      node.children?.forEach((child) => visit(child, childInsideLink));
    };

    visit(tree, false);
  };
}

export function shouldPreserveAssistantLineBreaks(text: string): boolean {
  if (!text.includes("★ Insight")) return false;
  // An insight quoted inside a code block stays code, so it turns nothing on.
  let prose = "";
  // The scanner splits on LF only, so lone CR line endings become LF first.
  const source = text.replace(/^\uFEFF/u, "").replace(/\r(?!\n)/gu, "\n");
  visitMarkdownLines(source, (line, start, code) => {
    if (!code) prose += line + (source[start + line.length] === "\n" ? "\n" : "");
  });
  return /^★ Insight(?:\s|─)|(?<![^\r\n])`★ Insight[ \t]+─{3,}`[ \t]*(?![^\r\n])/mu.test(prose);
}

export function remarkAssistantInsights(this: Processor) {
  return (tree: Root, file: { value: unknown }) => {
    const text = String(file.value);
    // Positions skip the one leading BOM the parser consumes; the reparse keeps it for that.
    const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
    const source = text.slice(bom.length);
    if (!source.includes("★ Insight")) return;
    // A parent starts no later than its children, so both lists are sorted by start.
    const codeRanges: Array<MarkdownRange> = [];
    const codeAndQuoteRanges: Array<MarkdownRange> = [];
    const inspect = (node: RootContent | PhrasingContent) => {
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (start !== undefined && end !== undefined) {
        const code =
          node.type === "code" ||
          node.type === "html" ||
          (node.type === "inlineCode" && node.position?.start.line !== node.position?.end.line);
        if (code) codeRanges.push([start, end]);
        if (code || node.type === "blockquote") codeAndQuoteRanges.push([start, end]);
      }
      if ("children" in node) node.children.forEach(inspect);
    };
    tree.children.forEach(inspect);
    const blocksClosing = ascendingRangeLookup(codeRanges);
    const blocksOpening = ascendingRangeLookup(codeAndQuoteRanges);
    const starts = new Set<number>();
    const offsets: { original: number; rewritten: number; prefix: number }[] = [];
    let indent: string | undefined;
    let original = 0;
    let rewritten = 0;
    const lines = source.split(/(?<=\n)|(?<=\r)(?!\n)/u).map((line, index) => {
      const value = line.replace(/[\r\n]+$/u, "");
      const blocked =
        value.includes("───") &&
        (indent === undefined ? blocksOpening(original) : blocksClosing(original));
      const opening =
        indent === undefined && !blocked
          ? /^( {0,3})(`?)★ Insight[ \t]+─{3,}\2[ \t]*$/u.exec(value)
          : null;
      const closing =
        indent !== undefined && !blocked ? /^( {0,3})(`?)─{3,}\2[ \t]*$/u.exec(value) : null;
      let prefix = 0;
      let output = line;
      if (opening) {
        indent = opening[1] ?? "";
        starts.add(index + 1);
        output = ">" + line.slice(value.length);
      } else if (closing && closing[1] === indent) {
        indent = undefined;
        output = line.slice(value.length);
      } else if (indent !== undefined) {
        prefix = 2;
        output = "> " + line;
      }
      offsets.push({ original, rewritten, prefix });
      original += line.length;
      rewritten += output.length;
      return output;
    });
    if (starts.size === 0) return;
    const parsed = this.parse(bom + lines.join("")) as Root;
    const restorePosition = (node: RootContent | PhrasingContent) => {
      if (node.position) {
        for (const point of [node.position.start, node.position.end]) {
          const offset = offsets[point.line - 1];
          if (!offset) continue;
          point.column = Math.max(1, point.column - offset.prefix);
          if (point.offset !== undefined)
            point.offset += offset.original - offset.rewritten - offset.prefix;
        }
      }
      if ("children" in node) node.children.forEach(restorePosition);
    };
    for (const node of parsed.children) {
      if (node.type === "blockquote" && starts.has(node.position?.start.line ?? 0)) {
        node.data = { ...node.data, hProperties: { dataAlert: "insight" } };
      }
      restorePosition(node);
    }
    tree.children = parsed.children;
  };
}

export type ChatMarkdownImageProperties = {
  readonly src?: unknown;
  readonly dataLocalSrc?: unknown;
  readonly dataDarkSrc?: unknown;
  readonly dataLightSrc?: unknown;
};

/** Keep the authored path for file links and normalize Windows separators for classification. */
export function chatMarkdownImageSource(
  properties?: ChatMarkdownImageProperties,
  theme?: "dark" | "light",
) {
  const themeSrc =
    theme === undefined
      ? undefined
      : properties?.[theme === "dark" ? "dataDarkSrc" : "dataLightSrc"];
  const localSrc = typeof themeSrc === "string" ? undefined : properties?.dataLocalSrc;
  const source =
    typeof themeSrc === "string"
      ? themeSrc
      : typeof localSrc === "string"
        ? localSrc
        : properties?.src;
  if (typeof source !== "string") return null;
  const authoredSrc = normalizeMarkdownLinkDestination(source);
  return {
    authoredSrc,
    classifiedSrc: typeof localSrc === "string" ? authoredSrc.replaceAll("\\", "/") : authoredSrc,
  };
}

function createImageSourceProcessor() {
  return unified()
    .use(remarkParse)
    .use(CHAT_MARKDOWN_REMARK_PLUGINS)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(CHAT_MARKDOWN_REHYPE_PLUGINS);
}
let imageSourceProcessor: ReturnType<typeof createImageSourceProcessor> | undefined;

interface ImageSourceNode {
  readonly type: string;
  readonly tagName?: string;
  readonly properties?: ChatMarkdownImageProperties;
  readonly children?: ReadonlyArray<ImageSourceNode>;
}

/**
 * Collect the fallback and every theme variant so images are available to all viewers.
 */
export function chatMarkdownImageSources(markdown: string): Array<string> {
  // Every image starts as `![` or raw HTML; no plugin in this pipeline synthesizes one.
  if (!markdown.includes("!") && !markdown.includes("<")) return [];
  const sources: Array<string> = [];
  const visit = (node: ImageSourceNode) => {
    if (node.type === "element" && node.tagName === "img") {
      const properties = node.properties;
      const fallback = chatMarkdownImageSource(properties);
      if (fallback) sources.push(fallback.classifiedSrc);
      for (const [theme, variant] of [
        ["dark", properties?.dataDarkSrc],
        ["light", properties?.dataLightSrc],
      ] as const) {
        if (typeof variant !== "string") continue;
        const source = chatMarkdownImageSource(properties, theme);
        if (source) sources.push(source.classifiedSrc);
      }
    }
    node.children?.forEach(visit);
  };
  const processor = (imageSourceProcessor ??= createImageSourceProcessor());
  visit(processor.runSync(processor.parse(markdown)) as ImageSourceNode);
  return sources;
}

function createLinkDestinationProcessor() {
  return unified().use(remarkParse).use(remarkKeepWindowsPathDestinations);
}
let linkDestinationProcessor: ReturnType<typeof createLinkDestinationProcessor> | undefined;

// An angle destination cannot hold an unescaped `<` or `>`, or end on a lone backslash.
const ANGLE_DESTINATION_CONTENT = /^(?:[^\\<>]|\\.)*$/;

/** Reads a destination from `extractMarkdownLinkHrefs` as the renderer's parser does. */
export function decodeMarkdownLinkEscapes(href: string): string {
  // Only the parser knows character references, so destinations that may have one go through it.
  if (href.includes("&")) {
    // The extractor drops angle brackets, and only that form keeps an unmatched `)` in the path.
    const destination = ANGLE_DESTINATION_CONTENT.test(href) ? `<${href}>` : href;
    const processor = (linkDestinationProcessor ??= createLinkDestinationProcessor());
    const paragraph = processor.parse(`[](${destination})`).children[0];
    const link = paragraph?.type === "paragraph" ? paragraph.children[0] : undefined;
    if (link?.type === "link") return link.url;
  }
  return isWindowsAbsolutePath(href) ? href : href.replace(/\\([!-/:-@[-`{-~])/g, "$1");
}
