import type { ComponentProps, ReactNode } from "react";
import { Platform, type Pressable } from "react-native";
import { useResolveClassNames } from "uniwind";

import { AppActivityIndicator } from "./AppActivityIndicator";
import { ListRowLayout, type ListRowContentProps } from "./ListRowLayout";
import { RowActionPill } from "./RowActions";
import { RowPressable } from "./RowPressable";

/** Pressable props pass through, so inline confirms can bind their ref, touch and hint. */
export function ListActionRow({
  icon,
  leading,
  label,
  description,
  detail,
  meta,
  labelLines,
  labelEllipsizeMode,
  descriptionLines,
  descriptionEllipsizeMode,
  tone,
  loading,
  actionLabel,
  accessory,
  accessibilityHint,
  ...props
}: Omit<ComponentProps<typeof Pressable>, "children"> &
  ListRowContentProps & {
    readonly tone?: "default" | "danger";
    readonly loading?: boolean;
    readonly actionLabel?: string;
    readonly accessory?: ReactNode;
  }) {
  const rippleStyle = useResolveClassNames("bg-subtle-strong");
  const disabled = Boolean(props.disabled || loading);
  return (
    <RowPressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint ?? description}
      accessibilityState={{ disabled, busy: Boolean(loading) }}
      android_ripple={{ color: rippleStyle.backgroundColor }}
      unstable_pressDelay={Platform.OS === "android" ? 50 : undefined}
      {...props}
      disabled={disabled}
      className="bg-grouped-card ios:active:bg-foreground/10"
    >
      <ListRowLayout
        icon={icon}
        leading={leading}
        label={label}
        description={description}
        detail={detail}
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
          ) : (
            accessory
          )
        }
      />
    </RowPressable>
  );
}
