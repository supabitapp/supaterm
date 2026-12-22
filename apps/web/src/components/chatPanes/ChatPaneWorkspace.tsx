import { LinkedThreadPage } from "../chat/LinkedThreadPage";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { BackgroundThreadContext } from "../chat/backgroundThread";

import {
  canSplitPane,
  focusedPane,
  isSplit,
  paneGridlines,
  paneLayoutFits,
  paneRouteKey,
  trackMinimumSize,
  type PaneCell,
  type PaneLayout,
  type PaneLayoutSize,
} from "../../chatPanes/layout";
import { PaneScopeProvider, registerPaneComposer, type PaneScope } from "../../chatPanes/paneScope";
import type { DraftThread } from "../../chatPanes/sideChats";
import { useChatPaneStore } from "../../chatPanes/store";
import { showSideChatNoRoom } from "../../chatPanes/sideChatFeedback";
import { ComposerHandleContext } from "../../composerHandleContext";
import { useComposerDraftStore } from "../../composerDraftStore";
import { observeResize } from "../../lib/observeResize";
import { RIGHT_PANEL_SHEET_MAX_WIDTH } from "../../rightPanelLayout";
import { threadRouteLocation, type ThreadRouteTarget } from "../../threadRoutes";
import type { ChatComposerHandle } from "../chat/ChatComposer";
import { ThreadRouteView } from "../ThreadRouteView";
import { SidebarInset } from "../ui/sidebar";
import { ResizableGrid, ResizableGridCell, ResizableGridline, useGridRef } from "../ui/resizable";
import { ChatPaneDropOverlay } from "./ChatPaneDropOverlay";
import { LinkPullRequestDialogHost } from "../pullRequest/LinkPullRequestDialog";
import { cn } from "~/lib/utils";
import { useSplitMotion } from "../ui/useSplitMotion";
import { useStableCallback } from "~/hooks/useStableCallback";
import { trackChatPaneWorkspaceMount } from "../../chatPanes/actions";
import { useGT } from "gt-react";

function useNavigateToPaneTarget() {
  const navigate = useNavigate();
  return useStableCallback((target: ThreadRouteTarget, replace: boolean) => {
    void navigate({ ...threadRouteLocation(target), replace });
  });
}

const draftThread: DraftThread = (draftId) => {
  const drafts = useComposerDraftStore.getState();
  const session = drafts.getDraftSession(draftId);
  return session ? (session.promotedTo ?? null) : drafts.getPromotedDraftRedirect(draftId);
};

/**
 * The chat area: one pane per open thread, tiled on a resizable grid. Even a
 * single thread renders as a one-cell grid, so splitting it, moving it, or
 * closing its neighbours never remounts the view the user is in.
 */
/** `background` keeps the panes mounted, inert and in place under Settings or Usage. */
export function ChatPaneWorkspace({
  target,
  background = false,
}: {
  target: ThreadRouteTarget;
  background?: boolean;
}) {
  const layout = useChatPaneStore((state) => state.layout);
  const navigateToTarget = useNavigateToPaneTarget();
  const router = useRouter();
  const routeKey = paneRouteKey(target);
  const routeKeyRef = useRef(routeKey);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- reconciles the routed target into the pane store with the container's measured size before paint
  useLayoutEffect(() => {
    routeKeyRef.current = routeKey;
    const rect = containerRef.current?.getBoundingClientRect();
    const store = useChatPaneStore.getState();
    const result = store.reconcileRoute(
      target,
      rect ? { width: rect.width, height: rect.height } : null,
      draftThread,
      router.state.location.state.openInMainPane,
    );
    if (result === "blocked" && store.layout) {
      const focused = focusedPane(store.layout).target;
      routeKeyRef.current = paneRouteKey(focused);
      navigateToTarget(focused, true);
      void showSideChatNoRoom();
    }
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the key identifies the target; a new object for the same thread is not a navigation
  }, [routeKey]);

  const focusedKey = layout ? paneRouteKey(focusedPane(layout).target) : null;
  // Focus changes move the URL; route changes flow the other way through the reconcile above.
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- navigates the router to the focused pane's target when pane focus moves
  useEffect(() => {
    if (background || focusedKey === null || focusedKey === routeKeyRef.current) return;
    const { layout: current, historyMode } = useChatPaneStore.getState();
    const focused = current ? focusedPane(current).target : null;
    if (!focused || paneRouteKey(focused) !== focusedKey) return;
    navigateToTarget(focused, historyMode === "replace");
  }, [background, focusedKey, navigateToTarget]);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- counts this workspace in the module-level mount tracker that decides whether focus follows the URL
  useEffect(() => trackChatPaneWorkspaceMount(), []);

  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [windowEdges, setWindowEdges] = useState(NO_WINDOW_EDGES);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- measures the container and observes its resizes before paint
  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const measure = () => {
      const rect = element.getBoundingClientRect();
      const { width, height } = rect;
      setSize((current) =>
        current && current.width === width && current.height === height
          ? current
          : { width, height },
      );
      const edges = touchedWindowEdges(rect);
      setWindowEdges((current) => (sameWindowEdges(current, edges) ? current : edges));
    };
    measure();
    return observeResize([element], measure);
  }, []);

  return (
    <SidebarInset
      className="h-svh min-h-0 overflow-hidden overscroll-y-none md:h-dvh"
      inert={background}
    >
      <BackgroundThreadContext value={background}>
        <div ref={containerRef} className="isolate flex min-h-0 min-w-0 flex-1 bg-background">
          {layout && size ? (
            <PaneGrid layout={layout} size={size} windowEdges={windowEdges} />
          ) : null}
        </div>
        <LinkPullRequestDialogHost />
      </BackgroundThreadContext>
    </SidebarInset>
  );
}

const SINGLE_TRACK = [{ id: "single", defaultSize: "100%" }];

const trackSizes = (tracks: PaneLayout["columns"]) =>
  Object.fromEntries(tracks.map((track) => [track.id, track.size]));

const sizesDiffer = (current: Record<string, number>, wanted: Record<string, number>) =>
  Object.entries(wanted).some(([id, size]) => Math.abs((current[id] ?? -1) - size) > 0.5);

function gridTracks(layout: PaneLayout, axis: "column" | "row") {
  return (axis === "column" ? layout.columns : layout.rows).map((track, index) => ({
    id: track.id,
    defaultSize: `${track.size}%`,
    minSize: trackMinimumSize(layout, axis, index),
  }));
}

function hasBrowserSurface(pane: HTMLElement) {
  return pane.querySelector("[data-browser-surface-slot]") !== null;
}

function PaneGrid({
  layout,
  size,
  windowEdges,
}: {
  layout: PaneLayout;
  size: { width: number; height: number };
  windowEdges: WindowEdges;
}) {
  const gt = useGT();
  const setTrackSizes = useChatPaneStore((state) => state.setTrackSizes);
  // Too small for every pane: show the focused one and keep the arrangement for later.
  const collapsed = isSplit(layout) && !paneLayoutFits(layout, size);
  const split = isSplit(layout) && !collapsed;
  const cells = split ? layout.cells : [focusedPane(layout)];
  const columns = split ? gridTracks(layout, "column") : SINGLE_TRACK;
  const rows = split ? gridTracks(layout, "row") : SINGLE_TRACK;
  // Sizes that change without a drag, like equalizing or reopening, reach the grid through its
  // handle: once dragged, it keeps the sizes it was given over new default sizes.
  const gridRef = useGridRef();
  const motion = useSplitMotion({
    layout: collapsed ? null : [layout.columns, layout.rows, layout.cells],
    className: "min-h-0 min-w-0 flex-1",
    onResize: setTrackSizes,
    skipPane: hasBrowserSurface,
    glideContent: '[data-chat-composer-form="true"]',
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- pushes track sizes that change without a drag into the resizable grid's imperative handle
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid || !split) return;
    const current = grid.getLayout();
    const wanted = { columns: trackSizes(layout.columns), rows: trackSizes(layout.rows) };
    if (sizesDiffer(current.columns, wanted.columns) || sizesDiffer(current.rows, wanted.rows)) {
      grid.setLayout(wanted);
    }
  }, [gridRef, layout, split]);
  return (
    <ResizableGrid gridRef={gridRef} columns={columns} rows={rows} {...motion}>
      {cells.map((cell) => (
        <ResizableGridCell
          key={cell.id}
          id={`chat-pane-${cell.id}`}
          column={split ? cell.column : 0}
          columnSpan={split ? cell.columnSpan : 1}
          row={split ? cell.row : 0}
          rowSpan={split ? cell.rowSpan : 1}
        >
          <ChatPaneFrame
            cell={cell}
            layout={layout}
            size={size}
            split={split}
            collapsed={collapsed}
            focused={cell.id === layout.focusedPaneId}
            windowEdges={windowEdges}
          />
        </ResizableGridCell>
      ))}
      {split
        ? paneGridlines(layout).map((line) =>
            line.type === "column" ? (
              <ResizableGridline
                key={`column:${layout.columns[line.index]!.id}:${line.from}`}
                type="column"
                column={line.index}
                row={line.from}
                rowSpan={line.span}
                label={gt`Resize chat panes`}
              />
            ) : (
              <ResizableGridline
                key={`row:${layout.rows[line.index]!.id}:${line.from}`}
                type="row"
                row={line.index}
                column={line.from}
                columnSpan={line.span}
                label={gt`Resize chat panes`}
              />
            ),
          )
        : null}
    </ResizableGrid>
  );
}

function trackOffset(tracks: PaneLayout["columns"], index: number) {
  return tracks.slice(0, index).reduce((sum, track) => sum + track.size, 0);
}

/**
 * Title-bar placement for a pane: only panes along the window's top edge hold
 * native window controls or the floating sidebar toggle, so the rest drop
 * those insets.
 */
function paneChromeStyle(cell: PaneCell, layout: PaneLayout, split: boolean): CSSProperties {
  if (!split) return {};
  const top = cell.row === 0;
  const left = cell.column === 0;
  const right = cell.column + cell.columnSpan === layout.columns.length;
  return {
    ...(top && right
      ? {}
      : {
          "--workspace-controls-right": "0.75rem",
          "--workspace-native-controls-inset": "0px",
        }),
    ...(top ? {} : { "--workspace-controls-top": "0px" }),
    ...(top && left ? {} : { "--workspace-titlebar-content-left": "0.75rem" }),
  } as CSSProperties;
}

// Covers the Windows resize inset that keeps the workspace a few pixels off the window's right edge.
const WINDOW_EDGE_TOLERANCE_PX = 8;

const NO_WINDOW_EDGES = { top: false, right: false, bottom: false, left: false };

type WindowEdges = typeof NO_WINDOW_EDGES;

function touchedWindowEdges(rect: DOMRect): WindowEdges {
  return {
    top: rect.top <= WINDOW_EDGE_TOLERANCE_PX,
    right: rect.right >= window.innerWidth - WINDOW_EDGE_TOLERANCE_PX,
    bottom: rect.bottom >= window.innerHeight - WINDOW_EDGE_TOLERANCE_PX,
    left: rect.left <= WINDOW_EDGE_TOLERANCE_PX,
  };
}

const sameWindowEdges = (a: WindowEdges, b: WindowEdges) =>
  a.top === b.top && a.right === b.right && a.bottom === b.bottom && a.left === b.left;

const TOP_RADIUS = "var(--window-corner-top-radius, 0px)";
const BOTTOM_RADIUS = "var(--window-corner-bottom-radius, 0px)";

/** Rounds the pane corners that sit in a window corner the OS clips. */
function paneWindowCornerRadii(
  cell: PaneCell,
  layout: PaneLayout,
  edges: WindowEdges,
): CSSProperties {
  const top = edges.top && cell.row === 0;
  const bottom = edges.bottom && cell.row + cell.rowSpan === layout.rows.length;
  const left = edges.left && cell.column === 0;
  const right = edges.right && cell.column + cell.columnSpan === layout.columns.length;
  return {
    borderTopLeftRadius: top && left ? TOP_RADIUS : undefined,
    borderTopRightRadius: top && right ? TOP_RADIUS : undefined,
    borderBottomLeftRadius: bottom && left ? BOTTOM_RADIUS : undefined,
    borderBottomRightRadius: bottom && right ? BOTTOM_RADIUS : undefined,
  };
}

function ChatPaneFrame(props: {
  cell: PaneCell;
  layout: PaneLayout;
  size: PaneLayoutSize;
  split: boolean;
  collapsed: boolean;
  focused: boolean;
  windowEdges: WindowEdges;
}) {
  const { cell, layout, size, split, collapsed, focused, windowEdges } = props;
  const focus = useChatPaneStore((state) => state.focus);
  const [composerRef] = useState(() => ({ current: null as ChatComposerHandle | null }));
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- registers the pane's composer handle in the module-level pane composer registry
  useEffect(() => registerPaneComposer(cell.id, composerRef), [cell.id, composerRef]);

  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const [narrow, setNarrow] = useState(false);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- measures the pane frame and observes its resizes before paint to choose the narrow layout
  useLayoutEffect(() => {
    const element = frame;
    if (!element) return;
    const measure = () =>
      setNarrow(element.getBoundingClientRect().width <= RIGHT_PANEL_SHEET_MAX_WIDTH);
    measure();
    return observeResize([element], measure);
  }, [frame]);

  const layoutVersion = split
    ? [
        trackOffset(layout.columns, cell.column),
        trackOffset(layout.rows, cell.row),
        trackOffset(layout.columns, cell.column + cell.columnSpan),
        trackOffset(layout.rows, cell.row + cell.rowSpan),
      ].join(":")
    : "single";
  const scope: PaneScope = {
    paneId: cell.id,
    target: cell.target,
    layoutVersion,
    narrow,
    collapsed,
    canSplitRight: canSplitPane(layout, cell.id, "right", size),
    canSplitDown: canSplitPane(layout, cell.id, "bottom", size),
    element: split ? frame : undefined,
  };

  const claimFocus = ({ target }: { target: EventTarget }) => {
    if (focused || (target instanceof Element && target.closest("[data-defer-pane-focus]"))) return;
    focus(cell.id);
  };
  return (
    <div
      ref={setFrame}
      className={cn(
        "relative flex h-full min-h-0 w-full min-w-0 flex-col border-border data-[split=true]:[contain:layout]",
        split && "group/split-pane",
        split && cell.column > 0 && "border-l",
        split && cell.row > 0 && "border-t",
      )}
      data-chat-pane={cell.id}
      data-split={split}
      data-top-row={!split || cell.row === 0}
      data-focused={focused}
      data-collapsed={collapsed}
      style={paneChromeStyle(cell, layout, split)}
      onPointerDownCapture={claimFocus}
      onFocusCapture={claimFocus}
    >
      <PaneScopeProvider value={scope}>
        <ComposerHandleContext value={composerRef}>
          {cell.target.kind === "linked" ? (
            <LinkedThreadPage {...cell.target.target} />
          ) : (
            <ThreadRouteView target={cell.target} paneId={cell.id} />
          )}
        </ComposerHandleContext>
      </PaneScopeProvider>
      {split ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 z-40 border border-transparent data-[focused=true]:border-primary/35"
          data-focused={focused}
          style={paneWindowCornerRadii(cell, layout, windowEdges)}
        />
      ) : null}
      <ChatPaneDropOverlay paneId={cell.id} />
    </div>
  );
}
