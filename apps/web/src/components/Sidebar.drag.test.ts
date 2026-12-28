import { describe, expect, it } from "vite-plus/test";
import { type CollisionDetection } from "@dnd-kit/core";
import { verticalListSortingStrategy, type SortingStrategy } from "@dnd-kit/sortable";
import { DraftId } from "../draftId";
import {
  createSidebarCollisionDetection,
  createSidebarGroupCollisionDetection,
  createSidebarSortingStrategy,
  restrictBelowSidebarLabel,
  sidebarProjectGroupBlocks,
  restrictCarriedRowsToScrollContent,
} from "./Sidebar.drag";
import {
  resolveSidebarDropTarget,
  sidebarListItemId,
  sidebarMarkerId,
  type SidebarListItem,
  type SidebarListMarker,
  type SidebarSection,
} from "./Sidebar.logic";

const thread = (key: string, section: SidebarSection): SidebarListItem => ({
  kind: "thread",
  key,
  section,
});
const marker = (marker: SidebarListMarker): SidebarListItem => ({ kind: "marker", marker });
const pinnedHeader = marker("pinned-header");
const divider = marker("active-header");
const snoozedHeader = marker("snoozed-header");
const doneHeader = marker("done-header");
const stationary = { x: 0, y: 0, scaleX: 1, scaleY: 1 };

function layout(
  items: readonly SidebarListItem[],
  active: string,
  over: string,
  scale = 1,
  cardHeight = 46,
) {
  let top = 100;
  const rects = items.map((item) => {
    const height =
      item.kind === "thread-group" || (item.kind === "thread" && item.threadGroup !== undefined)
        ? 36 * scale
        : item.kind === "draft"
          ? cardHeight * scale
          : item.kind === "thread"
            ? (item.section === "pinned" || item.section === "active" || item.section === "working"
                ? cardHeight
                : 32) * scale
            : item.kind === "group"
              ? 36 * scale
              : item.marker === "pinned-header" || item.marker === "active-header"
                ? 0
                : (item.marker.endsWith("placeholder") ? 0 : 32) * scale;
    const rect = { top, height, bottom: top + height, left: 0, right: 260, width: 260 };
    top += height + (item.kind === "marker" && item.marker.endsWith("placeholder") ? 0 : 1);
    return rect;
  });
  const activeIndex = items.findIndex((item) => sidebarListItemId(item) === active);
  return {
    activeIndex,
    overIndex: items.findIndex((item) => sidebarListItemId(item) === over),
    activeNodeRect: rects[activeIndex]!,
    rects,
    index: 0,
  } satisfies Parameters<SortingStrategy>[0];
}

type PreviewInput = Omit<Parameters<typeof createSidebarSortingStrategy>[0], "inbox"> & {
  readonly inbox?: Parameters<typeof createSidebarSortingStrategy>[0]["inbox"];
  readonly activeOrder?: readonly string[];
};

function withStatusInbox(input: PreviewInput): SortingStrategy {
  let previous: { activeIndex: number; overIndex: number; strategy: SortingStrategy } | undefined;
  return (args) => {
    if (previous?.activeIndex !== args.activeIndex || previous.overIndex !== args.overIndex) {
      const active = input.items[args.activeIndex];
      const over = input.items[args.overIndex];
      const target =
        active?.kind === "thread" && over
          ? resolveSidebarDropTarget(input.items, active.key, sidebarListItemId(over))
          : null;
      const other = input.items.filter(
        (item) =>
          (item.kind === "thread" &&
            (item.section === "active" || item.section === "working") &&
            item !== active) ||
          (item.kind === "marker" && item.marker === "working-header"),
      );
      const activeOrder = input.activeOrder ?? target?.activeOrder ?? [];
      const returning = activeOrder.map((key) => thread(key, "active"));
      const working = other.filter(
        (item) => item.kind === "marker" || (item.kind === "thread" && item.section === "working"),
      );
      previous = {
        activeIndex: args.activeIndex,
        overIndex: args.overIndex,
        strategy: createSidebarSortingStrategy({
          detailed: true,
          ...input,
          inbox: input.inbox ?? { active: [...returning, ...working], other },
        }),
      };
    }
    return previous.strategy(args);
  };
}

function preview(
  input: Parameters<typeof withStatusInbox>[0],
  active: string,
  over: string,
  scale = 1,
) {
  const strategy = withStatusInbox(input);
  const args = layout(input.items, active, over, scale);
  return new Map(
    input.items.map((item, index) => [sidebarListItemId(item), strategy({ ...args, index })]),
  );
}

describe("sidebar collision detection", () => {
  function collisionArgs(blockedAboveSource = false) {
    const rows = [thread("source", "active"), thread("blocked", "active")];
    const items = [
      pinnedHeader,
      divider,
      ...(blockedAboveSource ? rows.toReversed() : rows),
      doneHeader,
      marker("done-placeholder"),
    ];
    const { rects, activeIndex, overIndex } = layout(items, "source", "blocked");
    const collisionRect = rects[overIndex]!;
    return {
      active: {
        id: "source",
        data: { current: {} },
        rect: { current: { initial: rects[activeIndex]!, translated: collisionRect } },
      },
      collisionRect,
      droppableRects: new Map(items.map((item, index) => [sidebarListItemId(item), rects[index]!])),
      droppableContainers: items.map((item, index) => ({
        id: sidebarListItemId(item),
        key: sidebarListItemId(item),
        disabled: false,
        data: { current: {} },
        node: { current: null },
        rect: { current: rects[index]! },
      })),
      pointerCoordinates: null,
    } satisfies Parameters<CollisionDetection>[0];
  }

  // regression: a group taller than the rows above it could not reach the first slot, because
  // the label clamp stops its heading before the middle of the block gets near the first row.
  it("moves a group by its leading edge and skips its own members", () => {
    const items: SidebarListItem[] = [
      pinnedHeader,
      divider,
      marker("active-placeholder"),
      thread("a", "active"),
      thread("b", "active"),
      { kind: "thread-group", key: "heading", section: "active", threadGroup: "G" },
      ...["g1", "g2", "g3", "g4"].map((key): SidebarListItem => ({
        kind: "thread",
        key,
        section: "active",
        threadGroup: "G",
      })),
      thread("c", "active"),
      doneHeader,
    ];
    const { rects, activeIndex } = layout(items, "heading", "heading");
    const home = rects[activeIndex]!;
    const rectOf = (id: string) =>
      rects[items.findIndex((item) => sidebarListItemId(item) === id)]!;
    const checked: string[] = [];
    const detect = createSidebarCollisionDetection(
      (id) => {
        checked.push(id);
        return true;
      },
      { items },
    );
    const over = (top: number) => {
      const collisionRect = { ...home, top, bottom: top + home.height };
      return detect({
        active: {
          id: "heading",
          data: { current: {} },
          rect: { current: { initial: home, translated: collisionRect } },
        },
        collisionRect,
        droppableRects: new Map(
          items.map((item, index) => [sidebarListItemId(item), rects[index]!]),
        ),
        droppableContainers: [],
        pointerCoordinates: null,
      })[0]?.id;
    };
    expect(over(home.top + 20)).toBe("heading");
    expect(checked).toEqual([]);
    // The top edge passes the middle of the row above: one row up.
    expect(over(rectOf("b").top + 20)).toBe("b");
    // The heading rests above the first row while the middle of the block is still far below it.
    expect(over(rectOf("a").top - 1)).toBe(sidebarMarkerId("active-placeholder"));
    // The bottom edge passes the middle of the row below the last member.
    expect(over(home.top + 42)).toBe("c");
    expect(checked).not.toContain("g1");
  });

  // The shelves sit at the end of the list, where the lifted card stops with its middle nearer to
  // Snoozed than to Settled. Snoozed takes no drops, so the card could not be settled.
  it("settles by the pointer where the lifted card cannot reach, except over its own place", () => {
    const items = [
      pinnedHeader,
      divider,
      thread("source", "active"),
      thread("last", "active"),
      marker("snoozed-header"),
      doneHeader,
      marker("done-placeholder"),
    ];
    const { rects, activeIndex, overIndex } = layout(items, "source", "last", 1, 72);
    const last = rects[overIndex]!;
    const home = rects[activeIndex]!;
    const end = rects.at(-1)!.bottom;
    const atEnd = { ...home, top: end - home.height, bottom: end };
    const detect = createSidebarCollisionDetection(
      (id) => resolveSidebarDropTarget(items, "source", id) !== null,
      { items },
    );
    const over = (y: number, settledTop: number, collisionRect = atEnd) =>
      detect({
        ...collisionArgs(),
        active: {
          id: "source",
          data: { current: {} },
          rect: { current: { initial: home, translated: collisionRect } },
        },
        collisionRect,
        pointerCoordinates: { x: 130, y },
        droppableRects: new Map(
          items.map((item, index) => [sidebarListItemId(item), rects[index]!]),
        ),
        droppableContainers: items.map((item, index) => ({
          id: sidebarListItemId(item),
          key: sidebarListItemId(item),
          disabled: false,
          data: { current: {} },
          node: {
            current:
              item === doneHeader
                ? ({ getBoundingClientRect: () => ({ top: settledTop }) } as unknown as HTMLElement)
                : null,
          },
          rect: { current: rects[index]! },
        })),
      })[0]?.id;
    const settledTop = rects[items.indexOf(doneHeader)]!.top;
    expect(over(settledTop - 1, settledTop)).toBe("source");
    expect(over(settledTop, settledTop)).toBe(sidebarListItemId(doneHeader));
    // While Settled is the target, its heading moves up over the place the row left.
    expect(over(home.bottom, home.top)).toBe("source");
    // It also covers the last row's slot, which still takes the card on the way back.
    expect(over(last.top + 41, last.top, last)).toBe("last");
  });

  it.each([
    { sourceSection: "active", pins: 0 },
    { sourceSection: "active", pins: 1 },
    { sourceSection: "pinned", pins: 1 },
    { sourceSection: "done", pins: 1 },
  ] as const)(
    "switches on crossing the divider row from $sourceSection with $pins pins",
    ({ sourceSection, pins }) => {
      const items = [
        pinnedHeader,
        ...(pins ? [thread("p", "pinned")] : []),
        ...(sourceSection === "pinned" ? [thread("source", "pinned")] : []),
        divider,
        thread("a", "active"),
        ...(sourceSection === "active" ? [thread("source", "active")] : []),
        doneHeader,
        ...(sourceSection === "done" ? [thread("source", "done")] : []),
      ];
      const { rects, activeIndex } = layout(items, "source", "a");
      const sourceRect = rects[activeIndex]!;
      let boundaryTop = 300;
      const boundaryNode = {
        querySelector: () => ({
          getBoundingClientRect: () => ({
            top: boundaryTop,
            bottom: boundaryTop + 16,
            left: 0,
            right: 260,
          }),
        }),
      } as unknown as HTMLElement;
      const detector = createSidebarCollisionDetection(() => true, {
        items,
        activationY: sourceSection === "pinned" ? 200 : 600,
      });
      const at = (center: number) => {
        const collisionRect = {
          ...sourceRect,
          top: center - sourceRect.height / 2,
          bottom: center + sourceRect.height / 2,
        };
        const args = {
          ...collisionArgs(),
          active: {
            id: "source",
            data: { current: {} },
            rect: { current: { initial: sourceRect, translated: collisionRect } },
          },
          collisionRect,
          pointerCoordinates: { x: 130, y: center },
          droppableRects: new Map(
            items.map((item, index) => [sidebarListItemId(item), rects[index]!]),
          ),
          droppableContainers: items.map((item, index) => ({
            id: sidebarListItemId(item),
            key: sidebarListItemId(item),
            disabled: false,
            data: { current: {} },
            node: {
              current:
                item === divider
                  ? boundaryNode
                  : item === doneHeader
                    ? ({ getBoundingClientRect: () => ({ top: 600 }) } as unknown as HTMLElement)
                    : null,
            },
            rect: { current: rects[index]! },
          })),
        };
        const over = detector(args)[0];
        return over ? resolveSidebarDropTarget(items, "source", String(over.id))?.section : null;
      };
      expect(at(330)).toBe("active");
      expect(at(317)).toBe("active");
      expect(at(316)).toBe("pinned");
      boundaryTop = 400;
      expect(at(316)).toBe("pinned");
      expect(at(399)).toBe("pinned");
      expect(at(400)).toBe("active");
      boundaryTop = 300;
      expect(at(400)).toBe("active");
      expect(at(317)).toBe("active");
      // Autoscroll carries the divider past a stationary pointer.
      for (const rect of rects) rect.top += 10;
      boundaryTop += 10;
      expect(at(317)).toBe("pinned");
    },
  );
});

describe("sidebar drag projection", () => {
  it("opens the slot under the drafts when a pin moves to the top of the inbox", () => {
    const draft: SidebarListItem = { kind: "draft", key: "draft:d", draftId: DraftId.make("d") };
    const active = thread("a", "active");
    const items = [pinnedHeader, thread("p", "pinned"), divider, draft, active, doneHeader];
    const args = layout(items, "p", "draft:d");
    const strategy = createSidebarSortingStrategy({
      items,
      doneOrder: [],
      doneExpanded: false,
      inbox: { active: null, other: [draft, active] },
    });
    expect(strategy({ ...args, index: 3 })).toEqual({ ...stationary, y: -47 });
    expect(strategy({ ...args, index: 4 })).toEqual(stationary);
  });

  it.each([["a2", "a1"]])(
    "restores every row and marker when dragging %s out after hovering %s",
    (active, over) => {
      const items = [
        pinnedHeader,
        thread("p", "pinned"),
        divider,
        marker("active-placeholder"),
        thread("a1", "active"),
        thread("a2", "active"),
        doneHeader,
        marker("done-placeholder"),
        thread("s", "done"),
      ];
      const input = {
        items,
        doneOrder: ["s"],
        doneExpanded: true,
        boundaryLabelHeight: 24,
      };
      const reordered = preview(input, active, over);
      expect([...reordered.values()].some((transform) => transform?.y !== 0)).toBe(true);

      const restored = preview({ ...input, enabled: false }, active, over);
      for (const transform of restored.values()) expect(transform).toEqual(stationary);

      expect(preview({ ...input, enabled: true }, active, over)).toEqual(reordered);
    },
  );

  const pinned = [
    pinnedHeader,
    thread("p1", "pinned"),
    thread("p2", "pinned"),
    divider,
    thread("a1", "active"),
    doneHeader,
    thread("s1", "done"),
  ];

  it.each([
    ["p1", "p2"],
    ["p2", "p1"],
  ])("preserves existing pinned transforms from %s to %s", (active, over) => {
    const strategy = withStatusInbox({
      items: pinned,
      doneOrder: [],
      doneExpanded: true,
    });
    const args = layout(pinned, active, over);
    for (let index = 0; index < pinned.length; index += 1) {
      if (index === args.activeIndex) continue;
      expect(strategy({ ...args, index })).toEqual(verticalListSortingStrategy({ ...args, index }));
    }
  });

  it("keeps the pinned header above the gap when a lower pin moves to the top", () => {
    const result = preview(
      { items: pinned, doneOrder: [], doneExpanded: true },
      "p2",
      sidebarMarkerId("pinned-header"),
    );
    expect(result.get(sidebarMarkerId("pinned-header"))).toEqual(stationary);
    expect(result.get("p1")).toEqual({ ...stationary, y: 47 });
    expect(result.get(sidebarMarkerId("active-header"))).toEqual(stationary);
    expect(result.get("a1")).toEqual(stationary);
  });

  it.each([
    ["a1", "a2"],
    ["a2", "a1"],
  ])("uses pinned dragging behavior for Active from %s to %s", (active, over) => {
    const items = [
      pinnedHeader,
      thread("p", "pinned"),
      divider,
      thread("a1", "active"),
      thread("a2", "active"),
      doneHeader,
      thread("s", "done"),
    ];
    const strategy = withStatusInbox({
      items,
      doneOrder: [],
      doneExpanded: true,
    });
    const args = layout(items, active, over);
    for (let index = 0; index < items.length; index += 1) {
      if (index === args.activeIndex) continue;
      expect(strategy({ ...args, index })).toEqual(verticalListSortingStrategy({ ...args, index }));
    }
  });

  it.each([["a1", -47, 0]] as const)(
    "opens the active pointer slot over %s without adding an empty pinned row",
    (over, a1Offset, a2Offset) => {
      const items = [
        pinnedHeader,
        thread("p", "pinned"),
        divider,
        thread("a1", "active"),
        thread("a2", "active"),
        doneHeader,
        thread("s", "done"),
      ];
      const result = preview({ items, doneOrder: [], doneExpanded: true }, "p", over);
      expect(result.get(sidebarMarkerId("pinned-header"))).toEqual(stationary);
      expect(result.get(sidebarMarkerId("active-header"))?.y).toBe(-47);
      expect(result.get("a1")?.y).toBe(a1Offset);
      expect(result.get("a2")?.y).toBe(a2Offset);
      expect(result.get(sidebarMarkerId("done-header"))?.y).toBe(0);
    },
  );

  it.each([32, 20])("keeps permanent %ipx Pinned and Active headers at their height", (height) => {
    const items = [
      pinnedHeader,
      thread("p", "pinned"),
      divider,
      thread("a1", "active"),
      thread("a2", "active"),
      doneHeader,
    ];
    const args = layout(items, "a2", "a1");
    for (const index of [0, 2]) {
      args.rects[index]!.height = height;
      args.rects[index]!.bottom += height;
      for (const rect of args.rects.slice(index + 1)) {
        rect.top += height;
        rect.bottom += height;
      }
    }
    const strategy = withStatusInbox({
      items,
      doneOrder: [],
      doneExpanded: false,
      boundaryLabelHeight: 24,
    });
    for (const index of [0, 1, 2, 5]) {
      expect(strategy({ ...args, index })).toEqual(stationary);
    }
    expect(strategy({ ...args, index: 3 })?.y).toBe(47);
  });

  it("stacks the labels with their gaps when the pinned section is empty", () => {
    const items = [
      pinnedHeader,
      divider,
      thread("a1", "active"),
      thread("a2", "active"),
      doneHeader,
      thread("s", "done"),
    ];
    const result = preview(
      { items, doneOrder: [], doneExpanded: true, boundaryLabelHeight: 16 },
      "a2",
      "a1",
    );
    expect(result.get(sidebarMarkerId("pinned-header"))).toEqual(stationary);
    expect(result.get(sidebarMarkerId("active-header"))?.y).toBe(16);
    expect(result.get("a1")?.y).toBe(32 + 47);
    expect(result.get(sidebarMarkerId("done-header"))?.y).toBe(32);
  });

  it("scales the label space with the measured root scale", () => {
    const items = [pinnedHeader, thread("p", "pinned"), divider, thread("a1", "active")];
    const result = preview(
      { items, doneOrder: [], doneExpanded: true, boundaryLabelHeight: 16 },
      "a1",
      "p",
      2,
    );
    expect(result.get(sidebarMarkerId("active-header"))?.y).toBe(32 + 93);
  });

  it("keeps the pinned header above the first arriving pin", () => {
    const items = [
      pinnedHeader,
      divider,
      thread("a1", "active"),
      thread("a2", "active"),
      doneHeader,
      thread("s", "done"),
    ];
    const result = preview(
      { items, doneOrder: [], doneExpanded: true },
      "a2",
      sidebarMarkerId("pinned-header"),
    );
    expect(result.get(sidebarMarkerId("pinned-header"))).toEqual(stationary);
    expect(result.get(sidebarMarkerId("active-header"))?.y).toBe(47);
    expect(result.get("a1")?.y).toBe(47);
    expect(result.get(sidebarMarkerId("done-header"))?.y).toBe(0);
  });

  it("moves no row when a snoozed thread, or a pin above drafts, is picked up", () => {
    const draft: SidebarListItem = { kind: "draft", key: "draft:d", draftId: DraftId.make("d") };
    const items = [
      pinnedHeader,
      thread("p", "pinned"),
      divider,
      draft,
      snoozedHeader,
      thread("z1", "snoozed"),
      thread("z2", "snoozed"),
      doneHeader,
      thread("s", "done"),
    ];
    for (const key of ["z1", "p"]) {
      const args = layout(items, key, key);
      const strategy = createSidebarSortingStrategy({
        items,
        // The order a drop on Done would give, with the dragged thread in it.
        doneOrder: key === "z1" ? ["z1", "s"] : ["s"],
        doneExpanded: true,
        snoozedCount: 2,
        inbox: { active: null, other: [draft] },
      });
      for (let index = 0; index < items.length; index += 1) {
        expect(strategy({ ...args, index })).toEqual(stationary);
      }
    }
  });

  it.each([
    [1, 0],
    [2, 1],
  ])("keeps the Snoozed heading while threads remain (%i snoozed)", (snoozedCount, scaleY) => {
    const items = [
      pinnedHeader,
      divider,
      thread("a", "active"),
      snoozedHeader,
      thread("z", "snoozed"),
      doneHeader,
      thread("s", "done"),
    ];
    const result = preview({ items, doneOrder: ["s"], doneExpanded: true, snoozedCount }, "z", "a");
    expect(result.get(sidebarMarkerId("snoozed-header"))?.scaleY).toBe(scaleY);
  });

  it("uses the canonical done rank and the destination's slim height", () => {
    const items = [
      pinnedHeader,
      thread("p", "pinned"),
      divider,
      thread("a", "active"),
      doneHeader,
      thread("s1", "done"),
      thread("s2", "done"),
    ];
    const result = preview({ items, doneOrder: ["s1", "a", "s2"], doneExpanded: true }, "a", "s2");
    expect(result.get(sidebarMarkerId("done-header"))?.y).toBe(-14);
    expect(result.get("s1")?.y).toBe(-14);
    expect(result.get("s2")?.y).toBe(19);
  });

  it.each([["a1", 47]] as const)(
    "reserves a full card at the pointer slot over %s when a slim row enters Active",
    (over, firstOffset) => {
      const items = [
        pinnedHeader,
        thread("p", "pinned"),
        divider,
        thread("a1", "active"),
        thread("a2", "active"),
        doneHeader,
        thread("s", "done"),
      ];
      const result = preview({ items, doneOrder: [], doneExpanded: true }, "s", over);
      expect(result.get("a1")?.y).toBe(firstOffset);
      expect(result.get("a2")?.y).toBe(47);
      expect(result.get(sidebarMarkerId("done-header"))?.y).toBe(47);
    },
  );

  it("derives missing card geometry from the measured root scale", () => {
    const items = [
      pinnedHeader,
      divider,
      marker("active-placeholder"),
      doneHeader,
      thread("s", "done"),
    ];
    const result = preview(
      { items, doneOrder: [], doneExpanded: true },
      "s",
      sidebarMarkerId("pinned-header"),
      0.75,
    );
    expect(result.get(sidebarMarkerId("pinned-header"))).toEqual(stationary);
    expect(result.get(sidebarMarkerId("active-header"))?.y).toBe(35.5);
    expect(result.get(sidebarMarkerId("active-placeholder"))?.y).toBe(35.5);
  });

  it.each(["active", "done"] as const)(
    "keeps bottom-pinned shelves in place when %s contains a collapsed group",
    (section) => {
      const collapsed: SidebarListItem[] = [
        { kind: "thread-group", key: "heading", section, threadGroup: "G" },
        { kind: "thread", key: "g1", section, threadGroup: "G", hidden: true },
      ];
      const items = [
        pinnedHeader,
        divider,
        // Groups list above ungrouped threads in Active.
        ...(section === "active" ? collapsed : []),
        thread("a1", "active"),
        thread("a2", "active"),
        doneHeader,
        marker("done-placeholder"),
        thread("s1", "done"),
        ...(section === "done" ? collapsed : []),
      ];
      const isHidden = (item: SidebarListItem) => item.kind === "thread" && item.hidden === true;
      const mounted = layout(
        items.filter((item) => !isHidden(item)),
        "a1",
        "a2",
      );
      // Collapsed members mount no row, so dnd-kit leaves holes; the shelf sits 200px lower.
      const rects: typeof mounted.rects = Array(items.length);
      let next = 0;
      for (const [index, item] of items.entries()) {
        if (isHidden(item)) continue;
        const rect = mounted.rects[next++]!;
        rects[index] =
          index >= items.indexOf(doneHeader)
            ? { ...rect, top: rect.top + 200, bottom: rect.bottom + 200 }
            : rect;
      }
      const strategy = createSidebarSortingStrategy({
        items,
        doneOrder: [],
        doneExpanded: true,
        inbox: {
          active: null,
          other: items.filter(
            (item) =>
              (item.kind === "thread" || item.kind === "thread-group") &&
              item.section === "active" &&
              item.key !== "a1",
          ),
        },
      });
      const activeIndex = items.findIndex((item) => sidebarListItemId(item) === "a1");
      const overIndex = items.findIndex((item) => sidebarListItemId(item) === "a2");
      const args = { ...mounted, rects, activeIndex, overIndex };
      expect(strategy({ ...args, index: overIndex })?.y).toBe(-47);
      for (const id of [sidebarMarkerId("done-header"), "s1", "heading"]) {
        expect(
          strategy({ ...args, index: items.findIndex((item) => sidebarListItemId(item) === id) }),
        ).toEqual(stationary);
      }
    },
  );

  it("updates the projection when the target or measured geometry changes", () => {
    const strategy = withStatusInbox({
      items: pinned,
      doneOrder: [],
      doneExpanded: true,
    });
    const args = layout(pinned, "p1", "p1");
    expect(strategy({ ...args, index: 2 })?.y).toBe(0);
    const moved = strategy({ ...args, index: 2, overIndex: 4 });
    expect(moved?.y).toBe(-47);
    // A row that keeps its offset keeps its transform object, so the row does not render again.
    expect(strategy({ ...args, index: 2, overIndex: 2 })).toBe(moved);
    const smaller = layout(pinned, "p1", "a1", 0.75);
    expect(strategy({ ...smaller, index: 2 })?.y).toBe(-35.5);
  });

  it("keeps a group heading with its members while a thread or the group moves", () => {
    const grouped: SidebarListItem[] = [
      { kind: "thread-group", key: "heading", section: "active", threadGroup: "G" },
      { kind: "thread", key: "g1", section: "active", threadGroup: "G" },
      { kind: "thread", key: "g2", section: "active", threadGroup: "G" },
    ];
    const items = [
      pinnedHeader,
      divider,
      thread("a", "active"),
      ...grouped,
      doneHeader,
      marker("done-placeholder"),
    ];
    const input = {
      items,
      doneOrder: [],
      doneExpanded: true,
      inbox: { active: null, other: grouped },
    };
    // The card drops between the members: the heading and the first member close its gap.
    const joined = preview(input, "a", "g1");
    expect(["heading", "g1", "g2"].map((id) => joined.get(id)?.y)).toEqual([-47, -47, 0]);
    // The heading drags both members above the card.
    const lifted = preview(input, "heading", "a");
    expect(["a", "g1", "g2"].map((id) => lifted.get(id)?.y)).toEqual([111, -47, -47]);
  });

  // regression: #52953 a group drag counted an empty shelf's hint and lifted the bottom shelves
  it("keeps bottom-pinned shelves in place while a group moves", () => {
    const items: SidebarListItem[] = [
      pinnedHeader,
      divider,
      thread("a", "active"),
      { kind: "thread-group", key: "heading", section: "active", threadGroup: "G" },
      { kind: "thread", key: "g1", section: "active", threadGroup: "G" },
      doneHeader,
      marker("done-placeholder"),
    ];
    const strategy = createSidebarSortingStrategy({
      items,
      doneOrder: [],
      doneExpanded: true,
      inbox: undefined,
    });
    const args = layout(items, "heading", "a");
    // The shelf sits at the bottom of a taller list, below empty space.
    const rects = args.rects.map((rect, index) =>
      index < 5 ? rect : { ...rect, top: rect.top + 300, bottom: rect.bottom + 300 },
    );
    expect(strategy({ ...args, rects, index: 5 })?.y).toBe(0);
  });
});

describe("lifted card clearance", () => {
  const rect = (top: number, height: number) => ({
    top,
    bottom: top + height,
    height,
    left: 0,
    right: 260,
    width: 260,
  });
  const apply = (cardTop: number, cardHeight: number, y: number, listTop = 136, offset = 32) =>
    restrictBelowSidebarLabel(
      {
        transform: { ...stationary, y },
        containerNodeRect: rect(listTop, 500),
        draggingNodeRect: rect(cardTop, cardHeight),
        activatorEvent: null,
        active: null,
        activeNodeRect: null,
        over: null,
        overlayNodeRect: null,
        scrollableAncestors: [],
        scrollableAncestorRects: [],
        windowRect: null,
      },
      offset,
    );

  it("preserves pointer movement below the label", () => {
    expect(apply(511, 36, -200).y).toBe(-200);
  });
});

it("keeps group headings and working rows visible during inbox and Done drag previews", () => {
  const group: SidebarListItem = {
    kind: "group",
    key: "project:p",
    projectKey: "p",
    environmentId: null,
    label: "Project",
    count: 1,
    collapsed: false,
    attention: [],
  };
  const activeInbox = [group, thread("a", "active"), thread("w", "working")];
  const items = [pinnedHeader, divider, ...activeInbox, doneHeader, thread("d", "done")];
  for (const over of ["a", sidebarMarkerId("done-header")]) {
    const transforms = preview(
      {
        items,
        doneOrder: ["a", "d"],
        doneExpanded: true,
        inbox: { active: activeInbox, other: [group, thread("w", "working")] },
      },
      "a",
      over,
    );
    expect(transforms.get(sidebarListItemId(group))?.scaleY).toBe(1);
    expect(transforms.get("w")?.scaleY).toBe(1);
  }
});

it("reserves a scaled header gap when a drag introduces a new group", () => {
  const existing: SidebarListItem = {
    kind: "group",
    key: "project:one",
    projectKey: "one",
    environmentId: null,
    label: "One",
    count: 1,
    collapsed: false,
    attention: [],
  };
  const introduced: SidebarListItem = {
    kind: "group",
    key: "project:two",
    projectKey: "two",
    environmentId: null,
    label: "Two",
    count: 1,
    collapsed: false,
    attention: [],
  };
  const inbox = [existing, thread("a", "active")];
  const items = [
    pinnedHeader,
    thread("p", "pinned"),
    divider,
    ...inbox,
    doneHeader,
    thread("d", "done"),
  ];
  for (const scale of [1, 0.75]) {
    const transforms = preview(
      {
        items,
        doneOrder: ["d"],
        doneExpanded: true,
        inbox: { active: [...inbox, introduced, thread("p", "active")], other: inbox },
      },
      "p",
      "a",
      scale,
    );
    expect(transforms.get(sidebarMarkerId("done-header"))?.y).toBe(36 * scale + 1);
  }
});

describe("project group drag", () => {
  const group = (key: string, projectKey: string | null): SidebarListItem => ({
    kind: "group",
    key: `project:${key}`,
    projectKey,
    environmentId: null,
    label: key,
    count: 1,
    collapsed: false,
    attention: [],
  });
  const first = group("first", "first");
  const second = group("second", "second");
  const other = group("unavailable", null);
  const items = [
    pinnedHeader,
    divider,
    first,
    thread("f1", "active"),
    thread("f2", "working"),
    second,
    thread("s1", "active"),
    other,
    thread("o1", "active"),
    doneHeader,
    thread("d", "done"),
  ];

  it("moves each project with the rows under it and never Other projects", () => {
    expect(
      sidebarProjectGroupBlocks(items).map((block) => [block.item.key, block.start, block.end]),
    ).toEqual([
      ["project:first", 2, 5],
      ["project:second", 5, 7],
    ]);
  });

  it("previews the dragged project as a header with its rows waiting in its new slot", () => {
    const strategy = createSidebarSortingStrategy({
      items,
      doneOrder: ["d"],
      doneExpanded: true,
      inbox: undefined,
    });
    const args = layout(items, sidebarListItemId(first), sidebarListItemId(second));
    const transforms = new Map(
      items.map((item, index) => [sidebarListItemId(item), strategy({ ...args, index })]),
    );
    const top = (id: string) =>
      args.rects[items.findIndex((item) => sidebarListItemId(item) === id)]!.top;
    const firstTop = top(sidebarListItemId(first));
    const secondTop = top(sidebarListItemId(second));
    const secondSpan = top(sidebarListItemId(other)) - secondTop;
    expect(transforms.get(sidebarListItemId(second))).toEqual({
      ...stationary,
      y: firstTop - secondTop,
    });
    expect(transforms.get("s1")?.y).toBe(firstTop - secondTop);
    expect(transforms.get(sidebarListItemId(first))).toEqual(stationary);
    expect(transforms.get("f1")).toEqual({ ...stationary, scaleY: 0, y: secondSpan });
    expect(transforms.get(sidebarListItemId(other))).toEqual(stationary);
    expect(transforms.get("d")).toEqual(stationary);
  });

  it("targets the slot nearest the dragged header in that collapsed layout", () => {
    const { rects } = layout(items, sidebarListItemId(first), sidebarListItemId(first));
    const detect = createSidebarGroupCollisionDetection(items);
    const firstHeader = rects[2]!;
    const secondSpan = rects[7]!.top - rects[5]!.top;
    const targetAt = (centerY: number) => {
      const collisionRect = { ...firstHeader, top: centerY - 16, bottom: centerY + 16 };
      return detect({
        active: {
          id: sidebarListItemId(first),
          data: { current: {} },
          rect: { current: { initial: firstHeader, translated: collisionRect } },
        },
        collisionRect,
        droppableRects: new Map(
          items.map((item, index) => [sidebarListItemId(item), rects[index]!]),
        ),
        droppableContainers: [],
        pointerCoordinates: null,
      })[0]?.id;
    };
    const midpoint = firstHeader.top + 16 + secondSpan / 2;
    expect(targetAt(midpoint - 2)).toBe(sidebarListItemId(first));
    expect(targetAt(midpoint + 2)).toBe(sidebarListItemId(second));
    expect(targetAt(rects.at(-1)!.bottom)).toBe(sidebarListItemId(second));
  });
});

describe("carried group rows", () => {
  const rect = (top: number, height: number) => ({
    top,
    bottom: top + height,
    height,
    left: 0,
    right: 260,
    width: 260,
  });
  // A 416px viewport at y=100 over 520px of content; the heading starts at y=442.
  const apply = (y: number, scrollTop: number, carriedHeight = 74) =>
    restrictCarriedRowsToScrollContent(
      {
        transform: { ...stationary, y },
        containerNodeRect: null,
        draggingNodeRect: rect(442, 36),
        activatorEvent: null,
        active: null,
        activeNodeRect: null,
        over: null,
        overlayNodeRect: null,
        scrollableAncestors: [{ scrollTop } as Element],
        scrollableAncestorRects: [rect(100, 416)],
        windowRect: null,
      },
      { height: carriedHeight, contentHeight: 520 },
    );

  // regression: #52953 members carried past the content end grew the scroll range without limit
  it("stops the heading where its members reach the end of the scroll content", () => {
    expect(apply(200, 0).y).toBe(620 - 74 - 478);
    expect(apply(200, 104).y).toBe(516 - 74 - 478);
  });

  it("lets a group whose members already run past the fold follow the pointer", () => {
    expect(apply(40, 0).y).toBe(40);
    expect(apply(-40, 0).y).toBe(-40);
  });
});
