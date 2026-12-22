import type { ScopedThreadRef } from "@supaterm/contracts";

import {
  floatBrowserSurface,
  floatDeviceSurface,
  panelSurfaceMiniPlayerSource,
} from "../components/preview/agentOpenedPreviews";
import { getClientSettings } from "../hooks/useSettings";
import { readThreadPreviewState } from "../previewStateStore";
import { type RightPanelSurface, useRightPanelStore } from "../rightPanelStore";
import { readLoadedDeviceState } from "../state/device";

/** Closes the thread's panel, floating the browser or device that `activeSurface` shows. */
export function closeRightPanel(
  threadRef: ScopedThreadRef,
  activeSurface: RightPanelSurface | null,
): void {
  if (getClientSettings().browserAgentOpenTarget === "floating") {
    const source = panelSurfaceMiniPlayerSource(activeSurface);
    if (source?.kind === "browser") {
      floatBrowserSurface(threadRef, source.tabId, readThreadPreviewState(threadRef));
    } else if (source) {
      floatDeviceSurface(threadRef, source, readLoadedDeviceState(threadRef.environmentId));
    }
  }
  useRightPanelStore.getState().close(threadRef);
}
