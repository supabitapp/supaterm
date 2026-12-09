import type { Nodes, Root } from "hast";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";

import { buildFileLinkParentSuffixByPath, fileLinkLabel } from "@supaterm/shared/fileLinks";
import { maskMarkdownFrontmatter } from "@supaterm/shared/markdownFrontmatter";
import { isMarkdownFileLinkLabel } from "@supaterm/shared/markdownLinks";
import {
  CHAT_MARKDOWN_MATH_REMARK_PLUGIN,
  CHAT_MARKDOWN_REHYPE_PLUGINS,
  CHAT_MARKDOWN_REMARK_PLUGINS,
} from "@supaterm/shared/markdownPipeline";
import { THREAD_FIND_BLOCK_TAGS } from "@supaterm/shared/threadFindText";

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

const findTextProcessors = new Map<string, ReturnType<typeof findTextProcessor>>();
const findTextProcessor = (footnotes: FootnotesMode | undefined, math: boolean) =>
  unified()
    .use(remarkParse)
    .use(
      math
        ? [CHAT_MARKDOWN_MATH_REMARK_PLUGIN, ...CHAT_MARKDOWN_REMARK_PLUGINS]
        : CHAT_MARKDOWN_REMARK_PLUGINS,
    )
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(CHAT_MARKDOWN_REHYPE_PLUGINS)
    .use(footnotes ? FOOTNOTE_REHYPE_PLUGINS[footnotes] : []);

const isMath = (node: Nodes) =>
  node.type === "element" &&
  node.tagName === "code" &&
  Array.isArray(node.properties.className) &&
  node.properties.className.includes("language-math");

export interface MarkdownLinkBase {
  readonly cwd: string;
  readonly dir: string;
}

function plainText(node: Nodes): string {
  if (node.type === "text") return node.value;
  if (node.type !== "element" && node.type !== "root") return "";
  return node.children.map(plainText).join("");
}

/** The file a link or inline code span links to, as ChatMarkdown renders it as a chip. */
function fileChipMeta(node: Nodes, base: MarkdownLinkBase): MarkdownFileLinkMeta | null {
  if (node.type !== "element") return null;
  if (node.tagName === "a" && typeof node.properties.href === "string") {
    const href = normalizeMarkdownLinkHrefKey(node.properties.href);
    return href ? resolveMarkdownFileLinkMeta(href, base.cwd, base.dir) : null;
  }
  if (node.tagName === "code" && node.properties.dataInlineCode != null) {
    return resolveInlineCodeFileLinkMeta(plainText(node), base.cwd, base.dir);
  }
  return null;
}

/**
 * The text a preview shows for `text`, as find reads it from the DOM. Blocks are joined by "\0",
 * not whitespace, so query spaces never match across blocks. File chips are included; math and
 * other labels components add are missing, and a mounted preview's count corrects that.
 */
export function fileMarkdownFindText(
  text: string,
  options: {
    readonly footnotes?: FootnotesMode | undefined;
    readonly math: boolean;
    readonly linkBase: MarkdownLinkBase;
  },
): string {
  const markdown = maskMarkdownFrontmatter(text);
  const key = `${options.footnotes ?? "all"}:${options.math}`;
  let processor = findTextProcessors.get(key);
  if (!processor) {
    processor = findTextProcessor(options.footnotes, options.math);
    findTextProcessors.set(key, processor);
  }
  const root = processor.runSync(processor.parse(markdown), markdown);
  const chips = new Map<Nodes, MarkdownFileLinkMeta>();
  const collect = (node: Nodes) => {
    const meta = fileChipMeta(node, options.linkBase);
    if (meta) chips.set(node, meta);
    if (node.type === "element" || node.type === "root") node.children.forEach(collect);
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
  const visit = (node: Nodes, inPre: boolean) => {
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
    if (tag === "svg" || isMath(node)) return;
    const meta = chips.get(node);
    if (meta) {
      const chip = chipLabel(meta);
      if (tag === "code") {
        line += chip;
        return;
      }
      const href = node.type === "element" ? String(node.properties.href) : "";
      // A link labelled with its own path shows only the chip; any other label precedes it.
      if (!isMarkdownFileLinkLabel(plainText(node), normalizeMarkdownLinkHrefKey(href))) {
        for (const child of node.children) visit(child, inPre);
        line += " ";
      }
      line += chip;
      return;
    }
    const block = THREAD_FIND_BLOCK_TAGS.has(tag);
    if (block) flush();
    for (const child of node.children) visit(child, inPre || tag === "pre");
    if (block) flush();
  };
  visit(root, false);
  flush();
  return blocks.join("\0");
}
