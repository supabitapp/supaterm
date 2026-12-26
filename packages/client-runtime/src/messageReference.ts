import { COMPOSER_CONTEXT_REVIEW_TEXT_MAX_CHARS } from "@supaterm/contracts/composerContext";
import { sanitizeComposerContextLabel } from "@supaterm/shared/composerContextReferences";
import { sourceControlClients } from "./sourceControlClients.ts";
import { parseStandaloneIssueLink } from "./issueLinks.ts";
import {
  assistantCitationExcerpt,
  collectAssistantCitations,
  escapeMarkdownText,
} from "@supaterm/shared/assistantCitations";

export function inlineQuoteMarkdown(prompt: string) {
  const citations = collectAssistantCitations(prompt);
  let cursor = 0;
  let text = "";
  for (const [index, match] of citations.entries()) {
    const { citation } = match;
    const excerpt = escapeMarkdownText(assistantCitationExcerpt(citation));
    const chip = `[${excerpt}](supaterm-context://v1/citation/${index})`;
    text += prompt.slice(cursor, match.start);
    if (citation.comment) {
      text = `${text.trimEnd()}\n\n${chip} ${escapeMarkdownText(citation.comment)}\n\n`;
    } else {
      text += chip;
    }
    cursor = match.end;
  }
  return { text: text + prompt.slice(cursor), citations };
}

export function linkReferenceContext(url: string, title: string) {
  if (url.length > COMPOSER_CONTEXT_REVIEW_TEXT_MAX_CHARS || !/^https?:\/\//iu.test(url))
    return null;
  let address: URL;
  try {
    address = new URL(url);
  } catch {
    return null;
  }
  const href = /[\s<>]/u.test(url) ? address.href : url;
  if (href.length > COMPOSER_CONTEXT_REVIEW_TEXT_MAX_CHARS) return null;
  const pr = sourceControlClients.parseChangeRequestUrl(href)?.link;
  const issue =
    sourceControlClients.parseIssueUrl(href)?.link ?? parseStandaloneIssueLink(href)?.link;
  const number = pr?.number;
  const key = number !== undefined ? `#${number}` : issue?.key.replace(/^\d+$/u, "#$&");
  const written = title.trim();
  const label = sanitizeComposerContextLabel(
    key || (written && !/^https?:/iu.test(written) ? written : address.host),
    "review-comment",
  );
  return {
    sectionId: number !== undefined ? `pull-request:${number}` : issue ? "issue" : "link",
    sectionTitle: address.host,
    filePath: number !== undefined ? `PR #${number}` : address.host,
    startIndex: 0,
    endIndex: 0,
    rangeLabel: label,
    text: href,
    diff: "",
  };
}
