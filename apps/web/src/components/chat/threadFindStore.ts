import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { OrchestrationV2SearchThreadResult } from "@supaterm/contracts/orchestrationV2";
import type { OrchestrationThreadSearchMatch } from "@supaterm/contracts/threadSearch";
import { scopedThreadKey } from "@supaterm/client-runtime/environment";
import {
  findMessagePhrase,
  findSearchTokenRanges,
  isMessagePhraseMatch,
  isMessageWordAt,
  isMessageWordStartAt,
  messageSearchTokens,
} from "@supaterm/shared/paletteSearch";
import { create } from "zustand";
import type { ThemeAppearance } from "~/themePalette";
import type { ThreadFindPositionReader, ThreadFindStart } from "./threadFind";
import { registerThreadOverlay } from "./threadOverlayRetention";

export interface ThreadFindLocalSelection {
  readonly theme: ThemeAppearance;
  readonly skipCaptainWork: boolean;
  readonly base: OrchestrationV2SearchThreadResult;
  readonly baseNavigationId: number;
  readonly activeIndex: number;
  readonly match: NonNullable<OrchestrationV2SearchThreadResult["match"]>;
  readonly navigationId: number;
}

export interface ThreadFindState {
  readonly query: string;
  readonly offset: number;
  readonly start: ThreadFindStart | undefined;
  readonly focusRequestId: number;
  readonly navigationId: number;
  readonly requestId: number;
  readonly localSelection: ThreadFindLocalSelection | null;
}

export const CLOSED_THREAD_FIND: ThreadFindState = {
  query: "",
  offset: 0,
  start: undefined,
  focusRequestId: 0,
  navigationId: 0,
  requestId: 0,
  localSelection: null,
};

/** Each thread with find open, by thread key: split panes show several threads, each with its own find. */
export const useThreadFindStore = create<{ readonly finds: ReadonlyMap<string, ThreadFindState> }>(
  () => ({ finds: new Map() }),
);

function threadFind(threadKey: string): ThreadFindState | undefined {
  return useThreadFindStore.getState().finds.get(threadKey);
}

const selections = new Map<string, string>();

export function setThreadFindSelection(threadKey: string, query: string): void {
  if (threadFind(threadKey)) setThreadFindQuery(threadKey, query);
  else selections.set(threadKey, query);
}

function writeThreadFind(threadKey: string, find: ThreadFindState): void {
  selections.delete(threadKey);
  useThreadFindStore.setState((state) => ({ finds: new Map(state.finds).set(threadKey, find) }));
}

/** What find needs from the timeline that shows a thread. */
interface ThreadFindTimeline {
  readonly threadKey: string;
  readonly readPosition: ThreadFindPositionReader;
  /** Opening find is manual navigation: it releases live follow. */
  readonly navigate: () => void;
}

// Split panes mount one timeline per pane, so each shown thread keeps its own.
const attachedTimelines = new Map<string, ThreadFindTimeline>();

function timelineFor(threadKey: string): ThreadFindTimeline | null {
  return attachedTimelines.get(threadKey) ?? null;
}

/** Attaches the timeline showing a thread; returns the detach. */
export function attachThreadFindTimeline(timeline: ThreadFindTimeline): () => void {
  attachedTimelines.set(timeline.threadKey, timeline);
  return () => {
    if (attachedTimelines.get(timeline.threadKey) === timeline) {
      attachedTimelines.delete(timeline.threadKey);
    }
  };
}

function readThreadFindPosition(threadKey: string, query: string): ThreadFindStart | undefined {
  return timelineFor(threadKey)?.readPosition(query);
}

/**
 * Navigates the timeline showing the thread when find newly opens there. A
 * timeline that starts showing the thread later (a search result opened find
 * before the route switched or the thread painted) releases follow itself as
 * it opens on the thread.
 */
function announceOpening(threadKey: string): void {
  if (threadFind(threadKey) === undefined) timelineFor(threadKey)?.navigate();
}

/** Opens find, or refocuses it and restarts its search from the viewport when already open. */
export function openThreadFind(threadKey: string): void {
  const current = threadFind(threadKey) ?? CLOSED_THREAD_FIND;
  const value = selections.get(threadKey) ?? current.query;
  const query = value.trim();
  const start = query ? readThreadFindPosition(threadKey, query) : undefined;
  announceOpening(threadKey);
  writeThreadFind(threadKey, {
    ...current,
    query: value,
    focusRequestId: current.focusRequestId + 1,
    ...(query
      ? {
          start,
          offset: 0,
          localSelection: null,
          navigationId: current.navigationId + 1,
          requestId: current.navigationId + 1,
        }
      : {}),
  });
}

const NEAR_LENGTH = 120;

export interface PendingThreadFind {
  readonly query: string;
  /** Where find starts, such as the message a palette result came from. */
  readonly start?: ThreadFindStart;
}

/**
 * Opens find on `query` in the thread, such as at the message a search result
 * came from. The thread's view shows it once it is on screen.
 */
export function openThreadFindOnQuery(threadKey: string, find: PendingThreadFind): void {
  const previous = threadFind(threadKey) ?? CLOSED_THREAD_FIND;
  announceOpening(threadKey);
  writeThreadFind(threadKey, {
    ...previous,
    query: find.query,
    offset: 0,
    start: find.start,
    localSelection: null,
    focusRequestId: previous.focusRequestId + 1,
    navigationId: previous.navigationId + 1,
    requestId: previous.navigationId + 1,
  });
}

/** Updates the thread's find while it is open. */
export function updateThreadFind(
  threadKey: string,
  update: (previous: ThreadFindState) => ThreadFindState,
): void {
  const previous = threadFind(threadKey);
  if (previous !== undefined) writeThreadFind(threadKey, update(previous));
}

export function setThreadFindQuery(threadKey: string, query: string): void {
  const start = readThreadFindPosition(threadKey, query.trim());
  updateThreadFind(threadKey, (previous) => ({
    ...previous,
    query,
    offset: 0,
    start,
    localSelection: null,
    navigationId: previous.navigationId + 1,
    requestId: previous.navigationId + 1,
  }));
}

export function closeThreadFind(threadKey: string): void {
  selections.delete(threadKey);
  useThreadFindStore.setState((state) => {
    if (!state.finds.has(threadKey)) return state;
    const finds = new Map(state.finds);
    finds.delete(threadKey);
    return { finds };
  });
}

registerThreadOverlay((shownThreadKeys) => {
  for (const key of selections.keys()) if (!shownThreadKeys.has(key)) selections.delete(key);
  const { finds } = useThreadFindStore.getState();
  const shown = [...finds].filter(([threadKey]) => shownThreadKeys.has(threadKey));
  if (shown.length !== finds.size) useThreadFindStore.setState({ finds: new Map(shown) });
});

/** Whether find is open in `thread`, as long as find is available there. */
export function useThreadFindOpen(thread: ScopedThreadRef | null, enabled: boolean): boolean {
  const threadKey = thread ? scopedThreadKey(thread) : null;
  const open = useThreadFindStore((state) => threadKey !== null && state.finds.has(threadKey));
  return enabled && open;
}

/**
 * The find a message search result opens, on the snippet's hit: the whole query
 * when the snippet holds it as typed ("vp run dev"), else its longest word in the snippet
 * ("sidebar" in "fix sidebar"), written as the snippet writes it ("Café"). Find reads the
 * rendered text, so a phrase the snippet shows with Markdown marks opens on a word too.
 */
export function findForMessageMatch(
  match: Pick<OrchestrationThreadSearchMatch, "snippet" | "messageId" | "quality">,
  query: string,
): PendingThreadFind {
  const { snippet, messageId, quality } = match;
  // The snippet collapses paragraph breaks, which find does not search across.
  const together = quality === undefined || isMessagePhraseMatch(quality);
  const tokens = messageSearchTokens(query);
  const long = tokens.long.toSorted((a, b) => b.length - a.length);
  const word = long.find((token) => findSearchTokenRanges(snippet, token)[0]) ?? long[0] ?? query;
  const words = findSearchTokenRanges(snippet, word, true);
  const exactRange = tokens.exact ? findSearchTokenRanges(snippet, query)[0] : undefined;
  // An unquoted query's words have only whitespace between them.
  const formatted =
    exactRange !== undefined &&
    tokens.words.length > 1 &&
    findMessagePhrase(snippet.slice(exactRange.start, exactRange.end), tokens.words.join(" ")) ===
      null;
  const shown =
    (formatted
      ? words.find((range) => range.start >= exactRange.start && range.end <= exactRange.end)
      : undefined) ??
    exactRange ??
    (together ? findMessagePhrase(snippet, query) : null) ??
    // As search ranked it: a whole word ("Café"), then a word start ("Cafeteria"), then "decafe".
    words.find((range) => isMessageWordAt(snippet, range)) ??
    words.find((range) => isMessageWordStartAt(snippet, range)) ??
    words[0];
  if (!shown)
    return { query: word, ...(messageId ? { start: { entryId: messageId, occurrence: 0 } } : {}) };
  return {
    query: snippet.slice(shown.start, shown.end),
    ...(messageId
      ? {
          start: {
            entryId: messageId,
            occurrence: 0,
            // The message can hold the same text earlier, as in "décafé, then café".
            near: {
              before: snippet.slice(0, shown.start).slice(-NEAR_LENGTH),
              after: snippet.slice(shown.end, shown.end + NEAR_LENGTH),
            },
          },
        }
      : {}),
  };
}
