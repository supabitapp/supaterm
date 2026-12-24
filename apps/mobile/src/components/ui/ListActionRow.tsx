import type { ComponentProps } from "react";
import { Platform, type Pressable, View } from "react-native";
import { useResolveClassNames } from "uniwind";

import { AppText } from "./AppText";
import { AppActivityIndicator } from "./AppActivityIndicator";
import { ListRowLayout, type ListRowContentProps } from "./ListRowLayout";
import { RowPressable } from "./RowPressable";

/** Pressable props pass through, so inline confirms can bind their ref, touch and hint. */
export function ListActionRow({
  icon,
  label,
  description,
  problem,
  oneLine,
  detail,
  meta,
  tone,
  loading,
  actionLabel,
  accessibilityHint,
  ...props
}: Omit<ComponentProps<typeof Pressable>, "children"> &
  ListRowContentProps & {
    readonly tone?: "default" | "danger";
    readonly loading?: boolean;
    readonly actionLabel?: string;
  }) {
  const rippleStyle = useResolveClassNames("bg-subtle-strong");
  const disabled = Boolean(props.disabled || loading);
  return (
    <RowPressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint ?? problem ?? description}
      accessibilityState={{ disabled, busy: Boolean(loading) }}
      android_ripple={{ color: rippleStyle.backgroundColor }}
      unstable_pressDelay={Platform.OS === "android" ? 50 : undefined}
      {...props}
      disabled={disabled}
      className="bg-grouped-card"
    >
      <ListRowLayout
        icon={icon}
        label={label}
        description={description}
        problem={problem}
        oneLine={oneLine}
        detail={detail}
        meta={meta}
        tone={tone}
        disabled={disabled}
        accessory={
          loading ? (
            <AppActivityIndicator
              colorClassName={tone === "danger" ? "accent-danger-foreground" : "accent-icon"}
            />
          ) : actionLabel ? (
            <View className="max-w-[50%] rounded-full bg-subtle-strong px-3 py-0.5">
              <AppText textRole="footnote" className="text-center font-supaterm-medium">
                {actionLabel}
              </AppText>
            </View>
          ) : undefined
        }
      />
    </RowPressable>
  );
}
