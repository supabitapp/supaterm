import { Image } from "expo-image";

import { SUPATERM_BOLT_SOURCE } from "./brandAssets";

export function SupatermIcon(props: { readonly size: number }) {
  return (
    <Image
      source={SUPATERM_BOLT_SOURCE}
      accessibilityIgnoresInvertColors
      accessibilityLabel="Supaterm"
      style={{ width: props.size, height: props.size }}
    />
  );
}
