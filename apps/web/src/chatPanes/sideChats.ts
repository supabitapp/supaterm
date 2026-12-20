import type { ScopedThreadRef } from "@supaterm/contracts";

import type { DraftId } from "../draftId";
import type { ThreadRouteTarget } from "../threadRoutes";
import {
  closePane,
  type ClosePaneResult,
  findPane,
  findPaneByTarget,
  focusedPane,
  focusPane,
  type PaneCell,
  type PaneEdge,
  type PaneLayout,
  type PaneLayoutSize,
  paneLayoutFits,
  paneTargetKey,
  replacePaneTarget,
  sideChatPanes,
  splitPane,
  withPaneParent,
} from "./layout";

const MAX_PARKED_SIDE_CHATS = 20;

export type DraftThread = (draftId: DraftId) => ScopedThreadRef | null;

export interface ParkedSideChats {
  readonly parent: ThreadRouteTarget;
  readonly sideChats: ReadonlyArray<ThreadRouteTarget>;
}

export interface PaneArrangement {
  readonly layout: PaneLayout;
  readonly parkedSideChats: ReadonlyArray<ParkedSideChats>;
}

export interface SideChatRequest {
  readonly parent: ThreadRouteTarget;
  readonly sideChat: ThreadRouteTarget;
  readonly open: "child" | "parent" | "citation";
}

type PaneRequest =
  | {
      readonly kind: "edge";
      readonly target: ThreadRouteTarget;
      readonly paneId: string;
      readonly edge: PaneEdge;
      readonly parentKey?: string;
    }
  | { readonly kind: "replace"; readonly target: ThreadRouteTarget; readonly paneId: string }
  | { readonly kind: "route"; readonly target: ThreadRouteTarget; readonly main: boolean }
  | ({ readonly kind: "side" } & SideChatRequest);

export function setPaneParent(layout: PaneLayout, paneId: string, parentKey: string | undefined) {
  const pane = findPane(layout, paneId);
  if (!pane || pane.parentKey === parentKey) return layout;
  if (parentKey !== undefined) {
    const key = paneTargetKey(pane.target);
    if (
      key === parentKey ||
      layout.cells.some(
        (other) =>
          other.parentKey === key || (other.parentKey && paneTargetKey(other.target) === parentKey),
      )
    )
      return layout;
  }
  const next = withPaneParent(pane, parentKey);
  return { ...layout, cells: layout.cells.map((cell) => (cell === pane ? next : cell)) };
}

export function normalizeArrangement(state: PaneArrangement): PaneArrangement {
  if (state.parkedSideChats.length === 0) return state;
  let { layout } = state;
  const seen = new Set<string>();
  const groups = new Map<string, ParkedSideChats>();
  for (const entry of state.parkedSideChats) {
    const parentKey = paneTargetKey(entry.parent);
    const sideChats = entry.sideChats.filter((target) => {
      const key = paneTargetKey(target);
      if (key === parentKey || seen.has(key)) return false;
      seen.add(key);
      const visible = findPaneByTarget(layout, target);
      if (!visible) return true;
      if (visible.parentKey === undefined) {
        const parent = findPaneByTarget(layout, entry.parent);
        layout = setPaneParent(layout, visible.id, parent?.parentKey ?? parentKey);
      }
      return false;
    });
    if (!sideChats.length) continue;
    const earlier = groups.get(parentKey);
    groups.set(parentKey, {
      parent: entry.parent,
      sideChats: earlier ? [...earlier.sideChats, ...sideChats] : sideChats,
    });
  }
  return { layout, parkedSideChats: Array.from(groups.values()).slice(0, MAX_PARKED_SIDE_CHATS) };
}

function parkUnder(
  parked: ReadonlyArray<ParkedSideChats>,
  parent: ThreadRouteTarget,
  sideChats: ReadonlyArray<ThreadRouteTarget>,
): ReadonlyArray<ParkedSideChats> {
  const key = paneTargetKey(parent);
  const earlier = parked.find((entry) => paneTargetKey(entry.parent) === key);
  const entry = { parent, sideChats: [...sideChats, ...(earlier?.sideChats ?? [])] };
  return [entry, ...parked.filter((other) => other !== earlier)].slice(0, MAX_PARKED_SIDE_CHATS);
}

function parkChildren(
  state: PaneArrangement,
  pane: PaneCell,
  draftThread: DraftThread,
): PaneArrangement {
  const children = sideChatPanes(state.layout, paneTargetKey(pane.target));
  if (!children.length) return state;
  const layout = children.reduce(
    (current, cell) => closePane(current, cell.id)?.layout ?? current,
    state.layout,
  );
  const targets = children.map(({ target }) => {
    const threadRef = target.kind === "draft" ? draftThread(target.draftId) : null;
    return threadRef ? { kind: "server" as const, threadRef } : target;
  });
  return { layout, parkedSideChats: parkUnder(state.parkedSideChats, pane.target, targets) };
}

function focusOpenedPane(layout: PaneLayout, cell: PaneCell, target: ThreadRouteTarget) {
  const focused = focusPane(layout, cell.id);
  if (
    target.kind !== "linked" ||
    cell.target.kind !== "linked" ||
    Boolean(target.target.autoConnect) === Boolean(cell.target.target.autoConnect)
  )
    return focused;
  const updated = { ...cell.target.target, autoConnect: target.target.autoConnect === true };
  return {
    ...focused,
    cells: focused.cells.map((entry) =>
      entry.id === cell.id
        ? { ...entry, target: { kind: "linked" as const, target: updated } }
        : entry,
    ),
  };
}

export function placePane(
  state: PaneArrangement,
  request: PaneRequest,
  workspace: PaneLayoutSize | null,
  createId: () => string,
  draftThread: DraftThread = () => null,
): PaneArrangement | "blocked" | null {
  const split = (layout: PaneLayout, paneId: string, edge: PaneEdge, next: ThreadRouteTarget) => {
    if (!workspace) return null;
    const result = splitPane(layout, paneId, edge, next, createId(), createId);
    return result && paneLayoutFits(result, workspace) ? result : null;
  };

  const restoreChildren = (
    from: PaneArrangement,
    requested?: ThreadRouteTarget,
  ): PaneArrangement => {
    const pane = focusedPane(from.layout);
    const key = paneTargetKey(pane.target);
    const entry = from.parkedSideChats.find((group) => paneTargetKey(group.parent) === key);
    let layout = from.layout;
    for (const child of entry?.sideChats ?? []) {
      if (findPaneByTarget(layout, child)) continue;
      const anchor = sideChatPanes(layout, key).at(-1) ?? pane;
      const next = split(layout, anchor.id, "right", child);
      if (!next) break;
      layout = setPaneParent(next, next.focusedPaneId, key);
    }
    if (requested && layout !== from.layout && !findPaneByTarget(layout, requested)) {
      layout = replacePaneTarget(layout, layout.focusedPaneId, requested);
      layout = setPaneParent(layout, layout.focusedPaneId, key);
    }
    return normalizeArrangement({ ...from, layout: focusPane(layout, pane.id) });
  };

  const replace = (pane: PaneCell, next: ThreadRouteTarget, requested?: ThreadRouteTarget) => {
    const parked = parkChildren(state, pane, draftThread);
    const layout = focusPane(replacePaneTarget(parked.layout, pane.id, next), pane.id);
    return restoreChildren({ ...parked, layout }, requested);
  };

  const placeChild = (
    parent: ThreadRouteTarget,
    target: ThreadRouteTarget,
    keepParent: boolean,
  ) => {
    const parentPane = findPaneByTarget(state.layout, parent);
    if (keepParent && !parentPane) return null;
    const key = parentPane?.parentKey ?? paneTargetKey(parent);
    const siblings = sideChatPanes(state.layout, key);
    const anchor = siblings.at(-1) ?? parentPane ?? focusedPane(state.layout);
    const shown = findPaneByTarget(state.layout, target);
    let layout = shown
      ? focusPane(state.layout, shown.id)
      : split(state.layout, anchor.id, "right", target);
    let { parkedSideChats } = state;
    if (!layout) {
      const last = siblings.findLast(
        (cell) => cell.id !== parentPane?.id && cell.target.kind !== "draft",
      );
      if (!last) return siblings.some((cell) => cell.target.kind === "draft") ? "blocked" : null;
      layout = focusPane(replacePaneTarget(state.layout, last.id, target), last.id);
      const root = state.layout.cells.find((cell) => paneTargetKey(cell.target) === key);
      parkedSideChats = parkUnder(parkedSideChats, root?.target ?? parent, [last.target]);
    }
    layout = setPaneParent(layout, layout.focusedPaneId, key);
    if (keepParent && parentPane) layout = focusPane(layout, parentPane.id);
    return normalizeArrangement({ layout, parkedSideChats });
  };

  let { layout } = state;
  if (request.kind === "side") {
    const { parent, sideChat, open } = request;
    if (open !== "parent") return placeChild(parent, sideChat, open === "citation");
    const childPane = findPaneByTarget(layout, sideChat);
    const existing = findPaneByTarget(layout, parent);
    const key = existing?.parentKey ?? paneTargetKey(parent);
    if (childPane) layout = setPaneParent(layout, childPane.id, key);
    if (existing) return normalizeArrangement({ ...state, layout: focusPane(layout, existing.id) });
    const anchor = sideChatPanes(layout, key)[0];
    const next = split(layout, anchor?.id ?? layout.focusedPaneId, "left", parent);
    return next && restoreChildren({ ...state, layout: next });
  }

  const { target } = request;
  const existing = findPaneByTarget(layout, target);
  if (existing) return { ...state, layout: focusOpenedPane(layout, existing, target) };

  if (request.kind === "edge") {
    const next = split(layout, request.paneId, request.edge, target);
    if (!next) return null;
    return restoreChildren({
      ...state,
      layout: setPaneParent(next, next.focusedPaneId, request.parentKey),
    });
  }
  if (request.kind === "replace") {
    const pane = findPane(layout, request.paneId);
    return pane ? replace(pane, target) : null;
  }

  const focused = focusedPane(layout);
  const anchor =
    layout.cells.find((cell) => paneTargetKey(cell.target) === focused.parentKey) ?? focused;
  const key = paneTargetKey(target);
  const parked =
    !request.main &&
    state.parkedSideChats.find((entry) =>
      entry.sideChats.some((child) => paneTargetKey(child) === key),
    );
  if (parked) {
    const parent = findPaneByTarget(layout, parked.parent);
    if (parent) {
      const placed = placeChild(parked.parent, target, false);
      if (placed) return placed;
    } else {
      const restored = replace(anchor, parked.parent, target);
      const pane = findPaneByTarget(restored.layout, target);
      if (pane) return { ...restored, layout: focusPane(restored.layout, pane.id) };
    }
  }
  return replace(anchor, target);
}

export function closePaneWithSideChats(
  state: PaneArrangement,
  paneId: string,
  threadGone: boolean,
): { readonly arrangement: PaneArrangement; readonly closed: ClosePaneResult } | null {
  const pane = findPane(state.layout, paneId);
  if (!pane) return null;
  const parked = threadGone ? state : parkChildren(state, pane, () => null);
  const from = parked.layout.cells.length < 2 ? state : parked;
  const closed = closePane(from.layout, paneId);
  return closed
    ? { arrangement: normalizeArrangement({ ...from, layout: closed.layout }), closed }
    : null;
}
