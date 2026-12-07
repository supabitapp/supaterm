import {
  closestCenter,
  type ClientRect,
  type CollisionDetection,
  type Modifier,
} from "@dnd-kit/core";
import { arrayMove, type SortingStrategy } from "@dnd-kit/sortable";
import {
  resolveSidebarDropTarget,
  sidebarListItemId,
  sidebarMarkerId,
  type SidebarListItem,
  type SidebarListMarker,
} from "./Sidebar.logic";

const stationary = { x: 0, y: 0, scaleX: 1, scaleY: 1 };
const hidden = { ...stationary, scaleY: 0 };
type ThreadItem = Extract<SidebarListItem, { kind: "thread" }>;
type GroupItem = Extract<SidebarListItem, { kind: "group" }>;
type Layout = Parameters<SortingStrategy>[0];
const isShelfHeader = (item: SidebarListItem | undefined) =>
  item?.kind === "marker" &&
  (item.marker === "working-header" ||
    item.marker === "snoozed-header" ||
    item.marker === "done-header");

/** Puts the dragged row among the Active rows where the drop's order places it. */
function placeInActive(
  inbox: readonly SidebarListItem[],
  dragged: ThreadItem,
  order: readonly string[],
): SidebarListItem[] {
  const ranks = new Map(order.map((key, index) => [key, index]));
  const rank = ranks.get(dragged.key) ?? Number.POSITIVE_INFINITY;
  const isActiveRow = (item: SidebarListItem): item is ThreadItem =>
    item.kind === "thread" && item.section === "active";
  const after = inbox.findIndex(
    (item) => isActiveRow(item) && (ranks.get(item.key) ?? Number.POSITIVE_INFINITY) > rank,
  );
  const at = after >= 0 ? after : inbox.findLastIndex(isActiveRow) + 1;
  return [...inbox.slice(0, at), { ...dragged, section: "active" }, ...inbox.slice(at)];
}

export function restrictBelowSidebarLabel(
  { transform, containerNodeRect, draggingNodeRect }: Parameters<Modifier>[0],
  offset: number,
) {
  if (!containerNodeRect || !draggingNodeRect) return transform;
  const minimumY = containerNodeRect.top + offset - draggingNodeRect.top;
  return transform.y < minimumY ? { ...transform, y: minimumY } : transform;
}

/** A reorderable project group: its header and the rows directly under it. */
export interface SidebarGroupBlock {
  readonly item: GroupItem;
  readonly start: number;
  readonly end: number;
}

export function sidebarProjectGroupBlocks(
  items: readonly SidebarListItem[],
): readonly SidebarGroupBlock[] {
  const blocks: { item: GroupItem; start: number; end: number }[] = [];
  for (const [index, item] of items.entries()) {
    const last = blocks.at(-1);
    if (item.kind === "group") {
      // "Other projects" has no project to order and always comes last.
      if (item.projectKey === null) break;
      blocks.push({ item, start: index, end: index + 1 });
    } else if (item.kind === "thread" && last?.end === index) {
      last.end = index + 1;
    }
  }
  return blocks;
}

/** The space each block takes in the list. The dragged block shrinks to its
 * header: its rows hide while it moves and reappear under it on drop. */
function groupBlockSpans(
  blocks: readonly SidebarGroupBlock[],
  rectAt: (index: number) => ClientRect | undefined,
  activeBlock: number,
) {
  const first = blocks[0];
  const header = first ? rectAt(first.start) : undefined;
  const next = first ? rectAt(first.start + 1) : undefined;
  const gap = header && next ? Math.max(0, next.top - header.bottom) : 1;
  return blocks.map((block, index) => {
    const top = rectAt(block.start);
    const bottom = rectAt(index === activeBlock ? block.start : block.end - 1);
    return top && bottom ? bottom.bottom - top.top + gap : 0;
  });
}

/** Drops a dragged project group into the slot nearest its header, measured
 * against the collapsed layout the sorting strategy shows. */
export function createSidebarGroupCollisionDetection(
  items: readonly SidebarListItem[],
): CollisionDetection {
  const blocks = sidebarProjectGroupBlocks(items);
  return ({ active, collisionRect, droppableRects }) => {
    const from = blocks.findIndex((block) => sidebarListItemId(block.item) === active.id);
    const rectAt = (index: number) => {
      const item = items[index];
      return item ? droppableRects.get(sidebarListItemId(item)) : undefined;
    };
    const firstTop = blocks[0] ? rectAt(blocks[0].start)?.top : undefined;
    const activeHeader = from < 0 ? undefined : rectAt(blocks[from]!.start);
    if (firstTop === undefined || activeHeader === undefined) return [];
    const spans = groupBlockSpans(blocks, rectAt, from);
    const others = blocks.flatMap((_, index) => (index === from ? [] : [index]));
    const center = collisionRect.top + collisionRect.height / 2;
    let slotTop = firstTop;
    let target = 0;
    let nearest = Number.POSITIVE_INFINITY;
    for (let slot = 0; slot <= others.length; slot += 1) {
      const distance = Math.abs(slotTop + activeHeader.height / 2 - center);
      if (distance < nearest) {
        nearest = distance;
        target = slot;
      }
      const passed = others[slot];
      if (passed !== undefined) slotTop += spans[passed]!;
    }
    return [{ id: sidebarListItemId(blocks[target]!.item) }];
  };
}

export function createSidebarCollisionDetection(
  isValidTarget: (id: string) => boolean,
  options: {
    items?: readonly SidebarListItem[];
    activationY?: number | null;
  } = {},
): CollisionDetection {
  const validity = new Map<string, boolean>();
  const { items, activationY } = options;
  const dividerId = sidebarMarkerId("pinned-divider");
  const divider = items?.findIndex((item) => sidebarListItemId(item) === dividerId) ?? -1;
  const shelf = items?.findIndex(isShelfHeader) ?? -1;
  const shelfId = items && shelf >= 0 ? sidebarListItemId(items[shelf]!) : null;
  let previousY = activationY;
  let previousTop: number | undefined;
  let section: "pinned" | "active" | undefined;
  return (args) => {
    const { active, pointerCoordinates: pointer, droppableRects: rects, collisionRect } = args;
    const source = items?.find((item) => item.kind === "thread" && item.key === active.id);
    const boundary = args.droppableContainers
      .find((container) => container.id === dividerId)
      ?.node.current?.querySelector(".sidebar-drag-boundary-label")
      ?.getBoundingClientRect();
    let nearest: string | number | undefined;
    if (items && pointer && boundary && source?.kind === "thread" && divider >= 0) {
      section ??= source.section === "pinned" ? "pinned" : "active";
      // Scroll moves the pointer through the list too. Opening a gap moves only the label.
      const top = rects.get(sidebarMarkerId("pinned-header"))?.top ?? 0;
      const delta = pointer.y - (previousY ?? pointer.y) - (top - (previousTop ?? top));
      previousY = pointer.y;
      previousTop = top;
      if (delta < 0 && pointer.y <= boundary.bottom) section = "pinned";
      else if (delta > 0 && pointer.y >= boundary.top) section = "active";

      const shelfTop =
        shelfId === null
          ? undefined
          : args.droppableContainers
              .find((container) => container.id === shelfId)
              ?.node.current?.getBoundingClientRect().top;
      // The divider itself is a slot on the far side of the source.
      const firstActive = divider + (source.section === "pinned" ? 0 : 1);
      const from = section === "pinned" ? 0 : firstActive;
      const fromShelf = source.section === "done" || source.section === "snoozed";
      const to = section === "pinned" ? firstActive : shelf + (fromShelf ? 1 : 0);
      if (section === "pinned" || (shelfTop !== undefined && pointer.y < shelfTop)) {
        const y = collisionRect.top + collisionRect.height / 2;
        let distance = Infinity;
        for (let i = from; i < to; i++) {
          const id = sidebarListItemId(items[i]!);
          const rect = rects.get(id);
          if (!rect) continue;
          const next = Math.abs(rect.top + rect.height / 2 - y);
          if (next > distance) break;
          nearest = id;
          distance = next;
        }
      }
    }
    nearest ??= closestCenter(args)[0]?.id;
    if (nearest === undefined) return [];
    if (nearest === active.id) return [{ id: nearest }];
    const id = String(nearest);
    const valid = validity.get(id) ?? isValidTarget(id);
    validity.set(id, valid);
    return [{ id: valid ? nearest : active.id }];
  };
}

export function createSidebarSortingStrategy(input: {
  items: readonly SidebarListItem[];
  enabled?: boolean;
  doneOrder: readonly string[];
  inbox:
    | {
        /** Null when a drop into Active lands where it is released, not by time. */
        readonly active: readonly SidebarListItem[] | null;
        readonly other: readonly SidebarListItem[];
      }
    | undefined;
  doneExpanded: boolean;
  doneVisibleCount?: number;
  routeThreadKey?: string | null;
  snoozedThreadCount?: number;
  cardHeight?: number;
  slimHeight?: number;
  /** Minimum space for a pinned boundary label while dragging, including
   * the otherwise hidden target for an empty section. */
  boundaryLabelHeight?: number;
}): SortingStrategy {
  if (input.enabled === false) return () => stationary;
  const { items } = input;
  const indices = new Map(items.map((item, index) => [sidebarListItemId(item), index]));
  let previous: Pick<Layout, "rects" | "activeIndex" | "overIndex"> | undefined;
  let transforms: ReturnType<SortingStrategy>[] = [];

  function projectGroup({
    rects,
    activeIndex,
    overIndex,
  }: Pick<Layout, "rects" | "activeIndex" | "overIndex">) {
    const blocks = sidebarProjectGroupBlocks(items);
    const from = blocks.findIndex((block) => block.start === activeIndex);
    const firstTop = blocks[0] ? rects[blocks[0].start]?.top : undefined;
    if (from < 0 || firstTop === undefined) return [];
    const over = blocks.findIndex((block) => block.start === overIndex);
    const spans = groupBlockSpans(blocks, (index) => rects[index], from);
    const result = items.map(() => stationary);
    let top = firstTop;
    for (const index of arrayMove(
      blocks.map((_, position) => position),
      from,
      over < 0 ? from : over,
    )) {
      const block = blocks[index]!;
      const y = top - (rects[block.start]?.top ?? top);
      for (let item = block.start; item < block.end; item += 1) {
        // Hidden rows ride along with their header's slot so the drop
        // settles them in place instead of sliding them across the list.
        result[item] =
          index === from && item !== block.start ? { ...hidden, y } : { ...stationary, y };
      }
      top += spans[index]!;
    }
    result[activeIndex] = stationary;
    return result;
  }

  function project({ rects, activeIndex, overIndex }: Layout) {
    const active = items[activeIndex];
    if (active?.kind === "group") return projectGroup({ rects, activeIndex, overIndex });
    const over = items[overIndex] ?? active;
    if (active?.kind !== "thread" || !over || !rects[0] || input.inbox === undefined) return [];
    const target = resolveSidebarDropTarget(items, active.key, sidebarListItemId(over));
    if (!target) return [];
    const groups: Record<"pinned" | "snoozed" | "done", ThreadItem[]> = {
      pinned: [],
      snoozed: [],
      done: [],
    };
    let cardHeight = input.cardHeight;
    let slimHeight = input.slimHeight;
    let headerScale: number | undefined;
    for (const [index, item] of items.entries()) {
      if (item.kind !== "thread") {
        if (isShelfHeader(item)) {
          const height = rects[index]?.height;
          if (height) headerScale ??= height / 32;
        }
        continue;
      }
      if (item.section === "pinned" || item.section === "active" || item.section === "working")
        cardHeight ??= rects[index]?.height;
      else slimHeight ??= rects[index]?.height;
      if (item.key !== active.key && item.section !== "active" && item.section !== "working")
        groups[item.section].push(item);
    }
    // Two-line rows are h-12; parked rows/placeholders are h-9.
    const scale =
      slimHeight !== undefined ? slimHeight / 36 : (headerScale ?? (cardHeight ?? 48) / 48);
    cardHeight ??= 48 * scale;
    slimHeight ??= 36 * scale;
    const labelHeight = (input.boundaryLabelHeight ?? 0) * scale;
    if (target.section !== "active") {
      const group = groups[target.section];
      const order = target.section === "pinned" ? target.pinnedOrder : input.doneOrder;
      const ranks = new Map(order.map((key, index) => [key, index]));
      const rank = ranks.get(active.key) ?? Number.POSITIVE_INFINITY;
      const index = group.findIndex(
        (item) => (ranks.get(item.key) ?? Number.POSITIVE_INFINITY) > rank,
      );
      group.splice(index < 0 ? group.length : index, 0, { ...active, section: target.section });
    }
    const doneOrder = (
      input.doneOrder.length > 0 ? input.doneOrder : groups.done.map((item) => item.key)
    ).filter((key) => key !== active.key || target.section === "done");
    const visible = input.doneExpanded
      ? doneOrder.slice(0, input.doneVisibleCount ?? doneOrder.length)
      : [];
    const routeKey = input.routeThreadKey;
    if (routeKey && doneOrder.includes(routeKey) && !visible.includes(routeKey)) {
      visible.push(routeKey);
    }
    groups.done = visible.map((key) => ({ kind: "thread", key, section: "done" }));
    const projected: SidebarListItem[] = [];
    const marker = (name: SidebarListMarker) => projected.push({ kind: "marker", marker: name });
    const section = (name: "done") => {
      if (groups[name].length > 0) projected.push(...groups[name]);
      else marker(`${name}-placeholder`);
    };
    marker("pinned-header");
    projected.push(...groups.pinned);
    const draftsIndex = indices.get(sidebarMarkerId("drafts-block"));
    if (draftsIndex !== undefined && rects[draftsIndex]?.height) {
      marker("drafts-block");
    }
    marker("pinned-divider");
    const inbox =
      target.section !== "active"
        ? input.inbox.other
        : (input.inbox.active ?? placeInActive(input.inbox.other, active, target.activeOrder));
    projected.push(...inbox);
    if (
      !inbox.some((item) => item.kind === "thread" && item.section === "active") &&
      !inbox.some((item) => item.kind === "group")
    ) {
      projected.splice(projected.length - inbox.length, 0, {
        kind: "marker",
        marker: "active-placeholder",
      });
    }
    if (
      groups.snoozed.length > 0 ||
      ((active.section !== "snoozed" || (input.snoozedThreadCount ?? 0) > 1) &&
        items.some((item) => item.kind === "marker" && item.marker === "snoozed-header"))
    ) {
      marker("snoozed-header");
      projected.push(...groups.snoozed);
    }
    marker("done-header");
    section("done");
    const heights = projected.map((item) => {
      const index = indices.get(sidebarListItemId(item));
      const rect = index === undefined ? undefined : rects[index];
      const fallback =
        item.kind === "group" || isShelfHeader(item)
          ? 32 * scale
          : item.kind === "thread" &&
              (item.section === "pinned" || item.section === "active" || item.section === "working")
            ? cardHeight
            : slimHeight;
      const moved =
        item.kind === "thread" && item.key === active.key && active.section !== item.section;
      return item.kind === "marker" &&
        (item.marker === "pinned-header" || item.marker === "pinned-divider")
        ? Math.max(rect?.height ?? 0, labelHeight)
        : item.kind === "marker" && item.marker.endsWith("placeholder")
          ? slimHeight
          : moved
            ? fallback
            : (rect?.height ?? fallback);
    });
    const firstShelf = items.findIndex(isShelfHeader);
    const shelfRect = rects[firstShelf];
    const beforeShelf = rects[firstShelf - 1];
    const lastRect = rects.at(-1);
    let shelfSpace =
      shelfRect && beforeShelf && lastRect && shelfRect.top > beforeShelf.bottom + 1
        ? Math.max(
            0,
            lastRect.bottom - rects[0].top - heights.reduce((sum, height) => sum + height + 1, -1),
          )
        : 0;
    const result = items.map(() => hidden);
    let top = rects[0].top;
    for (const [projectedIndex, item] of projected.entries()) {
      if (isShelfHeader(item)) {
        top += shelfSpace;
        shelfSpace = 0;
      }
      const index = indices.get(sidebarListItemId(item));
      const rect = index === undefined ? undefined : rects[index];
      if (index !== undefined && rect) result[index] = { ...stationary, y: top - rect.top };
      top += heights[projectedIndex]! + 1;
    }
    result[activeIndex] = stationary;
    return result;
  }

  return (args) => {
    if (
      previous?.rects !== args.rects ||
      previous.activeIndex !== args.activeIndex ||
      previous.overIndex !== args.overIndex
    ) {
      previous = args;
      transforms = project(args);
    }
    return transforms[args.index] ?? stationary;
  };
}
