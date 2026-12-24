import type { ReactNode } from "react";
import { Platform } from "react-native";
import { useResolveClassNames } from "uniwind";

import {
  LIST_ROW_PRESSED_CLASS_NAME,
  LIST_ROW_RIPPLE_CLASS_NAME,
  ListRowLayout,
  type ListRowContentProps,
} from "./ListRowLayout";
import { ListRowSeparator } from "./ListSection";
import { RowPressable } from "./RowPressable";
import { SelectionMark } from "./SelectionMark";

export function ListChoiceRow(props: {
  readonly icon?: ListRowContentProps["icon"];
  readonly leading?: ReactNode;
  readonly label: string;
  readonly labelLines?: ListRowContentProps["labelLines"];
  readonly labelEllipsizeMode?: ListRowContentProps["labelEllipsizeMode"];
  readonly description?: string;
  readonly descriptionLines?: ListRowContentProps["descriptionLines"];
  readonly descriptionEllipsizeMode?: ListRowContentProps["descriptionEllipsizeMode"];
  readonly detail?: string;
  readonly meta?: ReactNode;
  readonly descriptionInLabel?: boolean;
  readonly role?: "radio" | "checkbox";
  readonly selected: boolean;
  readonly separated?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  const rippleStyle = useResolveClassNames(LIST_ROW_RIPPLE_CLASS_NAME);
  const role = props.role ?? "radio";
  return (
    <RowPressable
      accessibilityRole={role}
      accessibilityLabel={
        props.descriptionInLabel
          ? [props.label, props.detail, props.description].filter(Boolean).join(", ")
          : [props.label, props.detail].filter(Boolean).join(", ")
      }
      accessibilityHint={props.descriptionInLabel ? undefined : props.description}
      accessibilityState={{ checked: props.selected, disabled: Boolean(props.disabled) }}
      disabled={props.disabled}
      onPress={props.onPress}
      android_ripple={{ color: rippleStyle.backgroundColor }}
      unstable_pressDelay={Platform.OS === "android" ? 50 : undefined}
      className={`bg-grouped-card ${LIST_ROW_PRESSED_CLASS_NAME}`}
    >
      {props.separated ? (
        <ListRowSeparator hasLeading={Boolean(props.icon || props.leading)} />
      ) : null}
      <ListRowLayout
        icon={props.icon}
        leading={props.leading}
        label={props.label}
        labelLines={props.labelLines}
        labelEllipsizeMode={props.labelEllipsizeMode}
        description={props.description}
        descriptionLines={props.descriptionLines}
        descriptionEllipsizeMode={props.descriptionEllipsizeMode}
        detail={props.detail}
        meta={props.meta}
        disabled={props.disabled}
        accessory={<SelectionMark selected={props.selected} role={role} />}
      />
    </RowPressable>
  );
}
