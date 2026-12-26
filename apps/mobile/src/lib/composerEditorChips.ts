import type { OrchestrationMessageContext } from "@supaterm/contracts/composerContext";
import { assistantCitationExcerpt } from "@supaterm/shared/assistantCitations";
import type { ComposerInlineToken } from "@supaterm/shared/composerInlineTokens";
import { fileDisplayName } from "@supaterm/shared/path";

import {
  composerChipSizeSuffix,
  contextChipAccent,
  contextChipIcon,
  contextChipLabel,
  contextChipPresentation,
  contextRecordFileName,
} from "./composerChipPresentation";
import { composerContextEditorTokens } from "./composerContext";
import { contextChipIconUri } from "./contextChipIconSource";
import type { MobileThemeVariables } from "./mobileTheme";
import { type MessageResolver } from "../i18n/messages";

type ComposerEditorToken = ReturnType<typeof composerContextEditorTokens>[number];

function chipLabel(
  token: ComposerEditorToken,
  available: boolean,
  skillLabels: ReadonlyMap<string, string>,
  resolve: MessageResolver,
): string {
  switch (token.type) {
    case "skill":
      return skillLabels.get(token.value) ?? token.value;
    case "context-reference":
      return contextChipLabel(token.label, available, resolve);
    case "citation":
      return [
        assistantCitationExcerpt(token.citation),
        token.citation.comment?.replace(/\s+/g, " "),
      ]
        .filter(Boolean)
        .join("  ");
    case "secret":
      return token.value;
    case "mention":
      return fileDisplayName(token.value);
  }
}

export function composerEditorChips(input: {
  readonly text: string;
  readonly tokens: readonly ComposerInlineToken[];
  readonly skillLabels: ReadonlyMap<string, string>;
  readonly context: OrchestrationMessageContext | undefined;
  readonly theme: MobileThemeVariables;
  readonly textColor: string;
  readonly resolve: MessageResolver;
  readonly locale?: string;
}) {
  return composerContextEditorTokens(input.text, input.tokens, input.skillLabels).map((token) => {
    const record =
      token.type === "context-reference"
        ? input.context?.records.find((record) => record.contextId === token.contextId)
        : undefined;
    const presentation = contextChipPresentation(
      token.type === "context-reference" ? token.kind : token.type,
      record,
    );
    const icon = contextChipIcon(
      presentation,
      token.type === "mention" ? token.value : contextRecordFileName(record),
    );
    return {
      // The Android editor routes chip taps only for the token types it knows.
      type: token.type === "mention" || token.type === "skill" ? token.type : "context",
      source: token.source,
      start: token.start,
      end: token.end,
      accent: contextChipAccent(presentation.accent, input.theme, input.textColor),
      label: chipLabel(token, record !== undefined, input.skillLabels, input.resolve),
      detail:
        token.type === "context-reference"
          ? composerChipSizeSuffix(record, input.resolve, input.locale)
          : "",
      iconUri: contextChipIconUri(icon),
      tintsIcon: icon.kind === "chip",
    };
  });
}
