import { scopedThreadKey } from "@supaterm/client-runtime/environment";
import type { ScopedThreadRef } from "@supaterm/contracts";
import { useLayoutEffect, useState, useSyncExternalStore } from "react";

import { isSplit } from "../chatPanes/layout";
import { workspaceSize } from "../chatPanes/paneDrop";
import { useChatPaneStore } from "../chatPanes/store";
import { type ThreadRightPanelState, useRightPanelStore } from "../rightPanelStore";
import { useOwnerWindow } from "../lib/ownerWindow";
import {
  RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY,
  RIGHT_PANEL_SHEET_MAX_WIDTH,
} from "../rightPanelLayout";
import { threadPopoutWindow } from "../threadPopoutStore";

// Element fullscreen grows the viewport to the screen. Switching layout then would remount
// the panel, and removing the fullscreen element (e.g. a video) makes the browser exit fullscreen.
const sheetLayoutBeforeFullscreen = new WeakMap<Window, boolean>();

// Chats on screen that draw their panel as a sheet, and whether that sheet shows.
const sheetShownByThreadKey = new Map<string, boolean>();

function readRightPanelSheetLayout(view: Window) {
  if (view.document.fullscreenElement) return sheetLayoutBeforeFullscreen.get(view) ?? false;
  const sheetLayout = view.matchMedia(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY).matches;
  sheetLayoutBeforeFullscreen.set(view, sheetLayout);
  return sheetLayout;
}

function getServerSnapshot() {
  return false;
}

export function useRightPanelSheetLayout(): boolean {
  const view = useOwnerWindow();
  const subscribe = (callback: () => void) => {
    const mql = view.matchMedia(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY);
    mql.addEventListener("change", callback);
    view.document.addEventListener("fullscreenchange", callback);
    return () => {
      mql.removeEventListener("change", callback);
      view.document.removeEventListener("fullscreenchange", callback);
    };
  };
  return useSyncExternalStore(subscribe, () => readRightPanelSheetLayout(view), getServerSnapshot);
}

/** Whether the thread's stored open panel covers its chat as a sheet once the thread shows. */
export function readRightPanelSheetShown(threadRef: ScopedThreadRef): boolean {
  const shown = sheetShownByThreadKey.get(scopedThreadKey(threadRef));
  if (shown !== undefined) return shown;
  const popout = threadPopoutWindow(threadRef);
  if (popout) return readRightPanelSheetLayout(popout);
  // A thread that opens in a split keeps its sheet hidden, as `useRightPanelVisibility` does.
  if (isSplit(useChatPaneStore.getState().layout)) return false;
  const width = workspaceSize()?.width ?? Number.POSITIVE_INFINITY;
  return width <= RIGHT_PANEL_SHEET_MAX_WIDTH || readRightPanelSheetLayout(window);
}

export function useRightPanelVisibility(
  { isOpen, maximized }: ThreadRightPanelState,
  narrowThreadKey: string | null,
  split: boolean,
  ownsPaneInput: boolean,
) {
  const revision = useRightPanelStore((state) =>
    narrowThreadKey ? (state.openRevisionByThreadKey[narrowThreadKey] ?? 0) : 0,
  );
  const [sheet, setSheet] = useState({
    key: split ? narrowThreadKey : null,
    revision,
    visible: false,
  });
  const sameSheet = sheet.key !== null && sheet.key === narrowThreadKey;
  const requested = sheet.visible || revision !== sheet.revision;
  const suspended = isOpen && sameSheet && !requested;
  const sheetKey = split || suspended ? narrowThreadKey : null;
  const visible =
    isOpen &&
    ownsPaneInput &&
    sheetKey !== null &&
    (maximized === true || (sameSheet && requested));
  if (
    sheet.key !== sheetKey ||
    sheet.visible !== visible ||
    (!isOpen && sheet.revision !== revision)
  ) {
    setSheet({ key: sheetKey, revision, visible });
  }
  const shown = isOpen && (sheetKey === null || maximized === true || visible);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes this chat's sheet to callers outside it, such as the sidebar
  useLayoutEffect(() => {
    if (narrowThreadKey === null) return;
    sheetShownByThreadKey.set(narrowThreadKey, shown);
    return () => void sheetShownByThreadKey.delete(narrowThreadKey);
  }, [narrowThreadKey, shown]);
  return shown;
}
