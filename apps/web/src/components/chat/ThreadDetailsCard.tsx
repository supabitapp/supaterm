import { requestWorkspaceFocus, workspaceAreaProps } from "../../lib/workspaceFocus";
import {
  useLayoutEffect,
  useState,
  type CSSProperties,
  type MouseEventHandler,
  type ReactNode,
  type RefObject,
} from "react";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { ScrollArea } from "../ui/scroll-area";
import { TooltipProvider } from "../ui/tooltip";
import { cn } from "../../lib/utils";
import { usePresence } from "../../hooks/usePresence";
import { animationsSettled } from "../../lib/motion";
import { Popover, PopoverPopup, PopoverCreateHandle } from "../ui/popover";
import { selectThreadPanelPopoverOpen, useRightPanelStore } from "../../rightPanelStore";
import { setThreadDetailsOpen, useThreadDetailsOpen } from "../../threadDetailsOpen";
import { useChatCanvas } from "./ChatCanvasContext";
import {
  THREAD_DETAILS_CARD_GAP,
  resolveThreadDetailsCardDensity,
} from "./threadDetailsCardLayout";
import { observeResize } from "../../lib/observeResize";
import { useGT } from "gt-react";
import { useOwnerWindow } from "../../lib/ownerWindow";

// Environment and workspace stay visible at compact density so they remain reachable by scrolling
// without pushing previously compact cards into essential density.
function compactRetainedWorkspaceHeight(element: HTMLElement) {
  const ignoredUnits = new Set<HTMLElement>();
  let total = 0;
  for (const block of element.querySelectorAll<HTMLElement>(
    "[data-thread-details-block-id='environment'], [data-thread-details-block-id='workspace']",
  )) {
    const unit = block.closest<HTMLElement>("[data-thread-details-unit]");
    if (unit && ignoredUnits.has(unit)) continue;
    const hasOtherVisibleBlock =
      unit !== null &&
      Array.from(unit.querySelectorAll<HTMLElement>("[data-thread-details-block-id]")).some(
        (candidate) =>
          candidate.dataset.threadDetailsBlockId !== "environment" &&
          candidate.dataset.threadDetailsBlockId !== "workspace" &&
          candidate.offsetHeight > 0,
      );
    if (unit && !hasOtherVisibleBlock) {
      ignoredUnits.add(unit);
      total += unit.offsetHeight;
    } else {
      total += block.offsetHeight;
    }
  }
  return total;
}

export function ThreadDetailsCard({
  threadRef,
  anchor,
  handle,
  contentKey,
  onContextMenu,
  children,
}: {
  threadRef: ScopedThreadRef;
  anchor: RefObject<Element | null>;
  handle: ReturnType<typeof PopoverCreateHandle>;
  /** Changes when the set of rendered items changes, so cached heights are measured again. */
  contentKey: string;
  onContextMenu?: MouseEventHandler<HTMLDivElement>;
  children: (density: "full" | "compact" | "essential") => ReactNode;
}) {
  const gt = useGT();
  const ownerDocument = useOwnerWindow().document;
  const canvas = useChatCanvas();
  const preferredPlacement = canvas?.preferredDetailsCard ?? null;
  const placement = canvas?.detailsCardPlacement ?? null;
  const mode = placement ? "inline" : "popover";
  const detailsArea = workspaceAreaProps("details", 3, gt`Thread details`);
  const detailsFocusKey = `details:${threadRef.environmentId}:${threadRef.threadId}`;
  const popoverSideOffset = canvas?.detailsPopoverSideOffset ?? 0;
  const inlineOpen = useThreadDetailsOpen();
  const popoverOpen = useRightPanelStore((state) =>
    selectThreadPanelPopoverOpen(state.threadPanelPopoverOpenByThreadKey, threadRef),
  );
  const threadKey = `${threadRef.environmentId}:${threadRef.threadId}`;
  const measurementKey = `${threadKey}:${preferredPlacement?.width ?? "popup"}:${contentKey}`;
  const [measurements, setMeasurements] = useState({
    key: measurementKey,
    heights: { full: 0, compact: 0 },
  });
  const contentHeights =
    measurements.key === measurementKey ? measurements.heights : { full: 0, compact: 0 };
  const height = placement?.height ?? Math.max(0, (canvas?.container.height ?? 0) - 52);
  const density = resolveThreadDetailsCardDensity(height, contentHeights);
  const measureDetailsCard = canvas?.measureDetailsCard;
  const cardWidth = preferredPlacement?.width;
  // The mode derives from canvas measurements, the preview frame and the
  // inline flag, which live in three stores, so no single write site sees the
  // card leave popover mode. A flag left set would reopen the popover unasked
  // when the card returns to popover mode, so an open popover moves to inline; a card
  // opened as a popover before it measured can turn out to fit beside a preview.
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- moves the open flag in the right panel store from popover to inline when the derived mode turns inline
  useLayoutEffect(() => {
    if (mode !== "inline" || !popoverOpen) return;
    useRightPanelStore.getState().setThreadPanelPopoverOpen(threadRef, false);
    setThreadDetailsOpen(true);
  }, [mode, popoverOpen, threadRef]);
  const [contentElement, setContentElement] = useState<HTMLDivElement | null>(null);
  const { environmentId, threadId } = threadRef;
  // Re-measures when the density or measurement key changes, so each density's
  // height is measured once it renders.
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- measures the card's DOM height via ResizeObserver and reports it to the canvas
  useLayoutEffect(() => {
    const element = contentElement;
    if (!element || density === "essential") return;
    // A disclosure resizes the content every frame while it animates, so a resize measures
    // once its transitions settle instead of re-rendering the panel per frame.
    const measure = () => {
      const frame = element.closest<HTMLElement>("[data-thread-details-card]");
      const next = element.offsetHeight + (frame ? frame.offsetHeight - frame.clientHeight : 0);
      // PR and issue lists, servers, repositories, tasks, lineage and automations scroll as they grow.
      // Counting them toward density would hide the section and workspace controls when the user asks to see more.
      const lists = element.querySelectorAll<HTMLElement>(
        "[data-thread-relationships-panel], [data-thread-details-pr-list], [data-thread-details-issue-list], [data-thread-automations-panel], [data-thread-details-server-overflow], [data-thread-details-repository-overflow], [data-thread-details-task-list], [data-thread-details-artifact-list]",
      );
      const fittingHeight = Math.max(
        0,
        next -
          Array.from(lists).reduce((sum, list) => sum + list.offsetHeight, 0) -
          (density === "compact" ? compactRetainedWorkspaceHeight(element) : 0),
      );
      setMeasurements((current) => {
        const heights = current.key === measurementKey ? current.heights : { full: 0, compact: 0 };
        return current.key === measurementKey && heights[density] === fittingHeight
          ? current
          : { key: measurementKey, heights: { ...heights, [density]: fittingHeight } };
      });
      // Only the laid-out DOM knows the full card height, and the canvas keeps preview
      // frames clear of it, so it is reported from this measure effect.
      if (density === "full" && cardWidth !== undefined) {
        measureDetailsCard?.({
          threadRef: { environmentId, threadId },
          width: cardWidth,
          fullContentHeight: next,
        });
      }
    };
    let settling = false;
    let disposed = false;
    if (!element.querySelector("[data-ending-style]")) measure();
    const stopObserving = observeResize(element, () => {
      if (settling) return;
      settling = true;
      void animationsSettled(element, { subtree: true }).then(() => {
        settling = false;
        if (!disposed) measure();
      });
    });
    return () => {
      disposed = true;
      stopObserving();
    };
  }, [
    contentElement,
    density,
    measurementKey,
    cardWidth,
    measureDetailsCard,
    environmentId,
    threadId,
  ]);
  const renderCard = (motionProps?: PresenceProps) => (
    <div
      {...motionProps}
      className={cn(
        "dropdown-glass isolate contain-paint grid max-h-full grid-rows-[minmax(0,1fr)] overflow-hidden rounded-2xl",
        mode === "popover" &&
          "max-h-[min(calc(100dvh-6.5rem),calc(var(--available-height,100dvh)-1rem))]",
        motionProps &&
          "transition-[opacity,translate] duration-200 ease-drawer data-enter:starting:translate-x-2 data-enter:starting:opacity-0 data-ending-style:translate-x-2 data-ending-style:opacity-0 data-ending-style:duration-150 data-ending-style:ease-in motion-reduce:transition-none",
      )}
      style={placement ? { maxHeight: height } : undefined}
      onContextMenu={onContextMenu}
      data-thread-details-card
    >
      <TooltipProvider>
        <ScrollArea scrollFade className="min-h-0">
          <div ref={setContentElement}>{children(density)}</div>
        </ScrollArea>
      </TooltipProvider>
    </div>
  );
  return (
    <Popover
      handle={handle}
      open={mode === "popover" && popoverOpen}
      onOpenChange={(open, details) => {
        // Escape during a block drag cancels the drag, which listens on the document.
        if (
          !open &&
          details.reason === "escape-key" &&
          details.event.target instanceof Element &&
          details.event.target.closest("[aria-roledescription='sortable'][aria-pressed='true']")
        ) {
          details.cancel();
          details.allowPropagation();
          return;
        }
        const target =
          details.reason === "focus-out"
            ? (details.event as FocusEvent).relatedTarget
            : details.reason === "outside-press"
              ? details.event.target
              : null;
        if (!open && target instanceof Element && target.closest("[data-thread-find-bar]")) {
          details.cancel();
          return;
        }
        useRightPanelStore.getState().setThreadPanelPopoverOpen(threadRef, open);
      }}
    >
      {placement ? (
        <InlineThreadDetails
          key={threadKey}
          areaProps={{ ...detailsArea, "data-workspace-focus-key": detailsFocusKey }}
          open={inlineOpen}
          density={density}
          style={{
            right: placement.right,
            top: placement.y,
            width: placement.width,
            maxHeight: height,
          }}
        >
          {(motionProps) => (
            <>
              {renderCard(motionProps)}
              <div
                aria-hidden
                className="pointer-events-none absolute inset-x-0 top-full [anchor-name:--notification-space]"
                style={{ height: `max(0px, calc(${height}px - 100%))` }}
              />
            </>
          )}
        </InlineThreadDetails>
      ) : null}
      {/* Rendered in both modes: base-ui keeps a popup that unmounts mid-open
          mounted, because its exit animation never finishes. Staying in the tree
          lets it close cleanly when the card switches inline. */}
      <PopoverPopup
        {...(mode === "popover" ? detailsArea : {})}
        role="dialog"
        data-workspace-focus-key={detailsFocusKey}
        initialFocus={() => {
          requestWorkspaceFocus({ area: "details" }, ownerDocument);
          return false;
        }}
        anchor={anchor}
        align="end"
        // Lines the card up with the inline card: the panel pads its card by 8px.
        alignOffset={THREAD_DETAILS_CARD_GAP - 8}
        collisionAvoidance={{ side: "shift", align: "shift", fallbackAxisSide: "none" }}
        side="bottom"
        sideOffset={popoverSideOffset}
        variant="panel"
        padding="none"
      >
        {mode === "popover" ? (
          <div data-density={density} data-thread-details-panel="popover">
            {renderCard()}
          </div>
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}

type PresenceProps = ReturnType<typeof usePresence>["props"];

/** Keyed by thread, so switching threads shows or removes the card without an entrance. */
function InlineThreadDetails({
  areaProps,
  open,
  density,
  style,
  children,
}: {
  areaProps: ReturnType<typeof workspaceAreaProps> & { "data-workspace-focus-key": string };
  open: boolean;
  density: "full" | "compact" | "essential";
  style: CSSProperties;
  children: (motionProps: PresenceProps) => ReactNode;
}) {
  const presence = usePresence(open ? true : null);
  if (!presence.value) return null;
  return (
    <aside
      {...areaProps}
      inert={presence.exiting}
      className="absolute z-20"
      style={style}
      data-density={density}
      data-thread-details-panel="inline"
    >
      {children(presence.props)}
    </aside>
  );
}
