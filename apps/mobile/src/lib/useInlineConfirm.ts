import { NavigationContext } from "@react-navigation/native";
import { createInlineConfirm } from "@supaterm/client-runtime/inline-confirm";
import * as Haptics from "expo-haptics";
import { useContext, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, AppState, type GestureResponderEvent } from "react-native";
import { msg, useMessages } from "gt-react-native";

type Touch = GestureResponderEvent["nativeEvent"];

const ARMED_HINT = msg("Tap again to confirm");
const touchListeners = new Set<(touch: Touch) => void>();

const schedule = (ms: number, run: () => void) => {
  const timeout = setTimeout(run, ms);
  return () => clearTimeout(timeout);
};

export function disarmInlineConfirmsOnTouch(event: GestureResponderEvent) {
  for (const listener of touchListeners) listener(event.nativeEvent);
}

export function useInlineConfirm<Key extends string>() {
  const m = useMessages();
  const [armed, setArmed] = useState<Key | null>(null);
  const [confirm] = useState(() => createInlineConfirm<Key>(setArmed, schedule));
  const touched = useRef<{ readonly key: Key; readonly touch: Touch } | null>(null);
  const navigation = useContext(NavigationContext);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- disarms on unmount so the armed key's auto-disarm timer does not outlive the component
  useEffect(() => () => confirm.disarm(), [confirm]);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- while armed, announces and buzzes, then disarms on outside touches, navigation blur or app backgrounding
  useEffect(() => {
    if (armed === null) return;
    AccessibilityInfo.announceForAccessibility(m(ARMED_HINT));
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const disarm = () => confirm.disarm();
    const onTouch = (touch: Touch) => {
      if (touched.current?.touch !== touch || touched.current.key !== armed) disarm();
    };
    touchListeners.add(onTouch);
    const removeBlur = navigation?.addListener("blur", disarm);
    const appState = AppState.addEventListener("change", (state) => {
      if (state !== "active") disarm();
    });
    return () => {
      touchListeners.delete(onTouch);
      removeBlur?.();
      appState.remove();
    };
  }, [armed, confirm, navigation, m]);

  const touchProps = (key: Key) => ({
    ref: confirm.attach(key),
    onTouchStart: (event: GestureResponderEvent) => {
      touched.current = { key, touch: event.nativeEvent };
    },
  });
  return {
    armed,
    arm: (key: Key) => confirm.arm(key, Date.now()),
    disarm: confirm.disarm,
    touchProps,
    press: (key: Key) => confirm.press(key, Date.now()),
    bind: (key: Key, run: () => void) => ({
      ...touchProps(key),
      accessibilityHint: armed === key ? m(ARMED_HINT) : undefined,
      onPress: (event: GestureResponderEvent) => {
        if (confirm.press(key, event.nativeEvent.timestamp ?? Date.now())) run();
      },
    }),
  };
}
