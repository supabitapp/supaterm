import { Image, type ImageProps } from "react-native";

export function SupatermIcon(props: Pick<ImageProps, "tintColor" | "tintColorClassName">) {
  return (
    <Image
      {...props}
      source={require("../../../../assets/prod/supaterm-black-bolt-96.png")}
      accessibilityIgnoresInvertColors
      accessibilityLabel="Supaterm"
      className="size-3.5"
    />
  );
}
