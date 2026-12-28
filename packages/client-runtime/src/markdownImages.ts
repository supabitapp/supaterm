import type { Root, RootContent } from "mdast";
import {
  mediaKindFromPath,
  WORKSPACE_IMAGE_PREVIEW_EXTENSIONS,
} from "@supaterm/shared/mediaPreview";
import {
  normalizeMarkdownLinkDestination,
  splitMarkdownLinkSearchAndHash,
} from "@supaterm/shared/markdownLinks";

export {
  classifyMarkdownImageSource,
  type MarkdownImageSource,
} from "@supaterm/shared/markdownLinks";

export function markdownImageSourceFragment(source: string): string {
  return splitMarkdownLinkSearchAndHash(normalizeMarkdownLinkDestination(source)).hash;
}

const imageExtension = new RegExp(
  `\\.(?:${WORKSPACE_IMAGE_PREVIEW_EXTENSIONS.map((extension) => extension.slice(1)).join("|")})\\b`,
  "i",
);

export function collectMarkdownImageSources(
  markdown: string,
  parse: (markdown: string) => Root,
  { includeLinks = false } = {},
): string[] {
  if (
    !markdown.includes("![") &&
    !/<img[\s>]/i.test(markdown) &&
    !(includeLinks && imageExtension.test(markdown))
  )
    return [];
  const root = parse(markdown);
  const definitions = new Map<string, string>();
  const define = (node: Root | RootContent) => {
    if (node.type === "definition" && !definitions.has(node.identifier)) {
      definitions.set(node.identifier, node.url);
    }
    if ("children" in node) node.children.forEach(define);
  };
  if (markdown.includes("]:")) define(root);
  const sources = new Set<string>();
  const visit = (node: Root | RootContent) => {
    if (node.type === "image" || node.type === "imageReference") {
      const url = node.type === "image" ? node.url : definitions.get(node.identifier);
      if (url) sources.add(url);
      return;
    }
    if (includeLinks && (node.type === "link" || node.type === "linkReference")) {
      const url = node.type === "link" ? node.url : definitions.get(node.identifier);
      if (url && mediaKindFromPath(url) === "image") {
        sources.add(url);
        return;
      }
    }
    if ("children" in node) node.children.forEach(visit);
  };
  visit(root);
  return [...sources];
}
