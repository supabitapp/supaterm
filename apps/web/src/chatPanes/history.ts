import * as Equal from "effect/Equal";
import type { ThreadRouteTarget } from "../threadRoutes";
import {
  closeOtherPanes,
  closePane,
  findPane,
  findPaneByTarget,
  focusPane,
  orderedPanes,
  type PaneLayout,
  type PaneLayoutSize,
  paneLayoutFits,
  paneTargetKey,
  withPaneParent,
} from "./layout";
import {
  closePaneWithSideChats,
  normalizeArrangement,
  type PaneArrangement,
  familySlot,
  openBeside,
  type ParkedSideChats,
} from "./sideChats";
import type { ClosedPaneRecord } from "./store";

function comparableLayout(layout: PaneLayout) {
  return {
    cells: orderedPanes(layout),
    columns: layout.columns.map((track) => track.size),
    rows: layout.rows.map((track) => track.size),
  };
}

function matchesAfterClose(state: PaneArrangement, before: PaneLayout, bulk: boolean) {
  const expected = bulk
    ? { layout: closeOtherPanes(before, before.focusedPaneId), parkedSideChats: [] }
    : closePaneWithSideChats({ layout: before, parkedSideChats: [] }, before.focusedPaneId, false)
        ?.arrangement;
  if (
    !expected ||
    !Equal.equals(comparableLayout(expected.layout), comparableLayout(state.layout))
  ) {
    return false;
  }
  return expected.parkedSideChats.every(({ parent, sideChats }) => {
    const current = state.parkedSideChats.find(
      (entry) => paneTargetKey(entry.parent) === paneTargetKey(parent),
    );
    return Equal.equals(current?.sideChats.slice(0, sideChats.length), sideChats);
  });
}

export function reopenPane(
  state: PaneArrangement,
  record: ClosedPaneRecord,
  workspace: PaneLayoutSize | null,
  createId: () => string,
): PaneArrangement | null {
  const { layout } = state;
  if (record.kind === "pane") {
    const existing = findPaneByTarget(layout, record.target);
    if (existing) return { ...state, layout: focusPane(layout, existing.id) };
  }
  if (!workspace) return null;
  const before = record.kind === "layout" ? record.layout : record.previous;
  if (before && matchesAfterClose(state, before, record.kind === "layout")) {
    if (!paneLayoutFits(before, workspace)) return null;
    return normalizeArrangement({
      layout: before,
      parkedSideChats:
        record.kind === "layout" && record.parkedSideChats
          ? [...record.parkedSideChats, ...state.parkedSideChats]
          : state.parkedSideChats,
    });
  }
  if (record.kind === "layout") return null;
  const parent = before ? findPaneByTarget(before, record.target)?.parent : record.sideChatOf;
  const slot = familySlot(layout, record.target, parent) ?? {
    paneId: findPane(layout, record.besidePaneId)?.id ?? layout.focusedPaneId,
    edge: record.edge,
  };
  return openBeside(state, slot, record.target, { workspace, createId }, parent);
}

export function closeOtherPanesWithHistory(state: PaneArrangement, paneId: string) {
  const { layout, parkedSideChats } = state;
  const families = new Set(layout.cells.map((cell) => paneTargetKey(cell.parent ?? cell.target)));
  const affected = (entry: ParkedSideChats) => families.has(paneTargetKey(entry.parent));
  return {
    layout: closeOtherPanes(layout, paneId),
    parkedSideChats: parkedSideChats.filter((entry) => !affected(entry)),
    record: {
      kind: "layout" as const,
      layout: focusPane(layout, paneId),
      parkedSideChats: parkedSideChats.filter(affected),
      closedAt: Date.now(),
    },
  };
}

interface PaneHistory {
  readonly layout: PaneLayout | null;
  readonly parkedSideChats: ReadonlyArray<ParkedSideChats>;
  readonly closed: ReadonlyArray<ClosedPaneRecord>;
}

export function mapClosedPanes(
  closed: PaneHistory["closed"],
  edit: {
    layout: (layout: PaneLayout) => PaneLayout | null;
    parked?: (parked: PaneHistory["parkedSideChats"]) => PaneHistory["parkedSideChats"];
    target?: (target: ThreadRouteTarget) => ThreadRouteTarget | null;
    keepParent?: (child: ThreadRouteTarget, parent: ThreadRouteTarget) => boolean;
  },
) {
  return closed.flatMap((record): ClosedPaneRecord[] => {
    if (record.kind === "layout") {
      const layout = edit.layout(record.layout);
      if (!layout || layout.cells.length < 2) return [];
      return [
        {
          ...record,
          layout,
          ...(record.parkedSideChats && edit.parked
            ? { parkedSideChats: edit.parked(record.parkedSideChats) }
            : {}),
        },
      ];
    }
    const { previous, sideChatOf, ...rest } = record;
    const target = edit.target ? edit.target(record.target) : record.target;
    if (!target) return [];
    const snapshot = previous && edit.layout(previous);
    if (previous && !snapshot) return [];
    return [
      {
        ...rest,
        target,
        ...(sideChatOf && (!edit.keepParent || edit.keepParent(target, sideChatOf))
          ? { sideChatOf }
          : {}),
        ...(snapshot ? { previous: snapshot } : {}),
      },
    ];
  });
}

export function removeSideChatTies(
  state: PaneHistory,
  target: ThreadRouteTarget,
  reason: "deleted" | "promoted",
): PaneHistory {
  const key = paneTargetKey(target);
  const matches = (value: ThreadRouteTarget) => paneTargetKey(value) === key;
  const deleted = reason === "deleted";
  const keepParent = (child: ThreadRouteTarget, parent: ThreadRouteTarget) =>
    !matches(child) && (!deleted || !matches(parent));
  const clean = (layout: PaneLayout) => {
    const pane = deleted && findPaneByTarget(layout, target);
    const remaining = (pane && closePane(layout, pane.id)?.layout) || layout;
    return {
      ...remaining,
      cells: remaining.cells.map((cell) =>
        cell.parent && !keepParent(cell.target, cell.parent)
          ? withPaneParent(cell, undefined)
          : cell,
      ),
    };
  };
  const parked = (entries: PaneHistory["parkedSideChats"]) =>
    entries.flatMap((entry) => {
      if (deleted && matches(entry.parent)) return [];
      const sideChats = entry.sideChats.filter((chat) => !matches(chat));
      return sideChats.length ? [{ ...entry, sideChats }] : [];
    });
  return {
    layout: state.layout && clean(state.layout),
    parkedSideChats: parked(state.parkedSideChats),
    closed: mapClosedPanes(state.closed, {
      layout: clean,
      parked,
      target: (chat) => (deleted && matches(chat) ? null : chat),
      keepParent,
    }),
  };
}

export function promoteParkedDraft(
  state: PaneHistory,
  draft: ThreadRouteTarget,
  thread: ThreadRouteTarget,
) {
  const key = paneTargetKey(draft);
  const promote = (value: ThreadRouteTarget) => (paneTargetKey(value) === key ? thread : value);
  const parked = (entries: PaneHistory["parkedSideChats"]) =>
    entries.map(({ parent, sideChats }) => ({ parent, sideChats: sideChats.map(promote) }));
  const snapshot = (layout: PaneLayout) => ({
    ...layout,
    cells: layout.cells.map((cell) => ({ ...cell, target: promote(cell.target) })),
  });
  const parkedSideChats = parked(state.parkedSideChats);
  return {
    ...(state.layout
      ? normalizeArrangement({ layout: state.layout, parkedSideChats })
      : { parkedSideChats }),
    closed: mapClosedPanes(state.closed, { layout: snapshot, parked, target: promote }),
  };
}
