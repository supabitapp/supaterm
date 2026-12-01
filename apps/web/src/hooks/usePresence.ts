import { useEffect, useRef, useState } from "react";

import { animationsSettled } from "~/lib/motion";

/**
 * Keeps the last non-null `value` rendered through its exit transition. An object `value` must
 * keep its identity across renders; a fresh one each render loops. `data-enter` is set only
 * when the value arrived after mount, so `data-enter:starting:` styles never replay on first
 * paint. Unmount waits for the element's own animations, so `transition: none` unmounts at once.
 */
export function usePresence<T>(value: T | null | undefined) {
  const live = value ?? null;
  const [retained, setRetained] = useState(live);
  const [animateEnter, setAnimateEnter] = useState(live === null);
  if (live !== null && !Object.is(live, retained)) setRetained(live);
  const exiting = live === null && retained !== null;
  const elementRef = useRef<HTMLElement | null>(null);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- waits for the exiting element's DOM animations to settle before dropping the retained value
  useEffect(() => {
    if (!exiting) return;
    let cancelled = false;
    const element = elementRef.current;
    void (element ? animationsSettled(element) : Promise.resolve()).then(() => {
      if (cancelled) return;
      setRetained(null);
      setAnimateEnter(true);
    });
    return () => {
      cancelled = true;
    };
  }, [exiting]);

  const ref = (node: HTMLElement | null) => {
    elementRef.current = node;
  };

  return {
    value: live ?? retained,
    exiting,
    props: {
      ref,
      "data-ending-style": exiting ? "" : undefined,
      "data-enter": animateEnter ? "" : undefined,
    },
  } as const;
}
