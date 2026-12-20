import { EnvironmentId, ThreadId, ScopedThreadRef } from "@supaterm/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { DraftId } from "../draftId";
import { resolveStorage, type StateStorage } from "../lib/storage";
import { randomUUID } from "../lib/utils";
import type { ThreadRouteTarget } from "../threadRoutes";
import {
  closeOtherPanes,
  closePane,
  createPaneLayout,
  equalizePaneLayout,
  findPane,
  findPaneByTarget,
  findPromotedDraftPane,
  focusAdjacentPane,
  focusPane,
  isValidPaneLayout,
  movePane,
  orderedPanes,
  type PaneEdge,
  type PaneLayout,
  type PaneLayoutSize,
  paneTargetKey,
  replacePaneTarget,
  setTrackSizes,
  swapPanes,
  withPaneParent,
} from "./layout";
import {
  closePaneWithSideChats,
  type DraftThread,
  normalizeArrangement,
  type ParkedSideChats,
  placePane,
  setPaneParent,
  type SideChatRequest,
} from "./sideChats";
import { reopenPane } from "./history";

const STORAGE_KEY = "supaterm:chat-panes:v1";
const MAX_CLOSED_RECORDS = 20;

const PaneTargetSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("linked"),
    target: Schema.Struct({
      viaEnvironmentId: EnvironmentId,
      environmentId: EnvironmentId,
      threadId: ThreadId,
      autoConnect: Schema.optionalKey(Schema.Boolean),
      label: Schema.optionalKey(Schema.String),
      title: Schema.optionalKey(Schema.NullOr(Schema.String)),
    }),
  }),

  Schema.Struct({ kind: Schema.Literal("server"), threadRef: ScopedThreadRef }),
  Schema.Struct({ kind: Schema.Literal("draft"), draftId: DraftId }),
]);
const PaneTrackSchema = Schema.Struct({ id: Schema.String, size: Schema.Finite });
const PaneLayoutSchema = Schema.Struct({
  columns: Schema.Array(PaneTrackSchema),
  rows: Schema.Array(PaneTrackSchema),
  cells: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      target: PaneTargetSchema,
      column: Schema.Number,
      columnSpan: Schema.Number,
      row: Schema.Number,
      rowSpan: Schema.Number,
      sideChatOf: Schema.optionalKey(Schema.String),
      parentKey: Schema.optionalKey(Schema.String),
    }),
  ),
  focusedPaneId: Schema.String,
});
const ParkedSideChatsSchema = Schema.Struct({
  parent: PaneTargetSchema,
  sideChats: Schema.Array(PaneTargetSchema),
});
const ClosedPaneRecordSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("pane"),
    target: PaneTargetSchema,
    previous: Schema.optionalKey(PaneLayoutSchema),
    besidePaneId: Schema.String,
    edge: Schema.Literals(["left", "right", "top", "bottom"]),
    /** The parent thread of a side chat's pane, to tie it again when it reopens. */
    sideChatOf: Schema.optionalKey(PaneTargetSchema),
    closedAt: Schema.Number,
  }),
  Schema.Struct({
    kind: Schema.Literal("layout"),
    layout: PaneLayoutSchema,
    parkedSideChats: Schema.optionalKey(Schema.Array(ParkedSideChatsSchema)),
    closedAt: Schema.Number,
  }),
]);
const PersistedChatPaneState = Schema.Struct({
  layout: Schema.NullOr(PaneLayoutSchema),
  closed: Schema.Array(ClosedPaneRecordSchema),
  parkedSideChats: Schema.optionalKey(Schema.Array(ParkedSideChatsSchema)),
});
const decodePersistedChatPaneState = Schema.decodeUnknownOption(PersistedChatPaneState);

export type ClosedPaneRecord = typeof ClosedPaneRecordSchema.Type;

/**
 * Reads this tab's own copy first so a reload restores its arrangement, and
 * falls back to the last arrangement any tab saved: a new tab, or a desktop
 * relaunch, which clears session storage. Writes go to both.
 */
function createPaneStorage(): StateStorage {
  const session = resolveStorage(typeof window !== "undefined" ? window.sessionStorage : undefined);
  const local = resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined);
  return {
    getItem: (name) => {
      const own = session.getItem(name);
      if (typeof own === "string") return own;
      const shared = local.getItem(name);
      // Seed this tab so a later reload keeps it, even if another tab saves after.
      if (typeof shared === "string") session.setItem(name, shared);
      return shared;
    },
    setItem: (name, value) => {
      session.setItem(name, value);
      local.setItem(name, value);
    },
    removeItem: (name) => {
      session.removeItem(name);
      local.removeItem(name);
    },
  };
}

/** How the URL should follow a focus change: an open adds history, a click does not. */
export type PaneHistoryMode = "push" | "replace";

interface ChatPaneState {
  layout: PaneLayout | null;
  closed: ReadonlyArray<ClosedPaneRecord>;
  /** Side chats whose parent left the screen, newest parent first, to reopen when it returns. */
  parkedSideChats: ReadonlyArray<ParkedSideChats>;
  historyMode: PaneHistoryMode;
  /** Set while the user picks a thread to open beside the focused pane. */
  openToSide: { readonly paneId: string; readonly edge: PaneEdge } | null;
  /**
   * The route names the focused pane's thread. With an open-to-side request
   * armed, a thread that is not on screen opens in a new pane instead. A draft's
   * own thread, per `draftThread`, stays in the draft's pane.
   */
  reconcileRoute: (
    target: ThreadRouteTarget,
    workspace: PaneLayoutSize | null,
    draftThread?: DraftThread,
    main?: boolean,
  ) => "opened" | "blocked";
  /** The next thread opened from anywhere lands beside the focused pane. */
  requestOpenToSide: (edge: PaneEdge) => void;
  cancelOpenToSide: () => void;
  focus: (paneId: string) => void;
  focusAdjacent: (offset: 1 | -1) => void;
  focusIndex: (index: number) => boolean;
  split: (
    paneId: string,
    edge: PaneEdge,
    target: ThreadRouteTarget,
    workspace: PaneLayoutSize | null,
  ) => string | null;
  openSideChat: (
    request: SideChatRequest,
    workspace: PaneLayoutSize | null,
  ) => "opened" | "blocked" | "main";
  /** Unties a side chat that became a full thread, so it stays when its parent leaves. */
  unlinkSideChat: (sideChat: ThreadRouteTarget) => void;
  promoteParkedDraft: (draftId: DraftId, threadRef: ScopedThreadRef) => void;
  replace: (paneId: string, target: ThreadRouteTarget, workspace: PaneLayoutSize | null) => void;
  /** Swaps a pane's thread without moving the URL, for a background draft that was promoted. */
  retarget: (paneId: string, target: ThreadRouteTarget) => void;
  /** Closes a pane; `remember: false` skips reopen history, for a thread that no longer exists. */
  close: (paneId: string, options?: { readonly remember?: boolean }) => boolean;
  closeOthers: (paneId: string) => void;
  move: (paneId: string, targetPaneId: string, edge: PaneEdge) => void;
  swap: (paneId: string, otherPaneId: string) => void;
  setTrackSizes: (sizes: {
    readonly columns?: Record<string, number>;
    readonly rows?: Record<string, number>;
  }) => void;
  equalize: () => void;
  /** Restores the most recent closed pane or arrangement; returns false when there is none. */
  reopenClosed: (workspace: PaneLayoutSize | null, since?: number) => boolean;
}

function remember(
  closed: ReadonlyArray<ClosedPaneRecord>,
  record: ClosedPaneRecord,
): ReadonlyArray<ClosedPaneRecord> {
  return [record, ...closed].slice(0, MAX_CLOSED_RECORDS);
}

function restoreLayout(saved: typeof PaneLayoutSchema.Type): PaneLayout {
  if (!saved.cells.some((cell) => cell.sideChatOf !== undefined)) return saved;
  return {
    ...saved,
    cells: saved.cells.map(({ sideChatOf, ...cell }) => {
      const parent = sideChatOf ? findPane(saved, sideChatOf) : null;
      return parent ? withPaneParent(cell, paneTargetKey(parent.target)) : cell;
    }),
  };
}

function withoutParked(parked: readonly ParkedSideChats[], key: string, deleted: boolean) {
  return parked.flatMap((entry) => {
    if (deleted && paneTargetKey(entry.parent) === key) return [];
    const sideChats = entry.sideChats.filter((target) => paneTargetKey(target) !== key);
    return sideChats.length === 0 ? [] : [{ ...entry, sideChats }];
  });
}

function forgetThread(state: ChatPaneState, target: ThreadRouteTarget, deleted: boolean) {
  const key = paneTargetKey(target);
  const clean = (layout: PaneLayout) => {
    if (!deleted) {
      const pane = findPaneByTarget(layout, target);
      return pane ? setPaneParent(layout, pane.id, undefined) : layout;
    }
    return {
      ...layout,
      cells: layout.cells.map((cell) =>
        cell.parentKey === key ? withPaneParent(cell, undefined) : cell,
      ),
    };
  };
  const cleanSnapshot = (layout: PaneLayout) => {
    const removed = deleted && findPaneByTarget(layout, target);
    const remaining = removed ? closePane(layout, removed.id)?.layout : layout;
    return remaining && clean(remaining);
  };
  const closed = state.closed.flatMap((record): ClosedPaneRecord[] => {
    if (record.kind === "layout") {
      const layout = cleanSnapshot(record.layout);
      if (!layout || layout.cells.length < 2) return [];
      return [
        {
          ...record,
          layout,
          ...(record.parkedSideChats
            ? { parkedSideChats: withoutParked(record.parkedSideChats, key, deleted) }
            : {}),
        },
      ];
    }
    const { previous, sideChatOf, ...rest } = record;
    if (deleted && paneTargetKey(record.target) === key) return [];
    const snapshot = previous && cleanSnapshot(previous);
    return [
      {
        ...rest,
        ...(sideChatOf && paneTargetKey(record.target) !== key && paneTargetKey(sideChatOf) !== key
          ? { sideChatOf }
          : {}),
        ...(snapshot ? { previous: snapshot } : {}),
      },
    ];
  });
  return {
    layout: state.layout && clean(state.layout),
    parkedSideChats: withoutParked(state.parkedSideChats, key, deleted),
    closed,
  };
}

function retarget(layout: PaneLayout, paneId: string, target: ThreadRouteTarget) {
  if (findPane(layout, paneId)?.target.kind !== "draft" || target.kind !== "server")
    return replacePaneTarget(layout, paneId, target);
  return {
    ...layout,
    cells: layout.cells.map((cell) => (cell.id === paneId ? { ...cell, target } : cell)),
  };
}

export const useChatPaneStore = create<ChatPaneState>()(
  persist(
    (set, get) => ({
      layout: null,
      closed: [],
      parkedSideChats: [],
      historyMode: "replace",
      openToSide: null,
      reconcileRoute: (target, workspace, draftThread = () => null, main = false) => {
        const { layout, parkedSideChats, openToSide } = get();
        const reset = { openToSide: null, historyMode: "replace" } as const;
        const draft = layout && findPromotedDraftPane(layout, target, draftThread);
        if (!layout || (draft && !findPaneByTarget(layout, target))) {
          const next =
            layout && draft
              ? focusPane(retarget(layout, draft.id, target), draft.id)
              : createPaneLayout(target, randomUUID);
          set({ ...reset, ...normalizeArrangement({ layout: next, parkedSideChats }) });
          return "opened";
        }
        const from = { layout, parkedSideChats };
        const split =
          openToSide &&
          placePane(from, { kind: "edge", target, ...openToSide }, workspace, randomUUID);
        const placed =
          split ??
          placePane(from, { kind: "route", target, main }, workspace, randomUUID, draftThread);
        if (!placed || placed === "blocked") {
          if (openToSide) set(reset);
          return "blocked";
        }
        if (placed.layout !== layout || openToSide) set({ ...reset, ...placed });
        return "opened";
      },
      requestOpenToSide: (edge) =>
        set(({ layout }) => ({
          openToSide: layout ? { paneId: layout.focusedPaneId, edge } : null,
        })),
      cancelOpenToSide: () => set((state) => (state.openToSide ? { openToSide: null } : state)),
      focus: (paneId) =>
        set((state) => {
          if (!state.layout) return state;
          const layout = focusPane(state.layout, paneId);
          return layout === state.layout ? state : { layout, historyMode: "replace" };
        }),
      focusAdjacent: (offset) =>
        set((state) =>
          state.layout
            ? { layout: focusAdjacentPane(state.layout, offset), historyMode: "replace" }
            : state,
        ),
      focusIndex: (index) => {
        const layout = get().layout;
        const pane = layout ? orderedPanes(layout)[index] : undefined;
        if (!layout || !pane) return false;
        set({ layout: focusPane(layout, pane.id), historyMode: "replace" });
        return true;
      },
      split: (paneId, edge, target, workspace) => {
        const { layout, parkedSideChats } = get();
        if (!layout) return null;
        const placed = placePane(
          { layout, parkedSideChats },
          { kind: "edge", target, paneId, edge },
          workspace,
          randomUUID,
        );
        if (!placed || placed === "blocked") return null;
        set({ ...placed, historyMode: "push" });
        return placed.layout.focusedPaneId;
      },
      openSideChat: (request, workspace) => {
        const { layout, parkedSideChats } = get();
        if (!layout) return "main";
        const placed = placePane(
          { layout, parkedSideChats },
          { kind: "side", ...request },
          workspace,
          randomUUID,
        );
        if (!placed) return "main";
        if (placed === "blocked") return "blocked";
        set({ ...placed, historyMode: request.open === "citation" ? "replace" : "push" });
        return "opened";
      },
      unlinkSideChat: (target) => set((state) => forgetThread(state, target, false)),
      promoteParkedDraft: (draftId, threadRef) =>
        set((state) => {
          const target = { kind: "server" as const, threadRef };
          const promote = (value: ThreadRouteTarget) =>
            value.kind === "draft" && value.draftId === draftId ? target : value;
          const groups = (parked: readonly ParkedSideChats[]) =>
            parked.map((entry) => ({
              parent: entry.parent,
              sideChats: entry.sideChats.map(promote),
            }));
          const snapshot = (layout: PaneLayout) => ({
            ...layout,
            cells: layout.cells.map((cell) => ({ ...cell, target: promote(cell.target) })),
          });
          const parkedSideChats = groups(state.parkedSideChats);
          return {
            ...(state.layout
              ? normalizeArrangement({ layout: state.layout, parkedSideChats })
              : { parkedSideChats }),
            closed: state.closed.map((record) =>
              record.kind === "layout"
                ? {
                    ...record,
                    layout: snapshot(record.layout),
                    ...(record.parkedSideChats
                      ? { parkedSideChats: groups(record.parkedSideChats) }
                      : {}),
                  }
                : {
                    ...record,
                    target: promote(record.target),
                    ...(record.previous ? { previous: snapshot(record.previous) } : {}),
                  },
            ),
          };
        }),
      replace: (paneId, target, workspace) =>
        set(({ layout, parkedSideChats }) => {
          if (!layout) return {};
          const placed = placePane(
            { layout, parkedSideChats },
            { kind: "replace", target, paneId },
            workspace,
            randomUUID,
          );
          return placed && placed !== "blocked" ? { ...placed, historyMode: "push" } : {};
        }),
      retarget: (paneId, target) =>
        set((state) => {
          const { layout, parkedSideChats } = state;
          if (!layout || !findPane(layout, paneId) || findPaneByTarget(layout, target))
            return state;
          return normalizeArrangement({
            layout: retarget(layout, paneId, target),
            parkedSideChats,
          });
        }),
      close: (paneId, options) => {
        const state = get();
        const { layout, closed, parkedSideChats } = state;
        const cell = layout ? findPane(layout, paneId) : null;
        if (!layout || !cell) return false;
        const gone = options?.remember === false;
        const result = closePaneWithSideChats({ layout, parkedSideChats }, paneId, gone);
        if (gone) {
          const remaining = result ? { ...state, ...result.arrangement } : state;
          set({ ...forgetThread(remaining, cell.target, true), historyMode: "replace" });
          return result !== null;
        }
        if (!result) return false;
        set({
          ...result.arrangement,
          closed: remember(closed, {
            kind: "pane",
            target: cell.target,
            previous: focusPane(layout, paneId),
            besidePaneId: result.closed.reopenBeside.paneId,
            edge: result.closed.reopenBeside.edge,
            closedAt: Date.now(),
          }),
          historyMode: "replace",
        });
        return true;
      },
      closeOthers: (paneId) => {
        const { layout, closed, parkedSideChats } = get();
        if (!layout || layout.cells.length < 2 || !findPane(layout, paneId)) return;
        const families = new Set(
          layout.cells.map((cell) => cell.parentKey ?? paneTargetKey(cell.target)),
        );
        const affected = (entry: ParkedSideChats) => families.has(paneTargetKey(entry.parent));
        const next = closeOtherPanes(layout, paneId);
        set({
          layout: next,
          parkedSideChats: parkedSideChats.filter((entry) => !affected(entry)),
          closed: remember(closed, {
            kind: "layout",
            layout: focusPane(layout, paneId),
            parkedSideChats: parkedSideChats.filter(affected),
            closedAt: Date.now(),
          }),
          historyMode: "replace",
        });
      },
      move: (paneId, targetPaneId, edge) =>
        set((state) => {
          if (!state.layout) return state;
          const layout = movePane(state.layout, paneId, targetPaneId, edge, randomUUID);
          return layout ? { layout, historyMode: "replace" } : state;
        }),
      swap: (paneId, otherPaneId) =>
        set((state) =>
          state.layout
            ? { layout: swapPanes(state.layout, paneId, otherPaneId), historyMode: "replace" }
            : state,
        ),
      setTrackSizes: (sizes) =>
        set((state) => {
          if (!state.layout) return state;
          const layout = setTrackSizes(state.layout, sizes);
          return layout === state.layout ? state : { layout };
        }),
      equalize: () =>
        set((state) => (state.layout ? { layout: equalizePaneLayout(state.layout) } : state)),
      reopenClosed: (workspace, since = 0) => {
        const { layout, closed, parkedSideChats } = get();
        if (!layout) return false;
        for (const record of closed) {
          if (record.closedAt < since) break;
          const restored = reopenPane({ layout, parkedSideChats }, record, workspace, randomUUID);
          if (!restored) continue;
          set({
            ...restored,
            closed: closed.filter((entry) => entry !== record),
            historyMode: "push",
          });
          return true;
        }
        return false;
      },
    }),
    {
      name: STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(createPaneStorage),
      partialize: ({ layout, closed, parkedSideChats }) => ({ layout, closed, parkedSideChats }),
      merge: (persisted, current) => {
        const decoded = Option.getOrNull(decodePersistedChatPaneState(persisted));
        if (!decoded) return current;
        const layout = decoded.layout && restoreLayout(decoded.layout);
        const parkedSideChats = decoded.parkedSideChats ?? [];
        return {
          ...current,
          ...(layout && isValidPaneLayout(layout)
            ? normalizeArrangement({ layout, parkedSideChats })
            : { layout: null, parkedSideChats }),
          closed: decoded.closed
            .flatMap((record): ClosedPaneRecord[] => {
              if (record.kind === "layout") {
                const saved = restoreLayout(record.layout);
                return isValidPaneLayout(saved) ? [{ ...record, layout: saved }] : [];
              }
              if (!record.previous) return [record];
              const previous = restoreLayout(record.previous);
              return isValidPaneLayout(previous) ? [{ ...record, previous }] : [];
            })
            .slice(0, MAX_CLOSED_RECORDS),
        };
      },
    },
  ),
);

export function isThreadShownInSplit(threadRef: ScopedThreadRef): boolean {
  const { layout } = useChatPaneStore.getState();
  return (
    layout !== null &&
    layout.cells.length > 1 &&
    findPaneByTarget(layout, { kind: "server", threadRef }) !== null
  );
}

/**
 * Closes the split pane showing a thread, for a thread archived or deleted from
 * anywhere. Returns false when the thread is not in a split, so the caller keeps
 * its single-view behavior.
 */
export function closePaneShowingThread(
  threadRef: ScopedThreadRef,
  options: { readonly remember: boolean; readonly onlyInBackground?: boolean },
): boolean {
  const { layout, close } = useChatPaneStore.getState();
  const target = { kind: "server" as const, threadRef };
  const pane = layout && findPaneByTarget(layout, target);
  if (!options.remember && !pane) {
    useChatPaneStore.setState((state) => forgetThread(state, target, true));
  }
  if (!layout) return false;
  if (!pane || (options.onlyInBackground && pane.id === layout.focusedPaneId)) return false;
  return close(pane.id, { remember: options.remember });
}
