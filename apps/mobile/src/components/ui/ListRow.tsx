import { Platform, type PressableProps, View } from "react-native";

import { useResolveClassNames } from "uniwind";
import { SymbolView } from "./AppSymbol";
import {
  LIST_ROW_PRESSED_CLASS_NAME,
  LIST_ROW_RIPPLE_CLASS_NAME,
  ListRowLayout,
  type ListRowContentProps,
} from "./ListRowLayout";
import { HELD_ROW_PRESS } from "./HoldDragRow";
import { RowPressable } from "./RowPressable";
import { SelectionMark } from "./SelectionMark";

export function ListRow(
  props: ListRowContentProps &
    Pick<
      PressableProps,
      | "onLongPress"
      | "onTouchStart"
      | "android_disableSound"
      | "accessibilityActions"
      | "onAccessibilityAction"
    > & {
      readonly held?: boolean;
      readonly accessibilityLabel?: string;
      readonly onPress: () => void;
      readonly tone?: "default" | "danger";
      readonly selected?: boolean;
      readonly accessory?: "disclosure" | "menu";
    },
) {
  const rippleStyle = useResolveClassNames(LIST_ROW_RIPPLE_CLASS_NAME);
  return (
    <RowPressable
      accessibilityRole="button"
      accessibilityLabel={
        props.accessibilityLabel ??
        [props.label, props.problem, props.description, props.detail].filter(Boolean).join(", ")
      }
      accessibilityState={{
        disabled: Boolean(props.disabled),
        ...(props.selected === undefined ? {} : { checked: props.selected }),
      }}
      disabled={props.disabled}
      onPress={props.onPress}
      onLongPress={props.onLongPress}
      onTouchStart={props.onTouchStart}
      android_disableSound={props.android_disableSound}
      accessibilityActions={props.accessibilityActions}
      onAccessibilityAction={props.onAccessibilityAction}
      {...(props.held ? HELD_ROW_PRESS : {})}
      android_ripple={{ color: rippleStyle.backgroundColor }}
      unstable_pressDelay={Platform.OS === "android" ? 50 : undefined}
      className={`bg-grouped-card ${LIST_ROW_PRESSED_CLASS_NAME}`}
    >
      <ListRowLayout
        {...props}
        accessory={
          <View className="flex-row items-center gap-3">
            {props.selected === undefined ? null : <SelectionMark selected={props.selected} />}
            {props.accessory === "menu" ? (
              <View className="w-[16px] items-center">
                <SymbolView
                  name="chevron.down"
                  size={14}
                  tintColorClassName="accent-chevron"
                  type="monochrome"
                  weight="regular"
                />
              </View>
            ) : (
              <SymbolView
                name="chevron.right"
                size={16}
                tintColorClassName="accent-chevron"
                type="monochrome"
                weight="semibold"
              />
            )}
          </View>
        }
      />
    </RowPressable>
  );
}
