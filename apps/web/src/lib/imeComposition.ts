import type { KeyboardEvent as ReactKeyboardEvent } from "react";

/** Safari reports the Enter that confirms an IME candidate as not composing, with keyCode 229. */
export function isImeComposing(event: ReactKeyboardEvent | KeyboardEvent): boolean {
  const native = "nativeEvent" in event ? event.nativeEvent : event;
  return native.isComposing || event.keyCode === 229;
}
