import { collectAssistantCitations } from "./assistantCitations.ts";
import {
  collectComposerContextReferences,
  type ComposerContextReferenceOccurrence,
} from "./composerContextReferences.ts";
import type { ComposerInlineToken } from "./composerInlineTokens.ts";

/**
 * Adds the prompt's quote and context links to its inline tokens. A link wins over a token it
 * overlaps: an unfinished @ mention can otherwise consume the start of a link label.
 * `references` must be the context references collected from this exact `text`.
 */
export function withComposerLinkTokens<T extends Pick<ComposerInlineToken, "start" | "end">>(
  text: string,
  tokens: ReadonlyArray<T>,
  references: ReadonlyArray<ComposerContextReferenceOccurrence> = collectComposerContextReferences(
    text,
  ),
) {
  const citations = collectAssistantCitations(text);
  if (citations.length === 0 && references.length === 0) return tokens;

  const links = [
    ...citations.map((match) => ({ ...match, type: "citation" as const })),
    ...references.map((match) => ({ ...match, type: "context-reference" as const })),
  ];
  return [
    ...tokens.filter(
      (token) => !links.some((link) => token.start < link.end && token.end > link.start),
    ),
    ...links,
  ].sort((left, right) => left.start - right.start);
}
