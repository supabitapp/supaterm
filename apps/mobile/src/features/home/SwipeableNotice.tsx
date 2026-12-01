import { StyleSheet, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, {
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
import { useReduceMotion } from "../../lib/useReducedMotionPreference";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";

import type { ReactNode } from "react";
import { useGT } from "gt-react-native";

export function SwipeableNotice(props: {
  readonly label: string;
  readonly wide?: boolean;
  readonly onDismiss: () => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const workspace = useWorkspaceTabs();
  const reduceMotion = useReduceMotion();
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
  const bottom = workspace?.bottomClearance ?? Math.max(insets.bottom, 12) + 12;
  const translation = useSharedValue(0);
  const height = useSharedValue(0);

  const gesture = usePanGesture({
    activeOffsetY: [-10, 10],
    failOffsetX: [-20, 20],
    onUpdate: (event) => {
      translation.set(event.translationY > 0 ? event.translationY : event.translationY * 0.2);
    },
    onDeactivate: (event) => {
      if (
        !event.canceled &&
        (event.translationY > height.value * 0.4 ||
          (event.velocityY > 600 && event.translationY > 0))
      ) {
        translation.set(
          withTiming(bottom + height.value, exitTiming, (finished) => {
            if (finished) runOnJS(props.onDismiss)();
          }),
        );
      } else {
        translation.set(withTiming(0, returnTiming));
      }
    },
  });
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translation.value }],
  }));

  return (
    <Animated.View
      className="absolute inset-x-3 z-[100]"
      style={{ bottom }}
      pointerEvents="box-none"
      entering={FadeInDown.duration(MOBILE_MOTION.enter)
        .easing(Easing.out(Easing.cubic))
        .reduceMotion(reduceMotion)}
      exiting={FadeOut.duration(MOBILE_MOTION.exit).reduceMotion(reduceMotion)}
    >
      <GestureDetector gesture={gesture}>
        <Animated.View
          collapsable={false}
          className={props.wide ? "w-full" : "self-center"}
          style={animatedStyle}
          onLayout={(event) => {
            height.set(event.nativeEvent.layout.height);
          }}
          onAccessibilityEscape={props.onDismiss}
        >
          <View
            accessible
            accessibilityRole="alert"
            accessibilityLabel={props.label}
            accessibilityActions={[{ name: "dismiss", label: gt("Dismiss") }]}
            onAccessibilityAction={props.onDismiss}
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
          />
          {props.children}
        </Animated.View>
      </GestureDetector>
    </Animated.View>
  );
}
