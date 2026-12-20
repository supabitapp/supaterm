import { useLayoutEffect, useState, type ReactNode } from "react";
import { AppState, Pressable, View, type PressableProps } from "react-native";
import { userInputCountdown } from "@supaterm/client-runtime/user-input-countdown";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { useMessages } from "gt-react-native";

function useUserInputCountdown(deadline: string | null) {
  const messages = useMessages();
  const [now, setNow] = useState(Date.now);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- ticks the countdown clock each second until the deadline and on AppState resume, starting before paint
  useLayoutEffect(() => {
    if (deadline === null) return;
    const tick = () => {
      const time = Date.now();
      setNow(time);
      if (time >= Date.parse(deadline)) clearInterval(timer);
    };
    const timer = setInterval(tick, 1_000);
    tick();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") tick();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [deadline]);
  return userInputCountdown(deadline, now, messages);
}

export function QuestionAutoDismissToggle({
  deadline,
  accessibilityLabel,
  children,
  ...props
}: Omit<PressableProps, "children" | "accessibilityLabel"> & {
  readonly deadline: string | null;
  readonly accessibilityLabel: string;
  readonly children: (timer: ReactNode) => ReactNode;
}) {
  const countdown = useUserInputCountdown(deadline);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        countdown ? `${accessibilityLabel}, ${countdown.label}` : accessibilityLabel
      }
      {...props}
    >
      {children(countdown ? <CountdownText countdown={countdown} /> : null)}
    </Pressable>
  );
}

function CountdownText({
  countdown,
  compact,
}: {
  countdown: NonNullable<ReturnType<typeof userInputCountdown>>;
  compact?: boolean;
}) {
  return (
    <Text
      accessibilityLabel={countdown.label}
      className={cn(
        "font-sans text-xs tabular-nums text-foreground-secondary",
        compact ? "shrink-0" : "shrink",
        countdown.state !== "counting" && "text-warning-foreground",
      )}
    >
      {compact ? countdown.shortText : countdown.text}
    </Text>
  );
}

export function QuestionAutoDismissCountdown({ deadline }: { deadline: string }) {
  const countdown = useUserInputCountdown(deadline);
  const [compact, setCompact] = useState(true);
  return (
    <View
      className="min-w-10 flex-1"
      onLayout={(event) => setCompact(event.nativeEvent.layout.width < 112)}
    >
      {countdown ? <CountdownText countdown={countdown} compact={compact} /> : null}
    </View>
  );
}
