import { useState } from "react";

import { ListRowLayout, type ListRowContentProps } from "./ListRowLayout";
import { RowAction } from "./RowActions";
import { ThemedSwitch } from "./ThemedSwitch";
import { useGT } from "gt-react-native";

/**
 * A mixed row flips the value last picked on it, so a pick that some environments dropped can be
 * undone. Before any pick, it sets the value on everywhere.
 */
export function ListToggleRow(
  props: Pick<ListRowContentProps, "icon" | "label" | "description" | "meta" | "disabled"> & {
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
      meta={props.meta}
      disabled={props.disabled}
      accessory={
        props.value === null ? (
          <RowAction
            label={picked ? gt`Mixed · Set off` : gt`Mixed · Set on`}
            accessibilityLabel={
              picked
                ? gt`Set ${{ label: props.label }} off for selected environments`
                : gt`Set ${{ label: props.label }} on for selected environments`
            }
            accessibilityHint={props.description}
            disabled={props.disabled}
            className="max-w-[55%]"
            onPress={() => pick(!picked)}
          />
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
