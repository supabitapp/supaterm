import { toServerClock } from "@supaterm/client-runtime/clock";
import {
  formatRowDuration,
  workingDurationShownMs,
} from "@supaterm/client-runtime/state/thread-timing";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { useMessages } from "gt-react-native";
import { memo } from "react";
import { Platform, Text as RNText } from "react-native";
import { AppText } from "../../components/ui/AppText";
import { useVisibleSecondClock } from "./use-visible-second-clock";

// DM Sans has no tabular figures, so a ticking timer in it reflows the row every second.
const TABULAR_DURATION_STYLE = {
  fontFamily: Platform.OS === "ios" ? "System" : "sans-serif",
  fontVariant: ["tabular-nums"],
} as const;

function RunningDuration(props: {
  readonly environmentId: EnvironmentId;
  readonly startedMs: number;
}) {
  const m = useMessages();
  const shownMs = useVisibleSecondClock(true, (nowMs) =>
    workingDurationShownMs(toServerClock(props.environmentId, nowMs) - props.startedMs),
  );
  return <RNText style={TABULAR_DURATION_STYLE}>{formatRowDuration(shownMs, m)}</RNText>;
}

/** How long a row has run. The clock updates only this label, leaving the row idle. */
export const ThreadListWorkingDuration = memo(function ThreadListWorkingDuration(props: {
  readonly environmentId: EnvironmentId;
  readonly startedAt: string | null;
  readonly className: string;
}) {
  const startedMs = props.startedAt === null ? Number.NaN : Date.parse(props.startedAt);
  return Number.isFinite(startedMs) ? (
    <AppText className={props.className} numberOfLines={1}>
      <RunningDuration environmentId={props.environmentId} startedMs={startedMs} />
    </AppText>
  ) : null;
});
