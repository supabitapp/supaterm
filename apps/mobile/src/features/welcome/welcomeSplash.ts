export interface WelcomeSplash {
  readonly background: string;
  readonly boltHeight: number;
}

/**
 * iOS's launch splash is B alone in the middle of the window, drawn 120pt wide by app.config.ts
 * with the 4% inset `scripts/lib/icon-art.ts` leaves around it.
 */
export function welcomeSplash(colorScheme: "light" | "dark"): WelcomeSplash {
  return {
    background: colorScheme === "dark" ? "#0a0a0a" : "#ffffff",
    boltHeight: (1 - 2 * 0.04) * 120,
  };
}
