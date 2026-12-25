import { useAtomValue } from "@effect/atom-react";
import type { DeviceScreenSize } from "@supaterm/client-runtime/device/stream";
import { scopedThreadKey } from "@supaterm/client-runtime/environment";
import { shouldShowFloatingBrowser } from "@supaterm/client-runtime/preview/floating-browser";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { FILL_PREVIEW_VIEWPORT } from "@supaterm/contracts/preview";
import * as Atom from "effect/reactivity/Atom";
import { useState } from "react";
import { create } from "zustand";

import { useBrowserSurfaceStore } from "~/browser/browserSurfaceStore";
import { rendersServerTabNatively } from "~/browser/previewRuntime";
import { previewRuntimeTabId } from "~/browser/previewRuntimeTabId";
import { useBrowserLayoutZoomFactor } from "~/browser/useBrowserLayoutZoomFactor";
import {
  type PreviewMiniPlayerSource,
  type PreviewMiniPlayerState,
  browserMiniPlayerSource,
  previewMiniPlayerSourceKey,
} from "~/previewMiniPlayerStore";
import { useThreadPreviewState } from "~/previewStateStore";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import type { ChatCanvasPreview } from "../chat/chatCanvasLayout";
import { deviceScreenKey, deviceStreamScreenAtom } from "../device/deviceStreamScreen";
import {
  type PreviewMiniPlayerSourceSize,
  resolveDeviceMiniPlayerSourceSize,
  resolvePreviewMiniPlayerSourceSize,
} from "./previewMiniPlayerLayout";
import {
  selectPreviewMiniPlayerStream,
  usePreviewMiniPlayerStreams,
} from "./previewMiniPlayerStreams";

const NO_DEVICE_SCREEN_ATOM = Atom.make<DeviceScreenSize | null>(null).pipe(
  Atom.withLabel("device-stream-screen:none"),
);

// The control bar's last measured height. Kept across players and threads, since it rarely differs:
// a player that opens again starts at the right size, and an unchanged report renders nothing.
export const useControlBarHeight = create<number>(() => 0);

// The source size a resize in progress lays the frame out from, so a source that changes shape
// under a held handle cannot resize the player by itself. One slot: one pointer resizes one player.
export const useHeldSourceSize = create<{
  readonly key: string;
  readonly source: PreviewMiniPlayerSourceSize;
} | null>(() => null);

export const streamedSourceKey = (threadRef: ScopedThreadRef, sourceKey: string) =>
  `${scopedThreadKey(threadRef)}\u0000${sourceKey}`;

// The mini player's device stream view, named so the canvas can read the
// screen size that view reports. Not per thread: only the active thread's player
// mounts, so switching threads that float the same device keeps its stream.
export const miniPlayerDeviceViewId = (
  threadRef: ScopedThreadRef,
  source: Extract<PreviewMiniPlayerSource, { kind: "device" }>,
) =>
  `preview-mini-player\u0000${deviceScreenKey(threadRef.environmentId, source.hostId, source.deviceId)}`;

export function useBrowserMiniPlayerSource(
  threadRef: ScopedThreadRef | null,
  tabId: string | null,
) {
  const previewState = useThreadPreviewState(threadRef);
  const snapshot = tabId === null ? null : (previewState.sessions[tabId] ?? null);
  const runtimeTabId =
    threadRef && tabId !== null
      ? previewRuntimeTabId(threadRef, previewState.serverEpoch, tabId)
      : null;
  const desktopOverlay = tabId === null ? null : (previewState.desktopByTabId[tabId] ?? null);
  const layoutZoomFactor = useBrowserLayoutZoomFactor(desktopOverlay?.zoomFactor ?? 1);
  const fittedSourceContent = useBrowserSurfaceStore((state) =>
    runtimeTabId === null ? null : (state.byTabId[runtimeTabId]?.fittedSourceContent ?? null),
  );
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  const serverTab =
    threadRef !== null &&
    snapshot?.runtime === "server" &&
    !rendersServerTabNatively(threadRef.environmentId, primaryEnvironmentId, snapshot);
  const streamKey =
    threadRef && tabId !== null
      ? streamedSourceKey(threadRef, previewMiniPlayerSourceKey(browserMiniPlayerSource(tabId)))
      : null;
  const [visibleStreamKey, setVisibleStreamKey] = useState<string | null>(null);
  const pageVisible =
    streamKey !== null &&
    shouldShowFloatingBrowser(snapshot?.navStatus ?? null, visibleStreamKey === streamKey);
  const nextVisibleStreamKey = pageVisible ? streamKey : null;
  if (nextVisibleStreamKey !== visibleStreamKey) setVisibleStreamKey(nextVisibleStreamKey);
  const stream = usePreviewMiniPlayerStreams((streams) =>
    selectPreviewMiniPlayerStream(streams, streamKey),
  );
  const streamViewport = stream?.viewport ?? null;
  const barHeight = useControlBarHeight((height) => (serverTab ? height : 0));
  const pageSize =
    serverTab && streamViewport
      ? streamViewport
      : resolvePreviewMiniPlayerSourceSize(
          snapshot?.viewport ?? FILL_PREVIEW_VIEWPORT,
          fittedSourceContent,
          layoutZoomFactor,
        );
  const sourceSize: PreviewMiniPlayerSourceSize = { ...pageSize, barHeight };
  // Streamed tabs stay hidden, and reserve no chat space, until their first frame paints.
  const visible =
    pageVisible && (!serverTab || (runtimeTabId !== null && stream?.frameTabId === runtimeTabId));
  return {
    serverEpoch: previewState.serverEpoch,
    snapshot,
    desktopOverlay,
    serverTab,
    sourceSize,
    pageVisible,
    visible,
  };
}

/** The mini player as the chat canvas lays it out; null when no player renders. */
export function useThreadPreviewCanvasSource(
  threadRef: ScopedThreadRef | null,
  miniPlayer: PreviewMiniPlayerState | null,
): ChatCanvasPreview | null {
  const source = miniPlayer?.source ?? null;
  const browser = useBrowserMiniPlayerSource(
    source?.kind === "browser" ? threadRef : null,
    source?.kind === "browser" ? source.tabId : null,
  );
  const sourceKey = source ? previewMiniPlayerSourceKey(source) : null;
  const screen = useAtomValue(
    threadRef && source?.kind === "device"
      ? deviceStreamScreenAtom(miniPlayerDeviceViewId(threadRef, source))
      : NO_DEVICE_SCREEN_ATOM,
  );
  const heldSource = useHeldSourceSize((state) =>
    threadRef && sourceKey !== null && state?.key === streamedSourceKey(threadRef, sourceKey)
      ? state.source
      : null,
  );
  if (!miniPlayer || !source || sourceKey === null) return null;
  if (source.kind === "browser" && !browser.visible) return null;
  return {
    key: sourceKey,
    width: miniPlayer.width,
    position: miniPlayer.position,
    source:
      heldSource ??
      (source.kind === "browser"
        ? browser.sourceSize
        : resolveDeviceMiniPlayerSourceSize(source.platform, screen)),
  };
}
