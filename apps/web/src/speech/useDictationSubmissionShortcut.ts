import { useEffect, useRef } from "react";

import { usePaneInputOwner } from "../chatPanes/paneScope";
import { isCommandPaletteOpen } from "../commandPaletteBus";
import { shouldRedirectInputToComposer } from "../components/chat/composerFocusRedirect";
import { isElementOfAnyWindow, useOwnerWindow } from "../lib/ownerWindow";

export function useDictationSubmissionShortcut(input: {
  enabled: boolean;
  onKeyDown(event: KeyboardEvent): void;
}) {
  const view = useOwnerWindow();
  const isInputOwner = usePaneInputOwner();
  const latest = useRef(input);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes committed inputs to the window keydown listener
  useEffect(() => {
    latest.current = input;
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- subscribes to window keydown while dictation owns submission
  useEffect(() => {
    if (!input.enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isInputOwner() || isCommandPaletteOpen(view)) return;
      const target = event.target;
      if (!isElementOfAnyWindow(target)) return;
      if (
        target !== view.document.body &&
        target !== view.document.documentElement &&
        // Focus parked on the chat itself, such as the timeline, belongs to the composer.
        !shouldRedirectInputToComposer(event)
      )
        return;
      latest.current.onKeyDown(event);
    };
    view.addEventListener("keydown", onKeyDown, true);
    return () => view.removeEventListener("keydown", onKeyDown, true);
  }, [input.enabled, isInputOwner, view]);
}
