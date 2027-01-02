import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

export function useScreenReaderEnabled() {
  const [enabled, setEnabled] = useState(false);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- reads and subscribes to VoiceOver and TalkBack through AccessibilityInfo
  useEffect(() => {
    let readPending = true;
    const subscription = AccessibilityInfo.addEventListener("screenReaderChanged", (next) => {
      readPending = false;
      setEnabled(next);
    });
    void AccessibilityInfo.isScreenReaderEnabled().then(
      (current) => {
        if (readPending) setEnabled(current);
      },
      () => undefined,
    );
    return () => {
      readPending = false;
      subscription.remove();
    };
  }, []);
  return enabled;
}
