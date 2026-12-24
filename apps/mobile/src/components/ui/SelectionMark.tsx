import { Platform, View } from "react-native";

import { SymbolView } from "./AppSymbol";
import { RadioIndicator } from "./RadioIndicator";

export function SelectionMark(props: {
  readonly selected: boolean;
  readonly role?: "radio" | "checkbox";
}) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="size-6 items-center justify-center"
    >
      {Platform.OS === "android" && props.role !== "checkbox" ? (
        <RadioIndicator selected={props.selected} />
      ) : props.selected ? (
        <SymbolView
          name="checkmark"
          size={18}
          tintColorClassName="accent-primary-text"
          type="monochrome"
          weight="semibold"
        />
      ) : null}
    </View>
  );
}
