import { toServerClock } from "@supaterm/client-runtime/clock";
import { formatWorkingDurationLabel } from "@supaterm/client-runtime/state/thread-timing";
import type { EnvironmentId } from "@supaterm/contracts";
import { memo } from "react";
import { Platform, Text as RNText } from "react-native";
import { AppText } from "../../components/ui/AppText";
import { m } from "../../i18n/messages";
import { useVisibleSecondClock } from "./use-visible-second-clock";

// DM Sans has no tabular figures, so a ticking timer in it reflows the row every second.
const TABULAR_DURATION_STYLE = {
  fontFamily: Platform.OS === "ios" ? "System" : "sans-serif",
  fontWeight: "700",
  fontVariant: ["tabular-nums"],
} as const;

/** The clock updates only this label, leaving the row and its subscriptions idle. */
export const ThreadListWorkingStatus = memo(function ThreadListWorkingStatus(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly startedAt: string | null;
  readonly className: string;
}) {
  const startedMs = props.startedAt === null ? Number.NaN : Date.parse(props.startedAt);
  const { environmentId } = props;
  const ticking = Number.isFinite(startedMs);
  const nowMs = useVisibleSecondClock(ticking);
  const duration = ticking
    ? formatWorkingDurationLabel(toServerClock(environmentId, nowMs) - startedMs, m)
    : null;

  return (
    <AppText className={props.className}>
      {props.label}
      {duration !== null ? (
        <>
          {" "}
          <RNText style={TABULAR_DURATION_STYLE}>{duration}</RNText>
        </>
      ) : null}
    </AppText>
  );
});
