import { T } from "gt-react";
import { createContext, type ReactNode, use, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Button } from "../components/ui/button";
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { useWorkspaceOverlayContainer } from "../components/ui/sidebar";
import { useOwnerWindow } from "../lib/ownerWindow";
import { useReturnToMainWindow } from "../threadPopoutActions";

import { connectBrowserSurfaceFocus } from "./browserSurfaceFocus";
import {
  acquireBrowserSurface,
  browserSurfaceElementId,
  useBrowserSurfaceStore,
} from "./browserSurfaceStore";
import { observeResize } from "../lib/observeResize";
import { usePaneLayoutVersion } from "../chatPanes/paneScope";

/** How high a desktop page stacks: it is a window-level layer, so one above the page sets its own. */
export const BrowserSurfaceLayer = createContext(30);

interface BrowserSurfaceSlotProps {
  readonly tabId: string;
  readonly visible: boolean;
  readonly cornerRadius?: number;
  readonly zIndex?: number;
  readonly layoutVersion?: string | number;
  readonly className?: string;
  readonly fitSourceContent?: boolean;
  /** Page overlays (find bar, agent cursor) that must paint above the webview. */
  readonly children?: ReactNode;
}

export function BrowserSurfaceSlot(props: BrowserSurfaceSlotProps) {
  return useOwnerWindow() === window ? (
    <MainWindowBrowserSurfaceSlot {...props} />
  ) : (
    <BrowserInMainWindow className={props.className} />
  );
}

function BrowserInMainWindow({ className }: { readonly className?: string | undefined }) {
  const returnToMainWindow = useReturnToMainWindow();
  return (
    <Empty className={className}>
      <EmptyHeader>
        <EmptyTitle>
          <T>This browser tab is in the main window</T>
        </EmptyTitle>
      </EmptyHeader>
      <EmptyContent>
        <Button size="sm" variant="outline" onClick={() => returnToMainWindow?.()}>
          <T>Return to main window to view browser</T>
        </Button>
      </EmptyContent>
    </Empty>
  );
}

/** A desktop page draws over the workspace card, so it rounds the card corners it covers itself. */
function coveredCardCorners(card: HTMLElement, rect: DOMRect) {
  const box = card.getBoundingClientRect();
  if (rect.bottom < box.bottom - 1) return "";
  const radius = getComputedStyle(card).borderBottomRightRadius;
  const right = rect.right >= box.right - 1 ? radius : "0px";
  const left = rect.left <= box.left + 1 ? radius : "0px";
  return `0px 0px ${right} ${left}`;
}

function MainWindowBrowserSurfaceSlot(props: BrowserSurfaceSlotProps) {
  const layer = use(BrowserSurfaceLayer);
  const card = useWorkspaceOverlayContainer();
  const {
    tabId,
    visible,
    cornerRadius = 0,
    zIndex = layer,
    className,
    fitSourceContent = false,
    children,
  } = props;
  // A pane moving to another spot in a split can keep its size, which no resize observer reports.
  const paneLayoutVersion = usePaneLayoutVersion();
  const layoutVersion = `${props.layoutVersion ?? ""}:${paneLayoutVersion ?? ""}`;
  const presentationRef = useRef({ visible, cornerRadius, card, zIndex, layoutVersion });
  const updateRef = useRef<(() => void) | null>(null);
  const [lifted, setLifted] = useState<Element | null>(null);
  const liftedRect = useBrowserSurfaceStore((state) =>
    lifted === null ? null : (state.byTabId[tabId]?.rect ?? null),
  );

  // The lease lives as long as this element for one tab, so the ref callback owns it.
  const attachSurface = (element: HTMLDivElement) => {
    let lease = acquireBrowserSurface(tabId, fitSourceContent);
    // The sheet's layer lifts the webview above the sheet, but its overlays cannot leave the
    // sheet's stacking context, so they move next to the sheet.
    const sheet = element.closest('[data-slot="sheet-viewport"]');
    const portal = sheet?.parentElement;
    // A split pane holds its sheet in a stacking context under the page, so they go past it.
    const host = portal?.parentElement;
    if (portal) setLifted(host === document.body || host === card ? portal : document.body);
    const update = () => {
      const rect = element.getBoundingClientRect();
      const presentation = presentationRef.current;
      const corners = presentation.cornerRadius
        ? `${presentation.cornerRadius}px`
        : presentation.card
          ? coveredCardCorners(presentation.card, rect)
          : "";
      const presented = lease.present(
        {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.max(1, Math.round(rect.width)),
          height: Math.max(1, Math.round(rect.height)),
        },
        presentation.visible && rect.width > 0 && rect.height > 0,
        corners,
        presentation.zIndex,
      );
      if (presentation.visible && !presented) {
        lease.release();
        lease = acquireBrowserSurface(tabId, fitSourceContent);
        lease.present(
          {
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            width: Math.max(1, Math.round(rect.width)),
            height: Math.max(1, Math.round(rect.height)),
          },
          rect.width > 0 && rect.height > 0,
          corners,
          presentation.zIndex,
        );
      }
    };
    updateRef.current = update;
    update();
    const observed: Element[] = [element];
    // Collapsible panels animate their outer width while keeping the content at
    // full width. The slot moves without resizing, so measure on panel resizes too.
    const panel = element.closest("[data-panel]");
    if (panel) observed.push(panel);

    observed.push(...document.querySelectorAll("[data-sidebar-panel]"));
    const stopObserving = observeResize(observed, update);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    // A sheet slides in with a transform, which moves the slot without resizing anything.
    sheet?.addEventListener("transitionend", update);
    const disconnectFocus = connectBrowserSurfaceFocus(element, tabId);
    return () => {
      stopObserving();
      disconnectFocus();
      sheet?.removeEventListener("transitionend", update);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
      if (updateRef.current === update) updateRef.current = null;
      lease.release();
    };
  };

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- pushes visibility, radius and stacking to the desktop browser surface after layout
  useLayoutEffect(() => {
    presentationRef.current = { visible, cornerRadius, card, zIndex, layoutVersion };
    updateRef.current?.();
  }, [card, cornerRadius, layoutVersion, visible, zIndex]);

  return (
    <>
      <div
        ref={attachSurface}
        className={className}
        data-browser-surface-slot={tabId}
        data-browser-surface-visible={visible ? "" : undefined}
        // A modal sheet aria-hides the webview's fixed layer, so the slot adopts it in the
        // accessibility tree; the webview cannot move into the sheet without losing its guest.
        aria-owns={lifted !== null && visible ? browserSurfaceElementId(tabId) : undefined}
      />
      {lifted === null
        ? children
        : liftedRect && visible
          ? createPortal(
              // In the sheet's portal and marked as a nested portal, so the dialog keeps treating
              // it as its own content for focus, outside presses and aria-hidden. Beside a split
              // pane's sheet it is outside the dialog, whose aria-hidden spares live regions.
              // The inner element keeps the overlay from announcing its changes.
              <div
                aria-live="polite"
                className="pointer-events-none fixed overflow-hidden"
                style={{
                  left: liftedRect.x,
                  top: liftedRect.y,
                  width: liftedRect.width,
                  height: liftedRect.height,
                  zIndex: zIndex + 1,
                }}
                data-browser-surface-overlay={tabId}
                data-base-ui-portal=""
              >
                <div aria-live="off" className="absolute inset-0">
                  {children}
                </div>
              </div>,
              lifted,
            )
          : null}
    </>
  );
}
