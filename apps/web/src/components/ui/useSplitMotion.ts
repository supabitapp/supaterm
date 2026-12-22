import { useLayoutEffect, useRef } from "react";

import { EASE_DRAWER } from "~/lib/motion";
import { observeResize } from "~/lib/observeResize";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { PANEL_ANIMATION_DURATION_MS } from "~/panelAnimations";
import type { LayoutChangedMeta } from "react-resizable-panels";

interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** Space between the pane's sides and its content, in pixels. */
  gutters: { left: number; right: number } | null;
}

function contentGutters(pane: HTMLElement, selector: string | undefined) {
  const content = selector ? pane.querySelector(selector)?.getBoundingClientRect() : null;
  if (!content?.width) return null;
  const outer = pane.getBoundingClientRect();
  return { left: content.left - outer.left, right: outer.right - content.right };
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

const GLIDE_DURATION_MS = 280;

/** Moves the pane so the edge of its content that travels least starts where it was. */
function glideTransform(from: Bounds, to: Bounds, width: number) {
  if (!from.gutters || !to.gutters) return null;
  const left = from.left * width + from.gutters.left - (to.left * width + to.gutters.left);
  const right = from.right * width - from.gutters.right - (to.right * width - to.gutters.right);
  if (left * right <= 0) return null;
  const distance = Math.round(Math.abs(left) < Math.abs(right) ? left : right);
  return distance ? `translate(${distance}px, 0px)` : null;
}

function measure(group: HTMLElement, glideContent: string | undefined) {
  const bounds = new Map<string, Bounds>();
  const { clientWidth: width, clientHeight: height } = group;
  const panes = group.querySelectorAll<HTMLElement>(":scope > [data-cell], :scope > [data-panel]");
  for (const pane of panes) {
    if (!width || !height || !pane.offsetWidth || !pane.offsetHeight) continue;
    bounds.set(pane.id, {
      left: pane.offsetLeft / width,
      right: (pane.offsetLeft + pane.offsetWidth) / width,
      top: pane.offsetTop / height,
      bottom: (pane.offsetTop + pane.offsetHeight) / height,
      gutters: contentGutters(pane, glideContent),
    });
  }
  return { bounds, panes, width, height };
}

export function useSplitMotion<T>({
  layout,
  onResize,
  className,
  skipPane,
  glideContent,
}: {
  layout: object | null;
  onResize: (layout: T, meta: LayoutChangedMeta<T>) => void;
  className?: string;
  skipPane?: (pane: HTMLElement) => boolean;
  /** Selector for a pane's main content, which slides into place when one pane is left. */
  glideContent?: string;
}) {
  const layoutKey = layout && JSON.stringify(layout);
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
    let placed = false;
    const animations: Animation[] = [];
    const place = () => {
      if (cancelled) return;
      const before = previous.current;
      const { bounds: after, panes, width, height } = measure(group, glideContent);
      previous.current = after;
      if (placed) return;
      placed = true;
      if (!before || !Array.from(after.keys()).some((id) => before.has(id))) return;
      const closing = after.size < before.size;
      for (const pane of panes) {
        const to = after.get(pane.id);
        if (!to) continue;
        const from = before.get(pane.id);
        const glide = from && closing && after.size === 1 ? glideTransform(from, to, width) : null;
        const transform = glide ?? (from ? paneTransform(from, to, width, height) : "none");
        if (!transform || skipPane?.(pane)) continue;
        animations.push(
          pane.animate(
            [
              { transform, opacity: from ? 1 : 0 },
              { transform: "none", opacity: 1 },
            ],
            {
              duration: glide ? GLIDE_DURATION_MS : closing ? 150 : PANEL_ANIMATION_DURATION_MS,
              easing: EASE_DRAWER,
            },
          ),
        );
      }
    };
    // Content moves again as it adapts to its pane's size, still before paint; later resizes keep
    // the place to glide from current.
    const stopObserving = glideContent
      ? observeResize(group, () => queueMicrotask(place))
      : undefined;
    if (!stopObserving) queueMicrotask(place);
    return () => {
      cancelled = true;
      stopObserving?.();
      for (const animation of animations) animation.cancel();
    };
  }, [glideContent, layoutKey, reducedMotion, skipPane]);

  return {
    elementRef,
    className: className ? `relative ${className}` : "relative",
    onLayoutChanged: (layout: T, meta: LayoutChangedMeta<T>) => {
      if (!meta.isUserInteraction) return;
      queueMicrotask(() => {
        const group = elementRef.current;
        if (group && layoutKey !== null && !reducedMotion)
          previous.current = measure(group, glideContent).bounds;
      });
      onResize(layout, meta);
    },
  };
}
