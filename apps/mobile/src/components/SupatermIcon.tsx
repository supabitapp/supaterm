import { Image } from "expo-image";

const appVariant = process.env.EXPO_PUBLIC_APP_VARIANT;
const BOLT_SOURCE =
  appVariant === "development"
    ? require("../../../../assets/dev/blueprint-bolt-96.png")
    : appVariant === "preview"
      ? require("../../../../assets/nightly/nightly-bolt-96.png")
      : require("../../../../assets/prod/supaterm-black-bolt-96.png");

export function SupatermIcon(props: { readonly size: number }) {
  return (
    <Image
      source={BOLT_SOURCE}
      accessibilityIgnoresInvertColors
      accessibilityLabel="Supaterm"
      style={{ width: props.size, height: props.size }}
    />
  );
}
