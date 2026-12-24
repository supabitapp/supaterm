import { getTerminalLabel } from "@supaterm/shared/terminalLabelsCopy";
import { AuthPreviewOperateScope, AuthTerminalOperateScope } from "@supaterm/contracts/auth";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { closePreviewSession } from "../components/preview/closePreviewSession";
import { useThreadTerminalActions } from "../components/terminal/useThreadTerminalActions";
import { useOwnerWindow } from "../lib/ownerWindow";
import { confirmRightPanelSurfacesClose } from "../lib/rightPanelCloseConfirm";
import { focusPanelTerminalAfterClose } from "../lib/terminalFocus";
import { readThreadPreviewState, setActivePreviewTab } from "../previewStateStore";
import {
  selectActiveRightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
  withoutConversationSurfaces,
  type RightPanelSurface,
} from "../rightPanelStore";
import { previewEnvironment } from "../state/preview";
import { readEnvironmentScope, useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { useTerminalUiStateStore } from "../terminalUiStateStore";
import { useStableCallback } from "./useStableCallback";
import { useMessages } from "gt-react";

/**
 * Closes right panel surfaces for a thread. A surface's live resources go with
 * it: a browser's preview session and a terminal tab's sessions. One confirm
 * covers every browser an agent is driving and every terminal in the batch.
 */
export function useRightPanelSurfaceClose(input: {
  readonly threadRef: ScopedThreadRef | null;
  readonly terminalLabelsById: ReadonlyMap<string, string>;
  readonly terminalHasRunningSubprocessById: ReadonlyMap<string, boolean>;
}) {
  const m = useMessages();
  const { threadRef, terminalLabelsById, terminalHasRunningSubprocessById } = input;
  const view = useOwnerWindow();
  const closePreview = useAtomCommand(previewEnvironment.close, "preview close");
  const canOperatePreview = useEnvironmentScope(
    threadRef?.environmentId ?? null,
    AuthPreviewOperateScope,
  );
  const terminalActions = useThreadTerminalActions(threadRef);
  const storeCloseTerminal = useTerminalUiStateStore((state) => state.closeTerminal);
  const panel = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, threadRef),
  );
  const surfaces = view === window ? panel.surfaces : withoutConversationSurfaces(panel).surfaces;

  const releaseSurfaceResources = (ref: ScopedThreadRef, surface: RightPanelSurface) => {
    if (canOperatePreview && surface.kind === "preview" && surface.resourceId) {
      void closePreviewSession({
        closePreview,
        snapshot: readThreadPreviewState(ref).sessions[surface.resourceId] ?? null,
        tabId: surface.resourceId,
        threadRef: ref,
      });
    }
    if (
      surface.kind === "terminal" &&
      readEnvironmentScope(ref.environmentId, AuthTerminalOperateScope)
    ) {
      for (const terminalId of surface.terminalIds) {
        storeCloseTerminal(ref, terminalId);
        terminalActions.closeTerminalSession(terminalId, ref);
      }
    }
  };
  const finishClose = (toClose: readonly RightPanelSurface[]) => {
    if (!threadRef) return;
    const store = useRightPanelStore.getState();
    const { activeSurfaceId, surfaces } = selectThreadRightPanelState(store.byThreadKey, threadRef);
    const openIds = new Set(surfaces.map((surface) => surface.id));
    const closingSurfaces = toClose.filter((surface) => openIds.has(surface.id));
    if (closingSurfaces.length === 0) return;
    // Close the tabs before releasing sessions, which can prune the tabs during reconciliation.
    store.closeSurfaces(
      threadRef,
      closingSurfaces.map((surface) => surface.id),
    );
    // The active tab's session closes last so reopening restores it first.
    const releaseOrder = closingSurfaces.toSorted(
      (left, right) => Number(left.id === activeSurfaceId) - Number(right.id === activeSurfaceId),
    );
    for (const surface of releaseOrder) {
      releaseSurfaceResources(threadRef, surface);
    }
    const nextActiveSurface = selectActiveRightPanelSurface(
      useRightPanelStore.getState().byThreadKey,
      threadRef,
    );
    if (nextActiveSurface?.kind === "preview" && nextActiveSurface.resourceId) {
      setActivePreviewTab(threadRef, nextActiveSurface.resourceId);
    }
    focusPanelTerminalAfterClose(threadRef, activeSurfaceId);
  };
  const terminalCloseTarget = (terminalId: string) => ({
    label: terminalLabelsById.get(terminalId) ?? getTerminalLabel(terminalId, m),
    hasRunningSubprocess: terminalHasRunningSubprocessById.get(terminalId) ?? false,
  });
  const closeSurfaces = (toClose: readonly RightPanelSurface[]) => {
    if (!threadRef) return;
    void confirmRightPanelSurfacesClose(
      toClose.filter(
        (surface) =>
          surface.kind !== "terminal" ||
          readEnvironmentScope(threadRef.environmentId, AuthTerminalOperateScope),
      ),
      {
        desktopByTabId: readThreadPreviewState(threadRef).desktopByTabId,
        terminalCloseTarget,
        view,
      },
    ).then((confirmed) => {
      if (confirmed) finishClose(toClose);
    });
  };

  const closeSurface = useStableCallback((surface: RightPanelSurface) => closeSurfaces([surface]));
  const closeOtherSurfaces = useStableCallback((surface: RightPanelSurface) =>
    closeSurfaces(surfaces.filter((entry) => entry.id !== surface.id)),
  );
  const closeSurfacesToRight = useStableCallback((surface: RightPanelSurface) => {
    const surfaceIndex = surfaces.findIndex((entry) => entry.id === surface.id);
    if (surfaceIndex < 0) return;
    closeSurfaces(surfaces.slice(surfaceIndex + 1));
  });
  const closeAllSurfaces = useStableCallback(() => closeSurfaces(surfaces));
  const closeSelectedSurfaces = useStableCallback(closeSurfaces);
  const closeSurfacesNow = useStableCallback(finishClose);

  return {
    closeSurface,
    closeSelectedSurfaces,
    closeOtherSurfaces,
    closeSurfacesToRight,
    closeAllSurfaces,
    closeSurfacesNow,
  };
}
