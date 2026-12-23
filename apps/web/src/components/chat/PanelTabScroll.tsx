import { ChevronLeftIcon, ChevronRightIcon } from "@supaterm/icons";
import { useEffect, useRef, useState, type RefObject } from "react";
import { T, useGT } from "gt-react";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { observeResize } from "../../lib/observeResize";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const TAB_SCROLL_EDGE_TOLERANCE = 1;

export function PanelTabScroll({
  activeId,
  listRef,
}: {
  activeId: string | null | undefined;
  listRef?: RefObject<HTMLDivElement | null>;
}) {
  const gt = useGT();
  const view = useOwnerWindow();
  const viewportRef = useRef<HTMLDivElement>(null);
  const [tabScrollState, setTabScrollState] = useState({
    hasOverflow: false,
    canScrollLeft: false,
    canScrollRight: false,
  });
  const updateTabScrollState = (viewport: HTMLDivElement, availableWidth: number) => {
    // The arrows take up space in the strip only while the tabs overflow.
    const hasOverflow = viewport.scrollWidth - availableWidth > TAB_SCROLL_EDGE_TOLERANCE;
    const canScrollLeft = hasOverflow && viewport.scrollLeft > TAB_SCROLL_EDGE_TOLERANCE;
    const canScrollRight =
      hasOverflow &&
      viewport.scrollLeft + viewport.clientWidth < viewport.scrollWidth - TAB_SCROLL_EDGE_TOLERANCE;
    setTabScrollState((current) => {
      if (
        current.hasOverflow === hasOverflow &&
        current.canScrollLeft === canScrollLeft &&
        current.canScrollRight === canScrollRight
      ) {
        return current;
      }
      return { hasOverflow, canScrollLeft, canScrollRight };
    });
  };

  const scrollTabs = (direction: -1 | 1) => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const reduceMotion = view.matchMedia("(prefers-reduced-motion: reduce)").matches;
    viewport.scrollBy({
      left: direction * Math.max(120, viewport.clientWidth * 0.75),
      behavior: reduceMotion ? "auto" : "smooth",
    });
  };

  // A newly active tab, or tabs that start overflowing, can sit outside the scrolled strip.
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- scrolls the active tab DOM node into view after it changes or the tab strip starts overflowing
  useEffect(() => {
    if (!activeId || !tabScrollState.hasOverflow) return;
    const activeTab = viewportRef.current?.querySelector<HTMLElement>(
      "[data-active-tab='true'], [aria-selected=true]",
    );
    activeTab?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeId, tabScrollState.hasOverflow]);

  const attach = (controls: HTMLDivElement | null) => {
    if (!controls) return;
    const strip = controls.closest<HTMLElement>("[data-panel-tab-strip], [data-tabset-header]");
    const list = strip?.querySelector<HTMLDivElement>(
      "[data-right-panel-tab-list], [data-tab-list]",
    );
    const viewport = list?.hasAttribute("data-tab-list")
      ? list
      : list?.querySelector<HTMLDivElement>('[data-slot="scroll-area-viewport"]');
    if (!strip || !list || !viewport) return;
    viewportRef.current = viewport;
    if (listRef) listRef.current = list;
    const update = () => {
      if (listRef)
        list.toggleAttribute(
          "data-drag-region-clipped-no-drag",
          viewport.scrollWidth > strip.clientWidth + TAB_SCROLL_EDGE_TOLERANCE,
        );
      updateTabScrollState(
        viewport,
        listRef ? strip.clientWidth : viewport.clientWidth + controls.offsetWidth,
      );
    };
    // Only a vertical mouse wheel is translated. Horizontal input scrolls natively, since
    // consuming it keeps Chromium from starting the gesture scroll that swipe navigation tracks.
    const handleWheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      let delta = event.deltaY;
      if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) delta *= 16;
      if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) delta *= viewport.clientWidth;

      const previousScrollLeft = viewport.scrollLeft;
      viewport.scrollLeft += delta;
      if (viewport.scrollLeft === previousScrollLeft) return;
      event.preventDefault();
      update();
    };

    const stopObserving = observeResize(
      [strip, viewport, ...Array.from(viewport.children)],
      update,
    );
    viewport.addEventListener("scroll", update, { passive: true });
    viewport.addEventListener("wheel", handleWheel, { passive: false });
    update();

    return () => {
      if (listRef) listRef.current = null;
      viewportRef.current = null;
      stopObserving();
      viewport.removeEventListener("scroll", update);
      viewport.removeEventListener("wheel", handleWheel);
    };
  };

  return (
    <div ref={attach} className="flex shrink-0 empty:hidden">
      {" "}
      {tabScrollState.hasOverflow ? (
        <div
          className="flex shrink-0 items-center gap-0.5 [-webkit-app-region:no-drag]"
          role="group"
          aria-label={gt`Scroll panel tabs`}
        >
          <SharedTooltipTrigger
            render={
              <span className="inline-flex">
                <Button
                  aria-label={gt`Scroll tabs left`}
                  disabled={!tabScrollState.canScrollLeft}
                  onClick={() => scrollTabs(-1)}
                  size="icon-xs"
                  variant="ghost"
                >
                  <ChevronLeftIcon />
                </Button>
              </span>
            }
            label={
              <>
                <T>Scroll tabs left</T>
              </>
            }
          />
          <SharedTooltipTrigger
            render={
              <span className="inline-flex">
                <Button
                  aria-label={gt`Scroll tabs right`}
                  disabled={!tabScrollState.canScrollRight}
                  onClick={() => scrollTabs(1)}
                  size="icon-xs"
                  variant="ghost"
                >
                  <ChevronRightIcon />
                </Button>
              </span>
            }
            label={
              <>
                <T>Scroll tabs right</T>
              </>
            }
          />
        </div>
      ) : null}
    </div>
  );
}
