import * as Equal from "effect/Equal";
import type { ThreadRouteTarget } from "../threadRoutes";
import {
  closeOtherPanes,
  closePane,
  findPane,
  findPaneByTarget,
  focusPane,
  focusedPane,
  orderedPanes,
  type PaneCell,
  type PaneLayout,
  type PaneLayoutSize,
  paneLayoutFits,
  paneTargetKey,
  replacePaneTarget,
  setPaneParent,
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

function matchesAfterClose(state: PaneArrangement, before: PaneLayout) {
  const expected = closePaneWithSideChats(
    { layout: before, parkedSideChats: [] },
    before.focusedPaneId,
  )?.arrangement;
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

function restoreWithSurvivor(layout: PaneLayout, kept: PaneCell) {
  const previous = findPaneByTarget(layout, kept.target);
  if (previous && previous.id !== kept.id) {
    return {
      ...layout,
      cells: layout.cells.map((cell) => {
        if (cell.id === previous.id) return { ...cell, id: kept.id };
        if (cell.id === kept.id) return { ...cell, id: previous.id };
        return cell;
      }),
    };
  }
  return setPaneParent(replacePaneTarget(layout, kept.id, kept.target), kept.id, kept.parent);
}

export function reopenPane(
  state: PaneArrangement,
  record: ClosedPaneRecord,
  measured: PaneLayoutSize | null,
  createId: () => string,
): PaneArrangement | null {
  const { layout } = state;
  const workspace = measured ?? { width: Infinity, height: Infinity };
  if (record.kind === "layout") {
    const kept = focusedPane(layout);
    if (
      layout.cells.length !== 1 ||
      kept.id !== record.layout.focusedPaneId ||
      !paneLayoutFits(record.layout, workspace)
    ) {
      return null;
    }
    return normalizeArrangement({
      layout: restoreWithSurvivor(record.layout, kept),
      parkedSideChats: [...(record.parkedSideChats ?? []), ...state.parkedSideChats],
    });
  }
  const existing = findPaneByTarget(layout, record.target);
  if (existing) return { ...state, layout: focusPane(layout, existing.id) };
  const before = record.previous;
  if (before && matchesAfterClose(state, before)) {
    return paneLayoutFits(before, workspace)
      ? normalizeArrangement({ ...state, layout: before })
      : null;
  }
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
