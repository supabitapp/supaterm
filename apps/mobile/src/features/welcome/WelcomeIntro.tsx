import { Image, type ImageRef } from "expo-image";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { releaseLaunchSplashForWelcome, useLaunchSplashPhase } from "../../lib/launch-splash";
import { useReducedMotionPreference } from "../../lib/useReducedMotionPreference";
import { floatingBolt } from "./floatingBolt";
import { WELCOME_AURA_SOURCE } from "./welcomeArt";
import { WelcomeBolt, welcomeBoltSize } from "./WelcomeBolt";
import {
  contentOpacity,
  contentRise,
  keycapOpacity,
  splashLift,
  WELCOME_INTRO_MS,
} from "./welcomeMotion";
import { welcomeSplash } from "./welcomeSplash";

const BOLT_HEIGHT = 148;
const MIN_BOLT_HEIGHT = 96;
// Room the title, text and actions need under B at the default text size.
const CONTENT_HEIGHT = 330;

let decoded: { readonly aura: ImageRef; readonly keycap: ImageRef | null } | undefined;

/**
 * Decodes the art and draws the strike before Welcome opens over the launch splash. A decoded
 * image draws in the frame its view mounts; a source loads a few frames later, which shows as a
 * blank flash.
 */
export async function preloadWelcomeArt() {
  floatingBolt();
  if (decoded) return;
  const keycap = welcomeSplash("light").keycap;
  const [aura, keycapImage] = await Promise.all([
    Image.loadAsync(WELCOME_AURA_SOURCE),
    keycap ? Image.loadAsync(keycap.source) : null,
  ]);
  decoded = { aura, keycap: keycapImage };
}

type Placement = { x: number; y: number; scale: number };

const IN_PLACE: Placement = { x: 0, y: 0, scale: 1 };

/**
 * Welcome's screen: B over `children`, and `corner` in the top right. Opened under the launch
 * splash, it starts as the splash once `presented`, then settles.
 */
export function WelcomeIntro({
  presented,
  active,
  corner,
  children,
}: {
  presented: boolean;
  active: boolean;
  corner: ReactNode;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const boltHeight = Math.max(
    MIN_BOLT_HEIGHT,
    Math.min(BOLT_HEIGHT, window.height - insets.top - insets.bottom - CONTENT_HEIGHT),
  );
  const slot = welcomeBoltSize(boltHeight);
  // The intro is decided at launch; whether B may move follows the setting as it changes.
  const reduced = useReducedMotion();
  const motionReduced = useReducedMotionPreference();
  const { colorScheme } = useControlTheme();
  const splash = welcomeSplash(colorScheme);
  const clock = useSharedValue(reduced ? WELCOME_INTRO_MS : 0);
  const art = useRef<ComponentRef<typeof View>>(null);
  // Where the launch splash drew B, from its slot.
  const [fromSplash, setFromSplash] = useState<Placement | null>(reduced ? IN_PLACE : null);
  const splashHidden = useLaunchSplashPhase() === "hidden";
  const started = fromSplash !== null && splashHidden && !reduced;

  const backdropStyle = useAnimatedStyle(() => ({ opacity: splashLift(clock.get()) }));
  const liftStyle = useAnimatedStyle(() => {
    const lift = splashLift(clock.get());
    return {
      transform: [
        { translateX: (fromSplash?.x ?? 0) * lift },
        { translateY: (fromSplash?.y ?? 0) * lift },
        { scale: 1 + ((fromSplash?.scale ?? 1) - 1) * lift },
      ],
    };
  });
  const keycapStyle = useAnimatedStyle(() => ({ opacity: keycapOpacity(clock.get()) }));
  const contentStyle = useAnimatedStyle(() => ({
    opacity: contentOpacity(clock.get()),
    transform: [{ translateY: contentRise(clock.get()) }],
  }));
  const cornerStyle = useAnimatedStyle(() => ({ opacity: contentOpacity(clock.get()) }));

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- measures the slot before the first paint so Welcome's first frame sits exactly on the launch splash
  useLayoutEffect(() => {
    if (reduced || clock.get() > 0) return;
    art.current?.measureInWindow((_, y, width, height) => {
      // An unmeasurable slot skips the lift: the screen must never wait on it.
      setFromSplash(
        width > 0
          ? {
              x: splash.boltX,
              y: window.height / 2 + splash.boltY - (y + height / 2),
              scale: splash.boltHeight / boltHeight,
            }
          : IN_PLACE,
      );
    });
  }, [boltHeight, clock, reduced, splash.boltHeight, splash.boltX, splash.boltY, window.height]);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- lets the native splash go once this screen is in front and has drawn the frame that redraws it
  useEffect(() => {
    if (presented && fromSplash !== null) releaseLaunchSplashForWelcome();
  }, [fromSplash, presented]);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- starts the native clock once B is drawn and the splash is gone
  useEffect(() => {
    if (!started) return;
    clock.set(withTiming(WELCOME_INTRO_MS, { duration: WELCOME_INTRO_MS, easing: Easing.linear }));
  }, [clock, started]);

  const keycapSize = splash.keycap ? (splash.keycap.size * boltHeight) / splash.boltHeight : 0;
  return (
    <View className="flex-1 bg-screen">
      {reduced ? null : (
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { backgroundColor: splash.background }, backdropStyle]}
        />
      )}
      <ScreenScrollView
        contentInsetAdjustmentBehavior="never"
        showsVerticalScrollIndicator={false}
        alwaysBounceVertical={false}
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: "center",
          alignItems: "center",
          paddingTop: insets.top,
          paddingBottom: Math.max(insets.bottom, 20) + 24,
        }}
      >
        {/* Measured untransformed: measureInWindow reports transformed bounds. */}
        <View ref={art} pointerEvents="none" style={{ width: slot, height: slot }}>
          {fromSplash ? (
            <Animated.View style={liftStyle}>
              {splash.keycap && !reduced ? (
                <Animated.View
                  style={[
                    {
                      position: "absolute",
                      left: slot / 2 - splash.keycap.centerX * keycapSize,
                      top: slot / 2 - splash.keycap.centerY * keycapSize,
                      width: keycapSize,
                      height: keycapSize,
                    },
                    keycapStyle,
                  ]}
                >
                  <Image
                    accessible={false}
                    source={decoded?.keycap ?? splash.keycap.source}
                    contentFit="fill"
                    // Drawn at the splash's size and resolution, whatever B's slot is.
                    allowDownscaling={false}
                    transition={null}
                    style={StyleSheet.absoluteFill}
                  />
                </Animated.View>
              ) : null}
              <WelcomeBolt
                height={boltHeight}
                aura={decoded?.aura ?? WELCOME_AURA_SOURCE}
                intro={clock}
                playing={active && started && !motionReduced}
              />
            </Animated.View>
          ) : null}
        </View>
        <Animated.View className="mt-6 w-full max-w-[432px] items-center px-6" style={contentStyle}>
          {children}
        </Animated.View>
      </ScreenScrollView>
      <Animated.View
        className="absolute"
        style={[{ top: insets.top + 4, right: insets.right + 8 }, cornerStyle]}
      >
        {corner}
      </Animated.View>
    </View>
  );
}
