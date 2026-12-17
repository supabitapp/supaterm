import type { WelcomeSplash } from "./welcomeSplash";

/**
 * Android's launch splash is B alone on the key's face, in the middle of the window, as tall as
 * `scripts/lib/android-icons.ts` draws it in the 192dp its splash shows. There is no keycap to
 * let go of.
 */
export function welcomeSplash(_colorScheme: "light" | "dark"): WelcomeSplash {
  const { KEY_FACE } = require("@supaterm/brand/icon") as typeof import("@supaterm/brand/icon");
  return {
    background: KEY_FACE,
    boltHeight: 0.72 * 192,
    boltX: 0,
    boltY: 0,
    keycap: null,
  };
}
