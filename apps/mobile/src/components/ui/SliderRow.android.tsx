import { Slider } from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";
import * as Haptics from "expo-haptics";
import { useRef } from "react";
import { View } from "react-native";

import { cn } from "../../lib/cn";
import { AppText as Text } from "./AppText";
import { SymbolView } from "./AppSymbol";
import { NativeThemeHost } from "./NativeThemeHost.android";
import { useControlTheme } from "./useControlTheme";
import type { SliderRowProps } from "./SliderRow.types";

export function SliderRow(props: SliderRowProps) {
  const { colors } = useControlTheme();
  // The value of the drag in progress; null between drags.
  const draft = useRef<number | null>(null);
  const commit = (value: number) => {
    if (props.disabled) return;
    const next = Math.min(
      props.max,
      Math.max(props.min, props.min + Math.round((value - props.min) / props.step) * props.step),
    );
    if (next === props.value) return;
    void Haptics.selectionAsync().catch(() => undefined);
    props.onChange(next);
  };
  return (
    <View className="gap-1 px-4 pt-2.5 pb-1">
      <View className="flex-row items-center gap-3">
        <View className="size-6 items-center justify-center">
          <SymbolView
            name={props.icon}
            size={24}
            tintColorClassName={props.disabled ? "accent-icon-muted" : "accent-icon"}
          />
        </View>
        <Text
          textRole="body"
          className={cn(
            "min-w-0 flex-1",
            props.disabled ? "text-foreground-muted" : "text-foreground",
          )}
        >
          {props.label}
        </Text>
        <Text
          textRole="footnote"
          className="text-foreground-muted"
          style={{ fontVariant: ["tabular-nums"] }}
        >
          {props.valueLabel}
        </Text>
      </View>
      <View
        accessible
        accessibilityLabel={props.label}
        accessibilityRole="adjustable"
        accessibilityState={{ disabled: Boolean(props.disabled) }}
        accessibilityValue={{
          min: props.min,
          max: props.max,
          now: props.value,
          text: props.valueLabel,
        }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === "increment") commit(props.value + props.step);
          else if (nativeEvent.actionName === "decrement") commit(props.value - props.step);
        }}
      >
        <View importantForAccessibility="no-hide-descendants">
          <NativeThemeHost style={{ height: 48, width: "100%" }}>
            <Slider
              min={props.min}
              max={props.max}
              value={props.value}
              steps={Math.max(0, Math.round((props.max - props.min) / props.step) - 1)}
              enabled={!props.disabled}
              modifiers={[fillMaxWidth()]}
              colors={{
                thumbColor: colors["--color-primary"],
                activeTrackColor: colors["--color-primary"],
                inactiveTrackColor: colors["--color-secondary"],
              }}
              onValueChange={(value) => {
                draft.current = value;
              }}
              onValueChangeFinished={() => {
                const value = draft.current;
                draft.current = null;
                if (value !== null) commit(value);
              }}
            />
          </NativeThemeHost>
        </View>
      </View>
    </View>
  );
}
