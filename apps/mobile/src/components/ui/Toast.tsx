import { MOBILE_MOTION, MOBILE_SHAPE } from "../../lib/designTokens";
import { useReducedMotionPreference } from "../../lib/useReducedMotionPreference";
import { type ReactElement, type ReactNode, useEffect } from "react";
import { AccessibilityInfo, Platform, Pressable, View, useWindowDimensions } from "react-native";
import Animated from "react-native-reanimated";

import { cn } from "../../lib/cn";
import { AppText } from "./AppText";
import { DisclosureChevron } from "./DisclosureChevron";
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
  readonly variant?: "card" | "capsule" | "compact";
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
  /** Hides the content behind a stacked toast in front, whose glass would show it through. */
  readonly recessed?: boolean;
}

export function Toast(props: ToastProps) {
  const gt = useGT();
  const reduceMotion = useReducedMotionPreference();
  const { fontScale, width } = useWindowDimensions();
  const { action, expanded = false, onCollapsedHeightChange, onExpandedChange } = props;
  const compact = props.variant === "compact";
  const inlineAction = compact || props.singleLine || (fontScale < 1.5 && width / fontScale >= 260);
  const message =
    props.singleLine && props.description
      ? `${props.message}: ${props.description}`
      : props.message;
  // A capsule keeps the action's pill concentric with its edge. When the action
  // moves below, it falls back to the card.
  const capsule = props.variant === "capsule" && inlineAction;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- announces the toast message to VoiceOver through AccessibilityInfo
  useEffect(() => {
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(props.message);
  }, [props.message]);
  const content = (
    <>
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
          size={compact ? 17 : 20}
          tintColorClassName={
            props.tone === "danger"
              ? "accent-danger-foreground"
              : props.tone === "warning"
                ? "accent-warning-foreground"
                : "accent-icon"
          }
        />
      )}
      <View className="min-w-0 shrink grow" accessibilityLiveRegion="polite">
        <AppText
          textRole="footnote"
          className="font-supaterm-semibold"
          numberOfLines={props.singleLine ? 1 : undefined}
          accessibilityLabel={props.singleLine ? message : undefined}
        >
          {message}
        </AppText>
        {props.description && !props.singleLine ? (
          <AppText
            textRole="label"
            className="text-foreground-muted"
            numberOfLines={props.variant === "capsule" ? 1 : undefined}
          >
            {props.description}
          </AppText>
        ) : null}
      </View>
    </>
  );
  return (
    <GlassSurface
      className={compact ? "py-1 ps-3.5 pe-1" : capsule ? "py-1.5 pl-4 pr-1.5" : "p-3"}
      style={{ borderRadius: MOBILE_SHAPE.toast }}
    >
      <Animated.View
        style={{
          opacity: props.recessed ? 0 : 1,
          transitionProperty: "opacity",
          transitionDuration: reduceMotion ? 0 : MOBILE_MOTION.enter,
        }}
        onLayout={
          onCollapsedHeightChange &&
          ((event) => {
            // The surface pads this block equally above and below.
            const { y, height } = event.nativeEvent.layout;
            onCollapsedHeightChange(height + y * 2);
          })
        }
      >
        <View className={cn("flex-row items-center", !compact && "gap-3")}>
          {onExpandedChange ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                props.description ? `${props.message} · ${props.description}` : props.message
              }
              accessibilityHint={gt`Details`}
              accessibilityState={{ expanded }}
              onPress={() => onExpandedChange(!expanded)}
              className="min-h-[44px] min-w-0 flex-1 flex-row items-center gap-2 py-1 active:opacity-70 android:min-h-[48px]"
            >
              {content}
              <DisclosureChevron
                expanded={expanded}
                collapsedDirection="right"
                size={14}
                tintColorClassName="accent-foreground-muted"
              />
            </Pressable>
          ) : (
            <View
              className={cn(
                "min-w-0 shrink grow flex-row items-center",
                compact ? "gap-2 py-1" : "gap-3",
              )}
            >
              {content}
            </View>
          )}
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
      </Animated.View>
      {expanded ? (
        <>
          <View className="me-2.5 border-t border-border" />
          {props.children}
        </>
      ) : null}
    </GlassSurface>
  );
}
