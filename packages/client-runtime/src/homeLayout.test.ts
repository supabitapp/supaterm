import { describe, expect, it } from "vite-plus/test";

import {
  addHomeWidget,
  availableHomeWidgets,
  DEFAULT_HOME_LAYOUT,
  moveHomeWidget,
  removeHomeWidget,
  resizeHomeWidget,
  resolveHomeLayout,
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
    const resized = resizeHomeWidget(DEFAULT_HOME_LAYOUT, "working", "tall");
    expect(storedHomeLayout(resized)).toEqual(resized);
    expect(storedHomeLayout(resizeHomeWidget(resized, "working", "medium"))).toBeNull();
  });

  it("removes a widget and offers it again", () => {
    const removed = removeHomeWidget(DEFAULT_HOME_LAYOUT, "working");
    expect(ids(removed)).not.toContain("working");
    expect(availableHomeWidgets(DEFAULT_HOME_LAYOUT)).not.toContain("working");
    expect(availableHomeWidgets(removed)[0]).toBe("working");

    const added = addHomeWidget(removed, "working");
    expect(ids(added).at(-1)).toBe("working");
    expect(addHomeWidget(added, "working")).toEqual(added);
  });

  it("moves a widget to an index, clamped to the layout", () => {
    const order = ids(DEFAULT_HOME_LAYOUT);
    const [first, second, ...rest] = order;
    expect(ids(moveHomeWidget(DEFAULT_HOME_LAYOUT, first!, 1))).toEqual([second, first, ...rest]);
    expect(ids(moveHomeWidget(DEFAULT_HOME_LAYOUT, first!, 99))).toEqual([second, ...rest, first]);
    expect(ids(moveHomeWidget(DEFAULT_HOME_LAYOUT, second!, -1))).toEqual([second, first, ...rest]);
  });
});
