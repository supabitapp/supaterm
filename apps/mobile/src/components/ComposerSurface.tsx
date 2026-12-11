import type { ReactNode } from "react";
import { Platform, type ViewStyle } from "react-native";
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useDerivedValue,
  withTiming,
} from "react-native-reanimated";

import { useSidebarWorkspaceTabs } from "../features/layout/workspace/useSystemWorkspaceTabBar";
import { useUniwindTheme } from "../lib/useUniwindTheme";
import { useDeviceType } from "../native/native-layout-metrics";
import {
  COMPOSER_LAYOUT_TRANSITION,
  COMPOSER_TRANSITION_DURATION_MS,
} from "./composerLayoutTransition";
import { GlassSurface } from "./ui/GlassSurface";

const AnimatedGlassSurface = Animated.createAnimatedComponent(GlassSurface);

/** iPad workspace navigation is taller, so a collapsed composer row's controls grow to match. */
export function useCompactComposerMetrics() {
  const sidebarWorkspaceTabs = useSidebarWorkspaceTabs();
  const deviceType = useDeviceType();
  const large = sidebarWorkspaceTabs === "picker" || deviceType === "pad";
  return {
    large,
    inset: large ? 9 : 2,
    radius: large ? 31 : 27,
  } as const;
}

/**
 * The pill / card container — renders with Expo's native GlassView on supported
 * iOS 26+ devices, with a frosted blur fallback where supported.
 */
export function ComposerSurface(props: {
  readonly children: ReactNode;
  readonly style: ViewStyle;
  readonly animateLayout?: boolean;
  readonly transparent?: boolean;
}) {
  const colors = useUniwindTheme();
  const targetBorderRadius =
    typeof props.style.borderRadius === "number" ? props.style.borderRadius : 0;
  const shouldAnimate = props.animateLayout !== false && Platform.OS !== "android";
  const animatedBorderRadius = useDerivedValue(() =>
    shouldAnimate
      ? withTiming(targetBorderRadius, {
          duration: COMPOSER_TRANSITION_DURATION_MS,
          reduceMotion: ReduceMotion.System,
        })
      : targetBorderRadius,
  );
  const animatedShapeStyle = useAnimatedStyle(() => ({
    borderRadius: animatedBorderRadius.value,
  }));
  const layoutTransition = shouldAnimate ? COMPOSER_LAYOUT_TRANSITION : undefined;

  // Each native frame follows the same transition. Animating only the outer
  // clip leaves the glass and content at their final height on the first frame.
  return (
    <Animated.View
      // A shadow on this clipping view moves its children into a separate native container,
      // so toggling one would detach the editor and drop its focus.
      className={
        Platform.OS === "android"
          ? undefined
          : `shadow-[0_6px_28px] ${props.transparent ? "shadow-transparent" : "shadow-adaptive-black-a15-a35"}`
      }
      layout={layoutTransition}
      style={[
        animatedShapeStyle,
        {
          overflow: "hidden",
        },
      ]}
    >
      {!props.transparent ? (
        <AnimatedGlassSurface
          chrome="none"
          fallbackColor={colors["--color-composer-surface"]}
          fallbackClassName="border border-composer-border"
          glassEffectStyle="regular"
          pointerEvents="none"
          tintColor="transparent"
          layout={layoutTransition}
          style={[{ position: "absolute", inset: 0 }, animatedShapeStyle]}
        >
          {null}
        </AnimatedGlassSurface>
      ) : null}
      <Animated.View
        collapsable={false}
        layout={layoutTransition}
        style={[props.style, animatedShapeStyle]}
      >
        {props.children}
      </Animated.View>
    </Animated.View>
  );
}
