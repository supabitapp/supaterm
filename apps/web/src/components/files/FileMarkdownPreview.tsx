import type { ScopedThreadRef } from "@supaterm/contracts";
import type { Nodes, Root } from "hast";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";

import ChatMarkdown from "~/components/ChatMarkdown";
import { resolvePathLinkTarget } from "@supaterm/shared/fileLinks";
import { maskMarkdownFrontmatter } from "@supaterm/shared/markdownFrontmatter";
import {
  CHAT_MARKDOWN_REHYPE_PLUGINS,
  CHAT_MARKDOWN_REMARK_PLUGINS,
} from "@supaterm/shared/markdownPipeline";
import { THREAD_FIND_BLOCK_TAGS } from "@supaterm/shared/threadFindText";

type FootnotesMode = "omit" | "omit-seeded" | "only";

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

const FOOTNOTE_REHYPE_PLUGINS = {
  omit: [rehypeFootnoteMode("omit")],
  "omit-seeded": [rehypeFootnoteMode("omit-seeded")],
  only: [rehypeFootnoteMode("only")],
};

const findTextProcessor = (footnotes: FootnotesMode | undefined) =>
  unified()
    .use(remarkParse)
    .use(CHAT_MARKDOWN_REMARK_PLUGINS)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(CHAT_MARKDOWN_REHYPE_PLUGINS)
    .use(footnotes ? FOOTNOTE_REHYPE_PLUGINS[footnotes] : []);
const FIND_TEXT_PROCESSORS = {
  all: findTextProcessor(undefined),
  omit: findTextProcessor("omit"),
  "omit-seeded": findTextProcessor("omit-seeded"),
  only: findTextProcessor("only"),
};

/**
 * The text a preview shows for `text`, one line per block, as find reads it from the DOM. Math
 * and the chips and labels that components add are missing; a mounted preview's count corrects that.
 */
export function fileMarkdownFindText(text: string, footnotes?: FootnotesMode): string {
  const markdown = maskMarkdownFrontmatter(text);
  const processor = FIND_TEXT_PROCESSORS[footnotes ?? "all"];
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
    if (tag === "svg") return;
    const block = THREAD_FIND_BLOCK_TAGS.has(tag);
    if (block) flush();
    for (const child of node.children) visit(child, inPre || tag === "pre");
    if (block) flush();
  };
  visit(processor.runSync(processor.parse(markdown), markdown), false);
  flush();
  return blocks.join("\n");
}

export function FileMarkdownPreview(props: {
  readonly cwd: string;
  readonly relativePath: string;
  readonly text: string;
  readonly threadRef: ScopedThreadRef;
  readonly workspaceMutationId: string | null;
  readonly className?: string;
  /**
   * Chunked Markdown footnote rendering mode:
   * - `"omit"` hides the per-chunk `<section data-footnotes>`.
   * - `"omit-seeded"` also strips the synthetic leading `<p>` used to seed prior footnote numbers.
   * - `"only"` keeps only the `<section data-footnotes>` element.
   */
  readonly footnotes?: FootnotesMode | undefined;
  readonly onTaskListChange?:
    | ((input: { readonly markerOffset: number; readonly checked: boolean }) => void)
    | undefined;
}) {
  const lastSeparator = Math.max(
    props.relativePath.lastIndexOf("/"),
    props.relativePath.lastIndexOf("\\"),
  );
  const imageBaseDir =
    lastSeparator >= 0
      ? resolvePathLinkTarget(props.relativePath.slice(0, lastSeparator + 1), props.cwd)
      : props.cwd;

  return (
    <ChatMarkdown
      text={maskMarkdownFrontmatter(props.text)}
      cwd={props.cwd}
      imageBaseDir={imageBaseDir}
      threadRef={props.threadRef}
      workspaceMutationId={props.workspaceMutationId}
      className={props.className ?? "mx-auto max-w-4xl px-6 py-5"}
      {...(props.footnotes ? { extraRehypePlugins: FOOTNOTE_REHYPE_PLUGINS[props.footnotes] } : {})}
      onTaskListChange={props.onTaskListChange}
    />
  );
}
