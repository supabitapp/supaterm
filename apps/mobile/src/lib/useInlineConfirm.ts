import { NavigationContext } from "@react-navigation/native";
import { createInlineConfirm } from "@supaterm/client-runtime/inline-confirm";
import * as Haptics from "expo-haptics";
import { useContext, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, AppState, type GestureResponderEvent } from "react-native";
import { msg, useMessages } from "gt-react-native";

type Touch = GestureResponderEvent["nativeEvent"];

const ARMED_HINT = msg("Tap again to confirm");
const touchListeners = new Set<(touch: Touch) => void>();

const schedule = (ms: number, run: () => void, screenReaderTimeoutMs?: number) => {
  let timeout = setTimeout(run, ms);
  let cancelled = false;
  if (screenReaderTimeoutMs !== undefined) {
    void AccessibilityInfo.isScreenReaderEnabled()
      .catch(() => false)
      .then((enabled) => {
        if (!enabled || cancelled) return;
        clearTimeout(timeout);
        timeout = setTimeout(run, screenReaderTimeoutMs);
      });
  }
  return () => {
    cancelled = true;
    clearTimeout(timeout);
  };
};

export function disarmInlineConfirmsOnTouch(event: GestureResponderEvent) {
  for (const listener of touchListeners) listener(event.nativeEvent);
}

export function useInlineConfirm<Key extends string>(options?: {
  readonly screenReaderTimeoutMs: number;
}) {
  const m = useMessages();
  const [armed, setArmed] = useState<Key | null>(null);
  const menuAnnouncement = useRef<string | null>(null);
  const [confirm] = useState(() =>
    createInlineConfirm<Key>(setArmed, (ms, run) =>
      schedule(ms, run, options?.screenReaderTimeoutMs),
    ),
  );
  const touched = useRef<{ readonly key: Key; readonly touch: Touch } | null>(null);
  const navigation = useContext(NavigationContext);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- disarms on unmount so the armed key's auto-disarm timer does not outlive the component
  useEffect(() => () => confirm.disarm(), [confirm]);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- while armed, announces and buzzes, then disarms on outside touches, navigation blur or app backgrounding
  useEffect(() => {
    if (armed === null) return;
    if (menuAnnouncement.current) {
      AccessibilityInfo.announceForAccessibilityWithOptions(menuAnnouncement.current, {
        queue: true,
      });
    } else {
      AccessibilityInfo.announceForAccessibility(m(ARMED_HINT));
    }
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

  return {
    armed,
    arm: (key: Key, announcement: string) => {
      menuAnnouncement.current = announcement;
      confirm.arm(key, performance.now());
    },
    disarm: confirm.disarm,
    bind: (key: Key, run: () => void) => ({
      ref: confirm.attach(key),
      onTouchStart: (event: GestureResponderEvent) => {
        touched.current = { key, touch: event.nativeEvent };
      },
      accessibilityHint: armed === key ? m(ARMED_HINT) : undefined,
      onPress: () => {
        menuAnnouncement.current = null;
        if (confirm.press(key, performance.now())) run();
      },
    }),
  };
}
