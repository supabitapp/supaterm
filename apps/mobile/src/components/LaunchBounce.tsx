import { Image, PlatformColor, StyleSheet } from "react-native";
import Animated, {
  Easing,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { IOS_SPLASH_ICON_WIDTH } from "../lib/launchSplash";

const JUMP_HEIGHT = IOS_SPLASH_ICON_WIDTH * 0.2;
const HALF_JUMP_MS = 240;
const FADE_MS = 160;

function jump(
  offset: SharedValue<number>,
  opacity: SharedValue<number>,
  ready: SharedValue<boolean>,
  onGone: () => void,
) {
  "worklet";
  offset.value = withSequence(
    withTiming(-JUMP_HEIGHT, { duration: HALF_JUMP_MS, easing: Easing.out(Easing.quad) }),
    withTiming(0, { duration: HALF_JUMP_MS, easing: Easing.in(Easing.quad) }, (finished) => {
      if (!finished) return;
      if (!ready.value) {
        jump(offset, opacity, ready, onGone);
        return;
      }
      opacity.value = withTiming(0, { duration: FADE_MS }, (faded) => {
        if (faded) scheduleOnRN(onGone);
      });
    }),
  );
}

/**
 * A copy of the iOS launch screen, drawn from the same asset catalog entries, that bounces the
 * icon until `ready` and then lands and fades out.
 */
export function LaunchBounce(props: {
  readonly ready: SharedValue<boolean>;
  readonly onShown: () => void;
  readonly onGone: () => void;
}) {
  const { ready, onShown, onGone } = props;
  const offset = useSharedValue(0);
  const opacity = useSharedValue(1);
  const coverStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));
  const iconStyle = useAnimatedStyle(() => ({ transform: [{ translateY: offset.value }] }));

  return (
    <Animated.View
      style={[styles.cover, coverStyle]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Animated.View style={iconStyle}>
        <Image
          source={{ uri: "SplashScreenLogo" }}
          style={styles.icon}
          onLoad={() => {
            onShown();
            jump(offset, opacity, ready, onGone);
          }}
        />
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  cover: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: PlatformColor("SplashScreenBackground"),
  },
  icon: { width: IOS_SPLASH_ICON_WIDTH, height: IOS_SPLASH_ICON_WIDTH },
});
