import type { HomeLayout } from "@supaterm/client-runtime/home-layout";
import { useLayoutEffect, useRef } from "react";

import { EASE_DRAWER, prefersReducedMotion } from "../../lib/motion";

const MOTION_ID = "supaterm-home-grid-motion";
const MOTION_MS = 200;
const EASE_IN_OUT = "cubic-bezier(0.645, 0.045, 0.355, 1)";

/** Names a grid item, so its place before a change can be matched to its place after. */
const ITEM_NAME = "data-home-grid-item";

type Places = ReadonlyMap<string, { readonly left: number; readonly top: number }>;

function placesOf(grid: HTMLElement): Places {
  const origin = grid.getBoundingClientRect();
  return new Map(
    Array.from(grid.children, (item) => {
      const rect = item.getBoundingClientRect();
      return [
        item.getAttribute(ITEM_NAME) ?? "",
        { left: rect.left - origin.left, top: rect.top - origin.top },
      ];
    }),
  );
}

/**
 * Glides the grid's items from where they were drawn to where a layout change puts them, and
 * fades in an item the change added. Call `glide(true)` right before a change the pointer made.
 * Any other change lands at once, such as a key press or an edit from another window.
 */
export function useHomeGridMotion(layout: HomeLayout) {
  const grid = useRef<HTMLUListElement>(null);
  const before = useRef<Places | null>(null);
  const drawn = useRef(layout);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- starts Web Animations from the places measured before the change, once the new layout is in the document and before it paints
  useLayoutEffect(() => {
    if (drawn.current === layout) return;
    drawn.current = layout;
    const was = before.current;
    before.current = null;
    if (was === null || grid.current === null) return;
    const items = Array.from(grid.current.children);
    for (const item of items) {
      for (const running of item.getAnimations()) {
        if (running.id === MOTION_ID) running.cancel();
      }
    }
    const now = placesOf(grid.current);
    for (const item of items) {
      const id = item.getAttribute(ITEM_NAME) ?? "";
      const from = was.get(id);
      const to = now.get(id);
      if (to === undefined) continue;
      if (from === undefined) {
        item.animate(
          [
            { opacity: 0, scale: 0.97 },
            { opacity: 1, scale: 1 },
          ],
          { duration: MOTION_MS, easing: EASE_DRAWER, id: MOTION_ID },
        );
      } else if (Math.abs(from.left - to.left) >= 0.5 || Math.abs(from.top - to.top) >= 0.5) {
        item.animate(
          [{ translate: `${from.left - to.left}px ${from.top - to.top}px` }, { translate: "0 0" }],
          { duration: MOTION_MS, easing: EASE_IN_OUT, id: MOTION_ID },
        );
      }
    }
  }, [layout]);

  const glide = (animate: boolean) => {
    before.current =
      animate && grid.current !== null && !prefersReducedMotion() ? placesOf(grid.current) : null;
  };

  return { grid, glide };
}
