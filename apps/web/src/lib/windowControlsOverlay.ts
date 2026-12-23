import { useSyncExternalStore } from "react";

import { isElectron } from "~/env";

import { isMacPlatform } from "./utils";

const WCO_CLASS_NAME = "wco";
// macOS has no overlay API; traffic lights stay inside this topbar at every zoom level.
const MACOS_TITLEBAR_HEIGHT = 52;

interface WindowControlsOverlayLike {
  readonly visible: boolean;
  getTitlebarAreaRect(): DOMRect;
  addEventListener(type: "geometrychange", listener: EventListener): void;
  removeEventListener(type: "geometrychange", listener: EventListener): void;
}

interface NavigatorWithWindowControlsOverlay extends Navigator {
  readonly windowControlsOverlay?: WindowControlsOverlayLike;
}

/** The desktop bridge on macOS, whose window controls sit inside the top bar. */
export function macosDesktopBridge() {
  if (!isMacPlatform(navigator.platform)) return null;
  return window.desktopBridge ?? null;
}

function getWindowControlsOverlay(view?: Window): WindowControlsOverlayLike | null {
  const nav = view?.navigator ?? (typeof navigator === "undefined" ? undefined : navigator);
  return (nav as NavigatorWithWindowControlsOverlay | undefined)?.windowControlsOverlay ?? null;
}

export function windowControlsOverlayHeight(view?: Window): number {
  const overlay = getWindowControlsOverlay(view);
  return overlay?.visible ? overlay.getTitlebarAreaRect().height : 0;
}

export function onWindowControlsOverlayGeometryChange(
  listener: () => void,
  view?: Window,
): () => void {
  const overlay = getWindowControlsOverlay(view);
  if (!overlay) {
    return () => {};
  }

  overlay.addEventListener("geometrychange", listener);
  return () => {
    overlay.removeEventListener("geometrychange", listener);
  };
}

export function syncDocumentWindowControlsOverlayClass(): () => void {
  if (typeof document === "undefined") {
    return () => {};
  }

  const overlay = getWindowControlsOverlay();
  const update = () => {
    document.documentElement.classList.toggle(WCO_CLASS_NAME, overlay !== null && overlay.visible);
  };

  update();
  return onWindowControlsOverlayGeometryChange(update);
}

function subscribeTitlebarArea(listener: () => void): () => void {
  const overlay = getWindowControlsOverlay();
  overlay?.addEventListener("geometrychange", listener);
  return () => overlay?.removeEventListener("geometrychange", listener);
}

function getNativeTitlebarHeight(): number {
  if (isElectron && isMacPlatform(navigator.platform)) return MACOS_TITLEBAR_HEIGHT;
  const overlay = getWindowControlsOverlay();
  return overlay?.visible ? overlay.getTitlebarAreaRect().bottom : 0;
}

export function useNativeTitlebarHeight(): number {
  return useSyncExternalStore(subscribeTitlebarArea, getNativeTitlebarHeight, () => 0);
}
