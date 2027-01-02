import { T } from "gt-react";
import { ChevronDownIcon } from "@supaterm/icons";
import { useLayoutEffect, useRef } from "react";

import { usePresence } from "~/hooks/usePresence";
import { runningSizeAnimation } from "~/lib/motion";
import { Button } from "../ui/button";

/** The summary names what waits at the end of the timeline, which is out of view while it shows. */
export function ScrollToEndPill({
  show,
  bottom,
  loweredBy = 0,
  summary,
  composerOverlay,
  onScrollToEnd,
}: {
  show: boolean;
  bottom: number;
  /** Height of what has faded out between the pill and the composer. */
  loweredBy?: number;
  summary: string | null;
  composerOverlay: HTMLElement | null;
  onScrollToEnd: () => void;
}) {
  const presence = usePresence(show ? loweredBy : null);
  const elementRef = useRef<HTMLDivElement | null>(null);
  const followRef = useRef<{ bottom: number; animation: Animation | null }>({
    bottom,
    animation: null,
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- the composer starts its height animation in a microtask after publishing its destination, so the pill holds its old position until it can share that animation's timing
  useLayoutEffect(() => {
    const follow = followRef.current;
    const shift = bottom - follow.bottom;
    follow.bottom = bottom;
    const element = elementRef.current;
    if (!element || shift === 0) return;
    const animatedTop = element.getBoundingClientRect().top;
    follow.animation?.cancel();
    const offset = shift + animatedTop - element.getBoundingClientRect().top;
    const keyframes = [{ transform: `translateY(${String(offset)}px)` }, { transform: "none" }];
    const hold = element.animate(keyframes, { duration: 1 });
    hold.pause();
    follow.animation = hold;
    queueMicrotask(() => {
      if (follow.animation !== hold) return;
      hold.cancel();
      follow.animation = null;
      const surface = composerOverlay?.querySelector('[data-chat-composer-main-surface="true"]');
      const composerAnimation = surface ? runningSizeAnimation(surface) : undefined;
      const timing = composerAnimation?.effect?.getTiming();
      if (!composerAnimation || !timing) return;
      const animation = element.animate(keyframes, { ...timing, fill: "none" });
      if (composerAnimation.startTime !== null) animation.startTime = composerAnimation.startTime;
      follow.animation = animation;
    });
  }, [bottom, composerOverlay]);
  if (presence.value === null) return null;
  return (
    <div
      {...presence.props}
      ref={(node) => {
        presence.props.ref(node);
        elementRef.current = node;
      }}
      inert={presence.exiting}
      className="chat-scroll-to-bottom pointer-events-none select-none absolute z-30 flex justify-center py-1.5 transition-[translate,scale,opacity] duration-200 ease-drawer data-enter:starting:translate-y-1 data-enter:starting:scale-95 data-enter:starting:opacity-0 data-ending-style:translate-y-1 data-ending-style:scale-95 data-ending-style:opacity-0 data-ending-style:duration-150 data-ending-style:ease-in motion-reduce:transition-none"
      style={{
        bottom,
        ...(presence.value > 0 ? { translate: `0 ${presence.value}px` } : {}),
      }}
    >
      {/* The outline fill is translucent in dark. */}
      <span className="pointer-events-auto flex rounded-full bg-background">
        <Button
          data-scroll-to-end="true"
          onPointerDown={(event) => event.preventDefault()}
          onClick={onScrollToEnd}
          size="sm-pill"
          variant="outline"
        >
          <ChevronDownIcon className="size-3.5" />
          <T>Scroll to end</T>
          {summary === null ? null : (
            <span className="text-muted-foreground">
              <span aria-hidden>· </span>
              {summary}
            </span>
          )}
        </Button>
      </span>
    </div>
  );
}
