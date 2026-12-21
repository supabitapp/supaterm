import { useLayoutEffect, useRef } from "react";

import { EASE_DRAWER } from "~/lib/motion";
import { useMediaQuery } from "./useMediaQuery";

interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function paneTransform(from: Bounds, to: Bounds, width: number, height: number) {
  const offset = (delta: number) => Math.max(-12, Math.min(12, Math.round(delta)));
  const left = offset((from.left - to.left) * width);
  const right = offset((from.right - to.right) * width);
  const top = offset((from.top - to.top) * height);
  const bottom = offset((from.bottom - to.bottom) * height);
  if (!left && !right && !top && !bottom) return null;
  const scale = (delta: number, size: number) => 1 + Math.max(-0.03, Math.min(0.03, delta / size));
  const scaleX = scale(right - left, (to.right - to.left) * width);
  const scaleY = scale(bottom - top, (to.bottom - to.top) * height);
  return `translate(${(left + right) / 2}px, ${(top + bottom) / 2}px) scale(${scaleX}, ${scaleY})`;
}

export function useSplitMotion(layoutKey: string | null) {
  const elementRef = useRef<HTMLDivElement>(null);
  const previous = useRef<Map<string, Bounds> | null>(null);
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- measure after the resizable group commits its layout and animate changed panes before paint
  useLayoutEffect(() => {
    const group = elementRef.current;
    if (!group || layoutKey === null || reducedMotion) {
      previous.current = null;
      return;
    }
    let cancelled = false;
    const animations: Animation[] = [];
    queueMicrotask(() => {
      if (cancelled) return;
      const before = previous.current;
      const after = new Map<string, Bounds>();
      previous.current = after;
      const width = group.clientWidth;
      const height = group.clientHeight;
      if (!width || !height) return;
      const panes = group.querySelectorAll<HTMLElement>(
        ":scope > [data-cell], :scope > [data-panel]",
      );
      for (const pane of panes) {
        if (!pane.offsetWidth || !pane.offsetHeight) continue;
        after.set(pane.id, {
          left: pane.offsetLeft / width,
          right: (pane.offsetLeft + pane.offsetWidth) / width,
          top: pane.offsetTop / height,
          bottom: (pane.offsetTop + pane.offsetHeight) / height,
        });
      }
      if (!before || !Array.from(after.keys()).some((id) => before.has(id))) return;
      const duration = after.size < before.size ? 150 : 200;
      for (const pane of panes) {
        const to = after.get(pane.id);
        if (!to) continue;
        const from = before.get(pane.id);
        const transform = from ? paneTransform(from, to, width, height) : "scale(0.98)";
        if (!transform) continue;
        const fixed = pane.querySelector("[data-browser-surface-slot]");
        if (fixed && from) continue;
        animations.push(
          pane.animate(
            [
              { transform: fixed ? "none" : transform, opacity: from ? 1 : 0 },
              { transform: "none", opacity: 1 },
            ],
            { duration, easing: EASE_DRAWER },
          ),
        );
      }
    });
    return () => {
      cancelled = true;
      for (const animation of animations) animation.cancel();
    };
  }, [layoutKey, reducedMotion]);

  return {
    elementRef,
    onResize: () => {
      previous.current = null;
    },
  };
}
