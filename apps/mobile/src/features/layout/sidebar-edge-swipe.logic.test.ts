import { describe, expect, it } from "vite-plus/test";
import { sidebarEdgeSwipeToggles } from "./sidebar-edge-swipe.logic";

describe("sidebarEdgeSwipeToggles", () => {
  it.each([
    { case: "hidden, dragged right a quarter", visible: false, x: 80, v: 0, toggles: true },
    { case: "hidden, short fast flick right", visible: false, x: 20, v: 800, toggles: true },
    { case: "hidden, short slow drag right", visible: false, x: 20, v: 200, toggles: false },
    { case: "hidden, dragged left", visible: false, x: -120, v: -900, toggles: false },
    { case: "hidden, pulled back before release", visible: false, x: 120, v: -300, toggles: false },
    { case: "visible, dragged left a quarter", visible: true, x: -80, v: 0, toggles: true },
    { case: "visible, short fast flick left", visible: true, x: -20, v: -800, toggles: true },
    { case: "visible, dragged right", visible: true, x: 120, v: 900, toggles: false },
  ])("$case", ({ visible, x, v, toggles }) => {
    expect(
      sidebarEdgeSwipeToggles({
        sidebarVisible: visible,
        sidebarWidth: 320,
        translationX: x,
        velocityX: v,
      }),
    ).toBe(toggles);
  });
});
