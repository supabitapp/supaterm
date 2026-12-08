import type { Nodes, Root } from "hast";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";

import { maskMarkdownFrontmatter } from "@supaterm/shared/markdownFrontmatter";
import {
  CHAT_MARKDOWN_MATH_REMARK_PLUGIN,
  CHAT_MARKDOWN_REHYPE_PLUGINS,
  CHAT_MARKDOWN_REMARK_PLUGINS,
} from "@supaterm/shared/markdownPipeline";
import { THREAD_FIND_BLOCK_TAGS } from "@supaterm/shared/threadFindText";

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

/**
 * The text a preview shows for `text`, one line per block, as find reads it from the DOM. Math
 * and the chips and labels that components add are missing; a mounted preview's count corrects that.
 */
export function fileMarkdownFindText(
  text: string,
  options: { readonly footnotes?: FootnotesMode | undefined; readonly math: boolean },
): string {
  const markdown = maskMarkdownFrontmatter(text);
  const key = `${options.footnotes ?? "all"}:${options.math}`;
  let processor = findTextProcessors.get(key);
  if (!processor) {
    processor = findTextProcessor(options.footnotes, options.math);
    findTextProcessors.set(key, processor);
  }
  const blocks: string[] = [];
  let line = "";
  const flush = () => {
    if (line.trim()) blocks.push(line);
    line = "";
  };
  const visit = (node: Nodes, inPre: boolean) => {
    if (node.type === "text") {
      line += inPre ? node.value : node.value.replace(/\r?\n/g, " ");
      return;
    }
    if (node.type !== "element" && node.type !== "root") return;
    const tag = node.type === "element" ? node.tagName : "";
    if (tag === "svg" || isMath(node)) return;
    const block = THREAD_FIND_BLOCK_TAGS.has(tag);
    if (block) flush();
    for (const child of node.children) visit(child, inPre || tag === "pre");
    if (block) flush();
  };
  visit(processor.runSync(processor.parse(markdown), markdown), false);
  flush();
  return blocks.join("\n");
}
