const appVariant = process.env.EXPO_PUBLIC_APP_VARIANT;

/** The launch splash's own image, so Welcome's first frame is the splash to the pixel. */
const KEYCAP_SOURCE =
  appVariant === "development"
    ? require("../../../../../assets/dev/blueprint-ios-1024.png")
    : appVariant === "preview"
      ? require("../../../../../assets/nightly/nightly-ios-1024.png")
      : require("../../../../../assets/prod/black-ios-1024.png");

export interface WelcomeSplash {
  readonly background: string;
  readonly boltHeight: number;
  readonly boltX: number;
  readonly boltY: number;
  /** The art around B, its side, and B's middle in it as shares of that side. */
  readonly keycap: {
    readonly source: number;
    readonly size: number;
    readonly centerX: number;
    readonly centerY: number;
  } | null;
}

// The width expo-splash-screen draws the launch image at, from app.config.ts.
const SPLASH_ICON_SIZE = 220;

/**
 * The launch splash Welcome opens under: what it sits on, B's height and where its middle is from
 * the window's, and the keycap around B. Welcome's first frame redraws it, then lets the keycap go.
 */
export function welcomeSplash(colorScheme: "light" | "dark"): WelcomeSplash {
  const { ICON_BOLT, KEYCAP_VIEW } =
    require("@supaterm/brand/icon") as typeof import("@supaterm/brand/icon");
  const centerX = (ICON_BOLT.centerX - KEYCAP_VIEW.x) / KEYCAP_VIEW.size;
  const centerY = (ICON_BOLT.centerY - KEYCAP_VIEW.y) / KEYCAP_VIEW.size;
  return {
    background: colorScheme === "dark" ? "#0a0a0a" : "#ffffff",
    boltHeight: (SPLASH_ICON_SIZE * ICON_BOLT.height) / KEYCAP_VIEW.size,
    boltX: (centerX - 0.5) * SPLASH_ICON_SIZE,
    boltY: (centerY - 0.5) * SPLASH_ICON_SIZE,
    keycap: { source: KEYCAP_SOURCE, size: SPLASH_ICON_SIZE, centerX, centerY },
  };
}
