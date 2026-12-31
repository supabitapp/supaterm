import {
  formatCompactRelativeTime,
  formatRelativeTimeSentence,
  msUntilRelativeTimeChange,
  type RelativeTimeSentence,
} from "@supaterm/client-runtime/relative-time";
import { useMessages } from "gt-react-native";
import { useSyncExternalStore } from "react";

// `sentence` wraps the time in one translated message ("asked 5m ago"); otherwise a compact
// "5m". A component because the React Compiler caches inline calls on the timestamp alone.
export function RelativeTime(props: { timestamp: string; sentence?: RelativeTimeSentence }) {
  return useRelativeTime(props.timestamp, props.sentence);
}

export function useRelativeTime(timestamp: string | null, sentence?: RelativeTimeSentence) {
  const messages = useMessages();
  const subscribe = (onChange: () => void) => {
    if (timestamp === null) return () => {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      const delayMs = msUntilRelativeTimeChange(timestamp);
      if (delayMs === null) return;
      timer = setTimeout(() => {
        onChange();
        schedule();
      }, delayMs);
    };
    schedule();
    return () => clearTimeout(timer);
  };
  const getSnapshot = () =>
    timestamp === null
      ? null
      : sentence
        ? formatRelativeTimeSentence(timestamp, sentence, messages)
        : formatCompactRelativeTime(timestamp, messages);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
