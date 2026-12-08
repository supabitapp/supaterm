/** WAAPI twins of the `--ease-drawer` theme token in index.css and Tailwind's `--ease-in`. */
export const EASE_DRAWER = "cubic-bezier(0.32, 0.72, 0, 1)";
export const EASE_IN = "cubic-bezier(0.4, 0, 1, 1)";

export const FADE_IN_ON_MOUNT =
  "transition-opacity duration-150 ease-out starting:opacity-0 motion-reduce:transition-none";

export function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Resolves once the element's running finite animations end, finished or
 * cancelled. Looping animations (spinners, shimmer) are ignored so they never
 * hold an exit open.
 */
export function animationsSettled(element: Element, options?: GetAnimationsOptions) {
  const finite = element
    .getAnimations(options)
    .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity);
  return Promise.allSettled(finite.map((animation) => animation.finished)).then(() => undefined);
}

export function runningSizeAnimation(
  element: Element,
  options?: GetAnimationsOptions,
): Animation | undefined {
  return element
    .getAnimations(options)
    .find(
      (animation) =>
        animation.playState === "running" &&
        animation.effect instanceof KeyframeEffect &&
        animation.effect.getComputedTiming().iterations !== Infinity &&
        animation.effect
          .getKeyframes()
          .some((keyframe) => "height" in keyframe || "gridTemplateRows" in keyframe),
    );
}

export interface RetainedItem<T> {
  readonly id: string;
  readonly item: T;
  /** Everything shown before it when it left, so it keeps its place as others come and go. */
  readonly after: ReadonlyArray<string>;
}

/** Shows each retained item that left `items` again, after what was shown before it. */
export function placeRetained<T>(
  items: ReadonlyArray<T>,
  getId: (item: T) => string,
  retained: ReadonlyArray<RetainedItem<T>>,
) {
  const shown = [...items];
  const shownIds = items.map(getId);
  const exiting = new Set<string>();
  for (const entry of retained) {
    if (shownIds.includes(entry.id)) continue;
    const anchor = entry.after.findLast((id) => shownIds.includes(id));
    const index = anchor === undefined ? 0 : shownIds.indexOf(anchor) + 1;
    shown.splice(index, 0, entry.item);
    shownIds.splice(index, 0, entry.id);
    exiting.add(entry.id);
  }
  return { shown, exiting };
}
