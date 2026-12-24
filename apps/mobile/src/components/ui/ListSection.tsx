import { MOBILE_SHAPE } from "../../lib/designTokens";
import {
  Children,
  createContext,
  Fragment,
  isValidElement,
  useEffect,
  type ReactNode,
} from "react";
import { AccessibilityInfo, Platform, View } from "react-native";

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
  /** Explains the section, or why its rows are locked. */
  readonly footer?: string;
  /** What is wrong with the section's values, above the footer and read out when it appears. */
  readonly problem?: string | undefined;
  /** Draws a hairline between rows, for forms. */
  readonly separated?: boolean;
  readonly separatorInset?: "edge" | "text";
}) {
  const sidebar = props.variant === "sidebar";
  const compact = props.variant === "compact" || sidebar;
  const rows = Children.toArray(props.children);
  return (
    <View className={sidebar ? "gap-1" : "gap-2"}>
      {props.title ? (
        <View className="flex-row items-center justify-between gap-3">
          <View
            className={cn("min-w-0 flex-1 flex-row items-center gap-2", sidebar ? "px-2" : "px-4")}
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
          {props.trailing ? (
            <View className="-my-3.5 flex-row items-center android:-my-[14.5px]">
              {props.trailing}
            </View>
          ) : null}
        </View>
      ) : null}
      {rows.length === 0 ? null : (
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
            {props.separated
              ? rows.map((row, index) => (
                  <Fragment key={isValidElement(row) ? row.key : index}>
                    {index > 0 ? (
                      <ListRowSeparator hasLeading={props.separatorInset === "text"} />
                    ) : null}
                    {row}
                  </Fragment>
                ))
              : props.children}
          </View>
        </CompactListContext>
      )}
      {props.problem ? <SectionProblem message={props.problem} /> : null}
      {props.footer ? (
        <Text
          textRole="footnote"
          className="px-4 text-foreground-muted"
          lineBreakStrategyIOS="push-out"
        >
          {props.footer}
        </Text>
      ) : null}
    </View>
  );
}

function SectionProblem(props: { readonly message: string }) {
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- announces the message to VoiceOver through AccessibilityInfo
  useEffect(() => {
    // Live regions reach TalkBack; VoiceOver needs an explicit announcement.
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(props.message);
  }, [props.message]);
  return (
    <Text
      textRole="footnote"
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      className="px-4 text-danger-foreground"
    >
      {props.message}
    </Text>
  );
}
