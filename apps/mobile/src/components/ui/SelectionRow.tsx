import type { ReactNode } from "react";
import { Platform, View } from "react-native";

import type { AppSymbolName } from "./AppSymbol";
import { ListChoiceRow } from "./ListChoiceRow";
import type { ListRowContentProps } from "./ListRowLayout";
import { LIST_SECTION_RADIUS } from "./ListSection";

const PIXEL_ROUNDING_OVERLAP = 1;

/** A picker row in a grouped list; the first and last rows round the group's corners. */
export function SelectionRow(props: {
  readonly icon?: AppSymbolName;
  /** Drawn where the icon goes, for marks a symbol can't express (a label's color dot). */
  readonly leading?: ReactNode;
  readonly onPress: () => void;
  readonly disabled?: boolean;
  readonly loading?: boolean;
  readonly selected: boolean;
  /** "checkbox" when several rows can be selected at once. */
  readonly role?: "radio" | "checkbox";
  readonly isFirst?: boolean;
  readonly isLast?: boolean;
  readonly subtitle?: string;
  readonly title: string;
  readonly titleEllipsizeMode?: ListRowContentProps["labelEllipsizeMode"];
}) {
  const lines = Platform.OS === "android" ? 2 : 1;
  const top = props.isFirst ? LIST_SECTION_RADIUS : 0;
  const bottom = props.isLast ? LIST_SECTION_RADIUS : 0;
  const overlap = props.isFirst ? 0 : PIXEL_ROUNDING_OVERLAP;
  return (
    <View
      pointerEvents="box-none"
      className="overflow-hidden border-continuous bg-grouped-card"
      style={{
        borderTopLeftRadius: top,
        borderTopRightRadius: top,
        borderBottomLeftRadius: bottom,
        borderBottomRightRadius: bottom,
        marginTop: -overlap,
        paddingTop: overlap,
      }}
    >
      <ListChoiceRow
        icon={props.icon}
        leading={props.leading}
        label={props.title}
        labelLines={lines}
        labelEllipsizeMode={lines === 1 ? props.titleEllipsizeMode : undefined}
        description={props.subtitle}
        descriptionLines={lines}
        descriptionInLabel
        role={props.role}
        selected={props.selected}
        separated={!props.isFirst}
        disabled={props.disabled}
        loading={props.loading}
        onPress={props.onPress}
      />
    </View>
  );
}
