import { MOBILE_SHAPE } from "../../lib/designTokens";
import { createContext, type ReactNode } from "react";
import { Platform, View } from "react-native";

import { cn } from "../../lib/cn";
import { AppText as Text } from "./AppText";

export const LIST_SECTION_RADIUS =
  Platform.OS === "android" ? MOBILE_SHAPE.group.android : MOBILE_SHAPE.group.ios;

export const CompactListContext = createContext(false);

export function ListRowSeparator(props: { readonly hasLeading?: boolean }) {
  return <View className={cn("h-px bg-separator", props.hasLeading ? "ml-13" : "ml-4")} />;
}

export function ListSection(props: {
  readonly variant?: "grouped" | "compact" | "sidebar";
  readonly title?: string;
  readonly titleIcon?: ReactNode;
  readonly trailing?: ReactNode;
  readonly children: ReactNode;
  readonly footer?: string;
}) {
  const sidebar = props.variant === "sidebar";
  const compact = props.variant === "compact" || sidebar;
  return (
    <View className={sidebar ? "gap-1" : "gap-2"}>
      {props.title ? (
        <View className="flex-row items-center justify-between gap-3">
          <View
            className={
              props.variant === "compact" || (!sidebar && Platform.OS === "android")
                ? "min-w-0 flex-1 flex-row items-center gap-2 px-4"
                : "min-w-0 flex-1 flex-row items-center gap-2 px-2"
            }
          >
            {props.titleIcon}
            <Text
              accessibilityRole="header"
              textRole="footnote"
              className={cn(
                "shrink font-supaterm-medium",
                compact ? "text-foreground-secondary" : "text-foreground-muted",
              )}
            >
              {props.title}
            </Text>
          </View>
          {props.trailing}
        </View>
      ) : null}
      <CompactListContext value={compact}>
        <View
          className={sidebar ? undefined : "overflow-hidden border-continuous bg-grouped-card"}
          style={
            sidebar
              ? undefined
              : {
                  borderRadius: compact ? MOBILE_SHAPE.group.compact : LIST_SECTION_RADIUS,
                }
          }
        >
          {props.children}
        </View>
      </CompactListContext>
      {props.footer ? (
        <Text textRole="footnote" className="px-4 text-foreground-muted">
          {props.footer}
        </Text>
      ) : null}
    </View>
  );
}
