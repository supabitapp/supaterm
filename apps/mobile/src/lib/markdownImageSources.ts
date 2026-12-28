import { collectMarkdownImageSources } from "@supaterm/client-runtime/markdown-images";
import { parseMarkdownDocument } from "./markdownDocument";

export function markdownImageSources(markdown: string, options?: { includeLinks: boolean }) {
  return collectMarkdownImageSources(markdown, parseMarkdownDocument, options);
}
