import {
  closestCenter,
  type ClientRect,
  type CollisionDetection,
  type Modifier,
} from "@dnd-kit/core";
import { arrayMove, type SortingStrategy } from "@dnd-kit/sortable";
import {
  previewSidebarDropOrder,
  resolveSidebarDropTarget,
  sidebarListItemId,
  sidebarMarkerId,
  type SidebarListItem,
  type SidebarListMarker,
} from "./Sidebar.logic";

const stationary = { x: 0, y: 0, scaleX: 1, scaleY: 1 };
const hidden = { ...stationary, scaleY: 0 };
// A row re-renders when its transform is a new object. Most rows keep their offset when the drop
// slot changes, so each offset has one object.
const offsets = new Map<number, typeof stationary>([[0, stationary]]);
function offsetBy(y: number) {
  let offset = offsets.get(y);
  if (!offset) {
    if (offsets.size > 2000) offsets.clear();
    offset = { ...stationary, y };
    offsets.set(y, offset);
  }
  return offset;
}
type ThreadItem = Extract<SidebarListItem, { kind: "thread" }>;
type GroupItem = Extract<SidebarListItem, { kind: "group" }>;
type ThreadGroupItem = Extract<SidebarListItem, { kind: "thread-group" }>;
type Row = ThreadItem | ThreadGroupItem;
type Layout = Parameters<SortingStrategy>[0];
const isShelfHeader = (item: SidebarListItem | undefined) =>
  item?.kind === "marker" &&
  (item.marker === "working-header" ||
    item.marker === "snoozed-header" ||
    item.marker === "done-header");
// Heights at the default interface font size.
const COMPACT_ROW_HEIGHT = 32;
const DETAILED_ROW_HEIGHT = 46;
// The space above the first shelf's line is part of its header, as is the space above a heading
// that follows a row.
const FIRST_SHELF_HEADER_HEIGHT = 32;
const SHELF_HEADER_HEIGHT = 24;
const COARSE_POINTER_HEADER_EXTRA = 8;
const PROJECT_HEADING_HEIGHT = 36;
const isHiddenRow = (item: SidebarListItem) => item.kind === "thread" && item.hidden === true;

const endsSection = (item: SidebarListItem) =>
  item.kind === "marker" && (item.marker === "active-header" || isShelfHeader(item));

/**
 * The row a dragged thread group is over. A heading and its member rows move as one block, which
 * can be taller than the room it has to travel. So its leading edge picks the slot: the top edge
 * on the way up, the bottom edge on the way down. Crossing the middle of a row moves the block
 * past it. The block stays in its section, and its own members are not targets.
 */
function threadGroupDragOver(
  items: readonly SidebarListItem[],
  heading: ThreadGroupItem,
  { droppableRects: rects, collisionRect }: Parameters<CollisionDetection>[0],
  valid: (id: string) => boolean,
) {
  const home = rects.get(heading.key);
  if (!home) return heading.key;
  const start = items.indexOf(heading);
  let end = start + 1;
  let height = home.height;
  for (
    let item = items[end];
    item?.kind === "thread" && item.threadGroup === heading.threadGroup;
    item = items[++end]
  ) {
    height = Math.max(height, (rects.get(item.key)?.bottom ?? home.bottom) - home.top);
  }
  const up = collisionRect.top < home.top;
  const edge = collisionRect.top + (up ? 0 : height);
  // The rows whose middle the edge crossed, nearest first.
  const crossed: string[] = [];
  for (let index = up ? start - 1 : end; index >= 0 && index < items.length; index += up ? -1 : 1) {
    const item = items[index]!;
    if (endsSection(item)) break;
    const id = sidebarListItemId(item);
    const rect = rects.get(id);
    if (!rect) continue;
    const middle = rect.top + rect.height / 2;
    if (up ? middle < edge : middle > edge) break;
    crossed.push(id);
  }
  return crossed.findLast(valid) ?? heading.key;
}

/** Puts the dragged row among the Active rows where the drop's order places it. */
function placeInActive(
  inbox: readonly SidebarListItem[],
  dragged: ThreadItem,
  rows: readonly string[],
): SidebarListItem[] {
  const ranks = new Map(rows.map((key, index) => [key, index]));
  const rank = ranks.get(dragged.key) ?? Number.POSITIVE_INFINITY;
  const isActiveRow = (item: SidebarListItem): item is Row =>
    (item.kind === "thread" || item.kind === "thread-group") && item.section === "active";
  const after = inbox.findIndex(
    (item) => isActiveRow(item) && (ranks.get(item.key) ?? Number.POSITIVE_INFINITY) > rank,
  );
  const at =
    after >= 0
      ? after
      : inbox.findLastIndex((item) => isActiveRow(item) || item.kind === "draft") + 1;
  // Only a drop into a thread group is placed here while projects list below the groups.
  const firstProject = inbox.findIndex((item) => item.kind === "group");
  const slot = firstProject < 0 ? at : Math.min(at, firstProject);
  return [...inbox.slice(0, slot), { ...dragged, section: "active" }, ...inbox.slice(slot)];
}

/** Where a row rests in the list, without the offset sorting gives it. */
export function restingBox(row: Element, box: DOMRect) {
  const shift = new DOMMatrixReadOnly(getComputedStyle(row).transform).m42;
  return { top: box.top - shift, height: box.height };
}

/**
 * Whether a drag at `y` drops into a row rather than beside it. `from` is where the dragged row
 * rests. The far end of the row keeps its place in the order: past it, the drag sorts again.
 */
export function isOverMoveTarget(
  y: number,
  { top, height }: { readonly top: number; readonly height: number },
  from: number | null,
) {
  const sorts = from === null ? 0 : height * 0.3;
  return from !== null && from > top
    ? y >= top + sorts && y <= top + height
    : y >= top && y <= top + height - sorts;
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
    } else if ((item.kind === "thread" || item.kind === "draft") && last?.end === index) {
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

/**
 * Keeps the rows a lifted group heading carries above the end of the scroll content, measured at
 * pickup. Carried rows past it grow the scroll range, and autoscroll then chases them without end.
 */
export function restrictCarriedRowsToScrollContent(
  {
    transform,
    draggingNodeRect,
    scrollableAncestors,
    scrollableAncestorRects,
  }: Parameters<Modifier>[0],
  carried: { height: number; contentHeight: number } | null,
) {
  const scroller = scrollableAncestors[0];
  const bounds = scrollableAncestorRects[0];
  if (!carried || !scroller || !bounds || !draggingNodeRect) return transform;
  // Modifiers see the on-screen offset; dnd-kit adds the scroll delta afterwards.
  const contentBottom = bounds.top + carried.contentHeight - scroller.scrollTop;
  const maximumY = contentBottom - carried.height - draggingNodeRect.bottom;
  return transform.y > maximumY ? { ...transform, y: maximumY } : transform;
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
  const dividerId = sidebarMarkerId("active-header");
  const divider = items?.findIndex((item) => sidebarListItemId(item) === dividerId) ?? -1;
  const doneId = sidebarMarkerId("done-header");
  const shelf = items?.findIndex(isShelfHeader) ?? -1;
  const shelfId = items && shelf >= 0 ? sidebarListItemId(items[shelf]!) : null;
  const settledId = sidebarMarkerId("done-header");
  let previousY = activationY;
  let previousTop: number | undefined;
  let section: "pinned" | "active" | undefined;
  return (args) => {
    const { active, pointerCoordinates: pointer, droppableRects: rects, collisionRect } = args;
    const source = items?.find(
      (item): item is Row =>
        (item.kind === "thread" || item.kind === "thread-group") && item.key === active.id,
    );
    const boundary = args.droppableContainers
      .find((container) => container.id === dividerId)
      ?.node.current?.querySelector("[data-drag-boundary]")
      ?.getBoundingClientRect();
    let nearest: string | number | undefined;
    const liveTop = (id: string) =>
      args.droppableContainers
        .find((container) => container.id === id)
        ?.node.current?.getBoundingClientRect().top;
    const valid = (id: string) => {
      const known = validity.get(id) ?? isValidTarget(id);
      validity.set(id, known);
      return known;
    };
    if (items && source?.kind === "thread-group") {
      return [{ id: threadGroupDragOver(items, source, args, valid) }];
    }
    if (items && pointer && boundary && source?.kind === "thread" && divider >= 0) {
      section ??= source.section === "pinned" ? "pinned" : "active";
      // Scroll moves the pointer through the list too. Opening a gap moves only the label.
      const top = rects.get(sidebarMarkerId("pinned-header"))?.top ?? 0;
      const delta = pointer.y - (previousY ?? pointer.y) - (top - (previousTop ?? top));
      previousY = pointer.y;
      previousTop = top;
      if (delta < 0 && pointer.y <= boundary.bottom) section = "pinned";
      else if (delta > 0 && pointer.y >= boundary.top) section = "active";

      const shownTop = (id: string | null) =>
        args.droppableContainers
          .find((container) => container.id === id)
          ?.node.current?.getBoundingClientRect().top;
      const shelfTop = shownTop(shelfId);
      // The divider itself is a slot on the far side of the source.
      const firstActive = divider + (source.section === "pinned" ? 0 : 1);
      const from = section === "pinned" ? 0 : firstActive;
      const fromShelf = source.section === "done" || source.section === "snoozed";
      const to = section === "pinned" ? firstActive : shelf + (fromShelf ? 1 : 0);
      // Pulling out the last snoozed row moves Done up, over the row's own measured place.
      const doneTop = source.section === "snoozed" ? shownTop(doneId) : undefined;
      if (doneTop !== undefined && pointer.y >= doneTop) {
        nearest = doneId;
      } else if (section === "pinned" || (shelfTop !== undefined && pointer.y < shelfTop)) {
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
    if (nearest === active.id || valid(String(nearest))) return [{ id: nearest }];
    // In a short list the card stops at the list's end with its middle still nearer to the shelf
    // above Settled, which takes no drops. The pointer reaches Settled where the card cannot.
    // Settled moves up into the row's own place while it is the target, so that place is left out.
    if (pointer && source && source.section !== "done" && valid(settledId)) {
      const settledTop = liveTop(settledId);
      const home = rects.get(active.id);
      const atHome = home !== undefined && pointer.y >= home.top && pointer.y <= home.bottom;
      if (settledTop !== undefined && pointer.y >= settledTop && !atHome)
        return [{ id: settledId }];
    }
    return [{ id: active.id }];
  };
}

export function createSidebarSortingStrategy(input: {
  items: readonly SidebarListItem[];
  enabled?: boolean;
  doneOrder: readonly string[];
  inbox:
    | {
        /** Null when a drop into Active lands where it is released. A drop into a group always does. */
        readonly active: readonly SidebarListItem[] | null;
        readonly other: readonly SidebarListItem[];
      }
    | undefined;
  doneExpanded: boolean;
  /** Every snoozed thread, also while the shelf is folded. */
  snoozedCount?: number;
  doneVisibleCount?: number;
  routeThreadKey?: string | null;
  /** Rows outside Done take two lines. */
  detailed?: boolean;
  /** Section headings are taller under a finger. */
  coarsePointer?: boolean;
  /** Minimum space for a pinned boundary label while dragging, including
   * the otherwise hidden target for an empty section. */
  boundaryLabelHeight?: number;
}): SortingStrategy {
  if (input.enabled === false) return () => stationary;
  const { items } = input;
  const headerExtra = input.coarsePointer ? COARSE_POINTER_HEADER_EXTRA : 0;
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

  /** A dragged thread group heading moves its block within its section. */
  function projectThreadGroup({
    rects,
    activeIndex,
    overIndex,
  }: Pick<Layout, "rects" | "activeIndex" | "overIndex">) {
    const active = items[activeIndex]!;
    const over = items[overIndex] ?? active;
    const moved = previewSidebarDropOrder(
      items,
      sidebarListItemId(active),
      sidebarListItemId(over),
    );
    if (moved === null) return [];
    let lo = 0;
    while (lo < items.length && moved[lo] === items[lo]) lo += 1;
    let hi = items.length;
    while (hi > lo && moved[hi - 1] === items[hi - 1]) hi -= 1;
    const result = items.map(() => stationary);
    let top: number | undefined;
    for (let index = lo; index < hi && top === undefined; index += 1) top = rects[index]?.top;
    if (top === undefined) return result;
    for (let position = lo; position < hi; position += 1) {
      const index = indices.get(sidebarListItemId(moved[position]!));
      const rect = index === undefined ? undefined : rects[index];
      if (index === undefined || !rect) continue;
      result[index] = offsetBy(top - rect.top);
      top += rect.height + 1;
    }
    result[activeIndex] = stationary;
    return result;
  }

  function project({ rects, activeIndex, overIndex }: Layout) {
    const active = items[activeIndex];
    if (active?.kind === "group") return projectGroup({ rects, activeIndex, overIndex });
    if (active?.kind === "thread-group") {
      return projectThreadGroup({ rects, activeIndex, overIndex });
    }
    const over = items[overIndex] ?? active;
    if (active?.kind !== "thread" || !over || !rects[0] || input.inbox === undefined) return [];
    const target = resolveSidebarDropTarget(items, active.key, sidebarListItemId(over));
    if (!target) return [];
    const targetSection = target.section;
    const groups: Record<"pinned" | "snoozed" | "done", Row[]> = {
      pinned: [],
      snoozed: [],
      done: [],
    };
    let rowHeight: number | undefined;
    let slimHeight: number | undefined;
    let headerScale: number | undefined;
    for (const [index, item] of items.entries()) {
      if (item.kind !== "thread" && item.kind !== "thread-group") {
        if (isShelfHeader(item)) {
          const height = rects[index]?.height;
          if (height) headerScale ??= height / (FIRST_SHELF_HEADER_HEIGHT + headerExtra);
        }
        continue;
      }
      if (isHiddenRow(item)) continue;
      if (item.kind === "thread") {
        if (item.section === "pinned" || item.section === "active" || item.section === "working")
          rowHeight ??= rects[index]?.height;
        else slimHeight ??= rects[index]?.height;
      }
      // A heading whose last listed member is leaving has no row after the drop.
      const emptied =
        item.kind === "thread-group" &&
        active.threadGroup === item.threadGroup &&
        active.section === item.section &&
        (target.section !== item.section || target.threadGroup !== item.threadGroup) &&
        !items.some(
          (other) =>
            other.kind === "thread" &&
            other !== active &&
            other.threadGroup === item.threadGroup &&
            other.section === item.section,
        );
      if (
        item.key !== active.key &&
        !emptied &&
        item.section !== "active" &&
        item.section !== "working"
      )
        groups[item.section].push(item);
    }
    // Heights scale with the interface font size, so a section with no row to measure takes the
    // scale of one that has.
    const fullHeight = input.detailed ? DETAILED_ROW_HEIGHT : COMPACT_ROW_HEIGHT;
    const scale =
      slimHeight !== undefined
        ? slimHeight / COMPACT_ROW_HEIGHT
        : (headerScale ?? (rowHeight ?? fullHeight) / fullHeight);
    rowHeight ??= fullHeight * scale;
    slimHeight ??= COMPACT_ROW_HEIGHT * scale;
    const labelHeight = (input.boundaryLabelHeight ?? 0) * scale;
    if (targetSection === "pinned" || targetSection === "done") {
      const group = groups[targetSection];
      const order = targetSection === "pinned" ? target.rows : input.doneOrder;
      const ranks = new Map(order.map((key, index) => [key, index]));
      const rank = ranks.get(active.key) ?? Number.POSITIVE_INFINITY;
      // The done order has no headings. There, a thread that sorts first in a group goes above it.
      let index = group.findIndex(
        (item) =>
          (ranks.get(item.key) ?? (item.kind === "thread-group" ? -1 : Number.POSITIVE_INFINITY)) >
          rank,
      );
      const heading = group[index - 1];
      if (
        targetSection === "done" &&
        heading?.kind === "thread-group" &&
        heading.threadGroup !== target.threadGroup
      )
        index -= 1;
      group.splice(index < 0 ? group.length : index, 0, { ...active, section: targetSection });
    }
    const doneOrder = (
      input.doneOrder.length > 0 ? input.doneOrder : groups.done.map((item) => item.key)
    ).filter((key) => key !== active.key || targetSection === "done");
    const visible = input.doneExpanded
      ? doneOrder.slice(0, input.doneVisibleCount ?? doneOrder.length)
      : [];
    const routeKey = input.routeThreadKey;
    if (routeKey && doneOrder.includes(routeKey) && !visible.includes(routeKey)) {
      visible.push(routeKey);
    }
    // The done order names threads only, so a shelf with group headings keeps its rows as listed.
    if (!groups.done.some((item) => item.kind === "thread-group")) {
      groups.done = visible.map((key) => ({ kind: "thread", key, section: "done" }));
    }
    const projected: SidebarListItem[] = [];
    const marker = (name: SidebarListMarker) => projected.push({ kind: "marker", marker: name });
    const section = (name: "done") => {
      if (groups[name].length > 0) projected.push(...groups[name]);
      else marker(`${name}-placeholder`);
    };
    marker("pinned-header");
    projected.push(...groups.pinned);
    marker("active-header");
    const inbox = (
      targetSection !== "active"
        ? input.inbox.other
        : ((target.threadGroup === null ? input.inbox.active : null) ??
          placeInActive(input.inbox.other, active, target.rows))
    ).filter((item) => !isHiddenRow(item));
    projected.push(...inbox);
    if (
      !inbox.some(
        (item) =>
          item.kind === "group" ||
          item.kind === "draft" ||
          (item.kind === "thread" && item.section === "active"),
      )
    ) {
      projected.splice(projected.length - inbox.length, 0, {
        kind: "marker",
        marker: "active-placeholder",
      });
    }
    // Snoozed is never a target, so a dragged snoozed row always leaves it.
    if ((input.snoozedCount ?? 0) > (active.section === "snoozed" ? 1 : 0)) {
      marker("snoozed-header");
      projected.push(...groups.snoozed);
    }
    marker("done-header");
    section("done");
    const heights = projected.map((item, position) => {
      const next = projected[position + 1];
      const index = indices.get(sidebarListItemId(item));
      const rect = index === undefined ? undefined : rects[index];
      const fallback =
        item.kind === "group"
          ? PROJECT_HEADING_HEIGHT * scale
          : isShelfHeader(item)
            ? ((next && "section" in next && next.section === "working"
                ? FIRST_SHELF_HEADER_HEIGHT
                : SHELF_HEADER_HEIGHT) +
                headerExtra) *
              scale
            : item.kind === "thread" &&
                (item.section === "pinned" ||
                  item.section === "active" ||
                  item.section === "working")
              ? rowHeight
              : slimHeight;
      const moved =
        item.kind === "thread" && item.key === active.key && active.section !== item.section;
      return item.kind === "marker" &&
        (item.marker === "pinned-header" || item.marker === "active-header")
        ? rect?.height || labelHeight
        : item.kind === "marker" && item.marker.endsWith("placeholder")
          ? slimHeight
          : moved
            ? fallback
            : (rect?.height ?? fallback);
    });
    const firstShelf = items.findIndex(isShelfHeader);
    const shelfRect = rects[firstShelf];
    // Collapsed group members mount no row, so their rects are holes.
    const beforeShelf = rects.slice(0, firstShelf).findLast(Boolean);
    const lastRect = rects.findLast(Boolean);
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
      if (index !== undefined && rect) result[index] = offsetBy(top - rect.top);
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
