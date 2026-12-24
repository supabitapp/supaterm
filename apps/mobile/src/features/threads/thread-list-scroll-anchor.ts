import { useRef } from "react";
import type { ThreadListRowItem } from "./threadList";

type ScrollAnchorItem = ThreadListRowItem;

const ACTIVE_SECTION_HEADERS: ReadonlySet<ScrollAnchorItem["type"]> = new Set([
  "list-pinned-shelf",
  "list-divider",
  "list-active-header",
  "list-group-header",
]);

interface AnchorSnapshot<ItemT extends ScrollAnchorItem> {
  readonly items: ReadonlyArray<ItemT>;
  readonly enabled: boolean;
  readonly environmentId: string | null;
  readonly projectKey: string | null;
}

/**
 * `next` only adds unpinned active rows to `prev`, above any shelf, and keeps the rest as is. The
 * Snoozed heading leaves when its last thread wakes into those rows.
 */
export function isSimpleActiveInsertion<ItemT extends ScrollAnchorItem>(
  previous: ReadonlyArray<ItemT>,
  next: ReadonlyArray<ItemT>,
): boolean {
  const isSnoozedHeading = (item: ItemT) => item.type === "list-snoozed-shelf";
  const prev = next.some(isSnoozedHeading)
    ? previous
    : previous.filter((item) => !isSnoozedHeading(item));
  if (prev.length === 0 || next.length <= prev.length) return false;
  let i = 0;
  let seenShelf = false;
  for (const item of next) {
    const old = prev[i];
    if (old?.key === item.key) {
      if (old.type !== item.type) return false;
      if (
        old.type === "list-thread" &&
        item.type === "list-thread" &&
        (old.item.pinned !== item.item.pinned ||
          old.item.variant !== item.item.variant ||
          old.item.snoozed !== item.item.snoozed)
      ) {
        return false;
      }
      if (
        old.type === "list-group" &&
        item.type === "list-group" &&
        old.heading.collapsed !== item.heading.collapsed
      )
        return false;
      if ("expanded" in old && "expanded" in item && old.expanded !== item.expanded) return false;
      if (
        item.type !== "list-thread" &&
        item.type !== "list-group" &&
        item.type !== "list-pending" &&
        !ACTIVE_SECTION_HEADERS.has(item.type)
      ) {
        seenShelf = true;
      }
      i++;
    } else if (
      seenShelf ||
      item.type !== "list-thread" ||
      item.item.variant !== "card" ||
      item.item.pinned ||
      item.item.snoozed
    ) {
      return false;
    }
  }
  return i === prev.length;
}

/**
 * Keeps a scrolled reader's rows in place when new active chats arrive above them. Put
 * `bindContainer` on the view that wraps the list.
 */
export function useThreadListScrollAnchor<ItemT extends ScrollAnchorItem>(
  items: ReadonlyArray<ItemT>,
  enabled: boolean,
  environmentId: string | null,
  projectKey: string | null,
  getListState: () => { readonly isAtStart: boolean; readonly scroll: number } | undefined,
) {
  const committedRef = useRef<AnchorSnapshot<ItemT> | null>(null);
  const cachedRef = useRef<{ next: AnchorSnapshot<ItemT>; allowed: boolean } | null>(null);
  const next: AnchorSnapshot<ItemT> = { items, enabled, environmentId, projectKey };
  // Runs on the list wrapper in commitLayoutEffects after LegendList reads committedRef.
  const bindContainer = (node: unknown) => {
    if (node !== null) committedRef.current = next;
  };
  const shouldRestorePosition = (_item: ItemT, _index: number, data: ReadonlyArray<ItemT>) => {
    if (cachedRef.current?.next === next) return cachedRef.current.allowed;
    const prev = committedRef.current;
    const state = getListState();
    const allowed =
      data === items &&
      enabled &&
      prev !== null &&
      prev.enabled &&
      prev.environmentId === environmentId &&
      prev.projectKey === projectKey &&
      state !== undefined &&
      !state.isAtStart &&
      state.scroll > 0 &&
      isSimpleActiveInsertion(prev.items, items);
    cachedRef.current = { next, allowed };
    return allowed;
  };
  return {
    bindContainer,
    maintainVisibleContentPosition: {
      data: true as const,
      size: true as const,
      shouldRestorePosition,
    },
  };
}
