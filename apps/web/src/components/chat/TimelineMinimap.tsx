import { RegistryContext } from "@effect/atom-react";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ThreadPinnedMessage } from "@supaterm/contracts/orchestrationV2";
import type { TimestampFormat } from "@supaterm/contracts/settings";
import { providersIgnoringCheckedAtAtom } from "~/state/server";
import { createPortal } from "react-dom";
import {
  resolveTimelineMinimapHasPersistentGutter,
  resolveTimelineMinimapMarkCount,
  resolveTimelineMinimapMarkIndex,
  resolveTimelineMinimapTopPercent,
  resolveTimelineMinimapIndexFromPointer,
  TIMELINE_MINIMAP_MIN_ITEMS,
  resolveTimelineMinimapHeightStyle,
} from "./MessagesTimeline.logic";
import { PinnedMessageSummary } from "./PinnedMessages";
import { type TimelineMinimapItem, resolveTimelineMinimapPreview } from "./timelineMinimapItems";
import {
  type ComponentProps,
  type MouseEvent,
  type ReactNode,
  type SyntheticEvent,
  use,
  useRef,
  useState,
} from "react";
import { createStore, useStore, type StoreApi } from "zustand";
import { ChevronDownIcon, ChevronUpIcon, PinIcon } from "@supaterm/icons";
import { Button } from "../ui/button";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import { cn } from "~/lib/utils";
import { PRESENCE_POPUP_CLASS } from "~/components/ui/popup-styles";
import { usePresence } from "~/hooks/usePresence";
import { T, useGT } from "gt-react";
import { observeResize } from "~/lib/observeResize";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "~/workspaceTitlebar";
import { useStableCallback } from "~/hooks/useStableCallback";

// A release outside the window can skip `mouseup`, so the next button-free
// `mousemove` also counts.
function onMouseButtonsReleased(target: HTMLElement, onRelease: () => void): () => void {
  const view = target.ownerDocument.defaultView ?? window;
  const check = (event: globalThis.MouseEvent) => {
    if (event.buttons !== 0) return;
    stop();
    onRelease();
  };
  const stop = () => {
    view.removeEventListener("mouseup", check);
    view.removeEventListener("mousemove", check);
  };
  view.addEventListener("mouseup", check);
  view.addEventListener("mousemove", check);
  return stop;
}

const MAX_PREVIEWED_PINS = 3;

const TURN_STRIP = {
  idle: "bg-muted-foreground/35 after:bg-foreground/90",
  active: "bg-muted-foreground/75 after:bg-foreground/90",
};
const PINNED_STRIP = { idle: "bg-info/60 after:bg-info", active: "bg-info after:bg-info" };

type MinimapControl = "rail" | "previous" | "next";

interface TimelineMinimapPosition {
  readonly currentIndex: number | null;
  readonly atEnd: boolean;
}

/** Where the timeline is scrolled; only the minimap re-renders when it moves. */
export const createTimelineMinimapPosition = () =>
  createStore<TimelineMinimapPosition>(() => ({ currentIndex: null, atEnd: false }));

export function TimelineMinimap({
  environmentId,
  gutter,
  position,
  scrollNode,
  items,
  stripMap,
  timestampFormat,
  footer = null,
  onMarksRegroup,
  onSelect,
  onSelectPin,
}: {
  environmentId: EnvironmentId;
  gutter: number;
  position: StoreApi<TimelineMinimapPosition>;
  scrollNode: HTMLElement;
  items: ReadonlyArray<TimelineMinimapItem>;
  stripMap: Map<string, HTMLSpanElement>;
  timestampFormat: TimestampFormat;
  /** Sits below the marks. */
  footer?: ReactNode;
  /** A rail resize moved items to other strips, so their in-view state is stale. */
  onMarksRegroup: () => void;
  onSelect: (item: TimelineMinimapItem) => void;
  onSelectPin?: ((pin: ThreadPinnedMessage) => void) | undefined;
}) {
  const gt = useGT();
  const registry = use(RegistryContext);
  const currentIndex = useStore(position, (state) => state.currentIndex);
  const atEnd = useStore(position, (state) => state.atEnd);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const [railHeight, setRailHeight] = useState(0);
  // A rail too short for every item groups neighbours onto one strip; the pointer and
  // keyboard still resolve single items.
  const markCount = resolveTimelineMinimapMarkCount(items.length, railHeight);
  const handleRailResize = useStableCallback((height: number) => {
    setRailHeight(height);
    if (resolveTimelineMinimapMarkCount(items.length, height) !== markCount) onMarksRegroup();
  });
  const railRef = (node: HTMLDivElement | null) => {
    if (!node) return;
    setRailHeight(node.getBoundingClientRect().height);
    return observeResize(node, ([entry]) => {
      if (entry) handleRailResize(entry.contentRect.height);
    });
  };

  const pressedOnStripRef = useRef(false);
  const [passThrough, setPassThrough] = useState(false);
  // The painted layer is not a descendant of the hit targets, so CSS :hover and :focus can't reach it.
  const [hoveredControl, setHoveredControl] = useState<MinimapControl | null>(null);
  const [focus, setFocus] = useState<{ control: MinimapControl; visible: boolean } | null>(null);
  const trackControl = (control: MinimapControl) => {
    const updateFocus = (event: SyntheticEvent<HTMLElement>) =>
      setFocus({
        control,
        visible: event.currentTarget.matches(":focus-visible, :has(:focus-visible)"),
      });
    return {
      onMouseEnter: () => setHoveredControl(control),
      onMouseLeave: () => setHoveredControl(null),
      onFocus: updateFocus,
      // A key press makes a mouse-focused control :focus-visible without another focus event.
      onKeyDown: updateFocus,
      onBlur: () => setFocus(null),
    };
  };

  const resolvedActiveIndex =
    activeIndex !== null && activeIndex < items.length ? activeIndex : null;
  const hasPersistentGutter = resolveTimelineMinimapHasPersistentGutter(gutter);
  const hasNavigationRoom = gutter >= 46;
  const navigationInteractive = hasNavigationRoom && !passThrough;
  const preview = usePresence(resolvedActiveIndex);
  const previewItem = resolveTimelineMinimapPreview(
    preview.value === null ? null : (items[preview.value] ?? null),
    () => {
      const providers = registry.get(providersIgnoringCheckedAtAtom(environmentId));
      return (instanceId, model) =>
        providers.some(
          (provider) =>
            provider.instanceId === instanceId &&
            provider.models.some((entry) => entry.slug === model),
        );
    },
  );
  const activeItem = preview.exiting ? null : previewItem;
  const resolvedCurrentIndex =
    currentIndex !== null && currentIndex >= 0 && currentIndex < items.length ? currentIndex : null;
  const previousItem =
    resolvedCurrentIndex === null ? null : (items[resolvedCurrentIndex - 1] ?? null);
  const nextItem =
    resolvedCurrentIndex === null || atEnd ? null : (items[resolvedCurrentIndex + 1] ?? null);
  // A focused button that becomes disabled loses focus without a blur event.
  if (
    (focus?.control === "previous" && previousItem === null) ||
    (focus?.control === "next" && nextItem === null)
  ) {
    setFocus(null);
  }

  const marks: TimelineMinimapItem[][] = Array.from({ length: markCount }, () => []);
  for (const [index, item] of items.entries()) {
    marks[resolveTimelineMinimapMarkIndex(index, items.length, markCount)]?.push(item);
  }
  const activeMarkIndex =
    resolvedActiveIndex === null
      ? null
      : resolveTimelineMinimapMarkIndex(resolvedActiveIndex, items.length, markCount);

  const resolveActiveIndexFromPointer = (event: MouseEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const index = resolveTimelineMinimapIndexFromPointer({
      itemCount: items.length,
      railTop: rect.top,
      railHeight: rect.height,
      pointerY: event.clientY,
    });
    if (index === null || items[index]?.pins.length) return index;
    // Turns sharing a strip with a pinned one give way to it, so a blue strip always finds its pin.
    const mark = marks[resolveTimelineMinimapMarkIndex(index, items.length, markCount)];
    const pinned = mark?.find((item) => item.pins.length > 0);
    return pinned ? items.indexOf(pinned) : index;
  };

  const updateActiveIndexFromPointer = (event: MouseEvent<HTMLElement>) => {
    const nextIndex = resolveActiveIndexFromPointer(event);
    setActiveIndex(nextIndex);
  };

  const moveActiveIndex = (delta: number) => {
    setActiveIndex((current) => {
      const base = current ?? resolvedCurrentIndex ?? 0;
      return Math.max(0, Math.min(items.length - 1, base + delta));
    });
  };

  if (items.length < TIMELINE_MINIMAP_MIN_ITEMS) {
    return null;
  }

  const activePin = activeItem?.pins[0];
  const railControl = trackControl("rail");
  const hitArea = (
    <div
      className={cn(
        "pointer-events-none absolute bottom-0 h-[calc(100cqh+var(--chat-header-height,0px))]",
        // Align to the viewport edge even when the scroller's lane insets differ.
        "left-[calc(50%-50cqw+(var(--chat-lane-inset-end,0px)-var(--chat-lane-inset-start,0px))/2)]",
        !hasPersistentGutter && "hidden [@media(pointer:fine)]:block",
      )}
      data-testid="timeline-minimap"
      style={{ width: gutter }}
      data-persistent-gutter={hasPersistentGutter ? "true" : "false"}
    >
      <TimelineMinimapRailLane hasNavigationRoom={hasNavigationRoom}>
        <div
          className={cn(
            "relative w-full",
            hasNavigationRoom ? "max-w-10" : "max-w-2",
            gutter > 0 && !passThrough ? "pointer-events-auto" : "pointer-events-none",
          )}
          ref={railRef}
          onMouseDown={(event) => {
            if (pressedOnStripRef.current) return;
            pressedOnStripRef.current = true;
            onMouseButtonsReleased(event.currentTarget, () => {
              pressedOnStripRef.current = false;
            });
          }}
          onMouseMove={(event) => {
            if (event.buttons === 0 || pressedOnStripRef.current || passThrough) return;
            setPassThrough(true);
            onMouseButtonsReleased(event.currentTarget, () => setPassThrough(false));
          }}
          style={{ height: resolveTimelineMinimapHeightStyle(items.length) }}
        >
          <TimelineMinimapNavigationButton
            direction="previous"
            disabled={previousItem === null}
            controlProps={trackControl("previous")}
            interactive={navigationInteractive}
            onClick={() => {
              if (previousItem) onSelect(previousItem);
            }}
          />
          <button
            aria-label={
              activePin
                ? gt`Jump to pinned message: ${{ preview: activePin.preview || gt`Message with attachments` }}`
                : gt`Jump to message: ${{ text: activeItem?.userText ?? gt`User message` }}`
            }
            className="absolute inset-y-0 left-0 w-full cursor-pointer bg-transparent before:absolute before:inset-x-0 before:-inset-y-1 before:content-[''] focus-visible:outline-none"
            onBlur={() => {
              railControl.onBlur();
              setActiveIndex(null);
            }}
            onClick={(event) => {
              const withoutPointer = event.detail === 0;
              const nextIndex = withoutPointer
                ? (resolvedActiveIndex ?? resolvedCurrentIndex ?? 0)
                : resolveActiveIndexFromPointer(event);
              const selectedItem = nextIndex === null ? null : (items[nextIndex] ?? null);
              const pin = selectedItem?.pins[0];
              if (pin && onSelectPin) onSelectPin(pin);
              else if (selectedItem) onSelect(selectedItem);
              if (!withoutPointer) event.currentTarget.blur();
            }}
            onFocus={(event) => {
              railControl.onFocus(event);
              setActiveIndex((current) => current ?? resolvedCurrentIndex ?? 0);
            }}
            // Capture so Escape dismisses the preview before embedded side-chat bubble listeners.
            onKeyDownCapture={(event) => {
              if (event.key !== "Escape" || activeItem === null || event.defaultPrevented) return;
              if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
              event.preventDefault();
              event.stopPropagation();
              setActiveIndex(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                moveActiveIndex(1);
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                moveActiveIndex(-1);
              } else if (event.key === "Home") {
                event.preventDefault();
                setActiveIndex(0);
              } else if (event.key === "End") {
                event.preventDefault();
                setActiveIndex(items.length - 1);
              }
            }}
            onMouseEnter={railControl.onMouseEnter}
            onMouseLeave={() => {
              railControl.onMouseLeave();
              setActiveIndex(null);
            }}
            onMouseMove={(event) => {
              if (event.buttons !== 0 && !pressedOnStripRef.current) return;
              updateActiveIndexFromPointer(event);
            }}
            onMouseDown={(event) => event.preventDefault()}
            type="button"
          />
          <TimelineMinimapNavigationButton
            direction="next"
            disabled={nextItem === null}
            controlProps={trackControl("next")}
            interactive={navigationInteractive}
            onClick={() => {
              if (nextItem) onSelect(nextItem);
            }}
          />
        </div>
      </TimelineMinimapRailLane>
    </div>
  );
  return (
    <>
      {createPortal(
        <div
          data-timeline-minimap-portal
          className="pointer-events-none visible sticky bottom-0 z-40 h-0"
        >
          {hitArea}
        </div>,
        scrollNode,
      )}
      {/* Everything visible is painted outside the scroller, or macOS scroll bounce drags it with the messages. */}
      <div
        className={cn(
          "pointer-events-none absolute bottom-0 left-0 top-[calc(-1*var(--chat-header-height,0px))] z-40",
          !hasPersistentGutter &&
            "hidden transition-opacity duration-150 [@media(pointer:fine)]:block",
          !hasPersistentGutter && hoveredControl === null && focus === null && "opacity-0",
        )}
        style={{ width: gutter }}
      >
        <TimelineMinimapRailLane hasNavigationRoom={hasNavigationRoom}>
          <div
            className={cn("relative w-full", hasNavigationRoom ? "max-w-10" : "max-w-2")}
            style={{ height: resolveTimelineMinimapHeightStyle(items.length) }}
          >
            {focus?.control === "rail" && focus.visible ? (
              <span className="absolute inset-0 ring-2 ring-inset ring-ring/70" />
            ) : null}
            {(["previous", "next"] as const).map((direction) => (
              <TimelineMinimapNavigationIcon
                key={direction}
                direction={direction}
                disabled={(direction === "previous" ? previousItem : nextItem) === null}
                hovered={hoveredControl === direction}
                focused={focus?.control === direction}
                focusVisible={focus?.control === direction && focus.visible}
              />
            ))}
            {marks.map((markItems, index) => {
              const top = `${resolveTimelineMinimapTopPercent(index, markCount)}%`;
              const activeDistance =
                activeMarkIndex === null ? null : Math.abs(index - activeMarkIndex);
              const pinned = markItems.some((item) => item.pins.length > 0);
              const strip = pinned ? PINNED_STRIP : TURN_STRIP;
              return (
                // Compositor-friendly on purpose: in-view state and the hover
                // fisheye animate constantly (every scroll tick and streaming
                // update flips a band of strips), so the strip animates only
                // transform and opacity.
                <span
                  aria-hidden="true"
                  className={cn(
                    "pointer-events-none absolute left-0 h-0.5 w-6 origin-left -translate-y-1/2 rounded-full transition-transform duration-150 after:absolute after:inset-0 after:rounded-full after:opacity-0 after:transition-opacity after:duration-150 data-[in-view=true]:after:opacity-100",
                    activeDistance === 0 ? strip.active : strip.idle,
                    activeDistance === 0
                      ? "scale-x-100"
                      : activeDistance === 1 || pinned
                        ? "scale-x-[0.667]"
                        : activeDistance === 2
                          ? "scale-x-[0.417]"
                          : "scale-x-[0.333]",
                  )}
                  data-in-view="false"
                  data-minimap-strip
                  key={markItems[0]?.id ?? index}
                  ref={(node) => {
                    if (!node) return;
                    for (const item of markItems) stripMap.set(item.id, node);
                    return () => {
                      for (const item of markItems) {
                        if (stripMap.get(item.id) === node) stripMap.delete(item.id);
                      }
                    };
                  }}
                  style={{ top }}
                />
              );
            })}
            {footer ? (
              <div className="pointer-events-auto absolute -left-2 right-0 top-[calc(100%+2rem)] @container/minimap-footer">
                {footer}
              </div>
            ) : null}
          </div>
        </TimelineMinimapRailLane>
      </div>
      {preview.value !== null && previewItem ? (
        <div className="pointer-events-none absolute left-0 inset-y-0 z-40 select-none">
          <div
            className="absolute top-1/2 -translate-y-1/2"
            style={{ height: resolveTimelineMinimapHeightStyle(items.length), left: gutter }}
          >
            <span
              className="pointer-events-none absolute left-8 w-80 -translate-y-1/2"
              style={{
                top: `${resolveTimelineMinimapTopPercent(preview.value, items.length)}%`,
              }}
            >
              <span
                {...preview.props}
                className={cn(PRESENCE_POPUP_CLASS, "block origin-left rounded-xl p-3 text-left")}
              >
                {previewItem.pins.length > 0 ? (
                  <span className="flex flex-col gap-2.5">
                    {previewItem.pins.slice(0, MAX_PREVIEWED_PINS).map((pin) => (
                      <span key={pin.itemId} className="flex gap-2">
                        <PinIcon
                          aria-hidden
                          weight="fill"
                          className="mt-1 size-3 shrink-0 text-info"
                        />
                        <PinnedMessageSummary pin={pin} timestampFormat={timestampFormat} />
                      </span>
                    ))}
                    {previewItem.pins.length > MAX_PREVIEWED_PINS ? (
                      <span dir="ltr" className="ps-5 text-muted-foreground text-xs tabular-nums">
                        +{previewItem.pins.length - MAX_PREVIEWED_PINS}
                      </span>
                    ) : null}
                  </span>
                ) : (
                  <>
                    <span
                      dir="auto"
                      className="block max-w-full truncate text-sm font-medium leading-5"
                    >
                      {previewItem.userText ?? <T>User message</T>}
                    </span>
                    {previewItem.assistantText ? (
                      <span
                        dir="auto"
                        className="mt-1 line-clamp-3 max-h-[3.75rem] text-muted-foreground text-sm leading-5"
                      >
                        {previewItem.assistantText}
                      </span>
                    ) : null}
                  </>
                )}
              </span>
            </span>
          </div>
        </div>
      ) : null}
    </>
  );
}

/** Places the rail in the gutter; the hit targets and the painted layer must share it. */
function TimelineMinimapRailLane({
  hasNavigationRoom,
  children,
}: {
  hasNavigationRoom: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "grid h-full w-full items-center select-none",
        // Keep the arrows clear of the collapsed sidebar handle, which ends at x=24px.
        hasNavigationRoom && "grid-cols-[minmax(0,max-content)_minmax(1rem,1fr)]",
      )}
    >
      {hasNavigationRoom ? (
        <span
          className={cn(
            "pl-(--workspace-gutter-start) [[data-panel-animations=true]_&]:motion-safe:transition-[padding-left] [[data-panel-animations=true]_&]:motion-safe:duration-(--panel-animation-duration) [[data-panel-animations=true]_&]:motion-safe:ease-out",
            COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
          )}
        />
      ) : null}
      {children}
    </div>
  );
}

const NAVIGATION_PLACEMENT = {
  previous: "absolute left-1 z-10 inline-flex -translate-x-1/2 bottom-[calc(100%+6px)]",
  next: "absolute left-1 z-10 inline-flex -translate-x-1/2 top-[calc(100%+6px)]",
};

/** The invisible hit target; `TimelineMinimapNavigationIcon` paints it. */
function TimelineMinimapNavigationButton({
  direction,
  disabled,
  interactive,
  controlProps,
  onClick,
}: {
  direction: "previous" | "next";
  disabled: boolean;
  interactive: boolean;
  controlProps: ComponentProps<"span">;
  onClick: () => void;
}) {
  const gt = useGT();
  const previous = direction === "previous";
  const label = previous ? gt`Previous turn` : gt`Next turn`;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            {...controlProps}
            className={cn(
              NAVIGATION_PLACEMENT[direction],
              "opacity-0",
              interactive ? "pointer-events-auto" : "pointer-events-none",
            )}
          />
        }
      >
        <Button
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
          size="icon-micro"
          type="button"
          variant="ghost-muted"
        />
      </TooltipTrigger>
      <TooltipPopup side={previous ? "top" : "bottom"}>{label}</TooltipPopup>
    </Tooltip>
  );
}

function TimelineMinimapNavigationIcon({
  direction,
  disabled,
  hovered,
  focused,
  focusVisible,
}: {
  direction: "previous" | "next";
  disabled: boolean;
  hovered: boolean;
  focused: boolean;
  focusVisible: boolean;
}) {
  const Icon = direction === "previous" ? ChevronUpIcon : ChevronDownIcon;
  return (
    <span
      aria-hidden="true"
      className={cn(
        NAVIGATION_PLACEMENT[direction],
        "rounded-sm transition-opacity duration-150",
        focusVisible && "ring-2 ring-inset ring-ring",
        hovered || focused ? "opacity-100" : "opacity-0",
      )}
      data-minimap-navigation-icon={direction}
    >
      <Button
        aria-disabled={disabled}
        data-pressed={hovered && !disabled ? "" : undefined}
        render={<span />}
        size="icon-micro"
        variant="ghost-muted"
      >
        <Icon className="size-4 text-foreground/90" />
      </Button>
    </span>
  );
}
