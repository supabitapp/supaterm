import type { Element, Nodes, Root } from "hast";
import { toJsxRuntime, type Components } from "hast-util-to-jsx-runtime";
import { urlAttributes } from "html-url-attributes";
import type { ReactElement } from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { type PluggableList, unified } from "unified";
import { VFile } from "vfile";

import { remarkParseWithoutUnusedSyntax } from "./markdownSyntaxGates";

export type MarkdownUrlTransform = (url: string, key: string, node: Element) => string;

interface MarkdownRendererOptions {
  readonly remarkPlugins: PluggableList;
  readonly rehypePlugins: PluggableList;
  readonly components: Partial<Components>;
  readonly urlTransform: MarkdownUrlTransform;
}

// Elements are immutable, so a remount (a thread switch, a row scrolled back into view)
// reuses one instead of parsing again. Parsing is most of the cost of rendering markdown.
// An element and the hast it keeps hold about 20 bytes per source character, so ~10 MB.
const MAX_CACHED_CHARS = 500_000;
const rendered = new Map<string, ReactElement>();
const renderedTrees = new WeakMap<ReactElement, Root>();
let cachedChars = 0;
let nextRendererId = 0;

// A short block still holds a whole element tree.
const ENTRY_OVERHEAD_CHARS = 200;
const entrySize = (key: string) => key.length + ENTRY_OVERHEAD_CHARS;

function remember(key: string, element: ReactElement) {
  // One huge message would otherwise evict everything else.
  if (entrySize(key) > MAX_CACHED_CHARS / 4) return;
  rendered.set(key, element);
  cachedChars += entrySize(key);
  for (const oldest of rendered.keys()) {
    if (cachedChars <= MAX_CACHED_CHARS) break;
    rendered.delete(oldest);
    cachedChars -= entrySize(oldest);
  }
}

const detached = (value: string) => ` ${value}`.slice(1);
const linkSourceByNode = new WeakMap<Element, string>();
function recordLinkSource(node: Element, text: string): boolean {
  if (node.tagName !== "a") return false;
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  let next: string | undefined;
  if (start !== undefined && end !== undefined) {
    const source = text.slice(start, end);
    if (source.startsWith("[") && source.includes("](")) {
      next = detached(source);
    }
  }
  const previous = linkSourceByNode.get(node);
  if (previous === next) return false;
  if (next === undefined) linkSourceByNode.delete(node);
  else linkSourceByNode.set(node, next);
  return true;
}

export function authoredMarkdownLinkSource(node: Element | undefined): string {
  return (node && linkSourceByNode.get(node)) ?? "";
}

const revisionByElement = new WeakMap<ReactElement, number>();
export const markdownLinkRevision = (element: ReactElement) => revisionByElement.get(element) ?? 0;

/** Renders markdown as react-markdown does, with one processor per plugin set. */
export function createMarkdownRenderer({
  remarkPlugins,
  rehypePlugins,
  components,
  urlTransform,
}: MarkdownRendererOptions) {
  const processor = unified()
    .use(remarkParse)
    .use(remarkParseWithoutUnusedSyntax)
    .use(remarkPlugins)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypePlugins)
    .freeze();
  const keyPrefix = `${nextRendererId++}\u0000`;

  // Literal raw HTML that survived the rehype plugins, and URL attributes, as react-markdown treats them.
  const prepare = (node: Nodes, text: string): boolean => {
    let changed = false;
    if (!("children" in node)) return false;
    const { children } = node;
    for (let index = 0; index < children.length; index++) {
      const child = children[index]!;
      if (child.type === "raw") {
        children[index] = { type: "text", value: child.value };
        continue;
      }
      if (child.type !== "element") continue;
      const { properties } = child;
      for (const key in properties) {
        if (!Object.hasOwn(urlAttributes, key)) continue;
        const tags = urlAttributes[key];
        if (tags === null || tags?.includes(child.tagName)) {
          properties[key] = urlTransform(String(properties[key] || ""), key, child);
        }
      }
      if (recordLinkSource(child, text)) changed = true;
      if (prepare(child, text)) changed = true;
    }
    return changed;
  };

  let revision = 0;
  const render = (text: string): ReactElement => {
    const key = keyPrefix + text;
    const cached = rendered.get(key);
    if (cached !== undefined) {
      // Refresh its place in the eviction order.
      rendered.delete(key);
      rendered.set(key, cached);
      return cached;
    }
    const file = new VFile(text);
    const tree = processor.runSync(processor.parse(file), file) as Root;
    if (prepare(tree, text)) revision++;
    const element = toJsxRuntime(tree, {
      Fragment,
      components,
      ignoreInvalidStyle: true,
      jsx,
      jsxs,
      passKeys: true,
      passNode: true,
    });
    renderedTrees.set(element, tree);
    revisionByElement.set(element, revision);
    return element;
  };

  return Object.assign(render, {
    cachedTree(text: string) {
      const element = rendered.get(keyPrefix + text);
      return element && renderedTrees.get(element);
    },
    remember(text: string, element: ReactElement) {
      const key = keyPrefix + text;
      if (!rendered.has(key)) remember(key, element);
    },
  });
}
