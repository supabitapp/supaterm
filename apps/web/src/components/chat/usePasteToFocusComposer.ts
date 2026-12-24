import { shouldPasteToFocusComposer, shouldRedirectInputToComposer } from "./composerFocusRedirect";
import { isPasteAsTextShortcut } from "@supaterm/client-runtime/text-paste";
import { useEffect, useRef } from "react";
import { isMacPlatform } from "../../lib/utils";
import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { isBrowserSurfaceFocused } from "../../lib/previewFocus";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { getTerminalFocusOwner } from "../../lib/terminalFocus";
import { usePaneInputOwner } from "../../chatPanes/paneScope";
import type { ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ComposerHandleRef } from "../../composerHandleContext";

/**
 * Paste-to-focus: the resting composer blurs on a click into the timeline, so a paste that
 * follows has no editable target and would be dropped. This sends it to the composer instead.
 */
export function usePasteToFocusComposer(
  activeThreadId: ThreadId | null,
  composerRef: ComposerHandleRef,
) {
  const isPaneInputOwner = usePaneInputOwner();
  const view = useOwnerWindow();
  const pasteAsTextShortcutUntilRef = useRef(0);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- attaches window keydown and paste capture listeners that route stray pastes into the composer
  useEffect(() => {
    const keyHandler = (event: KeyboardEvent) => {
      if (!isPaneInputOwner()) return;
      if (
        shouldRedirectInputToComposer(event) &&
        isPasteAsTextShortcut(event, isMacPlatform(navigator.platform))
      ) {
        pasteAsTextShortcutUntilRef.current = Date.now() + 1_000;
      }
    };
    const handler = (event: ClipboardEvent) => {
      const bypassAutoAttachment = Date.now() <= pasteAsTextShortcutUntilRef.current;
      pasteAsTextShortcutUntilRef.current = 0;
      if (!activeThreadId || isCommandPaletteOpen(view) || !isPaneInputOwner()) return;
      if (
        getTerminalFocusOwner(view.document.activeElement) !== null ||
        isBrowserSurfaceFocused(view.document)
      )
        return;
      if (composerRef.current?.isModelPickerOpen()) return;
      const clipboardData = event.clipboardData;
      if (clipboardData === null || !shouldPasteToFocusComposer(event)) return;
      if (
        composerRef.current?.pasteTextAtEnd(clipboardData, {
          bypassAutoAttachment,
          trusted: event.isTrusted,
        })
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    view.addEventListener("keydown", keyHandler, true);
    view.addEventListener("paste", handler, true);
    return () => {
      view.removeEventListener("keydown", keyHandler, true);
      view.removeEventListener("paste", handler, true);
    };
  }, [activeThreadId, composerRef, isPaneInputOwner, view]);
}
