import type { ReactNode } from "react";
import { Platform, View } from "react-native";
import { useResolveClassNames } from "uniwind";

import { SymbolView } from "./AppSymbol";
import { ListRowLayout, type ListRowContentProps } from "./ListRowLayout";
import { ListRowSeparator } from "./ListSection";
import { RadioIndicator } from "./RadioIndicator";
import { RowPressable } from "./RowPressable";

export function ListChoiceRow(props: {
  readonly leading?: ReactNode;
  readonly label: string;
  readonly description?: string;
  readonly descriptionLines?: ListRowContentProps["descriptionLines"];
  readonly descriptionEllipsizeMode?: ListRowContentProps["descriptionEllipsizeMode"];
  readonly meta?: ReactNode;
  readonly selected: boolean;
  readonly separated?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  const rippleStyle = useResolveClassNames("bg-subtle-strong");
  return (
    <RowPressable
      accessibilityRole="radio"
      accessibilityLabel={props.label}
      accessibilityHint={props.description}
      accessibilityState={{ checked: props.selected, disabled: Boolean(props.disabled) }}
      disabled={props.disabled}
      onPress={props.onPress}
      android_ripple={{ color: rippleStyle.backgroundColor }}
      unstable_pressDelay={Platform.OS === "android" ? 50 : undefined}
      className="bg-grouped-card ios:active:bg-foreground/10"
    >
      {props.separated ? <ListRowSeparator hasLeading={Boolean(props.leading)} /> : null}
      <ListRowLayout
        leading={props.leading}
        label={props.label}
        description={props.description}
        descriptionLines={props.descriptionLines}
        descriptionEllipsizeMode={props.descriptionEllipsizeMode}
        meta={props.meta}
        disabled={props.disabled}
        accessory={
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            className="size-6 items-center justify-center"
          >
            {Platform.OS === "android" ? (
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
        }
      />
    </RowPressable>
  );
}
