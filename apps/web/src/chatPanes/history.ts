import * as Equal from "effect/Equal";
import {
  closeOtherPanes,
  findPane,
  findPaneByTarget,
  focusPane,
  orderedPanes,
  type PaneLayout,
  type PaneLayoutSize,
  paneLayoutFits,
  paneTargetKey,
  sideChatPanes,
} from "./layout";
import {
  closePaneWithSideChats,
  normalizeArrangement,
  type PaneArrangement,
  placePane,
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
  const parentKey = before
    ? findPaneByTarget(before, record.target)?.parentKey
    : record.sideChatOf && paneTargetKey(record.sideChatOf);
  const parent = parentKey && layout.cells.find((cell) => paneTargetKey(cell.target) === parentKey);
  const firstChild = sideChatPanes(layout, paneTargetKey(record.target))[0];
  const sibling = parentKey && (sideChatPanes(layout, parentKey).at(-1) ?? parent);
  const anchor = firstChild || sibling || findPane(layout, record.besidePaneId);
  const opened = placePane(
    state,
    {
      kind: "edge",
      target: record.target,
      paneId: anchor?.id ?? layout.focusedPaneId,
      edge: firstChild ? "left" : sibling ? "right" : record.edge,
      ...(parentKey ? { parentKey } : {}),
    },
    workspace,
    createId,
  );
  return opened === "blocked" ? null : opened;
}
