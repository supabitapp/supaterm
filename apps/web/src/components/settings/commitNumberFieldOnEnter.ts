import type { KeyboardEvent } from "react";

import { isImeComposing } from "~/lib/imeComposition";

// Base UI commits on blur but not on Enter; refocus so keyboard users stay put.
export function commitNumberFieldOnEnter(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key !== "Enter" || isImeComposing(event)) return;
  const input = event.currentTarget;
  input.blur();
  input.focus();
}
