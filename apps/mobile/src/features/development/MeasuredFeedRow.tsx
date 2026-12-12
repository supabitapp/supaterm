import { useId, useLayoutEffect, type ComponentProps } from "react";
import { useWindowDimensions, type View } from "react-native";
import Animated, { measure, useAnimatedRef } from "react-native-reanimated";
import { scheduleOnUI } from "react-native-worklets";
import type { ProbeUI } from "./behavior-probe";

export function MeasuredFeedRow({
  threadId,
  rowId,
  ...props
}: ComponentProps<typeof Animated.View> & { threadId?: string; rowId?: string }) {
  const id = useId();
  const { height } = useWindowDimensions();
  const ref = useAnimatedRef<View>();
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- register native rows only while mounted in the behavior probe
  useLayoutEffect(() => {
    if (!threadId || !rowId) return;
    const read = (target: string, rows: Record<string, number>) => {
      "worklet";
      if (target !== threadId) return;
      const bounds = measure(ref);
      if (bounds && bounds.pageY < height && bounds.pageY + bounds.height > 0)
        rows[rowId] = Math.round(bounds.pageY);
    };
    scheduleOnUI(() => {
      "worklet";
      const ui = globalThis as ProbeUI;
      if (!ui.__supatermRowReaders) ui.__supatermRowReaders = new Map();
      ui.__supatermRowReaders.set(id, read);
    });
    return () => {
      scheduleOnUI(() => {
        "worklet";
        (globalThis as ProbeUI).__supatermRowReaders?.delete(id);
      });
    };
  }, [height, id, ref, rowId, threadId]);
  return <Animated.View {...props} ref={ref} collapsable={false} />;
}
