import { assistantCitationsToPlainText } from "./assistantCitations.ts";
import { replaceComposerContextReferences } from "./composerContextReferences.ts";
import { composerFileLinksToPlainText } from "./composerMentionTokens.ts";

export function composerPreviewWithCitations(prompt: string) {
  if (!prompt.includes("](")) return prompt;
  return composerFileLinksToPlainText(
    replaceComposerContextReferences(prompt, (reference) => reference.label),
  );
}

export function composerPreviewText(prompt: string, style: "full" | "label" = "full") {
  return assistantCitationsToPlainText(composerPreviewWithCitations(prompt), style);
}

export function composerSummary(prompt: string) {
  const firstLine = prompt.trim().split(/[\r\n\u2028\u2029]/, 1)[0] ?? "";
  return composerPreviewText(firstLine, "label").trim();
}
