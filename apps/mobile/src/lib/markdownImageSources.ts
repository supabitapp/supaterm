import { collectMarkdownImageSources } from "@supaterm/client-runtime/markdown-images";
import {
  markdownForNativeRendering,
  parseMarkdownDocument,
  parseNormalizedMarkdown,
} from "./markdownDocument";

export function markdownImageSources(markdown: string, fileLink?: RegExp) {
  if (!fileLink) return collectMarkdownImageSources(markdown, parseMarkdownDocument);
  return collectMarkdownImageSources(
    markdown,
    (source) => parseNormalizedMarkdown(markdownForNativeRendering(source, fileLink)),
    { includeLinks: true },
  );
}
