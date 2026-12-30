import type { ScopedThreadRef } from "@supaterm/contracts/environment";

import {
  selectThreadRightPanelState,
  useRightPanelStore,
  withoutConversationSurfaces,
} from "../rightPanelStore";
import { useTerminalUiStateStore } from "../terminalUiStateStore";
import { isThreadPoppedOut } from "../threadPopoutStore";
import { closeRightPanel } from "./closeRightPanel";
import { focusTerminalOnNavigation } from "./terminalFocus";

/** `sheetShown`: whether the thread's open panel covers its chat as a sheet. */
export function revealThreadTerminal(
  threadRef: ScopedThreadRef,
  terminalId: string,
  options: { readonly sheetShown: boolean },
) {
  const panels = useRightPanelStore.getState();
  const surface = selectThreadRightPanelState(panels.byThreadKey, threadRef).surfaces.find(
    (surface) => surface.kind === "terminal" && surface.terminalIds.includes(terminalId),
  );
  if (surface) {
    panels.activateTerminal(threadRef, surface.id, terminalId);
    panels.activateSurface(threadRef, surface.id);
    focusTerminalOnNavigation(threadRef, terminalId);
    return;
  }
  uncoverTerminalDrawer(threadRef, options);
  useTerminalUiStateStore.getState().ensureTerminal(threadRef, terminalId, {
    open: true,
    active: true,
  });
  focusTerminalOnNavigation(threadRef, terminalId);
}
