export interface WelcomeSplash {
  readonly background: string;
  readonly boltHeight: number;
}

/**
 * iOS's launch splash is B alone in the middle of the window: `scripts/lib/icon-art.ts` draws its
 * 53 rows of squares at 2pt each.
 */
export function welcomeSplash(colorScheme: "light" | "dark"): WelcomeSplash {
  const { SPLASH_BACKGROUND } =
    require("@supaterm/brand/icon") as typeof import("@supaterm/brand/icon");
  return {
    background: SPLASH_BACKGROUND[colorScheme],
    boltHeight: 53 * 2,
  };
}
