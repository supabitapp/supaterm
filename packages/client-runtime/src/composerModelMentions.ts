import type { ModelContextRecord } from "@supaterm/contracts/composerContext";
import type { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { ServerProvider } from "@supaterm/contracts/server";
import { modelContextRecord } from "@supaterm/shared/composerContextReferences";
import { foldSearchText } from "@supaterm/shared/path";

import { rankModelPickerSearch } from "./modelSearch.ts";
const COMPOSER_MODEL_RESULT_LIMIT = 5;

export interface ComposerModelCandidate {
  readonly instanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind;
  readonly providerName: string;
  readonly model: string;
  readonly name: string;
  readonly shortName?: string | undefined;
  readonly subProvider?: string | undefined;
}

export interface ComposerModelItem {
  readonly id: string;
  readonly type: "model";
  readonly modelSearchText: string;
  readonly record: ModelContextRecord;
  readonly label: string;
  readonly description: string;
}

/** Only a provider delegate_task accepts: on, installed, signed in, and not failing. */
export function isMentionableProvider(
  provider: Pick<ServerProvider, "installed" | "status" | "auth" | "availability">,
  enabled: boolean,
): boolean {
  return (
    enabled &&
    provider.installed &&
    provider.status !== "error" &&
    provider.status !== "disabled" &&
    provider.auth.status !== "unauthenticated" &&
    provider.availability !== "unavailable"
  );
}

// Mentions end at whitespace, so `:`, `/` and `-` join words, as in `@claude:opus`.
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

function mentionSearchQueries(query: string): ReadonlyArray<string> {
  const spaced = foldSearchText(query).replace(/[:/]+/gu, " ").trim();
  const unhyphenated = spaced.replace(/-+/gu, " ").trim();
  if (unhyphenated.length === 0) return [];
  return unhyphenated === spaced ? [spaced] : [spaced, unhyphenated];
}

// Every word must start a word of the model's names. Fuzzy hits would push files out of the `@` menu.
function everyWordMatcher(words: string): (searchText: string) => boolean {
  const tokens = words
    .split(/\s+/u)
    .map((token) => new RegExp(`(?:^|[^\\p{L}\\p{M}\\p{N}])${escapeRegExp(token)}`, "u"));
  return (searchText) => tokens.every((token) => token.test(searchText));
}

/** Tests a match's `searchText` against another query by the rule `rankComposerModelMentions` uses. */
export function composerModelMentionMatcher(query: string): (searchText: string) => boolean {
  const matchers = mentionSearchQueries(query).map(everyWordMatcher);
  return (searchText) => matchers.some((matches) => matches(searchText));
}

function searchable(candidate: ComposerModelCandidate) {
  return {
    name: candidate.name,
    slug: candidate.model,
    ...(candidate.shortName ? { shortName: candidate.shortName } : {}),
    ...(candidate.subProvider ? { subProvider: candidate.subProvider } : {}),
    driverKind: candidate.driver,
    providerDisplayName: candidate.providerName,
  };
}

/** Models an `@` mention names, best first. A bare `@` names none, so files keep the menu. */
export function matchComposerModelItems(
  candidates: ReadonlyArray<ComposerModelCandidate>,
  query: string,
): ComposerModelItem[] {
  for (const words of mentionSearchQueries(query)) {
    const matches = everyWordMatcher(words);
    const literal = candidates.flatMap((candidate) => {
      const model = searchable(candidate);
      const modelSearchText = foldSearchText(Object.values(model).join(" "));
      return matches(modelSearchText) ? [{ candidate, modelSearchText }] : [];
    });
    const ranked = rankModelPickerSearch(literal, words, ({ candidate }) => searchable(candidate));
    if (ranked.length > 0) {
      return ranked.slice(0, COMPOSER_MODEL_RESULT_LIMIT).map(({ candidate, modelSearchText }) => ({
        modelSearchText,
        id: `model:${candidate.instanceId}:${candidate.model}`,
        type: "model",
        record: modelContextRecord(candidate),
        label: candidate.name,
        description: candidate.subProvider
          ? `${candidate.providerName} · ${candidate.subProvider}`
          : candidate.providerName,
      }));
    }
  }
  return [];
}
