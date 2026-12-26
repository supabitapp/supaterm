import { Platform } from "react-native";
import { useResolveClassNames } from "uniwind";

import { AppActivityIndicator } from "./AppActivityIndicator";
import {
  LIST_ROW_PRESSED_CLASS_NAME,
  LIST_ROW_RIPPLE_CLASS_NAME,
  ListRowLayout,
  type ListRowContentProps,
} from "./ListRowLayout";
import { ListRowSeparator } from "./ListSection";
import { RowPressable } from "./RowPressable";
import { SelectionMark } from "./SelectionMark";

export function ListChoiceRow(
  props: ListRowContentProps & {
    readonly descriptionInLabel?: boolean;
    /** A checkbox row is one of several that can be selected at once. */
    readonly role?: "radio" | "checkbox";
    readonly selected: boolean;
    readonly loading?: boolean;
    readonly separated?: boolean;
    /** Drawn as disabled while it can still be pressed. */
    readonly dimmed?: boolean;
    readonly onPress: () => void;
  },
) {
  const rippleStyle = useResolveClassNames(LIST_ROW_RIPPLE_CLASS_NAME);
  const role = props.role ?? "radio";
  const disabled = Boolean(props.disabled || props.loading);
  return (
    <RowPressable
      accessibilityRole={role}
      accessibilityLabel={[props.label, props.detail, props.descriptionInLabel && props.description]
        .filter(Boolean)
        .join(", ")}
      accessibilityHint={props.descriptionInLabel ? undefined : props.description}
      accessibilityState={{ checked: props.selected, disabled, busy: props.loading }}
      disabled={disabled}
      onPress={props.onPress}
      android_ripple={{ color: rippleStyle.backgroundColor }}
      unstable_pressDelay={Platform.OS === "android" ? 50 : undefined}
      className={`bg-grouped-card ${LIST_ROW_PRESSED_CLASS_NAME}`}
    >
      {props.separated ? (
        <ListRowSeparator hasLeading={Boolean(props.icon || props.leading)} />
      ) : null}
      <ListRowLayout
        {...props}
        disabled={(disabled && !props.loading) || props.dimmed}
        accessory={
          props.loading && !props.selected ? (
            <AppActivityIndicator />
          ) : (
            <SelectionMark selected={props.selected} role={role} />
          )
        }
      />
    </RowPressable>
  );
}
