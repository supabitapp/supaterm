import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { ScopedThreadRef } from "@supaterm/contracts/environment";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { DraftId } from "../draftId";
import { resolveStorage, type StateStorage } from "../lib/storage";
import { randomUUID } from "../lib/utils";
import { isThreadPoppedOut } from "../threadPopoutStore";
import type { ThreadRouteTarget } from "../threadRoutes";
import {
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
  setTrackSizes,
  swapPanes,
  withPaneParent,
} from "./layout";
import {
  closePaneWithSideChats,
  type DraftThread,
  normalizeArrangement,
  type ParkedSideChats,
  openBeside,
  openSideChat,
  parkSideChatPanes,
  showInPane,
  routeToPane,
  type SideChatRequest,
} from "./sideChats";
import {
  closeOtherPanesWithHistory,
  mapClosedPanes,
  promoteParkedDraft,
  removeSideChatTies,
  reopenPane,
} from "./history";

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
      parent: Schema.optionalKey(PaneTargetSchema),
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
  /** Unties a side chat that became a full thread; the focused pane also takes the workspace. */
  promoteSideChat: (threadRef: ScopedThreadRef) => void;
  promoteParkedDraft: (draftId: DraftId, threadRef: ScopedThreadRef) => void;
  replace: (paneId: string, target: ThreadRouteTarget, workspace: PaneLayoutSize | null) => void;
  /** Swaps a pane's thread without moving the URL, for a background draft that was promoted. */
  retarget: (paneId: string, target: ThreadRouteTarget) => void;
  forgetThread: (target: ThreadRouteTarget) => boolean;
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
      return parent ? withPaneParent(cell, parent.target) : cell;
    }),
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
        if (!layout) {
          set({
            ...reset,
            ...normalizeArrangement({
              layout: createPaneLayout(target, randomUUID),
              parkedSideChats,
            }),
          });
          return "opened";
        }
        const from = { layout, parkedSideChats };
        const options = { workspace, createId: randomUUID, draftThread };
        const draft = findPromotedDraftPane(layout, target, draftThread);
        const placed = draft
          ? showInPane(from, draft, target, { ...options, promotion: true })
          : ((openToSide && openBeside(from, openToSide, target, options)) ??
            routeToPane(from, target, main, options));
        if (placed === "blocked") {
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
        const placed = openBeside({ layout, parkedSideChats }, { paneId, edge }, target, {
          workspace,
          createId: randomUUID,
        });
        if (!placed) return null;
        set({ ...placed, historyMode: "push" });
        return placed.layout.focusedPaneId;
      },
      openSideChat: (request, workspace) => {
        const { layout, parkedSideChats } = get();
        if (!layout) return "main";
        const placed = openSideChat({ layout, parkedSideChats }, request, {
          workspace,
          createId: randomUUID,
        });
        if (!placed) return "main";
        if (placed === "blocked") return "blocked";
        set({ ...placed, historyMode: request.open === "citation" ? "replace" : "push" });
        return "opened";
      },
      promoteSideChat: (threadRef) => {
        const target = { kind: "server", threadRef } as const;
        const untied = removeSideChatTies(get(), target, "promoted");
        const { layout, parkedSideChats } = untied;
        const pane = layout && findPaneByTarget(layout, target);
        if (
          !layout ||
          pane?.id !== layout.focusedPaneId ||
          layout.cells.length < 2 ||
          isThreadPoppedOut(threadRef)
        )
          return set(untied);
        const from = { layout, parkedSideChats };
        const { record, layout: alone } = closeOtherPanesWithHistory(from, pane.id);
        set({
          layout: alone,
          parkedSideChats: parkSideChatPanes(from, pane.id),
          closed: remember(untied.closed, record),
          historyMode: "replace",
        });
      },
      promoteParkedDraft: (draftId, threadRef) =>
        set((state) =>
          promoteParkedDraft(state, { kind: "draft", draftId }, { kind: "server", threadRef }),
        ),
      replace: (paneId, target, workspace) => {
        const { layout, parkedSideChats } = get();
        const pane = layout && findPane(layout, paneId);
        if (!layout || !pane) return;
        const placed = showInPane({ layout, parkedSideChats }, pane, target, {
          workspace,
          createId: randomUUID,
        });
        set({ ...placed, historyMode: "push" });
      },
      retarget: (paneId, target) => {
        const { layout, parkedSideChats } = get();
        const pane = layout && findPane(layout, paneId);
        if (!layout || !pane || findPaneByTarget(layout, target)) return;
        set(
          showInPane({ layout, parkedSideChats }, pane, target, {
            workspace: null,
            createId: randomUUID,
            background: true,
            promotion: pane.target.kind === "draft" && target.kind === "server",
          }),
        );
      },
      forgetThread: (target) => {
        const state = get();
        const wasSplit =
          state.layout !== null &&
          state.layout.cells.length > 1 &&
          !!findPaneByTarget(state.layout, target);
        set({
          ...removeSideChatTies(state, target, "deleted"),
          ...(wasSplit ? { historyMode: "replace" } : {}),
        });
        return wasSplit;
      },
      close: (paneId, options) => {
        const { layout, closed, parkedSideChats } = get();
        const cell = layout && findPane(layout, paneId);
        if (!layout || !cell) return false;
        const skipHistory = options?.remember === false;
        const result = closePaneWithSideChats({ layout, parkedSideChats }, paneId, skipHistory);
        if (!result) return false;
        set({
          ...result.arrangement,
          closed: skipHistory
            ? closed
            : remember(closed, {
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
        const { record, ...next } = closeOtherPanesWithHistory({ layout, parkedSideChats }, paneId);
        set({ ...next, closed: remember(closed, record), historyMode: "replace" });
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
          closed: mapClosedPanes(decoded.closed, {
            layout: (snapshot) => {
              const restored = restoreLayout(snapshot);
              return isValidPaneLayout(restored) ? restored : null;
            },
          }).slice(0, MAX_CLOSED_RECORDS),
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

export function closeBackgroundPane(threadRef: ScopedThreadRef): boolean {
  const { layout, close } = useChatPaneStore.getState();
  const pane = layout && findPaneByTarget(layout, { kind: "server", threadRef });
  return !!pane && pane.id !== layout.focusedPaneId && close(pane.id);
}
