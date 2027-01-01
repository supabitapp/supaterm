import * as Haptics from "expo-haptics";
import { useState } from "react";
import { View } from "react-native";
import {
  GestureDetector,
  useExclusiveGestures,
  usePanGesture,
  useTapGesture,
} from "react-native-gesture-handler";
import Animated, {
  clamp,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { useReduceMotion } from "../../lib/useReducedMotionPreference";

const THUMB = 36;
const INSET = 4;
const RADIUS = THUMB / 2 + INSET;

export function ComposerEffortSlider({
  label,
  choices,
  selected,
  onPreview,
  onSelect,
}: {
  label: string;
  choices: ReadonlyArray<{ id: string; label: string }>;
  selected: number;
  onPreview: (index: number | null) => void;
  onSelect: (id: string) => void;
}) {
  const [width, setWidth] = useState(0);
  const last = choices.length - 1;
  const step = Math.max(0, width - RADIUS * 2) / last;
  const position = useSharedValue(selected);
  const reduceMotion = useReduceMotion();
  const snap = (index: number) => {
    "worklet";
    position.set(withSpring(index, { duration: 320, dampingRatio: 1, reduceMotion }));
  };
  useAnimatedReaction(
    () => selected,
    (index, previous) => {
      if (index !== previous) snap(index);
    },
  );
  const choose = (index: number, tick = true) => {
    const choice = choices[index];
    if (!choice || index === selected) return;
    if (tick) void Haptics.selectionAsync();
    onSelect(choice.id);
  };
  const preview = (index: number) => {
    void Haptics.selectionAsync();
    onPreview(index);
  };
  const finish = (index: number) => {
    onPreview(null);
    choose(index, false);
  };
  const levelAt = (x: number) => {
    "worklet";
    return clamp((x - RADIUS) / step, 0, last);
  };
  const track = (x: number) => {
    "worklet";
    const value = levelAt(x);
    const previous = Math.round(position.get());
    position.set(value);
    const index = Math.round(value);
    if (index !== previous) {
      scheduleOnRN(preview, index);
    }
  };
  const pan = usePanGesture({
    enabled: step > 0,
    minDistance: 2,
    onActivate: (event) => track(event.x),
    onUpdate: (event) => track(event.x),
    onDeactivate: (event) => {
      const index = event.canceled ? selected : Math.round(levelAt(event.x));
      snap(index);
      scheduleOnRN(finish, index);
    },
  });
  const tap = useTapGesture({
    enabled: step > 0,
    onActivate: (event) => {
      const index = Math.round(levelAt(event.x));
      snap(index);
      scheduleOnRN(choose, index);
    },
  });
  const gesture = useExclusiveGestures(pan, tap);
  const fill = useAnimatedStyle(() => ({ width: RADIUS * 2 + position.get() * step }));
  const thumb = useAnimatedStyle(() => ({ transform: [{ translateX: position.get() * step }] }));

  return (
    <GestureDetector gesture={gesture}>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ min: 0, max: last, now: selected, text: choices[selected]?.label }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={({ nativeEvent }) => {
          const index = clamp(
            selected + (nativeEvent.actionName === "increment" ? 1 : -1),
            0,
            last,
          );
          choose(index);
        }}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        className="h-[56px] justify-center"
      >
        <View
          pointerEvents="none"
          className="h-[44px] justify-center rounded-full bg-subtle-strong"
        >
          <Animated.View
            className="absolute inset-y-0 left-0 rounded-full bg-primary"
            style={fill}
          />
          <View className="flex-row justify-between" style={{ marginHorizontal: RADIUS - 3 }}>
            {choices.map((choice, index) => (
              <View
                key={choice.id}
                className={
                  index <= selected
                    ? "size-1.5 rounded-full bg-primary-foreground/50"
                    : "size-1.5 rounded-full bg-foreground/25"
                }
              />
            ))}
          </View>
          <Animated.View
            className="absolute rounded-full bg-primary-foreground shadow-sm"
            style={[{ left: INSET, width: THUMB, height: THUMB }, thumb]}
          />
        </View>
      </View>
    </GestureDetector>
  );
}
