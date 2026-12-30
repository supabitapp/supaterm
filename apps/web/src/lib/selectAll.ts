import { resolveEventKeys } from "@supaterm/shared/keybindingMatching";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { isImeComposing } from "./imeComposition";
import { isElementOfAnyWindow } from "./ownerWindow";
import { isMacPlatform } from "./utils";

export function isScopedSelectAllEvent(event: ReactKeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || isImeComposing(event)) return false;
  const mac = isMacPlatform(navigator.platform);
  return (
    (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) &&
    !event.shiftKey &&
    !event.altKey &&
    resolveEventKeys(event).has("a") &&
    isElementOfAnyWindow(event.target) &&
    event.currentTarget.contains(event.target)
  );
}
