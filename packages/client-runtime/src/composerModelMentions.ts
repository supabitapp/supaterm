import type { ModelContextRecord } from "@supaterm/contracts/composerContext";
import type { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { ServerProvider } from "@supaterm/contracts/server";
import { excludeOverlappingRanges } from "@supaterm/shared/composerInlineTokens";
import {
  markdownLinkExclusionRanges,
  modelContextRecord,
} from "@supaterm/shared/composerContextReferences";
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

export interface ComposerModelMentionOccurrence {
  readonly instanceId: string;
  readonly model: string;
  readonly source: string;
  readonly start: number;
  readonly end: number;
}

const INSTANCE_ID = "([a-zA-Z][a-zA-Z0-9_-]*)";

const DIRECTION_MARK = "[\\u200E\\u200F]";

const MODEL_MENTION_PATTERN = new RegExp(
  `(?=model:)(?:(?<![^\\s,(["'\\u200E\\u200F]${DIRECTION_MARK}*)model:${INSTANCE_ID}\\/([^\\s,"']+)` +
    `|(?<=“${DIRECTION_MARK}*)model:${INSTANCE_ID}\\/([^\\s,"'”]+)` +
    `|(?<=‘${DIRECTION_MARK}*)model:${INSTANCE_ID}\\/([^\\s,"'’]+))`,
  "gu",
);
const CURLY_TAIL = /[.;:!?]*(?:’s|[”’])$/u;
const SENTENCE_PUNCTUATION = ".;:!?";
const CLOSING_BRACKETS: Readonly<Record<string, string>> = { ")": "(", "]": "[" };

function trimModelSlug(slug: string): string {
  let end = slug.length;
  const open: string[] = [];
  for (let index = 0; index < end; index += 1) {
    const char = slug[index]!;
    const opening = CLOSING_BRACKETS[char];
    if (char === "(" || char === "[") open.push(char);
    else if (opening !== undefined && open.pop() !== opening) end = index;
  }
  while (end > 0 && SENTENCE_PUNCTUATION.includes(slug[end - 1]!)) end -= 1;
  return slug.slice(0, end);
}

export function collectComposerModelMentions(
  text: string,
): ReadonlyArray<ComposerModelMentionOccurrence> {
  if (!text.includes("model:")) return [];
  const occurrences: ComposerModelMentionOccurrence[] = [];
  for (const match of text.matchAll(MODEL_MENTION_PATTERN)) {
    const instanceId = (match[1] ?? match[3] ?? match[5])!;
    const model = trimModelSlug((match[2] ?? match[4] ?? match[6])!);
    if (model.length === 0) continue;
    const start = match.index;
    const end = start + "model:".length + instanceId.length + 1 + model.length;
    occurrences.push({ instanceId, model, source: text.slice(start, end), start, end });
  }
  return occurrences;
}

export function modelMentionSlugCandidates(model: string): ReadonlyArray<string> {
  const candidates = [model];
  for (let slug = model; CURLY_TAIL.test(slug);) {
    slug = slug.replace(CURLY_TAIL, "");
    if (slug.length === 0) break;
    candidates.push(slug);
  }
  return candidates;
}

export function composerModelMentionCandidates(
  mention: ComposerModelMentionOccurrence,
): ReadonlyArray<ComposerModelMentionOccurrence> {
  const slugs = modelMentionSlugCandidates(mention.model);
  if (slugs.length === 1) return [mention];
  return slugs.map((model) => {
    const end = mention.end - (mention.model.length - model.length);
    return { ...mention, model, source: mention.source.slice(0, end - mention.start), end };
  });
}

const LINK_TAIL = "(?:’s|[.;:!?\\)\\]”’])";

export function modelMentionLinkPattern(sources: ReadonlyArray<string>): string {
  const known = [...sources]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join("|");

  const closed = (open: string, close: string) =>
    `${LINK_TAIL}*(?<=${open}${DIRECTION_MARK}{0,8}model:[^\\s,"'${open}${close}]{1,256})${close}`;

  const inWord = `[^\\s,(\\["'“‘\\u200E\\u200F]`;
  return `(?<!${inWord})(?<!${inWord}${DIRECTION_MARK}{1,8})(?:${known})(?=$|[\\s,"']|${LINK_TAIL}+(?=$|[\\s,"'])|${closed("“", "”")}|${closed("‘", "’")})`;
}

export function collectModelMentionsOutsideCodeBlocks(
  text: string,
): ReadonlyArray<ComposerModelMentionOccurrence> {
  const mentions = collectComposerModelMentions(text);
  if (mentions.length === 0) return mentions;
  return /[`~\[]/u.test(text)
    ? excludeOverlappingRanges(mentions, markdownLinkExclusionRanges(text))
    : mentions;
}

export function composerModelMentionsToPlainText(
  text: string,
  labelFor: (source: string, mention: ComposerModelMentionOccurrence) => string | undefined,
): string {
  let result = "";
  let cursor = 0;
  for (const mention of collectModelMentionsOutsideCodeBlocks(text)) {
    const write = (candidate: ComposerModelMentionOccurrence) => {
      const label = labelFor(candidate.source, candidate);
      if (label === undefined) return false;
      result += text.slice(cursor, candidate.start) + label;
      cursor = candidate.end;
      return true;
    };

    if (!write(mention)) composerModelMentionCandidates(mention).slice(1).some(write);
  }
  return result + text.slice(cursor);
}
