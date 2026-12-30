import { THREAD_MAIN_CONTENT_MIN_WIDTH } from "../threadSidebarWidth";
import { scopeThreadRef, scopedThreadKey } from "@supaterm/client-runtime/environment";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useThreadPopout } from "../../threadPopoutStore";
import { createContext, use, useLayoutEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useRightPanelSheetLayout } from "../../hooks/useRightPanelSheetLayout";
import type { ThreadRouteTarget } from "../../threadRoutes";
import { resolveStorage } from "../../lib/storage";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { useRightPanelStore } from "../../rightPanelStore";
import {
  PreviewPanelGroup,
  PreviewPanelInline,
  PreviewPanelSibling,
  PREVIEW_PANEL_MIN_WIDTH,
} from "../preview/PreviewPanelLayout";
import { readStoredWidth } from "../ui/resizable";

interface ToolsContext {
  sheet: boolean;
  open: boolean;
  host: HTMLElement | null;
  toggle: HTMLElement | null;
  setToggle: (element: HTMLElement | null) => void;
}

export const ChatToolsContext = createContext<ToolsContext | null>(null);

export function ChatToolsToggleSlot() {
  const tools = use(ChatToolsContext);
  const setToggle = tools?.setToggle;
  return tools && (!tools.open || tools.sheet) ? (
    <div ref={setToggle} data-defer-pane-focus className="flex shrink-0 items-center" />
  ) : null;
}

export function ChatToolsToggle({ children }: { children: ReactNode }) {
  const tools = use(ChatToolsContext);
  return tools?.toggle ? createPortal(children, tools.toggle) : null;
}

const OPEN_KEY = "supaterm:tools-open";
const WIDTH_KEY = "supaterm:tools-width";

export function ChatToolsLayout({
  children,
  target,
  standalone = false,
  minChatWidth = 360,
  width,
}: {
  children: ReactNode;
  target: ThreadRouteTarget;
  standalone?: boolean;
  minChatWidth?: number;
  width?: number;
}) {
  const view = useOwnerWindow();

  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [toggle, setToggle] = useState<HTMLElement | null>(null);
  const draft = useComposerDraftStore((state) =>
    target.kind === "draft" ? state.getDraftSession(target.draftId) : null,
  );
  const thread =
    target.kind === "server"
      ? target.threadRef
      : draft
        ? (draft.promotedTo ?? scopeThreadRef(draft.environmentId, draft.threadId))
        : null;
  const key = thread && scopedThreadKey(thread);
  const popout = useThreadPopout(thread);
  const owner = standalone || !popout ? thread : null;
  const embedded = standalone && view === window;
  const [storage] = useState(() => resolveStorage(view.sessionStorage));
  const [defaults] = useState(() => resolveStorage(view.localStorage));
  const [handled] = useState(() => new Map<string, number>());
  const maximized = useRightPanelStore(
    (state) => !!owner && !!key && !!state.byThreadKey[key]?.maximized,
  );
  const open = useRightPanelStore((state) => !!owner && !!key && !!state.byThreadKey[key]?.isOpen);
  const [panelWidth, setPanelWidth] = useState<number | null>(null);
  const [overshoot, setOvershoot] = useState(0);
  const comfortableWidth =
    width === undefined
      ? Infinity
      : Math.max(540, Math.floor(width) - THREAD_MAIN_CONTENT_MIN_WIDTH);
  const limit =
    width === undefined
      ? Infinity
      : Math.max(
          PREVIEW_PANEL_MIN_WIDTH,
          Math.min(width - minChatWidth, comfortableWidth + overshoot),
        );
  if (panelWidth === null && key) {
    const saved = Number(storage.getItem(WIDTH_KEY) ?? defaults.getItem(WIDTH_KEY));
    setPanelWidth(
      Number.isFinite(saved) && saved >= PREVIEW_PANEL_MIN_WIDTH
        ? saved
        : readStoredWidth(
            `supaterm:preview-panel-width:${key}`,
            readStoredWidth("supaterm:preview-panel-width", 540, PREVIEW_PANEL_MIN_WIDTH),
            PREVIEW_PANEL_MIN_WIDTH,
          ),
    );
  }
  const narrow = useRightPanelSheetLayout();
  const sheet =
    !maximized &&
    (embedded || narrow || (width !== undefined && width < minChatWidth + PREVIEW_PANEL_MIN_WIDTH));

  if (panelWidth !== null && panelWidth > limit && open && !sheet && !maximized)
    setPanelWidth(limit);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- restore window geometry on focus, preserving explicit tool requests made before navigation
  useLayoutEffect(() => {
    if (!key || standalone) return;
    const state = useRightPanelStore.getState();
    const requested = (state.openRevisionByThreadKey[key] ?? 0) > (handled.get(key) ?? 0);
    const saved = storage.getItem(OPEN_KEY);
    if (owner && saved !== null && !requested && !popout)
      state.syncWindowPanel(key, saved === "true");
    const remember = (current: typeof state) => {
      const revision = current.openRevisionByThreadKey[key];
      if (revision === undefined) handled.delete(key);
      else handled.set(key, revision);
      storage.setItem(OPEN_KEY, String(current.byThreadKey[key]?.isOpen ?? false));
    };
    remember(useRightPanelStore.getState());
    return useRightPanelStore.subscribe((current, previous) => {
      if (
        current.byThreadKey[key]?.isOpen === previous.byThreadKey[key]?.isOpen &&
        current.openRevisionByThreadKey[key] === previous.openRevisionByThreadKey[key]
      )
        return;
      if (!current.byThreadKey[key] && !current.userActionRevisionByThreadKey[key]) return;
      remember(current);
    });
  }, [handled, storage, key, standalone, owner, popout]);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- maximize belongs to the focused workspace only
  useLayoutEffect(
    () => () => {
      if (owner) useRightPanelStore.getState().setMaximized(owner, false);
    },
    [owner],
  );

  return (
    <ChatToolsContext value={{ open, sheet, host, toggle, setToggle }}>
      <PreviewPanelGroup maximized={maximized} className="min-h-0 min-w-0 flex-1">
        <PreviewPanelSibling minSize={minChatWidth}>{children}</PreviewPanelSibling>
        {!sheet && panelWidth !== null ? (
          <PreviewPanelInline
            open={open}
            widthStorageKey={null}
            width={Math.min(panelWidth, limit)}
            onWidthChange={(next) => {
              storage.setItem(WIDTH_KEY, String(next));
              defaults.setItem(WIDTH_KEY, String(next));
              setOvershoot(Math.max(0, next - comfortableWidth));
              setPanelWidth(next);
            }}
            onCollapse={() => {
              if (owner) useRightPanelStore.getState().close(owner);
            }}
          >
            <div
              ref={setHost}
              data-chat-tools
              className="relative h-full min-w-0 overflow-hidden"
            />
          </PreviewPanelInline>
        ) : null}
      </PreviewPanelGroup>
    </ChatToolsContext>
  );
}
