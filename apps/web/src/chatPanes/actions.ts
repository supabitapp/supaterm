import { openCommandPalette } from "../commandPaletteBus";
import type { ThreadRouteTarget } from "../threadRoutes";
import { canSplitPane, findPaneByTarget, type PaneEdge, type PaneSplitEdge } from "./layout";
import { workspaceSize } from "./paneDrop";
import { focusPaneComposer } from "./paneScope";
import { useChatPaneStore } from "./store";
import type { SideChatRequest } from "./sideChats";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";

export function openThreadBeside(target: ThreadRouteTarget, edge: PaneEdge): boolean {
  const { layout, split } = useChatPaneStore.getState();
  return layout !== null && split(layout.focusedPaneId, edge, target, workspaceSize()) !== null;
}

export function openSideChatBeside(request: SideChatRequest) {
  return useChatPaneStore.getState().openSideChat(request, workspaceSize());
}

/** A click into a desktop browser never reaches the pane's DOM, so the browser claims its pane. */
export function focusPaneShowingThread(threadRef: ScopedThreadRef) {
  const { layout, focus } = useChatPaneStore.getState();
  const pane = layout ? findPaneByTarget(layout, { kind: "server", threadRef }) : null;
  if (pane) focus(pane.id);
}

let mountedWorkspaces = 0;

/** The chat workspace follows focus into the URL; elsewhere, such as Settings, callers navigate. */
export function trackChatPaneWorkspaceMount(): () => void {
  mountedWorkspaces += 1;
  return () => {
    mountedWorkspaces -= 1;
  };
}

export function isChatPaneWorkspaceMounted(): boolean {
  return mountedWorkspaces > 0;
}

export function canSplitFocusedPane(edge: PaneSplitEdge): boolean {
  const layout = useChatPaneStore.getState().layout;
  const workspace = workspaceSize();
  return (
    layout !== null &&
    workspace !== null &&
    canSplitPane(layout, layout.focusedPaneId, edge, workspace)
  );
}

/** Lets the user pick the thread for a new pane beside the focused one; false without room for it. */
export function openThreadPickerBeside(edge: PaneSplitEdge): boolean {
  if (!canSplitFocusedPane(edge)) return false;
  openCommandPalette({ openBeside: edge });
  return true;
}

/** A keyboard switch moves typing into the newly focused pane, as a click would. */
function focusFocusedPaneComposer() {
  const layout = useChatPaneStore.getState().layout;
  if (layout) requestAnimationFrame(() => focusPaneComposer(layout.focusedPaneId));
}

export function focusPaneIndexFromKeyboard(index: number): boolean {
  if (!useChatPaneStore.getState().focusIndex(index)) return false;
  focusFocusedPaneComposer();
  return true;
}

export function focusAdjacentPaneFromKeyboard(offset: 1 | -1): boolean {
  const { layout, focusAdjacent } = useChatPaneStore.getState();
  if (!layout || layout.cells.length < 2) return false;
  focusAdjacent(offset);
  focusFocusedPaneComposer();
  return true;
}
