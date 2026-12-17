import { Image, type ImageSource } from "expo-image";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Path, Stop } from "react-native-svg";

import { floatingBolt, STRIKE_FRAME_MS, type FloatingBolt } from "./floatingBolt";
import { auraOpacity, floatOffset, playDuration, strikeOpacity, strikeTime } from "./welcomeMotion";

// B strikes this many times, then comes to rest, so an open Welcome stops repainting.
const STRIKES = 3;

const AnimatedPath = Animated.createAnimatedComponent(Path);

/** One pulse step of the strike: its pixels in the frame the strike is on. */
function StrikeStep({
  step,
  playMs,
  pulse,
}: {
  step: FloatingBolt["steps"][number];
  playMs: SharedValue<number>;
  pulse: string;
}) {
  const frames = step.frames;
  const animatedProps = useAnimatedProps(() => ({
    d: frames[Math.floor(strikeTime(playMs.get()) / STRIKE_FRAME_MS) % frames.length] || "M0 0",
  }));
  return <AnimatedPath animatedProps={animatedProps} fill={pulse} fillOpacity={step.opacity} />;
}

/** The side of the square B is drawn in, for a B `height` tall. */
export function welcomeBoltSize(height: number) {
  const bolt = floatingBolt();
  return (bolt.frame.height * height) / bolt.boltHeight;
}

/**
 * B as the website's hero shows it: in its aura, floating, and striking. Each time `playing`
 * turns on it strikes a few times, then rests. `intro` is Welcome's clock, which the aura blooms on.
 */
export function WelcomeBolt({
  height,
  aura,
  intro,
  playing,
}: {
  height: number;
  aura: ImageSource | number;
  intro: SharedValue<number>;
  playing: boolean;
}) {
  const [bolt] = useState(floatingBolt);
  const side = welcomeBoltSize(height);
  const width = (bolt.frame.width * height) / bolt.boltHeight;
  const auraSide = bolt.auraSpan * height;
  const viewBox = `${bolt.frame.x} ${bolt.frame.y} ${bolt.frame.width} ${bolt.frame.height}`;
  const swell = bolt.swell;
  const duration = playDuration(STRIKES * swell.length * STRIKE_FRAME_MS);
  const playMs = useSharedValue(0);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- B moves only while it is in front and motion is allowed, and is at rest otherwise
  useEffect(() => {
    if (!playing) return;
    playMs.set(
      withTiming(duration, { duration, easing: Easing.linear, reduceMotion: ReduceMotion.Never }),
    );
    return () => {
      cancelAnimation(playMs);
      playMs.set(0);
    };
  }, [duration, playMs, playing]);

  const floatStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: floatOffset(playMs.get(), duration, height) }],
  }));
  const auraStyle = useAnimatedStyle(() => ({ opacity: auraOpacity(intro.get()) }));
  const swellStyle = useAnimatedStyle(() => {
    const position = strikeTime(playMs.get()) / STRIKE_FRAME_MS;
    const frame = Math.floor(position);
    const from = swell[frame % swell.length] ?? 0;
    const to = swell[(frame + 1) % swell.length] ?? 0;
    return {
      opacity: (from + (to - from) * (position - frame)) * strikeOpacity(playMs.get(), duration),
    };
  });
  const strikeStyle = useAnimatedStyle(() => ({
    opacity: strikeOpacity(playMs.get(), duration),
  }));

  const glow = (
    <Image
      accessible={false}
      source={aura}
      contentFit="fill"
      transition={null}
      style={StyleSheet.absoluteFill}
    />
  );
  return (
    <Animated.View style={[{ width: side, height: side, alignItems: "center" }, floatStyle]}>
      <View
        style={{
          position: "absolute",
          left: (side - auraSide) / 2,
          top: (side - auraSide) / 2,
          width: auraSide,
          height: auraSide,
        }}
      >
        <Animated.View style={[StyleSheet.absoluteFill, auraStyle]}>{glow}</Animated.View>
        <Animated.View style={[StyleSheet.absoluteFill, swellStyle]}>{glow}</Animated.View>
      </View>
      <View style={{ width, height: side }}>
        <Svg width="100%" height="100%" viewBox={viewBox}>
          <Defs>
            <LinearGradient
              id="welcome-bolt"
              gradientUnits="userSpaceOnUse"
              x1={bolt.gradient.x0}
              y1={bolt.gradient.y0}
              x2={bolt.gradient.x1}
              y2={bolt.gradient.y1}
            >
              {bolt.gradient.stops.map(([offset, colour]) => (
                <Stop key={offset} offset={offset} stopColor={colour} />
              ))}
            </LinearGradient>
          </Defs>
          <Path d={bolt.rest} fill="url(#welcome-bolt)" />
        </Svg>
        <Animated.View style={[StyleSheet.absoluteFill, strikeStyle]}>
          <Svg width="100%" height="100%" viewBox={viewBox}>
            {bolt.steps.map((step) => (
              <StrikeStep key={step.opacity} step={step} playMs={playMs} pulse={bolt.pulse} />
            ))}
          </Svg>
        </Animated.View>
      </View>
    </Animated.View>
  );
}
