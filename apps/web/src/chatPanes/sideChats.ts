import type { ScopedThreadRef } from "@supaterm/contracts/environment";

import type { DraftId } from "../draftId";
import type { ThreadRouteTarget } from "../threadRoutes";
import {
  closePane,
  type ClosePaneResult,
  findPane,
  findPaneByTarget,
  focusedPane,
  focusPane,
  orderedPanes,
  type PaneCell,
  type PaneEdge,
  type PaneLayout,
  type PaneLayoutSize,
  paneLayoutFits,
  paneTargetKey,
  replacePaneTarget,
  sideChatPanes,
  splitPane,
  setPaneParent,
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

interface Placement {
  readonly workspace: PaneLayoutSize | null;
  readonly createId: () => string;
  readonly draftThread?: DraftThread;
}

interface PaneSlot {
  readonly paneId: string;
  readonly edge: PaneEdge;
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
      if (!visible.parent) {
        const parent = findPaneByTarget(layout, entry.parent);
        layout = setPaneParent(layout, visible.id, parent?.parent ?? entry.parent);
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
  draftThread?: DraftThread,
  keepPaneId?: string,
): PaneArrangement {
  const children = sideChatPanes(state.layout, pane.target).filter(
    (child) => child.id !== keepPaneId,
  );
  if (!children.length) return state;
  const layout = children.reduce(
    (current, cell) => closePane(current, cell.id)?.layout ?? current,
    state.layout,
  );
  const targets = children.map(({ target }) => {
    const threadRef = target.kind === "draft" ? draftThread?.(target.draftId) : null;
    return threadRef ? { kind: "server" as const, threadRef } : target;
  });
  return { layout, parkedSideChats: parkUnder(state.parkedSideChats, pane.target, targets) };
}

/** Keeps every side chat on screen, except the one in `keepPaneId`, to reopen with its parent. */
export function parkSideChatPanes(state: PaneArrangement, keepPaneId: string) {
  return orderedPanes(state.layout).reduceRight(
    (parked, { id, parent, target }) =>
      parent && id !== keepPaneId ? parkUnder(parked, parent, [target]) : parked,
    state.parkedSideChats,
  );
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

export function familySlot(
  layout: PaneLayout,
  target: ThreadRouteTarget,
  parent?: ThreadRouteTarget,
): PaneSlot | null {
  const firstChild = sideChatPanes(layout, target)[0];
  if (firstChild) return { paneId: firstChild.id, edge: "left" };
  if (!parent) return null;
  const anchor = sideChatPanes(layout, parent).at(-1) ?? findPaneByTarget(layout, parent);
  return anchor ? { paneId: anchor.id, edge: "right" } : null;
}

function split(
  layout: PaneLayout,
  { paneId, edge }: PaneSlot,
  target: ThreadRouteTarget,
  { workspace, createId }: Placement,
) {
  if (!workspace) return null;
  const id = createId();
  const next = splitPane(layout, paneId, edge, target, id, createId);
  return next && paneLayoutFits(next, workspace) ? { layout: next, id } : null;
}

function restoreChildren(
  from: PaneArrangement,
  paneId: string,
  options: Placement,
  requested?: ThreadRouteTarget,
): PaneArrangement {
  const pane = findPane(from.layout, paneId);
  if (!pane) return from;
  const key = paneTargetKey(pane.target);
  const entry = from.parkedSideChats.find((group) => paneTargetKey(group.parent) === key);
  let layout = from.layout;
  let lastOpened: string | undefined;
  for (const child of entry?.sideChats ?? []) {
    if (findPaneByTarget(layout, child)) continue;
    const slot = familySlot(layout, child, pane.target);
    const next = slot && split(layout, slot, child, options);
    if (!next) break;
    layout = setPaneParent(next.layout, next.id, pane.target);
    lastOpened = next.id;
  }
  if (requested && lastOpened && !findPaneByTarget(layout, requested)) {
    layout = setPaneParent(
      replacePaneTarget(layout, lastOpened, requested),
      lastOpened,
      pane.target,
    );
  }
  return normalizeArrangement({ ...from, layout: focusPane(layout, pane.id) });
}

export function openBeside(
  state: PaneArrangement,
  slot: PaneSlot,
  target: ThreadRouteTarget,
  options: Placement,
  parent?: ThreadRouteTarget,
): PaneArrangement | null {
  const existing = findPaneByTarget(state.layout, target);
  if (existing) return { ...state, layout: focusOpenedPane(state.layout, existing, target) };
  const next = split(state.layout, slot, target, options);
  if (!next) return null;
  const layout = setPaneParent(next.layout, next.id, parent);
  return restoreChildren({ ...state, layout }, next.id, options);
}

export function showInPane(
  state: PaneArrangement,
  pane: PaneCell,
  target: ThreadRouteTarget,
  options: Placement & {
    readonly background?: boolean;
    readonly promotion?: boolean;
    readonly requested?: ThreadRouteTarget;
  },
): PaneArrangement {
  const existing = findPaneByTarget(state.layout, target);
  if (existing) {
    return options.background
      ? state
      : { ...state, layout: focusOpenedPane(state.layout, existing, target) };
  }
  const keep = options.background ? state.layout.focusedPaneId : undefined;
  const parked = parkChildren(state, pane, options.draftThread, keep);
  let layout = replacePaneTarget(parked.layout, pane.id, target);
  let { parkedSideChats } = parked;
  if (options.promotion) layout = setPaneParent(layout, pane.id, pane.parent);
  else if (pane.parent) parkedSideChats = parkUnder(parkedSideChats, pane.parent, [pane.target]);
  if (keep || !options.workspace) {
    return normalizeArrangement({ layout: focusPane(layout, keep ?? pane.id), parkedSideChats });
  }
  return restoreChildren({ layout, parkedSideChats }, pane.id, options, options.requested);
}

function placeChild(
  state: PaneArrangement,
  { parent, sideChat, open }: SideChatRequest,
  options: Placement,
): PaneArrangement | "blocked" | null {
  const parentPane = findPaneByTarget(state.layout, parent);
  if (open === "citation" && !parentPane) return null;
  const root = parentPane?.parent ?? parent;
  const slot = familySlot(state.layout, sideChat, root) ?? {
    paneId: state.layout.focusedPaneId,
    edge: "right",
  };
  const shown = findPaneByTarget(state.layout, sideChat);
  const next = shown
    ? { layout: state.layout, id: shown.id }
    : split(state.layout, slot, sideChat, options);
  let { parkedSideChats } = state;
  let layout: PaneLayout;
  let id: string;
  if (next) {
    ({ layout, id } = next);
  } else {
    const siblings = sideChatPanes(state.layout, root);
    const last = siblings.findLast(
      (cell) => cell.id !== parentPane?.id && cell.target.kind !== "draft",
    );
    if (!last) return siblings.some((cell) => cell.target.kind === "draft") ? "blocked" : null;
    layout = replacePaneTarget(state.layout, last.id, sideChat);
    id = last.id;
    parkedSideChats = parkUnder(parkedSideChats, root, [last.target]);
  }
  layout = setPaneParent(layout, id, root);
  return normalizeArrangement({
    layout: focusPane(layout, open === "citation" && parentPane ? parentPane.id : id),
    parkedSideChats,
  });
}

export function openSideChat(
  state: PaneArrangement,
  request: SideChatRequest,
  options: Placement,
): PaneArrangement | "blocked" | null {
  if (request.open !== "parent") return placeChild(state, request, options);
  const { parent, sideChat } = request;
  const childPane = findPaneByTarget(state.layout, sideChat);
  const existing = findPaneByTarget(state.layout, parent);
  const layout = childPane
    ? setPaneParent(state.layout, childPane.id, existing?.parent ?? parent)
    : state.layout;
  if (existing) return normalizeArrangement({ ...state, layout: focusPane(layout, existing.id) });
  const slot = familySlot(layout, parent) ?? { paneId: layout.focusedPaneId, edge: "left" };
  return openBeside({ ...state, layout }, slot, parent, options);
}

export function routeToPane(
  state: PaneArrangement,
  target: ThreadRouteTarget,
  main: boolean,
  options: Placement,
): PaneArrangement | "blocked" {
  const { layout } = state;
  const existing = findPaneByTarget(layout, target);
  if (existing) return { ...state, layout: focusOpenedPane(layout, existing, target) };
  const focused = focusedPane(layout);
  const anchor = (focused.parent && findPaneByTarget(layout, focused.parent)) ?? focused;
  if (main) return showInPane(state, anchor, target, { ...options, workspace: null });
  const key = paneTargetKey(target);
  if (focused.parent && paneTargetKey(focused.parent) === key) {
    const slot = familySlot(layout, target);
    const restored = slot && openBeside(state, slot, target, options);
    if (restored) return restored;
  }
  const parked = state.parkedSideChats.find((entry) =>
    entry.sideChats.some((child) => paneTargetKey(child) === key),
  );
  if (parked) {
    const parent = findPaneByTarget(layout, parked.parent);
    if (parent) {
      const placed = placeChild(
        state,
        { parent: parked.parent, sideChat: target, open: "child" },
        options,
      );
      if (placed) return placed;
    } else {
      const restored = showInPane(state, anchor, parked.parent, { ...options, requested: target });
      const pane = findPaneByTarget(restored.layout, target);
      if (pane) return { ...restored, layout: focusPane(restored.layout, pane.id) };
    }
  }
  return showInPane(state, anchor, target, options);
}

export function closePaneWithSideChats(
  state: PaneArrangement,
  paneId: string,
  keepChildren = false,
): { readonly arrangement: PaneArrangement; readonly closed: ClosePaneResult } | null {
  const pane = findPane(state.layout, paneId);
  if (!pane) return null;
  const parked = keepChildren ? state : parkChildren(state, pane);
  const from = parked.layout.cells.length < 2 ? state : parked;
  const closed = closePane(from.layout, paneId);
  return closed
    ? { arrangement: normalizeArrangement({ ...from, layout: closed.layout }), closed }
    : null;
}
