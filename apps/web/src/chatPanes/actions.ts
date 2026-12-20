import { openCommandPalette } from "../commandPaletteBus";
import type { ThreadRouteTarget } from "../threadRoutes";
import {
  canSplitPane,
  findPaneByTarget,
  type PaneEdge,
  type PaneSplitEdge,
  paneTargetKey,
} from "./layout";
import { workspaceSize } from "./paneDrop";
import { focusPaneComposer } from "./paneScope";
import { useChatPaneStore } from "./store";
import type { ScopedThreadRef } from "@supaterm/contracts";

/**
 * Opens a thread in a new pane beside the focused one, or focuses it if it is already on screen.
 * False when there is no room, so the caller can open it in place instead.
 */
export function openThreadBeside(
  target: ThreadRouteTarget,
  edge: PaneEdge,
  beside?: ThreadRouteTarget,
): boolean {
  const { layout, split } = useChatPaneStore.getState();
  const workspace = workspaceSize();
  if (!layout || !workspace) return false;
  const paneId = (beside && findPaneByTarget(layout, beside)?.id) ?? layout.focusedPaneId;
  const fits =
    findPaneByTarget(layout, target) !== null || canSplitPane(layout, paneId, edge, workspace);
  return fits && split(paneId, edge, target, workspace) !== null;
}

/**
 * Like `openThreadBeside` for either thread of a side chat pair, then ties the pair. Without room,
 * a side chat takes the place of its parent's last side chat.
 */
export function openSideChatBeside(
  target: ThreadRouteTarget,
  pair: { readonly parentRef: ScopedThreadRef; readonly sideChat: ThreadRouteTarget },
): boolean {
  const store = useChatPaneStore.getState();
  const tied = {
    parent: { kind: "server", threadRef: pair.parentRef },
    sideChat: pair.sideChat,
  } as const;
  const openingChild = paneTargetKey(target) === paneTargetKey(pair.sideChat);
  const opened = openingChild
    ? openThreadBeside(target, "right", tied.parent)
    : openThreadBeside(target, "left", tied.sideChat);
  if (opened) {
    store.linkSideChat(tied);
    return true;
  }
  return openingChild && store.swapInSideChat(tied);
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
