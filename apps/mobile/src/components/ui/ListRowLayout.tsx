import { use, type ReactNode } from "react";
import { Platform, useWindowDimensions, View } from "react-native";

import { cn } from "../../lib/cn";
import { CompactListContext } from "./ListSection";
import { AppText, type AppTextProps } from "./AppText";
import { SymbolView, type AppSymbolName } from "./AppSymbol";

export type RowTone = "good" | "danger" | "warning" | "muted";

export const ROW_TONE_CLASS_NAMES = {
  good: "text-adaptive-emerald-700-300",
  danger: "text-danger-foreground",
  warning: "text-warning-foreground",
  muted: "text-foreground-muted",
} as const satisfies Record<RowTone, string>;

export const LIST_ROW_PRESSED_CLASS_NAME = "ios:active:bg-foreground/10";
export const LIST_ROW_PRESSED_WITHOUT_RIPPLE_CLASS_NAME = `${LIST_ROW_PRESSED_CLASS_NAME} android:active:opacity-70`;
export const LIST_ROW_RIPPLE_CLASS_NAME = "bg-foreground/10";

export interface ListRowContentProps {
  readonly icon?: AppSymbolName;
  /** Drawn in the icon column for marks a single symbol can't express. */
  readonly leading?: ReactNode;
  /** Right before the label, such as a status dot. */
  readonly mark?: ReactNode;
  /** In place of the icon, for a bigger mark such as a machine's tile. */
  readonly tile?: ReactNode;
  readonly label: string;
  readonly description?: string;
  /** The description's color, where it says how something is. */
  readonly descriptionTone?: RowTone;
  /** Why the row's last action failed, in the failure color. */
  readonly problem?: string | undefined;
  readonly detail?: string;
  readonly detailTone?: RowTone;
  /** Rich secondary content under the description, such as scores with emphasized values. */
  readonly meta?: ReactNode;
  readonly disabled?: boolean;
  /** Drawn as disabled while it can still be pressed. */
  readonly dimmed?: boolean;
  /** Keeps what is under the label to one line, for a row that shows all of it when tapped. */
  readonly oneLine?: boolean;
  readonly labelLines?: number;
  readonly labelEllipsizeMode?: AppTextProps["ellipsizeMode"];
  readonly descriptionLines?: number;
  readonly descriptionEllipsizeMode?: AppTextProps["ellipsizeMode"];
}

export function ListRowLayout({
  icon,
  leading,
  mark,
  labelAside,
  label,
  description,
  descriptionTone = "muted",
  problem,
  detail,
  detailTone = "muted",
  meta,
  disabled,
  dimmed,
  oneLine,
  labelLines,
  labelEllipsizeMode,
  descriptionLines,
  descriptionEllipsizeMode,
  accessory,
  descriptionBelow,
  tone = "default",
}: Omit<ListRowContentProps, "label" | "description"> & {
  readonly label: ReactNode;
  readonly labelAside?: ReactNode;
  readonly description?: ReactNode;
  readonly descriptionBelow?: boolean;
  readonly accessory?: ReactNode;
  readonly tone?: "default" | "danger";
}) {
  const compact = use(CompactListContext);
  const { fontScale } = useWindowDimensions();
  const stackDetail = fontScale >= 1.5;
  const hint = description ? (
    <AppText
      textRole="footnote"
      className="text-foreground-muted"
      numberOfLines={oneLine ? 1 : descriptionLines}
      ellipsizeMode={descriptionEllipsizeMode}
      lineBreakStrategyIOS="push-out"
    >
      {description}
    </AppText>
  ) : null;
  return (
    <View
      className={cn(
        "flex-row items-center gap-3 px-4",
        descriptionBelow && description && "flex-wrap gap-y-1",
        compact ? "min-h-[44px] py-2.5 android:min-h-[48px]" : "min-h-14 py-3",
        (description || problem || meta) && (compact ? "min-h-16 py-3" : "min-h-18"),
      )}
    >
      {tile ? (
        tile
      ) : icon ? (
        <View className="size-6 items-center justify-center">
          <SymbolView
            name={icon}
            size={Platform.OS === "android" ? 24 : compact ? 20 : 22}
            tintColorClassName={
              disabled
                ? "accent-icon-muted"
                : tone === "danger"
                  ? "accent-danger-foreground"
                  : "accent-icon"
            }
            type="monochrome"
            weight="regular"
          />
        </View>
      ) : leading ? (
        <View className={cn("size-6 items-center justify-center", disabled && "opacity-50")}>
          {leading}
        </View>
      ) : null}
      <View className={cn("min-w-0 flex-1", compact ? "gap-0.5" : "gap-1")}>
        <View className="flex-row items-center gap-1.5">
          {mark}
          <AppText
            textRole="body"
            numberOfLines={oneLine ? 1 : undefined}
            className={cn(
              "shrink",
              disabled
                ? "text-foreground-muted"
                : tone === "danger"
                  ? "text-danger-foreground"
                  : "text-foreground",
            )}
            numberOfLines={labelLines}
            ellipsizeMode={labelEllipsizeMode}
          >
            {label}
          </AppText>
          {labelAside}
        </View>
        {descriptionBelow ? null : hint}
        {problem ? (
          <AppText
            textRole="footnote"
            className="text-danger-foreground"
            numberOfLines={oneLine ? 1 : undefined}
          >
            {problem}
          </AppText>
        ) : null}
        {detail && stackDetail ? (
          <AppText textRole="footnote" className={ROW_TONE_CLASS_NAMES[detailTone]}>
            {detail}
          </AppText>
        ) : null}
        {meta}
      </View>
      {detail && !stackDetail ? (
        <AppText
          textRole="footnote"
          className={cn("max-w-[40%] shrink text-right", ROW_TONE_CLASS_NAMES[detailTone])}
          numberOfLines={compact ? undefined : 1}
          ellipsizeMode="middle"
        >
          {detail}
        </AppText>
      ) : null}
      {accessory}
      {descriptionBelow && hint ? (
        <View className={cn("w-full", Boolean(icon || leading) && "pl-9")}>{hint}</View>
      ) : null}
    </View>
  );
}
