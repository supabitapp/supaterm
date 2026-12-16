const appVariant = process.env.EXPO_PUBLIC_APP_VARIANT;

export const SUPATERM_BRAND_MARK_SOURCE =
  appVariant === "development"
    ? require("../../../../assets/dev/blueprint-web-apple-touch-180.png")
    : appVariant === "preview"
      ? require("../../../../assets/nightly/nightly-web-apple-touch-180.png")
      : require("../../../../assets/prod/supaterm-black-web-apple-touch-180.png");

export const SUPATERM_BOLT_SOURCE =
  appVariant === "development"
    ? require("../../../../assets/dev/blueprint-bolt-96.png")
    : appVariant === "preview"
      ? require("../../../../assets/nightly/nightly-bolt-96.png")
      : require("../../../../assets/prod/supaterm-black-bolt-96.png");
