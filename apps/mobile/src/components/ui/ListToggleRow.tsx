import { useState } from "react";
import { Pressable } from "react-native";

import { AppText } from "./AppText";
import { ListRowLayout, type ListRowContentProps } from "./ListRowLayout";
import { ThemedSwitch } from "./ThemedSwitch";
import { T, useGT } from "gt-react-native";

/**
 * A mixed row flips the value last picked on it, so a pick that some environments dropped can be
 * undone. Before any pick, it sets the value on everywhere.
 */
export function ListToggleRow(
  props: Omit<ListRowContentProps, "detail"> & {
    readonly descriptionBelow?: boolean;
    readonly value: boolean | null;
    readonly onValueChange: (value: boolean) => void;
  },
) {
  const gt = useGT();
  const [picked, setPicked] = useState(false);
  const pick = (value: boolean) => {
    setPicked(value);
    props.onValueChange(value);
  };
  return (
    <ListRowLayout
      icon={props.icon}
      label={props.label}
      description={props.description}
      descriptionBelow={props.descriptionBelow}
      disabled={props.disabled}
      accessory={
        props.value === null ? (
          <Pressable
            accessibilityLabel={
              picked
                ? gt`Set ${{ label: props.label }} off for selected environments`
                : gt`Set ${{ label: props.label }} on for selected environments`
            }
            accessibilityRole="button"
            accessibilityHint={props.description}
            accessibilityState={{ disabled: Boolean(props.disabled) }}
            disabled={props.disabled}
            className="min-h-[44px] max-w-[55%] justify-center rounded-full bg-subtle px-3 py-2 active:opacity-70 android:min-h-[48px]"
            onPress={() => pick(!picked)}
          >
            <AppText className="text-sm font-supaterm-medium text-foreground">
              {picked ? <T>Mixed · Set off</T> : <T>Mixed · Set on</T>}
            </AppText>
          </Pressable>
        ) : (
          <ThemedSwitch
            accessibilityLabel={props.label}
            accessibilityHint={props.description}
            disabled={props.disabled}
            style={{ alignSelf: "center" }}
            onValueChange={pick}
            value={props.value}
          />
        )
      }
    />
  );
}
