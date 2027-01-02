import type { EnvironmentProject } from "@supaterm/client-runtime/state/shell";
import type { EnvironmentMachineKind, ScopedThreadRef } from "@supaterm/contracts/environment";
import type { ThreadRowStatus } from "@supaterm/client-runtime/state/thread-row-status";
import { insertLead, newestSearchResults } from "@supaterm/client-runtime/state/thread-search";
import {
  foldSearchQuery,
  isMessagePhraseMatch,
  isNamePhraseMatch,
  PALETTE_SECONDARY_LIMIT,
  PALETTE_MESSAGE_LIMIT,
  PALETTE_THREAD_LIMIT,
  rankSearchGroups,
  scoreSearchTerms,
  scoreThreadSearch,
  type SearchMatchHint,
  type SearchRange,
  type SearchTermsMatch,
  type ThreadSearchSubject,
} from "@supaterm/shared/paletteSearch";

export interface CommandPaletteItem {
  readonly key: string;
  readonly kind: "action" | "project" | "thread";
  readonly project?: EnvironmentProject;
  readonly offline?: boolean | undefined;
  readonly threadRef?: ScopedThreadRef;
  /** The machine a thread runs on, badged on its icon when there are several. */
  readonly machine?: EnvironmentMachineKind;
  readonly status?: ThreadRowStatus | null;
  readonly title: string;
  readonly detail?: string;
  readonly searchTerms: ReadonlyArray<string>;
  /** Thread rows rank by match quality and use instead of by `searchTerms`. */
  readonly threadSearch?: ThreadSearchSubject;
  readonly searchTimestamp?: string;
  /** Listed last in its group, as the thread already open. */
  readonly secondary?: boolean;
  readonly run: () => void;
}

export interface CommandPaletteResult extends CommandPaletteItem {
  readonly heading?: string;
  /** Listed because its messages match; the row shows the message snippet. */
  readonly fromMessages?: boolean;
  /** The message match listed among the threads, so it takes no "In messages" heading. */
  readonly leads?: boolean;
  /** Matched only by its project or environment name; the leading message match goes above it. */
  readonly contextOnly?: boolean;
  /** Title ranges the query matched, for highlighting. */
  readonly titleRanges?: ReadonlyArray<SearchRange>;
  /** Shown in place of the detail when the match is not in the title. */
  readonly matchHint?: SearchMatchHint;
}

/**
 * Names holding the whole query, then exact message phrases, precede weaker matches,
 * as in the web palette.
 */
export function filterCommandPaletteItems(
  items: ReadonlyArray<CommandPaletteItem>,
  query: string,
  messageMatchKeys: ReadonlyArray<string>,
  now = Date.now(),
  currentMessageMatches?: ReadonlyMap<
    string,
    { readonly quality?: number | undefined; readonly messageCreatedAt?: string | null }
  >,
  /** The key of the message match that leads; see `leadFor`. */
  leadKey: string | null = null,
  actionsOnly = query.startsWith(">"),
  newestFirst = false,
): CommandPaletteResult[] {
  const normalizedQuery = foldSearchQuery(actionsOnly ? query.slice(1) : query);
  const candidates = actionsOnly ? items.filter((item) => item.kind === "action") : items;
  if (!normalizedQuery) return candidates.filter((item) => item.kind !== "project");

  // On equal match classes, groups keep this order, as on web.
  const kinds = ["action", "thread", "project"] as const;
  const groups = rankSearchGroups(
    kinds.map((kind) => ({
      group: kind,
      items: candidates.filter((item) => item.kind === kind),
      ...(newestFirst && kind === "thread"
        ? {
            limit: PALETTE_THREAD_LIMIT,
            timestamp: (item: CommandPaletteItem) => item.searchTimestamp,
          }
        : {}),
    })),
    (
      item,
      options,
    ):
      | (SearchTermsMatch & {
          explain?: () => SearchMatchHint | undefined;
          contextOnly?: boolean;
        })
      | null => {
      const match = item.threadSearch
        ? scoreThreadSearch(normalizedQuery, item.threadSearch, now, options)
        : scoreSearchTerms(normalizedQuery, [item.title, ...item.searchTerms], options);
      // The open thread, listed last, does not decide where its group sits.
      return match && item.secondary ? { ...match, groupQuality: 0 } : match;
    },
  );
  const threadsMatch = groups.some(({ group }) => group === "thread");
  const phraseKeys = new Set(
    currentMessageMatches && !newestFirst
      ? messageMatchKeys.filter((key) =>
          isMessagePhraseMatch(currentMessageMatches.get(key)?.quality),
        )
      : [],
  );
  const namePhrases: CommandPaletteResult[] = [];
  const ranked: CommandPaletteResult[] = [];
  for (const { group, ranked: entries } of groups) {
    const limit =
      group === "thread"
        ? PALETTE_THREAD_LIMIT
        : threadsMatch && !actionsOnly
          ? PALETTE_SECONDARY_LIMIT
          : entries.length;
    let remaining = limit;
    const ordered =
      newestFirst && group === "thread"
        ? entries
        : [...entries].sort(
            (left, right) =>
              Number(left.item.secondary ?? false) - Number(right.item.secondary ?? false),
          );
    for (const { item, match } of ordered) {
      if (remaining === 0) break;
      const namePhrase = !item.secondary && phraseKeys.size > 0 && isNamePhraseMatch(match.quality);
      if (!namePhrase && phraseKeys.has(item.key)) continue;
      const matchHint = match.explain?.();
      const result = {
        ...item,
        titleRanges: match.ranges,
        ...(matchHint ? { matchHint } : {}),
        ...(match.contextOnly ? { contextOnly: true } : {}),
      };
      (namePhrase ? namePhrases : ranked).push(result);
      remaining -= 1;
    }
  }
  if (actionsOnly || messageMatchKeys.length === 0) return ranked;

  const listed = new Set([...namePhrases, ...ranked].map((item) => item.key));
  const threadByKey = new Map(
    items.flatMap((item) => (item.kind === "thread" ? [[item.key, item] as const] : [])),
  );
  // `messageMatchKeys` arrive cut to what the palette shows; see `nextShownOrder`.
  const phrases: CommandPaletteResult[] = [];
  const fromMessages: CommandPaletteResult[] = [];
  for (const key of messageMatchKeys) {
    const item = threadByKey.get(key);
    if (item && !listed.has(key)) {
      (phraseKeys.has(key) ? phrases : fromMessages).push({ ...item, fromMessages: true });
    }
  }
  if (newestFirst) {
    const threads = newestSearchResults(
      [
        ...ranked.filter((item) => item.kind === "thread"),
        ...fromMessages.slice(0, PALETTE_MESSAGE_LIMIT),
      ],
      (item) =>
        (item.fromMessages ? currentMessageMatches?.get(item.key)?.messageCreatedAt : null) ??
        item.searchTimestamp,
    );
    const first = ranked.findIndex((item) => item.kind === "thread");
    const others = ranked.filter((item) => item.kind !== "thread");
    others.splice(first < 0 ? others.length : first, 0, ...threads);
    return others;
  }
  const lead = ranked.some((item) => item.contextOnly)
    ? fromMessages.find((item) => item.key === leadKey)
    : undefined;
  if (lead === undefined) return [...namePhrases, ...phrases, ...ranked, ...fromMessages];
  return [
    ...namePhrases,
    ...phrases,
    ...insertLead(ranked, { ...lead, leads: true }, (item) => item.contextOnly === true),
    ...fromMessages.filter((item) => item !== lead),
  ];
}

export function nextPaletteIndex(index: number, direction: -1 | 1, count: number) {
  return count === 0 ? 0 : (index + direction + count) % count;
}
