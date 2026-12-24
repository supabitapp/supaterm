import type { DesktopBridge } from "@supaterm/contracts/ipc";

import { registerMenuAction } from "../shortcuts/dispatcher";
import { focusedThreadPopout } from "../threadPopoutStore";

export const DESKTOP_PASTE_AS_TEXT_EVENT = "supaterm:paste-as-text";

/** Arm composer paste handling before Electron delivers the native clipboard event. */
export function installDesktopPasteAsText(
  bridge: Pick<DesktopBridge, "pasteAsText"> | undefined,
  target: EventTarget,
): () => void {
  return registerMenuAction("paste-as-text", () => {
    const popout = focusedThreadPopout();
    const focused = popout
      ? (popout.window.document.activeElement ?? popout.window)
      : (document.activeElement ?? target);
    focused.dispatchEvent(new Event(DESKTOP_PASTE_AS_TEXT_EVENT, { bubbles: true }));
    void bridge?.pasteAsText(popout?.name);
  });
}
