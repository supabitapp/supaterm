import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import type { ComponentProps, ReactNode } from "react";
import { Pressable, ScrollView, View, type ColorValue } from "react-native";
import { DisclosureChevron } from "../../components/ui/DisclosureChevron";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { THREAD_WORK_ROW_MIN_HEIGHT, type deriveThreadWorkLogSizing } from "../../lib/layout";

export function WorkLogBlock({
  children,
  layout = "standalone",
  continues = false,
}: {
  children: ReactNode;
  layout?: "standalone" | "group-header";
  continues?: boolean | undefined;
}) {
  return (
    <View className={continues || layout === "group-header" ? "-mx-1 px-1" : "-mx-1 mb-1 px-1"}>
      {children}
    </View>
  );
}

export function WorkLogRows({
  children,
  onLayout,
}: {
  children: ReactNode;
  onLayout?: ComponentProps<typeof View>["onLayout"];
}) {
  return (
    <View className="gap-px" onLayout={onLayout}>
      {children}
    </View>
  );
}

export function WorkLogIconSlot({ children }: { children: ReactNode }) {
  return <View className="relative h-6 w-6 shrink-0 items-center justify-center">{children}</View>;
}

/** Keeps its width without a chevron, so trailing text lines up across rows. */
export function WorkLogDisclosureSlot({
  expanded,
  color,
}: {
  /** Null for a row that does not open. */
  expanded: boolean | null;
  color: ColorValue;
}) {
  return (
    <View className="h-4 w-4 shrink-0 items-end justify-center">
      {expanded === null ? null : (
        <DisclosureChevron
          expanded={expanded}
          collapsedDirection="down"
          size={11}
          tintColor={color}
        />
      )}
    </View>
  );
}

export function WorkLogDetailScroll({ children }: { children: ReactNode }) {
  return (
    <ScrollView
      nestedScrollEnabled
      directionalLockEnabled
      showsVerticalScrollIndicator
      className="max-h-60"
      contentContainerStyle={{ paddingRight: 8 }}
    >
      {children}
    </ScrollView>
  );
}

export function WorkLogStaticRow({
  symbol,
  iconColor,
  continues,
  children,
}: {
  symbol: AppSymbolName;
  iconColor: ColorValue;
  continues?: boolean | undefined;
  children: ReactNode;
}) {
  return (
    <WorkLogBlock continues={continues}>
      <View
        className="flex-row items-center gap-1.5 px-0.5"
        style={{ minHeight: THREAD_WORK_ROW_MIN_HEIGHT }}
      >
        <WorkLogIconSlot>
          <SymbolView
            name={symbol}
            size={14}
            weight="medium"
            tintColor={iconColor}
            type="monochrome"
          />
        </WorkLogIconSlot>
        <Text numberOfLines={2} className="min-w-0 flex-1 text-sm text-foreground-muted">
          {children}
        </Text>
      </View>
    </WorkLogBlock>
  );
}

function WorkLogLine({
  children,
  rowSizing,
}: {
  children: ReactNode;
  rowSizing: ReturnType<typeof deriveThreadWorkLogSizing> | undefined;
}) {
  return (
    <View
      className="flex-row items-center gap-1.5"
      style={{ minHeight: rowSizing?.estimatedRowHeight ?? THREAD_WORK_ROW_MIN_HEIGHT }}
    >
      {children}
    </View>
  );
}

/** A `WorkLogPressable` row with nothing to press, still read out as one element. */
export function WorkLogPlainRow({
  children,
  rowSizing,
  accessibilityLabel,
}: {
  children: ReactNode;
  rowSizing?: ReturnType<typeof deriveThreadWorkLogSizing>;
  accessibilityLabel: string;
}) {
  return (
    <View accessible accessibilityLabel={accessibilityLabel} className="px-0.5">
      <WorkLogLine rowSizing={rowSizing}>{children}</WorkLogLine>
    </View>
  );
}

export function WorkLogPressable({
  children,
  rowSizing,
  trailing,
  ...props
}: Omit<ComponentProps<typeof Pressable>, "children" | "className" | "style" | "hitSlop"> & {
  children: ReactNode;
  rowSizing?: ReturnType<typeof deriveThreadWorkLogSizing>;
  trailing?: ReactNode;
}) {
  const pressable = (
    <Pressable {...props} hitSlop={4} className="rounded-md px-0.5 py-0 active:bg-subtle">
      <WorkLogLine rowSizing={rowSizing}>{children}</WorkLogLine>
    </Pressable>
  );
  return trailing ? (
    <View className="flex-row items-center gap-2">
      <View className="min-w-0 flex-1">{pressable}</View>
      {trailing}
    </View>
  ) : (
    pressable
  );
}

export function WorkLogLabel({
  children,
  tone = "default",
  ellipsizeMode = "tail",
  wrap = false,
}: {
  children: ReactNode;
  tone?: "default" | "danger" | "warning";
  ellipsizeMode?: "middle" | "tail";
  wrap?: boolean;
}) {
  return (
    <Text
      selectable={false}
      numberOfLines={wrap ? 0 : 1}
      ellipsizeMode={ellipsizeMode}
      className={cn(
        "min-w-0 flex-1 text-sm text-foreground-muted",
        tone === "danger" && "font-supaterm-medium text-adaptive-rose-600-400",
        tone === "warning" && "font-supaterm-medium text-warning-foreground",
      )}
    >
      {children}
    </Text>
  );
}
