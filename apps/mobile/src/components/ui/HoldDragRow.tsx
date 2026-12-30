import { type ReactNode, useRef, useState } from "react";
import type { ViewInstance } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Reanimated, { ReduceMotion, useAnimatedStyle, withTiming } from "react-native-reanimated";
import { useStableCallback } from "../../lib/useStableCallback";

const HOLD_MS = 300;

export const HELD_ROW_PRESS = { delayLongPress: HOLD_MS - 50, onLongPress: () => {} } as const;

export function HoldDragRow(props: {
  readonly enabled: boolean;
  readonly height: number;
  readonly offset: number;
  readonly glides: boolean;
  readonly hidden?: boolean;
  readonly raised?: boolean;
  readonly onStart: (view: ViewInstance, translation: number) => void;
  readonly onMove: (translation: number) => void;
  readonly onEnd: (translation: number, cancelled: boolean) => void;
  readonly children: ReactNode;
}) {
  const { offset, glides } = props;
  const hidden = props.hidden === true;
  const raised = props.raised === true;
  const view = useRef<ViewInstance | null>(null);
  const onStart = useStableCallback((translation: number) => {
    if (view.current !== null) props.onStart(view.current, translation);
  });
  const onMove = useStableCallback((translation: number) => props.onMove(translation));
  const onEnd = useStableCallback((translation: number, cancelled: boolean) =>
    props.onEnd(translation, cancelled),
  );
  const [gestures] = useState(() => {
    const pan = () =>
      Gesture.Pan()
        .activateAfterLongPress(HOLD_MS)
        .shouldCancelWhenOutside(false)
        .runOnJS(true)
        .onStart((event) => onStart(event.translationY))
        .onUpdate((event) => onMove(event.translationY))
        .onFinalize((event, success) => onEnd(event.translationY, !success));
    return { on: pan(), off: pan().enabled(false) };
  });
  const style = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: glides
          ? withTiming(offset, { duration: 160, reduceMotion: ReduceMotion.System })
          : offset,
      },
    ],
    opacity: hidden ? 0 : 1,
    zIndex: raised ? 1 : 0,
  }));
  return (
    <GestureDetector gesture={props.enabled ? gestures.on : gestures.off}>
      <Reanimated.View ref={view} collapsable={false} style={[{ height: props.height }, style]}>
        {props.children}
      </Reanimated.View>
    </GestureDetector>
  );
}
