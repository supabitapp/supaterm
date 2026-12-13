import type { LegendListRef, MaintainScrollAtEndOptions } from "@legendapp/list/react";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { resolveTimelineIsAtEnd, type MessagesTimelineRow } from "./MessagesTimeline.logic";

const TIMELINE_MAINTAIN_SCROLL_AT_END = {
  animated: false,
  on: {
    dataChange: true,
    footerLayout: false,
    itemLayout: true,
    layout: true,
  },
} as const satisfies MaintainScrollAtEndOptions;

const TIMELINE_MAINTAIN_SCROLL_AT_END_SMOOTH = {
  ...TIMELINE_MAINTAIN_SCROLL_AT_END,
  animated: true,
} as const satisfies MaintainScrollAtEndOptions;

export function useTimelineResizePin({
  listRef,
  rows,
  contentInsetEndAdjustment,
  enabled,
  smooth,
}: {
  listRef: React.RefObject<LegendListRef | null>;
  rows: ReadonlyArray<MessagesTimelineRow>;
  contentInsetEndAdjustment: number;
  enabled: boolean;
  smooth: boolean;
}) {
  const [insetShrink, setInsetShrink] = useState({
    inset: contentInsetEndAdjustment,
    rows: null as ReadonlyArray<MessagesTimelineRow> | null,
  });
  if (
    insetShrink.inset !== contentInsetEndAdjustment ||
    (insetShrink.rows !== null && insetShrink.rows !== rows)
  ) {
    setInsetShrink({
      inset: contentInsetEndAdjustment,
      rows:
        contentInsetEndAdjustment < insetShrink.inset || insetShrink.rows === rows ? rows : null,
    });
  }
  const insetSettling = insetShrink.rows === rows;
  const maintainScrollAtEnd = !enabled
    ? false
    : smooth && !insetSettling
      ? TIMELINE_MAINTAIN_SCROLL_AT_END_SMOOTH
      : TIMELINE_MAINTAIN_SCROLL_AT_END;
  const ownerWindow = useOwnerWindow();
  const listViewportSizeRef = useRef<{ readonly width: number; readonly height: number } | null>(
    null,
  );
  const laneWidthRef = useRef<number | null>(null);
  const resizeFrameRef = useRef<number | null>(null);
  const pendingResizePinRef = useRef(false);
  const markLayoutResized = () => {
    if (resizeFrameRef.current !== null) {
      ownerWindow.cancelAnimationFrame(resizeFrameRef.current);
    }
    resizeFrameRef.current = ownerWindow.requestAnimationFrame(() => {
      resizeFrameRef.current = null;
    });
  };
  const pinEndOnResize = useStableCallback((previousHeight?: number) => {
    if (!maintainScrollAtEnd || (!maintainScrollAtEnd.animated && !insetSettling)) return;
    const list = listRef.current;
    if (!list) return;
    const state = list.getState();
    if (
      !state.isFollowingEnd &&
      !resolveTimelineIsAtEnd({ ...state, scrollLength: previousHeight ?? state.scrollLength })
    ) {
      return;
    }
    if (pendingResizePinRef.current) return;
    pendingResizePinRef.current = true;
    queueMicrotask(() => {
      pendingResizePinRef.current = false;
      if (listRef.current !== list) return;
      flushSync(() => void list.scrollToEnd({ animated: false }));
    });
  });
  const pinEndOnViewportResize = useStableCallback(
    (event: { nativeEvent: { layout: { width: number; height: number } } }) => {
      const { width, height } = event.nativeEvent.layout;
      const previous = listViewportSizeRef.current;
      listViewportSizeRef.current = { width, height };
      if (previous === null || (previous.width === width && previous.height === height)) return;
      markLayoutResized();
      pinEndOnResize(previous.height);
    },
  );

  const onLaneWidthChange = useStableCallback((laneWidth: number) => {
    if (laneWidth > 0) {
      const previousLaneWidth = laneWidthRef.current;
      laneWidthRef.current = laneWidth;
      if (previousLaneWidth !== null && previousLaneWidth !== laneWidth) {
        markLayoutResized();
      }
    }
  });
  const onItemResize = useStableCallback(() => {
    if (resizeFrameRef.current !== null || insetSettling) pinEndOnResize();
  });
  const reset = useStableCallback(() => {
    if (resizeFrameRef.current !== null) {
      ownerWindow.cancelAnimationFrame(resizeFrameRef.current);
      resizeFrameRef.current = null;
    }
    listViewportSizeRef.current = null;
    laneWidthRef.current = null;
  });

  return {
    maintainScrollAtEnd,
    onViewportResize: pinEndOnViewportResize,
    onLaneWidthChange,
    onItemResize,
    reset,
  };
}
