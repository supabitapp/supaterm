const motionTiming = { duration: 180, easing: "cubic-bezier(0.645, 0.045, 0.355, 1)" };
const exitTiming = { duration: 140, easing: "cubic-bezier(0.32, 0.72, 0, 1)" };
const rowTravel = (height: number) => Math.min(height, 40);
// A project filter change or a bulk snooze swaps a large part of the list at
// once. Fades are the expensive part: every removed row gets a deep clone and
// every clone and entering row gets its own animation, and the layout reads
// in between force synchronous reflows.
const MAX_FADED_ROWS_PER_UPDATE = 40;

type RowPosition = {
  top: number;
  contentTop: number;
  left: number;
  width: number;
  height: number;
  section: string | undefined;
};

// Starting or finishing a run can carry a row across the whole list, so it fades out at its old
// place and in at its new one instead of sliding.
const crossesWorking = (from: RowPosition, to: RowPosition) =>
  from.section !== to.section && (from.section === "working" || to.section === "working");

// A heading pads its top only under a row, so its box can grow while its label stays still.
const contentInset = (node: HTMLElement) =>
  node.dataset.sidebarHeading === undefined
    ? 0
    : Number.parseFloat(getComputedStyle(node).paddingTop);

function progress(animation: Animation) {
  return animation.playState === "finished"
    ? 1
    : (animation.effect?.getComputedTiming().progress ?? 0);
}

/** The list must be
 * positioned so every direct child's offsetTop has the same origin. */
export function createSidebarListMotion(parent: HTMLUListElement) {
  let positions: Map<HTMLElement, RowPosition> | null = null;
  let disposed = false;
  const reducedMotion = parent.ownerDocument.defaultView?.matchMedia(
    "(prefers-reduced-motion: reduce)",
  );
  const running = new Map<HTMLElement, { animation: Animation; offset: number }>();
  const entering = new Map<HTMLElement, { animation: Animation; travel: number }>();
  const exiting = new Map<HTMLElement, Animation>();
  let released: {
    contentTops: Map<HTMLElement, number>;
    /** Where each row but the dragged one sits without its drag transform. */
    homes: Map<HTMLElement, number>;
    scrollTop: number;
    pickupScrollTop: number | undefined;
  } | null = null;
  let keyboardMotionSuppressedUntil = 0;
  const suppressKeyboardMotion = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    keyboardMotionSuppressedUntil = Date.now() + 300;
  };
  parent.addEventListener("keydown", suppressKeyboardMotion);
  const scroller = parent.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');
  const originalPaddingBottom = parent.style.paddingBottom;
  let releasePadding = 0;
  let scrollTop = scroller?.scrollTop ?? 0;
  const setReleasePadding = (padding: number) => {
    releasePadding = padding;
    parent.style.paddingBottom = padding > 0 ? `${padding}px` : originalPaddingBottom;
  };
  const trimReleasePadding = () => {
    if (!scroller || releasePadding === 0) return;
    const top = scroller.scrollTop;
    const kept = releasePadding - (scroller.scrollHeight - scroller.clientHeight - top);
    // A short list fills the viewport, so padding shrinks its free space before it adds scroll
    // range and leaves no spare to measure. Keep it only while the position still needs it.
    setReleasePadding(0);
    if (top > scroller.scrollHeight - scroller.clientHeight) {
      setReleasePadding(kept);
      scroller.scrollTop = top;
    }
  };
  const trackScroll = () => {
    const nextTop = scroller?.scrollTop ?? 0;
    if (nextTop < scrollTop) trimReleasePadding();
    scrollTop = nextTop;
  };
  scroller?.addEventListener("scroll", trackScroll, { passive: true });
  const readViewport = () => {
    const bounds = scroller?.getBoundingClientRect();
    return bounds ? { bounds, origin: parent.getBoundingClientRect().top } : null;
  };
  let preparedViewport: ReturnType<typeof readViewport> = null;

  const remainingOffset = (node: HTMLElement) => {
    const current = running.get(node);
    const run = current ? current.offset * (1 - progress(current.animation)) : 0;
    const entry = entering.get(node);
    const enter = entry ? entry.travel * (1 - progress(entry.animation)) : 0;
    return run + enter;
  };
  const clearFades = () => {
    for (const entry of entering.values()) entry.animation.cancel();
    for (const animation of exiting.values()) animation.cancel();
    for (const node of exiting.keys()) node.remove();
    entering.clear();
    exiting.clear();
  };
  const fadeOut = (node: HTMLElement, position: RowPosition, travel: number) => {
    if (position.height === 0) return;
    const clone = node.cloneNode(true) as HTMLElement;
    for (const element of [clone, ...clone.querySelectorAll("*")]) {
      for (const attribute of Array.from(element.attributes)) {
        if (
          (attribute.name === "id" && element.namespaceURI !== "http://www.w3.org/2000/svg") ||
          attribute.name === "data-thread-item" ||
          attribute.name === "data-thread-selection-safe" ||
          attribute.name === "data-testid"
        ) {
          element.removeAttribute(attribute.name);
        }
      }
    }
    clone.setAttribute("aria-hidden", "true");
    clone.inert = true;
    Object.assign(clone.style, {
      position: "absolute",
      top: `${position.top + remainingOffset(node)}px`,
      left: `${position.left}px`,
      width: `${position.width}px`,
      height: `${position.height}px`,
      margin: "0",
      boxSizing: "border-box",
      transform: "none",
      transition: "none",
      pointerEvents: "none",
    });
    parent.append(clone);
    const entry = entering.get(node);
    const entryProgress = entry ? progress(entry.animation) : 1;
    const animation = clone.animate(
      [
        { opacity: entryProgress, transform: "translateY(0px)" },
        { opacity: 0, transform: `translateY(${travel}px)` },
      ],
      exitTiming,
    );
    exiting.set(clone, animation);
    animation.addEventListener(
      "finish",
      () => {
        clone.remove();
        exiting.delete(clone);
      },
      { once: true },
    );
  };

  const cancel = (node: HTMLElement) => {
    running.get(node)?.animation.cancel();
    running.delete(node);
  };
  const suspend = () => {
    for (const node of running.keys()) cancel(node);
    clearFades();
    positions = null;
    released = null;
    preparedViewport = null;
  };
  const move = (node: HTMLElement, offset: number) => {
    cancel(node);
    const entry = entering.get(node);
    if (entry) entry.travel = 0;
    if (offset === 0 && !entry) return;
    const animation = node.animate(
      [{ transform: `translateY(${offset}px)` }, { transform: "translateY(0px)" }],
      motionTiming,
    );
    running.set(node, { animation, offset });
    animation.addEventListener(
      "finish",
      () => {
        if (running.get(node)?.animation === animation) running.delete(node);
      },
      { once: true },
    );
  };

  return {
    prepare() {
      preparedViewport = readViewport();
    },
    update(animate: boolean, shelfToggled = false) {
      if (disposed) return;
      // A hidden list (the closed narrow sheet stays mounted) reports zero
      // offsets, which would make the first pass after it opens animate every row.
      if (parent.getClientRects().length === 0) {
        suspend();
        return;
      }
      if (released !== null && scroller !== null) {
        // A section the drag opened folds back. Hold the first row in view, or else the heading
        // above it. A drag that put the scroll back already has the offset for the folded list.
        if (shelfToggled && preparedViewport && released.scrollTop !== released.pickupScrollTop) {
          const top = preparedViewport.bounds.top - preparedViewport.origin;
          const bottom = preparedViewport.bounds.bottom - preparedViewport.origin;
          const kept = [...released.homes].filter(
            ([node]) => node.isConnected && node.offsetHeight > 0,
          );
          const inView = kept.find(([, home]) => home >= top && home < bottom);
          const above = kept.findLast(([, home]) => home < top);
          if (inView) released.scrollTop += inView[0].offsetTop - inView[1];
          else if (above) released.scrollTop += above[0].offsetTop - top;
        }
        // Removing drag-only overflow can clamp the viewport. Keep only the space the release
        // position needs; scrolling back up removes it without moving any visible row.
        const missing = released.scrollTop - (scroller.scrollHeight - scroller.clientHeight);
        if (missing > 0) setReleasePadding(releasePadding + missing);
        scroller.scrollTop = released.scrollTop;
      }
      trimReleasePadding();
      const viewport = shelfToggled ? readViewport() : null;
      const previousViewport = preparedViewport;
      preparedViewport = null;
      // A removal near the bottom shrinks the list and the browser clamps scrollTop, moving
      // every row on screen; offsets include that shift so those rows slide instead of jump.
      let originDelta = 0;
      if (viewport && previousViewport) originDelta = previousViewport.origin - viewport.origin;
      else if (scroller !== null) {
        const max = scroller.scrollHeight - scroller.clientHeight;
        if (scrollTop > max && scroller.scrollTop >= max - 1) {
          originDelta = scroller.scrollTop - scrollTop;
        }
      }
      const visible = (position: RowPosition, offset = 0, frame = viewport) =>
        !frame ||
        (frame.origin + position.top + offset + position.height > frame.bounds.top &&
          frame.origin + position.top + offset < frame.bounds.bottom);
      const next = new Map(
        Array.from(parent.children)
          .filter((node): node is HTMLElement => node instanceof HTMLElement && !exiting.has(node))
          .map((node) => [
            node,
            {
              top: node.offsetTop,
              contentTop: node.offsetTop + contentInset(node),
              left: node.offsetLeft,
              width: node.offsetWidth,
              height: node.offsetHeight,
              section: node.dataset.sidebarSection,
            },
          ]),
      );
      // Rows that fade out and back in instead of moving.
      const crossed = new Set<HTMLElement>();
      let fadeCount = 0;
      if (positions !== null) {
        for (const [node, position] of positions) {
          const nextPosition = next.get(node);
          if (nextPosition !== undefined && crossesWorking(position, nextPosition)) {
            crossed.add(node);
          }
          if ((!nextPosition || crossed.has(node)) && position.height > 0) fadeCount++;
        }
        for (const [node, position] of next) {
          if ((!positions.has(node) || crossed.has(node)) && position.height > 0) fadeCount++;
        }
      }
      const kept = (node: HTMLElement) => next.has(node) && !crossed.has(node);
      const shouldAnimate =
        animate &&
        positions !== null &&
        !reducedMotion?.matches &&
        Date.now() >= keyboardMotionSuppressedUntil &&
        (!shelfToggled || previousViewport !== null) &&
        (shelfToggled || fadeCount <= MAX_FADED_ROWS_PER_UPDATE);
      const movedDelta = new Map<HTMLElement, number>();
      const nextOrder = [...next.keys()];
      const oldOrder = positions === null ? [] : [...positions.keys()];
      const ridingDelta = (
        order: readonly HTMLElement[],
        index: number,
        retained: (node: HTMLElement) => boolean,
      ) => {
        for (let cursor = index - 1; cursor >= 0; cursor--) {
          const node = order[cursor]!;
          const delta = movedDelta.get(node);
          if (delta !== undefined) return delta;
          if (retained(node)) return remainingOffset(node);
        }
        return undefined;
      };
      if (!shouldAnimate) clearFades();
      else {
        for (const [node, position] of next) {
          const previousTop = crossed.has(node) ? undefined : positions!.get(node)?.contentTop;
          if (previousTop === undefined || previousTop + originDelta === position.contentTop) {
            continue;
          }
          movedDelta.set(
            node,
            originDelta + previousTop + remainingOffset(node) - position.contentTop,
          );
        }
        for (const [node, position] of positions!) {
          if (kept(node)) continue;
          if (shelfToggled && !visible(position, remainingOffset(node), previousViewport)) continue;
          const delta = ridingDelta(oldOrder, oldOrder.indexOf(node), kept);
          fadeOut(
            node,
            { ...position, top: position.top + originDelta },
            delta === undefined ? rowTravel(position.height) : -delta,
          );
        }
        // The clones above read these animations, so they stop only now.
        for (const node of crossed) {
          cancel(node);
          entering.get(node)?.animation.cancel();
          entering.delete(node);
        }
      }
      for (const [node, entry] of entering) {
        if (!next.has(node)) {
          entry.animation.cancel();
          entering.delete(node);
        }
      }
      for (const node of running.keys()) {
        if (!shouldAnimate || !next.has(node)) cancel(node);
      }
      if (shouldAnimate) {
        for (const [index, node] of nextOrder.entries()) {
          const position = next.get(node)!;
          const previousTop = positions!.get(node)?.top;
          if (previousTop === undefined || crossed.has(node)) {
            if (position.height > 0 && (!shelfToggled || visible(position))) {
              const delta = ridingDelta(
                nextOrder,
                index,
                (n) => positions!.has(n) && !crossed.has(n),
              );
              const travel = delta === undefined ? -rowTravel(position.height) : delta;
              const animation = node.animate(
                [
                  { opacity: 0, transform: `translateY(${travel}px)` },
                  { opacity: 1, transform: "translateY(0px)" },
                ],
                motionTiming,
              );
              entering.set(node, { animation, travel });
              animation.addEventListener(
                "finish",
                () => {
                  if (entering.get(node)?.animation === animation) entering.delete(node);
                },
                { once: true },
              );
            }
            continue;
          }
          const delta = movedDelta.get(node);
          // Computed progress includes the effect's easing. Only our own
          // translate is carried forward; dnd-kit's transforms are never read.
          if (delta !== undefined) move(node, delta);
        }
      }
      if (released !== null) {
        if (!reducedMotion?.matches) {
          for (const [node, position] of next) {
            const top = released.contentTops.get(node);
            if (top === undefined) continue;
            if (!shelfToggled) move(node, top - position.contentTop);
            else if (visible({ ...position, top }, 0, previousViewport))
              move(node, top - position.contentTop + originDelta);
          }
        }
        released = null;
      }
      positions = next;
      if (scroller !== null) scrollTop = scroller.scrollTop;
    },
    release(dragged?: Element | null, pickupScrollTop?: number) {
      suspend();
      preparedViewport = readViewport();
      const origin = parent.getBoundingClientRect().top;
      const rows = Array.from(parent.children).filter(
        (node): node is HTMLElement => node instanceof HTMLElement && !exiting.has(node),
      );
      released = {
        contentTops: new Map(
          rows.map((node) => [
            node,
            node.getBoundingClientRect().top - origin + contentInset(node),
          ]),
        ),
        homes: new Map(
          rows.filter((node) => node !== dragged).map((node) => [node, node.offsetTop]),
        ),
        scrollTop: scroller?.scrollTop ?? 0,
        pickupScrollTop,
      };
    },
    suspend,
    dispose() {
      suspend();
      parent.removeEventListener("keydown", suppressKeyboardMotion);
      scroller?.removeEventListener("scroll", trackScroll);
      parent.style.paddingBottom = originalPaddingBottom;
      disposed = true;
    },
  };
}
