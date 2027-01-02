import { Platform, StyleSheet, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  cubicBezier,
  Easing,
  FadeInDown,
  FadeOut,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MOBILE_MOTION } from "../../lib/designTokens";
import { useReducedMotionPreference, useReduceMotion } from "../../lib/useReducedMotionPreference";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";
import { FabTopContext } from "./FabScrollContext";

import { use, type ReactNode } from "react";
import { useGT } from "gt-react-native";

/** Where the bottom notice slot sits: above the workspace's bars and the New thread FAB. */
export function useNoticeBottom() {
  const insets = useSafeAreaInsets();
  const workspace = useWorkspaceTabControls();
  const fabTop = use(FabTopContext);
  const columnMetrics = useNativeColumnLayoutMetrics();
  if (fabTop !== undefined) return fabTop + 12;
  const clearance = workspace?.bottomClearance ?? Math.max(insets.bottom, 12) + 12;
  // Only the column's safe area includes UIKit's bottom tab bar. Beside a vertical rail it holds
  // the search toolbar instead, which the workspace clearance already accounts for.
  return Platform.OS === "ios" && (columnMetrics?.verticalBarEdge ?? "none") === "none"
    ? Math.max(clearance, (columnMetrics?.safeArea.bottom ?? 0) + 8)
    : clearance;
}

/** How many notices a collapsed stack shows, counting the one in front. */
const VISIBLE_STACK_DEPTH = 3;
const STACK_EASING = cubicBezier(0.77, 0, 0.175, 1);

export interface NoticeStackPlace {
  /** How far above the slot's bottom the notice rests. */
  readonly lift: number;
  /** How many notices are in front of this one in a collapsed stack. */
  readonly depth: number;
  readonly spread: boolean;
  /** Opens or closes the stack. Absent when there is nothing to open. */
  readonly onToggle?: () => void;
}

export function SwipeableNotice(props: {
  readonly label: string;
  readonly swipeDirection?: "down" | "horizontal";
  readonly onDismiss: () => void;
  readonly stack?: NoticeStackPlace | undefined;
  /** Above the screen's bottom edge, outside the notice slot of a thread list. */
  readonly bottom?: number | undefined;
  /** The notice's full height, including any open details. */
  readonly onHeightChange?: (height: number) => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const reduceMotion = useReduceMotion();
  const motionReduced = useReducedMotionPreference();
  const { lift = 0, depth = 0, spread = false, onToggle } = props.stack ?? {};
  const exitTiming = {
    duration: MOBILE_MOTION.exit,
    easing: Easing.in(Easing.cubic),
    reduceMotion,
  };
  const returnTiming = {
    duration: MOBILE_MOTION.adjust,
    easing: Easing.out(Easing.cubic),
    reduceMotion,
  };
  const slotBottom = useNoticeBottom();
  const bottom = props.bottom ?? slotBottom;
  const translation = useSharedValue(0);
  const horizontal = props.swipeDirection === "horizontal";
  const extent = useSharedValue(0);
  const { onDismiss } = props;

  const gesture = usePanGesture({
    activeOffsetX: horizontal ? [-10, 10] : undefined,
    failOffsetY: horizontal ? [-12, 12] : undefined,
    activeOffsetY: horizontal ? undefined : [-10, 10],
    failOffsetX: horizontal ? undefined : [-20, 20],
    onUpdate: (event) => {
      if (horizontal) translation.set(event.translationX);
      else translation.set(event.translationY > 0 ? event.translationY : event.translationY * 0.2);
    },
    onDeactivate: (event) => {
      const dismiss = horizontal
        ? Math.abs(event.translationX) > extent.get() * 0.25 ||
          (Math.abs(event.velocityX) > 800 && event.translationX * event.velocityX > 0)
        : event.translationY > extent.get() * 0.4 ||
          (event.velocityY > 600 && event.translationY > 0);
      if (event.canceled || !dismiss) {
        translation.set(withTiming(0, returnTiming));
        return;
      }
      const target = horizontal
        ? Math.sign(event.translationX) * (extent.get() + 24)
        : bottom + lift + extent.get();
      translation.set(
        withTiming(target, exitTiming, (finished) => {
          if (finished) runOnJS(onDismiss)();
        }),
      );
    },
  });
  const animatedStyle = useAnimatedStyle(() => ({
    transform: horizontal
      ? [{ translateX: translation.value }]
      : [{ translateY: translation.value }],
  }));

  return (
    <Animated.View
      className="absolute inset-x-3 z-[100]"
      style={{
        bottom,
        opacity: depth < VISIBLE_STACK_DEPTH ? 1 : 0,
        // The top edge is what shows behind the notice in front, so scaling keeps it in place.
        transformOrigin: "top",
        transform: [{ translateY: -lift }, { scale: 1 - depth * 0.05 }],
        transitionProperty: ["transform", "opacity"],
        transitionDuration: motionReduced ? 0 : MOBILE_MOTION.enter,
        transitionTimingFunction: STACK_EASING,
      }}
      pointerEvents={depth > 0 ? "none" : "box-none"}
      accessibilityElementsHidden={depth > 0}
      importantForAccessibility={depth > 0 ? "no-hide-descendants" : "auto"}
    >
      <Animated.View
        pointerEvents="box-none"
        entering={FadeInDown.duration(MOBILE_MOTION.enter)
          .easing(Easing.out(Easing.cubic))
          .reduceMotion(reduceMotion)}
        exiting={FadeOut.duration(MOBILE_MOTION.exit).reduceMotion(reduceMotion)}
      >
        <GestureDetector gesture={gesture}>
          <Animated.View
            collapsable={false}
            className="w-full"
            style={animatedStyle}
            onLayout={(event) => {
              const { width, height } = event.nativeEvent.layout;
              extent.set(horizontal ? width : height);
              props.onHeightChange?.(height);
            }}
            onAccessibilityEscape={props.onDismiss}
          >
            <View
              accessible
              accessibilityRole="alert"
              accessibilityLabel={props.label}
              accessibilityActions={[
                { name: "dismiss", label: gt`Dismiss` },
                ...(onToggle
                  ? [{ name: "toggle", label: spread ? gt`Show less` : gt`Show all` }]
                  : []),
              ]}
              onAccessibilityAction={(event) =>
                event.nativeEvent.actionName === "toggle" ? onToggle?.() : props.onDismiss()
              }
              pointerEvents="none"
              style={StyleSheet.absoluteFill}
            />
            {props.children}
          </Animated.View>
        </GestureDetector>
      </Animated.View>
    </Animated.View>
  );
}
