import { isWindowsDrivePath } from "@supaterm/shared/path";
import type { Nodes, Root } from "hast";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";

import { buildFileLinkParentSuffixByPath, fileLinkLabel } from "@supaterm/shared/fileLinks";
import { maskMarkdownFrontmatter } from "@supaterm/shared/markdownFrontmatter";
import { classifyMarkdownImageSource } from "@supaterm/client-runtime/markdown-images";
import {
  isMarkdownFileLinkLabel,
  shouldRenderMarkdownImageAsFileLink,
} from "@supaterm/shared/markdownLinks";
import { mediaKindFromPath } from "@supaterm/shared/mediaPreview";
import {
  chatMarkdownImageSource,
  CHAT_MARKDOWN_MATH_REMARK_PLUGIN,
  CHAT_MARKDOWN_REHYPE_PLUGINS,
  CHAT_MARKDOWN_REMARK_PLUGINS,
} from "@supaterm/shared/markdownPipeline";
import { githubHeadingSlug } from "@supaterm/shared/markdownStreamBlocks";
import { THREAD_FIND_BLOCK_TAGS } from "@supaterm/shared/threadFindText";

import {
  renderedMarkdownFragmentId,
  legacyMarkdownFragmentId,
  rehypeHeadingIds,
} from "~/components/chat/markdownFragments";
import { hastPlainTextDeep } from "~/components/chat/markdownHast.logic";
import {
  type MarkdownFileLinkMeta,
  normalizeMarkdownLinkHrefKey,
  resolveInlineCodeFileLinkMeta,
  resolveMarkdownFileLinkMeta,
} from "~/markdown-links";

export type FootnotesMode = "omit" | "omit-seeded" | "only";

function isFootnotesSection(node: Root["children"][number]): boolean {
  return (
    node.type === "element" &&
    node.tagName === "section" &&
    node.properties.dataFootnotes !== undefined
  );
}

function isFootnoteSeedParagraph(node: Root["children"][number]): boolean {
  if (node.type !== "element" || node.tagName !== "p") return false;
  let hasRef = false;
  for (const child of node.children) {
    if (child.type === "text") {
      if (child.value.trim() !== "") return false;
      continue;
    }
    if (
      child.type === "element" &&
      child.tagName === "sup" &&
      child.children.length === 1 &&
      child.children[0]?.type === "element" &&
      child.children[0].tagName === "a" &&
      child.children[0].properties.dataFootnoteRef !== undefined
    ) {
      hasRef = true;
      continue;
    }
    return false;
  }
  return hasRef;
}

function applyFootnoteMode(hast: Root, mode: FootnotesMode) {
  if (mode === "only") {
    hast.children = hast.children.filter(isFootnotesSection);
    return;
  }
  let droppedSeed = mode !== "omit-seeded";
  const kept: Root["children"] = [];
  for (const child of hast.children) {
    if (isFootnotesSection(child)) continue;
    if (!droppedSeed && isFootnoteSeedParagraph(child)) {
      droppedSeed = true;
      continue;
    }
    if (kept.length === 0 && child.type === "text" && child.value.trim() === "") continue;
    kept.push(child);
  }
  while (kept.length > 0) {
    const tail = kept.at(-1);
    if (tail?.type === "text" && tail.value.trim() === "") kept.pop();
    else break;
  }
  hast.children = kept;
}

function rehypeFootnoteMode(mode: FootnotesMode) {
  return () => (tree: Root) => applyFootnoteMode(tree, mode);
}

export const FOOTNOTE_REHYPE_PLUGINS = {
  omit: [rehypeFootnoteMode("omit")],
  "omit-seeded": [rehypeFootnoteMode("omit-seeded")],
  only: [rehypeFootnoteMode("only")],
};

const markdownProcessors = new Map<string, ReturnType<typeof markdownProcessor>>();
const markdownProcessor = (
  footnotes: FootnotesMode | undefined,
  math: boolean,
  headingIds: boolean,
) =>
  unified()
    .use(remarkParse)
    .use(
      math
        ? [CHAT_MARKDOWN_MATH_REMARK_PLUGIN, ...CHAT_MARKDOWN_REMARK_PLUGINS]
        : CHAT_MARKDOWN_REMARK_PLUGINS,
    )
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(CHAT_MARKDOWN_REHYPE_PLUGINS)
    .use(headingIds ? [rehypeHeadingIds] : [])
    .use(footnotes ? FOOTNOTE_REHYPE_PLUGINS[footnotes] : []);

function renderedHast(
  text: string,
  options: { readonly footnotes?: FootnotesMode | undefined; readonly math: boolean },
  headingIds: boolean,
): Root {
  const markdown = maskMarkdownFrontmatter(text);
  const key = `${options.footnotes ?? "all"}:${options.math}:${headingIds}`;
  let processor = markdownProcessors.get(key);
  if (!processor) {
    processor = markdownProcessor(options.footnotes, options.math, headingIds);
    markdownProcessors.set(key, processor);
  }
  return processor.runSync(processor.parse(markdown), markdown);
}

const isMath = (node: Nodes) =>
  node.type === "element" &&
  node.tagName === "code" &&
  Array.isArray(node.properties.className) &&
  node.properties.className.includes("language-math");

export interface MarkdownLinkBase {
  readonly windowsDrivePaths?: boolean | undefined;
  readonly cwd: string;
  readonly dir: string;
  readonly homeDirectory?: string | undefined;
}

function plainText(node: Nodes): string {
  if (node.type === "text") return node.value;
  if (node.type !== "element" && node.type !== "root") return "";
  return node.children.map(plainText).join("");
}

function fileChipMeta(node: Nodes, base: MarkdownLinkBase): MarkdownFileLinkMeta | null {
  if (node.type !== "element") return null;
  if (node.tagName === "a" && typeof node.properties.href === "string") {
    const href = normalizeMarkdownLinkHrefKey(node.properties.href);
    return href ? resolveMarkdownFileLinkMeta(href, base.cwd, base.dir, base.homeDirectory) : null;
  }
  if (node.tagName === "code" && node.properties.dataInlineCode != null) {
    const meta = resolveInlineCodeFileLinkMeta(
      plainText(node),
      base.cwd,
      base.dir,
      base.homeDirectory,
    );
    return meta && base.windowsDrivePaths === false && isWindowsDrivePath(meta.filePath)
      ? null
      : meta;
  }
  if (node.tagName === "img") {
    const source = chatMarkdownImageSource(node.properties);
    if (!source) return null;
    const image = classifyMarkdownImageSource(source.classifiedSrc, base.dir);
    return shouldRenderMarkdownImageAsFileLink(image, mediaKindFromPath(source.classifiedSrc))
      ? resolveMarkdownFileLinkMeta(source.authoredSrc, base.cwd, base.dir, base.homeDirectory)
      : null;
  }
  return null;
}

/**
 * The text a preview shows for `text`, as find reads it from the DOM. Blocks are joined by "\0",
 * not whitespace, so query spaces never match across blocks. File chips use their shown names and math uses the same TeX as mounted rows.
 */
export function fileMarkdownFindText(
  text: string,
  options: {
    readonly footnotes?: FootnotesMode | undefined;
    readonly math: boolean;
    readonly linkBase: MarkdownLinkBase;
    readonly tree?: Root | undefined;
  },
): string {
  const root = options.tree ?? renderedHast(text, options, false);
  const chips = new Map<Nodes, MarkdownFileLinkMeta>();
  const collect = (node: Nodes, linked = false) => {
    if (linked && node.type === "element" && node.tagName === "img") return;
    const meta = fileChipMeta(node, options.linkBase);
    if (meta) chips.set(node, meta);
    if (node.type === "element" || node.type === "root") {
      const inLink = linked || (node.type === "element" && node.tagName === "a");
      for (const child of node.children) collect(child, inLink);
    }
  };
  collect(root);
  const parentSuffixByPath = buildFileLinkParentSuffixByPath(
    [...chips.values()].map((meta) => meta.filePath),
  );
  const chipLabel = (meta: MarkdownFileLinkMeta) =>
    fileLinkLabel(
      {
        path: meta.filePath,
        ...(meta.line !== undefined ? { line: meta.line } : {}),
        ...(meta.column !== undefined ? { column: meta.column } : {}),
        ...(meta.endLine !== undefined ? { endLine: meta.endLine } : {}),
      },
      parentSuffixByPath,
    );

  const blocks: string[] = [];
  let line = "";
  const flush = () => {
    if (line.trim()) blocks.push(line);
    line = "";
  };
  const visit = (node: Nodes, inPre: boolean, inLink = false) => {
    if (node.type === "text") {
      if (inPre) line += node.value;
      else {
        const value = node.value.replace(/[ \t\n\r\f]+/g, " ");
        line += line.endsWith(" ") && value.startsWith(" ") ? value.slice(1) : value;
      }
      return;
    }
    if (node.type !== "element" && node.type !== "root") return;
    const tag = node.type === "element" ? node.tagName : "";
    if (tag === "svg") return;
    if (isMath(node)) {
      line += plainText(node).trim();
      return;
    }
    // Text only screen readers get, such as the footnotes heading, is not shown, so find skips it.
    const className = node.type === "element" ? node.properties.className : undefined;
    if (Array.isArray(className) && className.includes("sr-only")) {
      flush();
      return;
    }
    const meta = tag === "img" && inLink ? fileChipMeta(node, options.linkBase) : chips.get(node);
    if (meta && node.type === "element") {
      if (tag === "img" && inLink) {
        // A chip inside a link would nest links, so ChatMarkdown shows the alt text instead.
        line += String(node.properties.alt ?? "") || meta.basename;
        return;
      }
      if (tag === "code" || tag === "img") {
        line += chipLabel(meta);
        return;
      }
      const href = String(node.properties.href);
      if (isMarkdownFileLinkLabel(plainText(node), normalizeMarkdownLinkHrefKey(href))) {
        line += chipLabel(meta);
      } else {
        for (const child of node.children) visit(child, inPre, true);
      }
      return;
    }
    const block = THREAD_FIND_BLOCK_TAGS.has(tag);
    if (block) flush();
    for (const child of node.children) visit(child, inPre || tag === "pre", inLink || tag === "a");
    if (block) flush();
  };
  visit(root, false);
  flush();
  return blocks.join("\0");
}

/** An id a preview renders; `slug` is set when a heading's id was derived from its text. */
export interface MarkdownFragment {
  readonly id: string;
  readonly slug: string | null;
}

const HEADING_TAG = /^h[1-6]$/;

/** The fragment ids a preview renders for `text`, decoded and without the sanitizer prefix. */
export function fileMarkdownFragments(
  text: string,
  options: {
    readonly footnotes?: FootnotesMode | undefined;
    readonly math: boolean;
    readonly tree?: Root | undefined;
  },
): readonly MarkdownFragment[] {
  const fragments: MarkdownFragment[] = [];
  const visit = (node: Nodes) => {
    if (node.type !== "element" && node.type !== "root") return;
    const rawId = node.type === "element" ? node.properties.id : undefined;
    if (typeof rawId === "string") {
      const id = renderedMarkdownFragmentId(rawId);
      const slug =
        node.type === "element" && HEADING_TAG.test(node.tagName)
          ? githubHeadingSlug(hastPlainTextDeep(node))
          : "";
      const derived =
        slug !== "" &&
        (id === slug || (id.startsWith(`${slug}-`) && /^\d+$/.test(id.slice(slug.length + 1))));
      fragments.push({ id, slug: derived ? slug : null });
    }
    node.children.forEach(visit);
  };
  visit(options.tree ?? renderedHast(text, options, true));
  return fragments;
}

/**
 * Numbers repeated heading slugs across pieces as a single render would, and returns the piece
 * holding `id` with the id that piece rendered for it.
 */
export function findMarkdownFragment(
  pieceCount: number,
  pieceFragments: (index: number) => readonly MarkdownFragment[],
  id: string,
): { readonly index: number; readonly id: string } | null {
  const fallbackId = legacyMarkdownFragmentId(id);
  let fallback = null;
  const taken = new Set<string>();
  const nextSuffix = new Map<string, number>();
  for (let index = 0; index < pieceCount; index++) {
    const fragments = pieceFragments(index);
    for (const fragment of fragments) {
      if (fragment.slug === null) taken.add(fragment.id);
    }
  }
  for (let index = 0; index < pieceCount; index++) {
    for (const fragment of pieceFragments(index)) {
      let documentId = fragment.id;
      if (fragment.slug !== null) {
        let count = nextSuffix.get(fragment.slug) ?? 0;
        documentId = fragment.slug;
        while (taken.has(documentId)) {
          count += 1;
          documentId = `${fragment.slug}-${count}`;
        }
        nextSuffix.set(fragment.slug, count);
        taken.add(documentId);
      }
      if (documentId === id) return { index, id: fragment.id };
      if (!fallback && fallbackId && legacyMarkdownFragmentId(documentId) === fallbackId)
        fallback = { index, id: fragment.id };
    }
  }
  return fallback;
}
