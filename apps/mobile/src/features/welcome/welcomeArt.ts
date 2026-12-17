import type { Channel } from "@supaterm/brand/channels";

const appVariant = process.env.EXPO_PUBLIC_APP_VARIANT;

export const WELCOME_CHANNEL: Channel =
  appVariant === "development" ? "dev" : appVariant === "preview" ? "nightly" : "prod";

/** B's aura at rest, drawn by `apps/mobile/scripts/sync-welcome-aura.ts`. */
export const WELCOME_AURA_SOURCE =
  appVariant === "development"
    ? require("../../../assets/welcome-aura/dev.png")
    : appVariant === "preview"
      ? require("../../../assets/welcome-aura/nightly.png")
      : require("../../../assets/welcome-aura/prod.png");
