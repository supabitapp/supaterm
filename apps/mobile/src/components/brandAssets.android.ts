const appVariant = process.env.EXPO_PUBLIC_APP_VARIANT;

export const SUPATERM_BRAND_MARK_SOURCE =
  appVariant === "development"
    ? require("../../assets/android-icon-dev.png")
    : appVariant === "preview"
      ? require("../../assets/android-icon-nightly.png")
      : require("../../assets/android-icon-prod.png");

export const SUPATERM_BOLT_SOURCE =
  appVariant === "development"
    ? require("../../../../assets/dev/blueprint-bolt-96.png")
    : appVariant === "preview"
      ? require("../../../../assets/nightly/nightly-bolt-96.png")
      : require("../../../../assets/prod/supaterm-black-bolt-96.png");
