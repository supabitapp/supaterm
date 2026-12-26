import { MOBILE_SHAPE } from "../../lib/designTokens";
import { type ReactElement, type ReactNode, useEffect } from "react";
import { AccessibilityInfo, Platform, View, useWindowDimensions } from "react-native";

import { cn } from "../../lib/cn";
import { AppText } from "./AppText";
import { GlassSurface } from "./GlassSurface";
import { IconButton } from "./IconButton";
import { AppActivityIndicator } from "./AppActivityIndicator";
import { SymbolView, type AppSymbolName } from "./AppSymbol";
import { useGT } from "gt-react-native";

export interface ToastProps {
  readonly message: string;
  readonly description?: string;
  readonly singleLine?: boolean;
  readonly tone?: "default" | "success" | "warning" | "danger";
  readonly variant?: "card" | "capsule";
  /** Replaces the icon the tone gives. */
  readonly icon?: AppSymbolName;
  readonly busy?: boolean;
  readonly action?: ReactElement;
  readonly onDismiss?: () => void;
  readonly children?: ReactNode;
  readonly expanded?: boolean;
  readonly onExpandedChange?: (expanded: boolean) => void;
  /** The toast's height without its details, which stays put while they animate open. */
  readonly onCollapsedHeightChange?: (height: number) => void;
}

export function Toast(props: ToastProps) {
  const gt = useGT();
  const { fontScale, width } = useWindowDimensions();
  const { action, onCollapsedHeightChange } = props;
  const inlineAction = props.singleLine || (fontScale < 1.5 && width / fontScale >= 260);
  const message =
    props.singleLine && props.description
      ? `${props.message}: ${props.description}`
      : props.message;
  // A capsule hugs its content and keeps the action's pill concentric with its
  // edge. When the action moves below, it falls back to the card.
  const capsule = props.variant === "capsule" && inlineAction;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- announces the toast message to VoiceOver through AccessibilityInfo
  useEffect(() => {
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(props.message);
  }, [props.message]);
  return (
    <GlassSurface
      className={capsule ? "max-w-full self-center py-1.5 pl-4 pr-1.5" : "p-3"}
      style={{ borderRadius: MOBILE_SHAPE.toast }}
    >
      <View
        onLayout={
          onCollapsedHeightChange &&
          ((event) => {
            // The surface pads this block equally above and below.
            const { y, height } = event.nativeEvent.layout;
            onCollapsedHeightChange(height + y * 2);
          })
        }
      >
        <View
          className={cn(
            "flex-row items-center gap-x-3 gap-y-1",
            !props.singleLine && !props.onDismiss && "flex-wrap",
          )}
        >
          <View
            className={cn(
              "min-w-0 shrink flex-row items-center gap-3",
              !capsule && "grow",
              props.onExpandedChange && "min-w-[200px]",
            )}
          >
            {props.busy ? (
              <AppActivityIndicator />
            ) : (
              <SymbolView
                name={
                  props.icon ??
                  (props.tone === "danger" || props.tone === "warning"
                    ? "exclamationmark.triangle"
                    : "checkmark.circle")
                }
                size={20}
                tintColorClassName={
                  props.tone === "danger"
                    ? "accent-danger-foreground"
                    : props.tone === "warning"
                      ? "accent-warning-foreground"
                      : "accent-icon"
                }
              />
            )}
            <View
              className={cn("min-w-0 shrink", !capsule && "grow")}
              accessibilityLiveRegion="polite"
            >
              <AppText
                textRole="footnote"
                className="font-supaterm-semibold"
                numberOfLines={props.singleLine ? 1 : undefined}
                accessibilityLabel={props.singleLine ? message : undefined}
              >
                {message}
              </AppText>
              {props.description && !props.singleLine ? (
                <AppText textRole="label" className="text-foreground-muted">
                  {props.description}
                </AppText>
              ) : null}
            </View>
            {props.onExpandedChange ? (
              <IconButton
                accessibilityLabel={gt`Details`}
                expanded={props.expanded === true}
                icon={props.expanded ? "chevron.down" : "chevron.up"}
                onPress={() => props.onExpandedChange?.(!props.expanded)}
              />
            ) : null}
          </View>
          {inlineAction && action ? <View className="ms-auto max-w-full">{action}</View> : null}
          {props.onDismiss ? (
            <IconButton
              accessibilityLabel={gt`Dismiss message`}
              icon="xmark"
              onPress={props.onDismiss}
            />
          ) : null}
        </View>
        {action && !inlineAction ? <View className="mt-2 self-end">{action}</View> : null}
      </View>
      {props.expanded ? <View className="pt-3">{props.children}</View> : null}
    </GlassSurface>
  );
}
