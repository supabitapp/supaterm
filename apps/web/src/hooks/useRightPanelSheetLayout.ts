import { useState, useSyncExternalStore } from "react";

import { type ThreadRightPanelState, useRightPanelStore } from "../rightPanelStore";
import { useOwnerWindow } from "../lib/ownerWindow";
import { RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY } from "../rightPanelLayout";

// Element fullscreen grows the viewport to the screen. Switching layout then would remount
// the panel, and removing the fullscreen element (e.g. a video) makes the browser exit fullscreen.
const sheetLayoutBeforeFullscreen = new WeakMap<Window, boolean>();

function readSheetLayout(view: Window) {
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
  return useSyncExternalStore(subscribe, () => readSheetLayout(view), getServerSnapshot);
}

export function useRightPanelVisibility(
  { isOpen, maximized }: ThreadRightPanelState,
  sheetKey: string | null,
  ownsPaneInput: boolean,
) {
  const revision = useRightPanelStore((state) =>
    sheetKey ? (state.openRevisionByThreadKey[sheetKey] ?? 0) : 0,
  );
  const [sheet, setSheet] = useState({ key: sheetKey, revision, visible: false });
  const visible =
    isOpen &&
    ownsPaneInput &&
    sheetKey !== null &&
    (maximized === true ||
      (sheet.key === sheetKey && (sheet.visible || revision !== sheet.revision)));
  if (
    sheet.key !== sheetKey ||
    sheet.visible !== visible ||
    (!isOpen && sheet.revision !== revision)
  ) {
    setSheet({ key: sheetKey, revision, visible });
  }
  return isOpen && (sheetKey === null || maximized === true || visible);
}
