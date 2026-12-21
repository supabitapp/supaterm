import { pastedSecretReferenceFiles } from "@supaterm/client-runtime/secret-request";
import type { AssistantCitation } from "@supaterm/contracts";
import {
  collectComposerContextReferences,
  type ComposerContextReferenceOccurrence,
} from "@supaterm/shared/composerContextReferences";
import {
  collectComposerInlineTokens,
  type ComposerInlineToken,
} from "@supaterm/shared/composerInlineTokens";
import { withComposerLinkTokens } from "@supaterm/shared/composerPromptTokens";

export type ComposerPromptSegment =
  | {
      type: "text";
      text: string;
    }
  | {
      type: "mention";
      path: string;
      source: string;
    }
  | {
      type: "secret";
      name: string;
      source: string;
    }
  | {
      type: "skill";
      name: string;
      source: string;
    }
  | {
      type: "citation";
      citation: AssistantCitation;
      source: string;
    }
  | {
      type: "context-reference";
      kind: string;
      contextId: string;
      label: string;
      source: string;
    };

type ContextReferences = ReadonlyArray<ComposerContextReferenceOccurrence>;

function rangeIncludesIndex(start: number, end: number, index: number): boolean {
  return start <= index && index < end;
}

function pushTextSegment(segments: ComposerPromptSegment[], text: string): void {
  if (!text) return;
  const last = segments[segments.length - 1];
  if (last && last.type === "text") {
    last.text += text;
    return;
  }
  segments.push({ type: "text", text });
}

function forEachPromptTextSlice(
  prompt: string,
  visitor: (text: string, promptOffset: number) => boolean | void,
): boolean {
  return prompt.length > 0 && visitor(prompt, 0) === true;
}

function forEachMentionMatch(
  prompt: string,
  visitor: (
    match: Extract<ComposerInlineToken, { type: "mention" }>,
    promptOffset: number,
  ) => boolean | void,
): boolean {
  return forEachPromptTextSlice(prompt, (text, promptOffset) => {
    for (const match of collectComposerPromptInlineTokens(text)) {
      if (match.type !== "mention") {
        continue;
      }
      if (visitor(match, promptOffset) === true) {
        return true;
      }
    }
    return false;
  });
}

function withPastedSecretFiles(text: string, tokens: ReadonlyArray<ComposerInlineToken>) {
  const files = pastedSecretReferenceFiles(text);
  if (files.length === 0) return tokens;
  return [
    ...tokens.filter(
      (token) => !files.some((file) => token.start < file.end && token.end > file.start),
    ),
    ...files.map((file) => ({
      type: "secret" as const,
      value: file.name,
      source: text.slice(file.start, file.end),
      start: file.start,
      end: file.end,
    })),
  ].sort((left, right) => left.start - right.start);
}

/** `references` must be the context references collected from this exact `text`. */
export function collectComposerPromptInlineTokens(
  text: string,
  references: ContextReferences = collectComposerContextReferences(text),
) {
  return withComposerLinkTokens(
    text,
    withPastedSecretFiles(
      text,
      collectComposerInlineTokens(text, { contextReferences: references }),
    ),
    references,
  );
}

function splitPromptTextIntoComposerSegments(
  text: string,
  references?: ContextReferences,
): ComposerPromptSegment[] {
  const segments: ComposerPromptSegment[] = [];
  if (!text) {
    return segments;
  }

  const tokenMatches = collectComposerPromptInlineTokens(text, references);
  let cursor = 0;
  for (const match of tokenMatches) {
    if (match.start < cursor) {
      continue;
    }

    if (match.start > cursor) {
      pushTextSegment(segments, text.slice(cursor, match.start));
    }

    if (match.type === "citation") {
      segments.push({ type: "citation", citation: match.citation, source: match.source });
    } else if (match.type === "context-reference") {
      segments.push({
        type: "context-reference",
        kind: match.kind,
        contextId: match.contextId,
        label: match.label,
        source: match.source,
      });
    } else if (match.type === "mention") {
      segments.push({
        type: "mention",
        path: match.value,
        source: match.source,
      });
    } else {
      segments.push({ type: match.type, name: match.value, source: match.source });
    }

    cursor = match.end;
  }

  if (cursor < text.length) {
    pushTextSegment(segments, text.slice(cursor));
  }

  return segments;
}

export function selectionTouchesMentionBoundary(
  prompt: string,
  start: number,
  end: number,
): boolean {
  if (!prompt || start >= end) {
    return false;
  }

  return forEachMentionMatch(prompt, (match, promptOffset) => {
    const mentionStart = promptOffset + match.start;
    const mentionEnd = promptOffset + match.end;
    const beforeMentionIndex = mentionStart - 1;
    const afterMentionIndex = mentionEnd;

    if (
      beforeMentionIndex >= 0 &&
      /\s/.test(prompt[beforeMentionIndex] ?? "") &&
      rangeIncludesIndex(start, end, beforeMentionIndex)
    ) {
      return true;
    }

    if (
      afterMentionIndex < prompt.length &&
      /\s/.test(prompt[afterMentionIndex] ?? "") &&
      rangeIncludesIndex(start, end, afterMentionIndex)
    ) {
      return true;
    }
    return false;
  });
}

export function splitPromptIntoComposerSegments(
  prompt: string,
  references?: ContextReferences,
): ComposerPromptSegment[] {
  return splitPromptTextIntoComposerSegments(prompt, references);
}
