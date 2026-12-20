import { toServerClock } from "@supaterm/client-runtime/clock";
import {
  formatWorkingDurationLabel,
  workingDurationShownMs,
} from "@supaterm/client-runtime/state/thread-timing";
import type { EnvironmentId } from "@supaterm/contracts";
import { useMessages } from "gt-react-native";
import { memo } from "react";
import { Platform, Text as RNText } from "react-native";
import { AppText } from "../../components/ui/AppText";
import { useVisibleSecondClock } from "./use-visible-second-clock";

// DM Sans has no tabular figures, so a ticking timer in it reflows the row every second.
const TABULAR_DURATION_STYLE = {
  fontFamily: Platform.OS === "ios" ? "System" : "sans-serif",
  fontWeight: "600",
  fontVariant: ["tabular-nums"],
} as const;

function WorkingDuration(props: {
  readonly environmentId: EnvironmentId;
  readonly startedMs: number;
}) {
  const m = useMessages();
  const shownMs = useVisibleSecondClock(true, (nowMs) =>
    workingDurationShownMs(toServerClock(props.environmentId, nowMs) - props.startedMs),
  );
  return <RNText style={TABULAR_DURATION_STYLE}>{formatWorkingDurationLabel(shownMs, m)}</RNText>;
}

/** The clock updates only this label, leaving the row and its subscriptions idle. */
export const ThreadListWorkingStatus = memo(function ThreadListWorkingStatus(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly startedAt: string | null;
  readonly className: string;
  readonly durationOnly?: boolean;
}) {
  const startedMs = props.startedAt === null ? Number.NaN : Date.parse(props.startedAt);
  return (
    <AppText className={props.className} numberOfLines={2}>
      {Number.isFinite(startedMs) ? (
        <>
          {props.durationOnly ? null : `${props.label} `}
          <WorkingDuration environmentId={props.environmentId} startedMs={startedMs} />
        </>
      ) : (
        props.label
      )}
    </AppText>
  );
});
