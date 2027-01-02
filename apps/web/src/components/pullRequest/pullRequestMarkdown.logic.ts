import {
  changeRequestReferenceAutolinker,
  expandGithubEmojiAliases,
  pageRepositoryUrl,
  resolveChangeRequestMediaUrl,
  resolveRelativeArtifactLink,
  splitPullRequestBody as splitBody,
  type PullRequestBodySegment as BodySegment,
} from "@supaterm/client-runtime/pull-request-markdown";
import {
  sourceControlClients,
  type ReferenceAutolink,
} from "@supaterm/client-runtime/source-control-clients";
import {
  CHAT_MARKDOWN_REHYPE_PLUGINS,
  CHAT_MARKDOWN_REMARK_PLUGINS,
} from "@supaterm/shared/markdownPipeline";
import type { Nodes } from "hast";
import { parseFragment, type DefaultTreeAdapterMap } from "parse5";
import type { FootnoteDefinition, FootnoteReference, Nodes as MarkdownNodes, Root } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified, type PluggableList } from "unified";
import { scriptNumber } from "@supaterm/shared/scriptNumber";
import { parseUrl } from "@supaterm/shared/url";

type FootnoteMode = "omit" | "omit-seeded" | "only";

/** `footnotes` is how a markdown segment renders the body's footnotes. */
export type PullRequestBodySegment = BodySegment & { readonly footnotes?: FootnoteMode };

const footnoteParser = unified().use(remarkParse).use(remarkGfm);

function visitFootnotes(
  node: MarkdownNodes,
  onDefinition: (definition: FootnoteDefinition) => void,
  onReference: (reference: FootnoteReference) => void,
): void {
  if (node.type === "footnoteDefinition") return onDefinition(node);
  if (node.type === "footnoteReference") return onReference(node);
  if (!("children" in node)) return;
  for (const child of node.children) visitFootnotes(child, onDefinition, onReference);
}

/** The label of each footnote `body` defines, by identifier, first definition first. */
function footnoteLabels(body: string): ReadonlyMap<string, string> {
  const labels = new Map<string, string>();
  visitFootnotes(
    footnoteParser.parse(body),
    (definition) => {
      if (!labels.has(definition.identifier)) {
        labels.set(definition.identifier, definition.label ?? definition.identifier);
      }
    },
    () => {},
  );
  return labels;
}

/** The labels `markdown` cites outside its notes, in order and once per citation. */
function footnoteCitations(
  markdown: string,
  labels: ReadonlyMap<string, string>,
  stubs: string,
): string[] {
  if (!markdown.includes("[^")) return [];
  const citations: string[] = [];
  visitFootnotes(
    footnoteParser.parse(`${stubs}\n\n<!-- -->\n\n${markdown}`),
    () => {},
    (reference) => {
      const label = labels.get(reference.identifier);
      if (label !== undefined) citations.push(label);
    },
  );
  return citations;
}

/** How much text the footnote stubs and seeds may add across all segments. */
const FOOTNOTE_PREFIX_MAX_ADDED_LENGTH = 256 * 1024;

/**
 * Lifted media renders each markdown segment as its own document. A segment that cites footnotes
 * leads with one-line stubs and the citations before it, so numbers and ids match the whole body,
 * and one trailing segment renders the body's notes.
 */
export function splitPullRequestBody(
  body: string,
  resolveUrl?: (url: string) => string,
  mediaHost?: string,
): ReadonlyArray<PullRequestBodySegment> {
  const segments = splitBody(body, resolveUrl, mediaHost);
  if ((segments.length < 2 && segments[0]?.kind !== "table") || !body.includes("[^"))
    return segments;
  const labels = footnoteLabels(body);
  if (labels.size === 0) return segments;
  const stubs = [...labels.values()].map((label) => `[^${label}]: .`).join("\n");
  // Text may lead with the body's reference definitions, one per line, then a blank line.
  const startInBody = (segment: Extract<BodySegment, { kind: "markdown" }>) =>
    body.slice(segment.sourceOffset, segment.sourceOffset + segment.text.length) === segment.text
      ? segment.sourceOffset
      : segment.sourceOffset + segment.text.indexOf("\n\n") + 2;
  const probe = `[^${labels.values().next().value ?? ""}]`;
  const countCitations = (markdown: string) => footnoteCitations(markdown, labels, stubs).length;
  let tableStarts: number[] | undefined;
  const lineIsMarkdown = new Map<number, boolean>();
  // A cell's text is raw HTML until a blank line ends the table's HTML block, even across lifted
  // media, so a citation where the segment starts, read from the table's start, tells which.
  const readAsMarkdown = (cell: BodySegment) => {
    if (cell.kind !== "markdown" || !cell.text.includes("[^")) return true;
    const start = startInBody(cell);
    const lineStart = Math.max(
      body.lastIndexOf("\n", start - 1),
      body.lastIndexOf("\r", start - 1),
    );
    const cached = lineIsMarkdown.get(lineStart);
    if (cached !== undefined) return cached;
    tableStarts ??= [...body.matchAll(/<table\b/giu)].map((match) => match.index);
    const table = body.slice(
      tableStarts.findLast((at) => at < start),
      start,
    );
    const isMarkdown = countCitations(`${table}${probe}`) > countCitations(table);
    lineIsMarkdown.set(lineStart, isMarkdown);
    return isMarkdown;
  };
  const inReadingOrder = (segment: BodySegment): ReadonlyArray<BodySegment> =>
    segment.kind === "table"
      ? segment.rows
          .flat()
          .flatMap((cell) => cell.segments.filter(readAsMarkdown).flatMap(inReadingOrder))
      : [segment];
  const cited: string[] = [];
  const withStubs = new Map<BodySegment, PullRequestBodySegment>();
  let added = 0;
  for (const segment of segments.flatMap(inReadingOrder)) {
    const bomLength =
      segment.kind === "markdown" && segment.sourceOffset === 0 && segment.text.startsWith("\uFEFF")
        ? 1
        : 0;
    const citations =
      segment.kind === "markdown"
        ? footnoteCitations(segment.text.slice(bomLength), labels, stubs)
        : [];
    if (segment.kind !== "markdown" || citations.length === 0) {
      continue;
    }
    // The comment closes the last stub, so a segment opening with indented code stays code.
    const seed = cited.map((label) => `[^${label}]`).join(" ") || "<!-- -->";
    const prefix = `${stubs}\n\n${seed}\n\n`;
    // Seeds grow with segments times citations; past the budget the body renders as one document.
    added += prefix.length;
    if (added > FOOTNOTE_PREFIX_MAX_ADDED_LENGTH) {
      const text = body.replace(/^(?:\r|\n)+/u, "");
      return [
        {
          id: "markdown:0",
          kind: "markdown",
          text: text.trimEnd(),
          sourceOffset: body.length - text.length,
        },
      ];
    }
    const footnotes = cited.length > 0 ? "omit-seeded" : "omit";
    cited.push(...citations);
    withStubs.set(segment, {
      ...segment,
      text: prefix + segment.text.slice(bomLength),
      sourceOffset: segment.sourceOffset + bomLength - prefix.length,
      footnotes,
    });
  }
  if (cited.length === 0) return segments;
  const stubbed = (segment: BodySegment): PullRequestBodySegment =>
    segment.kind === "table"
      ? {
          ...segment,
          rows: segment.rows.map((cells) =>
            cells.map((cell) => ({ ...cell, segments: cell.segments.map(stubbed) })),
          ),
        }
      : (withStubs.get(segment) ?? segment);
  return [
    ...segments.map(stubbed),
    { id: "footnotes", kind: "markdown", text: body, sourceOffset: 0, footnotes: "only" },
  ];
}

/** Citations that only number the notes: they still count, but render nothing. */
function hiddenCitations(references: FootnoteReference[]) {
  for (const reference of references) reference.data = { ...reference.data, hChildren: [] };
  return { type: "paragraph" as const, data: { hName: "span" }, children: references };
}

/** Renders a split segment's share of the body's footnotes; see `splitPullRequestBody`. */
function remarkPullRequestFootnotes(mode: FootnoteMode) {
  const strip = (node: MarkdownNodes, definitions: FootnoteDefinition[]) => {
    if (!("children" in node)) return;
    const kept = node.children.filter((child) => {
      if (child.type !== "footnoteDefinition") return true;
      definitions.push(child);
      return false;
    });
    node.children = kept as typeof node.children;
    for (const child of kept) strip(child, definitions);
  };
  return (tree: Root) => {
    const definitions: FootnoteDefinition[] = [];
    strip(tree, definitions);
    if (mode === "omit-seeded") {
      const [seed] = tree.children;
      if (seed?.type === "paragraph") {
        tree.children[0] = hiddenCitations(
          seed.children.filter((child) => child.type === "footnoteReference"),
        );
      }
    } else if (mode === "only") {
      const references: FootnoteReference[] = [];
      visitFootnotes(
        tree,
        () => {},
        (reference) => references.push(reference),
      );
      tree.children = [hiddenCitations(references), ...definitions];
    }
  };
}

const footnotePlugins = new WeakMap<PluggableList, Map<FootnoteMode, PluggableList>>();

/** Kept per plugin list, so a segment keeps sharing its renderer's parse cache. */
export function pullRequestFootnotePlugins(
  plugins: PluggableList | undefined,
  footnotes: FootnoteMode,
): PluggableList {
  const base = plugins ?? NO_PLUGINS;
  let byMode = footnotePlugins.get(base);
  if (byMode === undefined) footnotePlugins.set(base, (byMode = new Map()));
  let withMode = byMode.get(footnotes);
  if (withMode === undefined) {
    withMode = [...base, [remarkPullRequestFootnotes, footnotes]];
    byMode.set(footnotes, withMode);
  }
  return withMode;
}

type MarkdownNode = {
  type: string;
  value?: string;
  children?: MarkdownNode[];
  url?: string;
  data?: unknown;
};

const AUTOLINK_IGNORED_TYPES = new Set(["link", "linkReference"]);

export function remarkPullRequestAutolinks(options: {
  readonly autolinks: (text: string) => ReadonlyArray<ReferenceAutolink>;
}) {
  const visit = (node: MarkdownNode): void => {
    const children = node.children;
    if (children === undefined) return;
    for (let index = 0; index < children.length; index += 1) {
      const child = children[index]!;
      if (AUTOLINK_IGNORED_TYPES.has(child.type)) continue;
      if (child.type !== "text" || child.value === undefined) {
        visit(child);
        continue;
      }
      const value = child.value;
      const links = options.autolinks(value);
      if (links.length === 0) continue;
      const replacements: MarkdownNode[] = [];
      let start = 0;
      for (const link of links) {
        if (start < link.index) {
          replacements.push({ type: "text", value: value.slice(start, link.index) });
        }
        replacements.push({
          type: "link",
          url: link.url,
          data: { hProperties: { dataPullRequestAutolink: link.kind } },
          children: [{ type: "text", value: link.label }],
        });
        start = link.index + link.text.length;
      }
      if (start < value.length) replacements.push({ type: "text", value: value.slice(start) });
      children.splice(index, 1, ...replacements);
      index += replacements.length - 1;
    }
  };
  return (tree: MarkdownNode) => visit(tree);
}

export function remarkArtifactLinks(artifactUrl: string) {
  const visit = (node: MarkdownNode): void => {
    if ((node.type === "link" || node.type === "definition") && node.url !== undefined) {
      node.url = resolveRelativeArtifactLink(node.url, artifactUrl) ?? node.url;
    }
    node.children?.forEach(visit);
  };
  return (tree: MarkdownNode) => visit(tree);
}

const IMAGE_URL_PROPERTIES = ["src", "dataDarkSrc", "dataLightSrc"];
const LINK_URL_PROPERTIES = ["href"];

/** Runs on the rendered tree, so the raw HTML images and links forges allow resolve too. */
function rehypeForgePageUrls(page: { readonly provider: string; readonly url: string }) {
  const visit = (node: Nodes): void => {
    if (node.type === "element") {
      const names =
        node.tagName === "img"
          ? IMAGE_URL_PROPERTIES
          : // A bare file path the pipeline linked has no position, and stays a file on the machine.
            node.tagName === "a" && node.position
            ? LINK_URL_PROPERTIES
            : [];
      for (const name of names) {
        const url = node.properties[name];
        if (typeof url === "string") {
          node.properties[name] = resolveChangeRequestMediaUrl(url, page);
        }
      }
    }
    if ("children" in node) node.children.forEach(visit);
  };
  return (tree: Nodes) => visit(tree);
}

/** GitHub renders `:alias:` emoji in prose; code keeps them, being `inlineCode`/`code`, not `text`. */
function remarkGithubEmoji() {
  const visit = (node: MarkdownNode): void => {
    if (node.type === "text" && node.value !== undefined)
      node.value = expandGithubEmojiAliases(node.value);
    node.children?.forEach(visit);
  };
  return (tree: MarkdownNode) => visit(tree);
}

const NO_PLUGINS: PluggableList = [];
const markdownPlugins = new Map<string, PluggableList>();

/**
 * One plugin list per repository, so every comment of a pull request shares one markdown
 * renderer and its parse cache instead of parsing again on each render.
 */
export function pullRequestMarkdownPlugins(
  changeRequest: { readonly provider: string; readonly url: string } | null,
): PluggableList {
  if (changeRequest === null) return NO_PLUGINS;
  const repositoryUrl = sourceControlClients.parseChangeRequestUrl(changeRequest.url)?.link
    .repositoryUrl;
  if (repositoryUrl === undefined) return NO_PLUGINS;
  const key = `${changeRequest.provider}\u0000${repositoryUrl}`;
  let plugins = markdownPlugins.get(key);
  if (plugins === undefined) {
    const autolinks = changeRequestReferenceAutolinker(changeRequest);
    plugins = [];
    if (sourceControlClients.get(changeRequest.provider).githubEmoji)
      plugins.push(remarkGithubEmoji);
    if (autolinks) plugins.push([remarkPullRequestAutolinks, { autolinks }]);
    markdownPlugins.set(key, plugins);
  }
  return plugins;
}

const forgePageUrlPlugins = new Map<string, PluggableList>();

/**
 * Resolves root-relative images and links in a change request's or issue's text on its forge. One
 * list per repository, like `pullRequestMarkdownPlugins`.
 */
export function forgePageRehypePlugins(
  page: { readonly provider: string; readonly url: string } | null,
): PluggableList {
  if (page === null) return NO_PLUGINS;
  const base = pageRepositoryUrl(page) ?? parseUrl(page.url)?.origin;
  if (base === undefined) return NO_PLUGINS;
  const key = `${page.provider}\u0000${base}`;
  let plugins = forgePageUrlPlugins.get(key);
  if (plugins === undefined) {
    plugins = [[rehypeForgePageUrls, page]];
    forgePageUrlPlugins.set(key, plugins);
  }
  return plugins;
}

const commentPreviewProcessor = (plugins: PluggableList) =>
  unified()
    .use(remarkParse)
    .use(CHAT_MARKDOWN_REMARK_PLUGINS)
    .use(plugins)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(CHAT_MARKDOWN_REHYPE_PLUGINS)
    .freeze();
const commentPreview = commentPreviewProcessor(NO_PLUGINS);
const emojiCommentPreview = commentPreviewProcessor([remarkGithubEmoji]);

/** Tags whose text a one-line preview keeps apart from its neighbours. */
const PREVIEW_BLOCK_TAGS = new Set([
  "blockquote",
  "br",
  "dd",
  "details",
  "div",
  "dl",
  "dt",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "li",
  "ol",
  "p",
  "pre",
  "summary",
  "table",
  "td",
  "th",
  "tr",
  "ul",
]);

export function rawHtmlExcerpt(html: string, githubEmoji: boolean): string {
  const words: string[] = [];
  const pending: Array<DefaultTreeAdapterMap["childNode"] | " "> =
    parseFragment(html).childNodes.reverse();
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node === " ") words.push(node);
    else if ("value" in node)
      words.push(githubEmoji ? expandGithubEmojiAliases(node.value) : node.value);
    else if ("tagName" in node) {
      const block = PREVIEW_BLOCK_TAGS.has(node.tagName);
      if (block || node.tagName === "img") words.push(" ");
      if (node.tagName === "pre" || node.tagName === "script" || node.tagName === "style") continue;
      if (block) pending.push(" ");
      for (let i = node.childNodes.length - 1; i >= 0; i--) pending.push(node.childNodes[i]!);
    }
  }
  return words.join("");
}

function commentPreviewText(node: Nodes): string {
  if (node.type === "text") return node.value;
  if (node.type === "element" && node.tagName === "img") {
    // An inline image separates the words around it.
    return typeof node.properties.alt === "string" ? ` ${node.properties.alt} ` : " ";
  }
  // A task list item keeps whether it is done, as the expanded comment shows.
  if (node.type === "element" && node.tagName === "input" && node.properties.type === "checkbox") {
    return node.properties.checked ? "[x]" : "[ ]";
  }
  if (!("children" in node)) return "";
  // Footnote markers and the footnote list are not part of the comment's prose.
  if (
    node.type === "element" &&
    (node.properties.dataFootnotes !== undefined || node.properties.dataFootnoteRef !== undefined)
  )
    return "";
  const text = node.children.map(commentPreviewText).join("");
  // Like copied text: 10<sup>6</sup> is not 106, and a linked footnote inside stays as it is.
  if (node.type === "element" && node.children.every((child) => child.type === "text")) {
    const scripted = scriptNumber(node.tagName, text);
    if (scripted !== null) return scripted;
  }
  return node.type === "element" && PREVIEW_BLOCK_TAGS.has(node.tagName) ? ` ${text} ` : text;
}

export function pullRequestCommentPreview(body: string, provider: string): string {
  const processor = sourceControlClients.get(provider).githubEmoji
    ? emojiCommentPreview
    : commentPreview;
  const tree = processor.runSync(processor.parse(body), body);
  return commentPreviewText(tree).replace(/\s+/gu, " ").trim();
}
