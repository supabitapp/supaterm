import { type ReactNode } from "react";

import { BrowserSurfaceLayer } from "../browser/BrowserSurfaceSlot";
import { useOwnerWindow } from "~/lib/ownerWindow";

import { isCodeSearchEscape } from "./files/fileEditorDismissal";
import { Sheet, SheetHeader, SheetPopup, SheetTitle } from "./ui/sheet";
import { useWorkspaceOverlayContainer } from "./ui/sidebar";
import { T } from "gt-react";

// Over --z-sheet (46), under dialogs (50).
const SHEET_BROWSER_SURFACE_Z_INDEX = 47;
import { useCloseMobileSidebarOnOpen } from "./ui/sidebar";

export function RightPanelSheet(props: {
  animationDurationMs: number;
  children: ReactNode;
  open: boolean;
  onClose: () => void;
  /** A chat pane in a split keeps the sheet inside itself. */
  container?: HTMLElement | null | undefined;
}) {
  const workspace = useWorkspaceOverlayContainer();
  // A thread pop-out's panel leaves the main window's sidebar alone.
  const inMainWindow = useOwnerWindow() === window;
  useCloseMobileSidebarOnOpen(props.open && inMainWindow);
  return (
    <Sheet
      open={props.open}
      onOpenChange={(open, eventDetails) => {
        if (open) return;
        if (eventDetails.reason === "escape-key" && isCodeSearchEscape(eventDetails.event)) {
          return eventDetails.cancel();
        }
        // Some IMEs cancel composition with an Escape that reports keyCode 229.
        if (
          eventDetails.reason === "escape-key" &&
          (eventDetails.event.isComposing || eventDetails.event.keyCode === 229)
        ) {
          return eventDetails.cancel();
        }
        props.onClose();
      }}
    >
      <SheetPopup
        transitionDurationMs={props.animationDurationMs}
        side="right"
        showCloseButton={false}
        keepMounted
        container={props.container ?? workspace}
        className="w-[min(42vw,28rem)] min-w-80 max-w-[28rem] max-[760px]:w-[min(88vw,24rem)] max-[760px]:min-w-0 wco:mt-(--workspace-topbar-height) wco:h-[calc(100%-var(--workspace-topbar-height))] wco:max-h-[calc(100%-var(--workspace-topbar-height))]"
      >
        <SheetHeader className="sr-only">
          <SheetTitle>
            <T>Workspace panel</T>
          </SheetTitle>
        </SheetHeader>
        <BrowserSurfaceLayer value={SHEET_BROWSER_SURFACE_Z_INDEX}>
          {props.children}
        </BrowserSurfaceLayer>
      </SheetPopup>
    </Sheet>
  );
}
