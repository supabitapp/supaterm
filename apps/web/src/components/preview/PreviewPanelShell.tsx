import { isHTMLElementOfAnyWindow } from "~/lib/ownerWindow";
import {
  type FocusEvent,
  type MouseEventHandler,
  use,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from "react";
import { MaximizedContext } from "./PreviewPanelLayout";
import { canReturnFocusTo, workspaceAreaProps } from "../../lib/workspaceFocus";

import { cn } from "~/lib/utils";
import { useGT } from "gt-react";

export type PreviewPanelMode = "inline" | "sheet" | "sidebar" | "embedded";

// Prefers the element focus entered the panel from, falling back to the panel toggle.
function returnFocus(host: HTMLElement, origin: HTMLElement | null, pane: Element | null) {
  const { ownerDocument } = host;
  // focus() is a no-op on a disabled origin, so activeElement says whether it took.
  if (origin?.isConnected && !host.contains(origin) && canReturnFocusTo(origin)) {
    origin.focus({ preventScroll: true });
    if (ownerDocument.activeElement === origin) return true;
  }
  const scope = pane?.isConnected ? pane : ownerDocument;
  const toggle = scope.querySelector<HTMLButtonElement>("[data-right-panel-toggle]");
  toggle?.focus();
  return toggle !== null && ownerDocument.activeElement === toggle;
}

// A pointer press on the toggle takes focus from the panel before its click closes it, and
// unmounting the panel moves the toggle, which drops that focus to the body.
function holdsPanelFocus(host: HTMLElement, pressedToggle: HTMLElement | null) {
  const { activeElement, body } = host.ownerDocument;
  return (
    host.contains(activeElement) ||
    (pressedToggle !== null && (activeElement === pressedToggle || activeElement === body))
  );
}

/**
 * Frame for the preview panel. Its parent owns the size: a `PreviewPanelInline`
 * in inline mode, the sheet or sidebar otherwise.
 */
export function PreviewPanelShell(props: {
  workspaceArea?: boolean;
  workspaceFocusKey?: string;
  workspaceLabel?: string;
  mode: PreviewPanelMode;
  open?: boolean;
  onMouseDown?: MouseEventHandler<HTMLDivElement>;
  onMouseUp?: MouseEventHandler<HTMLDivElement>;
  children: ReactNode;
}) {
  const gt = useGT();
  const maximized = use(MaximizedContext);
  const panelArea = workspaceAreaProps("panel", 4, props.workspaceLabel ?? gt`Workspace panel`);
  const hostRef = useRef<HTMLDivElement>(null);
  const returnedFocus = useRef(false);
  const focusOrigin = useRef<HTMLElement | null>(null);
  const lastBlurred = useRef<EventTarget | null>(null);
  const pressedToggle = useRef<HTMLElement | null>(null);
  const collapsible = props.mode === "inline" && props.open !== undefined;
  const open = props.open ?? true;
  // React focus events also see content that focuses itself while mounting (a terminal does,
  // from a ref that attaches before the host's). Focus moving within the panel, portalled menus
  // included, first blurs an element of it.
  const rememberFocusOrigin = (event: FocusEvent<HTMLDivElement>) => {
    const from = event.relatedTarget;
    if (from === null || from === lastBlurred.current) return;
    focusOrigin.current = isHTMLElementOfAnyWindow(from) ? from : null;
  };
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- on unmount, returns DOM focus to where it came from if removal dropped it on the body
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host || !collapsible) return;
    return () => {
      const heldFocus = holdsPanelFocus(host, pressedToggle.current);
      if (!heldFocus && !returnedFocus.current) return;
      const toggle = heldFocus ? pressedToggle.current : null;
      const origin = focusOrigin.current;
      const pane = host.closest("[data-chat-pane]");
      queueMicrotask(() => {
        const active = host.ownerDocument.activeElement;
        if (active === host.ownerDocument.body || (toggle !== null && active === toggle)) {
          returnFocus(host, origin, pane);
        }
      });
    };
  }, [collapsible]);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- moves focus out of the host and sets inert on it before a collapse paints
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const collapsed = collapsible && !open;
    if (!collapsed) returnedFocus.current = false;
    if (collapsed && holdsPanelFocus(host, pressedToggle.current)) {
      returnedFocus.current = returnFocus(
        host,
        focusOrigin.current,
        host.closest("[data-chat-pane]"),
      );
    }
    // An origin and a press belong to one open; the next one records its own.
    if (collapsed) {
      focusOrigin.current = null;
      pressedToggle.current = null;
    }
    host.toggleAttribute("inert", collapsed);
  }, [collapsible, open]);
  return (
    <div
      ref={hostRef}
      onFocus={rememberFocusOrigin}
      onBlur={(event) => {
        lastBlurred.current = event.target;
        const to = event.relatedTarget;
        // :active is set by the press itself, so keyboard focus on the toggle keeps it.
        pressedToggle.current =
          isHTMLElementOfAnyWindow(to) && to.matches("[data-right-panel-toggle]:active")
            ? to
            : null;
      }}
      {...(props.workspaceArea ? panelArea : {})}
      data-workspace-focus-key={props.workspaceFocusKey}
      data-workspace-unavailable={collapsible && !open ? "true" : undefined}
      onMouseDown={props.onMouseDown}
      onMouseUp={props.onMouseUp}
      className={cn(
        "relative flex h-full min-h-0 w-full min-w-0 max-w-full flex-col self-stretch bg-background",
        props.mode === "inline" && !maximized && "border-l border-border",
        props.open === false && "pointer-events-none",
      )}
      data-preview-panel-mode={props.mode}
    >
      {props.children}
    </div>
  );
}
