import type { ComponentProps, ReactNode } from "react";
import { Platform, View, type Pressable } from "react-native";
import { useResolveClassNames } from "uniwind";

import { AppActivityIndicator } from "./AppActivityIndicator";
import { DisclosureChevron } from "./DisclosureChevron";
import {
  LIST_ROW_PRESSED_CLASS_NAME,
  LIST_ROW_RIPPLE_CLASS_NAME,
  ListRowLayout,
  type ListRowContentProps,
} from "./ListRowLayout";
import { RowActionPill } from "./RowActions";
import { RowPressable } from "./RowPressable";

/** Pressable props pass through, so inline confirms can bind their ref, touch and hint. */
export function ListActionRow({
  icon,
  leading,
  label,
  description,
  problem,
  oneLine,
  detail,
  detailTone,
  meta,
  labelLines,
  labelEllipsizeMode,
  descriptionLines,
  descriptionEllipsizeMode,
  tone,
  loading,
  actionLabel,
  accessory,
  expanded,
  accessibilityHint,
  ...props
}: Omit<ComponentProps<typeof Pressable>, "children"> &
  ListRowContentProps & {
    readonly tone?: "default" | "danger";
    readonly loading?: boolean;
    readonly actionLabel?: string;
    readonly accessory?: ReactNode;
    readonly expanded?: boolean;
  }) {
  const rippleStyle = useResolveClassNames(LIST_ROW_RIPPLE_CLASS_NAME);
  const disabled = Boolean(props.disabled || loading);
  return (
    <RowPressable
      accessibilityRole="button"
      accessibilityLabel={[label, detail].filter(Boolean).join(", ")}
      accessibilityHint={accessibilityHint ?? problem ?? description}
      android_ripple={{ color: rippleStyle.backgroundColor }}
      unstable_pressDelay={Platform.OS === "android" ? 50 : undefined}
      {...props}
      accessibilityState={{
        ...props.accessibilityState,
        disabled,
        busy: Boolean(loading),
        ...(expanded === undefined ? {} : { expanded }),
      }}
      disabled={disabled}
      className={`bg-grouped-card ${LIST_ROW_PRESSED_CLASS_NAME}`}
    >
      <ListRowLayout
        icon={icon}
        leading={leading}
        label={label}
        description={description}
        problem={problem}
        oneLine={oneLine}
        detail={detail}
        detailTone={detailTone}
        meta={meta}
        labelLines={labelLines}
        labelEllipsizeMode={labelEllipsizeMode}
        descriptionLines={descriptionLines}
        descriptionEllipsizeMode={descriptionEllipsizeMode}
        tone={tone}
        disabled={disabled}
        accessory={
          loading ? (
            <AppActivityIndicator
              colorClassName={tone === "danger" ? "accent-danger-foreground" : "accent-icon"}
            />
          ) : actionLabel ? (
            <RowActionPill
              label={actionLabel}
              tone={tone === "danger" ? "danger" : undefined}
              disabled={disabled}
              className="max-w-[50%]"
            />
          ) : expanded === undefined ? (
            accessory
          ) : (
            <View className="w-[16px] items-center">
              <DisclosureChevron
                expanded={expanded}
                size={14}
                tintColorClassName="accent-chevron"
              />
            </View>
          )
        }
      />
    </RowPressable>
  );
}
