import { describe, expect, it } from "vite-plus/test";

import {
  addHomeWidget,
  availableHomeWidgets,
  DEFAULT_HOME_LAYOUT,
  homeWidgetNeighbor,
  moveHomeWidget,
  removeHomeWidget,
  resizeHomeWidget,
  resolveHomeLayout,
  snapHomeWidgetSize,
  stepHomeWidgetSize,
  storedHomeLayout,
  type HomeLayout,
} from "./homeLayout.ts";

const ids = (layout: HomeLayout) => layout.map((placement) => placement.id);

describe("home layout", () => {
  it("reads a stored layout, dropping what this build cannot place", () => {
    expect(resolveHomeLayout(null)).toEqual(DEFAULT_HOME_LAYOUT);
    expect(resolveHomeLayout([])).toEqual([]);
    expect(
      resolveHomeLayout([
        { id: "working", size: "large" },
        { id: "fromALaterBuild", size: "medium" },
        { id: "working", size: "small" },
        { id: "needsYou", size: "huge" },
      ]),
    ).toEqual([
      { id: "working", size: "large" },
      { id: "needsYou", size: "medium" },
    ]);
  });

  it("stores the default as null and anything else in full", () => {
    expect(storedHomeLayout(DEFAULT_HOME_LAYOUT)).toBeNull();
    expect(storedHomeLayout([])).toEqual([]);
    const { id, size } = DEFAULT_HOME_LAYOUT[0]!;
    const resized = resizeHomeWidget(DEFAULT_HOME_LAYOUT, id, "tall");
    expect(storedHomeLayout(resized)).toEqual(resized);
    expect(storedHomeLayout(resizeHomeWidget(resized, id, size))).toBeNull();
  });

  it("removes a widget and offers it again", () => {
    const { id } = DEFAULT_HOME_LAYOUT[0]!;
    const removed = removeHomeWidget(DEFAULT_HOME_LAYOUT, id);
    expect(ids(removed)).not.toContain(id);
    expect(availableHomeWidgets(DEFAULT_HOME_LAYOUT)).not.toContain(id);
    expect(availableHomeWidgets(removed)).toContain(id);

    const added = addHomeWidget(removed, id);
    expect(ids(added).at(-1)).toBe(id);
    expect(addHomeWidget(added, id)).toEqual(added);
  });

  it("moves a widget to an index, clamped to the layout", () => {
    const order = ids(DEFAULT_HOME_LAYOUT);
    const [first, second, ...rest] = order;
    expect(ids(moveHomeWidget(DEFAULT_HOME_LAYOUT, first!, 1))).toEqual([second, first, ...rest]);
    expect(ids(moveHomeWidget(DEFAULT_HOME_LAYOUT, first!, 99))).toEqual([second, ...rest, first]);
    expect(ids(moveHomeWidget(DEFAULT_HOME_LAYOUT, second!, -1))).toEqual([second, first, ...rest]);
  });

  it("steps a size by area and stops at the ends", () => {
    expect(stepHomeWidgetSize("small", 1)).toBe("tall");
    expect(stepHomeWidgetSize("tall", 1)).toBe("medium");
    expect(stepHomeWidgetSize("large", 1)).toBe("wide");
    expect(stepHomeWidgetSize("wide", 1)).toBe("wide");
    expect(stepHomeWidgetSize("small", -1)).toBe("small");
  });

  it("snaps a dragged corner to the nearest size and keeps the current one on a tie", () => {
    expect(snapHomeWidgetSize(1, 2, "small")).toBe("tall");
    expect(snapHomeWidgetSize(2, 2, "small")).toBe("large");
    expect(snapHomeWidgetSize(4, 1, "medium")).toBe("wide");
    expect(snapHomeWidgetSize(3, 1, "medium")).toBe("medium");
    expect(snapHomeWidgetSize(3, 1, "wide")).toBe("wide");
  });

  it("finds the widget beside, above and below as the grid draws them", () => {
    // Four columns: tall | medium | small on the first row, then small and wide under them.
    const layout: HomeLayout = [
      { id: "needsYou", size: "tall" },
      { id: "working", size: "medium" },
      { id: "finished", size: "small" },
      { id: "pullRequests", size: "small" },
      { id: "spend", size: "wide" },
    ];
    expect(homeWidgetNeighbor(layout, "working", "left", 4)).toBe("needsYou");
    expect(homeWidgetNeighbor(layout, "working", "right", 4)).toBe("finished");
    expect(homeWidgetNeighbor(layout, "working", "down", 4)).toBe("pullRequests");
    expect(homeWidgetNeighbor(layout, "pullRequests", "up", 4)).toBe("working");
    expect(homeWidgetNeighbor(layout, "needsYou", "down", 4)).toBe("spend");
    expect(homeWidgetNeighbor(layout, "needsYou", "up", 4)).toBeUndefined();
    // One column: every widget is under the one before it.
    expect(homeWidgetNeighbor(layout, "working", "down", 1)).toBe("finished");
  });
});
