import { usageLoadingState } from "@supaterm/client-runtime/state/usage-progress";
import { formatTokens, formatUsd, makeWindow } from "@supaterm/shared/usageFormat";
import { useGT } from "gt-react";
import { useState } from "react";

import { useLiveRefresh } from "../../hooks/useLiveRefresh";
import { useNowMinuteMs } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { useUsage } from "../../state/usage";
import { HomeUsageLink, OpenUsageButton } from "./HomeUsageLink";
import { HomeWidgetEmpty } from "./HomeWidgetCard";

const WINDOW_DAYS = 7;

/** The last seven days. It keeps its identity until the day turns, since readers compare it by identity. */
function useSpendWindow() {
  const now = useNowMinuteMs();
  const [held, setHeld] = useState(() => makeWindow(WINDOW_DAYS, new Date(now)));
  const current = makeWindow(WINDOW_DAYS, new Date(now));
  if (current.untilDay === held.untilDay && current.timeZone === held.timeZone) return held;
  setHeld(current);
  return current;
}

function Figure({
  label,
  costUsd,
  totalTokens,
}: {
  readonly label: string;
  readonly costUsd: number;
  readonly totalTokens: number;
}) {
  const gt = useGT();
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="truncate text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate text-xl font-semibold tabular-nums">{formatUsd(costUsd)}</dd>
      <dd className="truncate text-xs text-muted-foreground tabular-nums">
        {gt`${{ tokens: formatTokens(totalTokens) }} tokens`}
      </dd>
    </div>
  );
}

export function SpendWidget() {
  const gt = useGT();
  const window = useSpendWindow();
  const { merged, environments, isPending, isPartial, refresh } = useUsage(window);
  useLiveRefresh(
    () => {
      void refresh();
    },
    { key: "home-spend" },
  );

  if (isPending) return <HomeWidgetEmpty title={gt`Loading…`} />;
  if (environments.every((environment) => environment.summary === null)) {
    return (
      <HomeWidgetEmpty
        title={gt`Usage is not available`}
        hint={
          environments.find((environment) => environment.error !== null)?.error ??
          gt`It shows once an environment connects.`
        }
      />
    );
  }
  // Read from the scan, not from what this session may answer: usage nobody allowed is unread
  // either way, and zero would read as no spend.
  if (
    merged.records === 0 &&
    environments.some(({ summary }) => (summary?.accessRequests?.length ?? 0) > 0)
  ) {
    const canAllow = environments.some(({ accessRequests }) => accessRequests.length > 0);
    return (
      <HomeWidgetEmpty
        title={gt`Agent usage is not allowed yet`}
        hint={
          canAllow
            ? gt`Choose which agents Supaterm may read on the Usage page.`
            : gt`It shows once someone who manages providers allows it.`
        }
        action={canAllow ? <OpenUsageButton metric="cost" /> : undefined}
      />
    );
  }
  // An environment that has not answered, or one still scanning its sources, leaves the totals short.
  const scanning = isPartial || usageLoadingState(environments).providers.size > 0;
  const today = merged.daily.find((day) => day.day === window.untilDay);
  const peak = Math.max(...merged.daily.map((day) => day.costUsd), 0);
  return (
    <HomeUsageLink
      metric="cost"
      className="flex h-full min-h-0 flex-col gap-2 rounded-md px-2 pb-1 outline-none hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <dl className="grid shrink-0 grid-cols-2 gap-x-3">
        <Figure
          label={gt({ context: "spend period" })`Today`}
          costUsd={today?.costUsd ?? 0}
          totalTokens={today?.totalTokens ?? 0}
        />
        <Figure label={gt`Last 7 days`} costUsd={merged.costUsd} totalTokens={merged.totalTokens} />
      </dl>
      {scanning ? (
        <p className="shrink-0 truncate text-xs text-muted-foreground">
          {gt`Totals are partial while usage is read.`}
        </p>
      ) : null}
      <ol aria-hidden className="flex min-h-0 flex-1 items-end gap-1">
        {merged.daily.map((day) => (
          <li
            key={day.day}
            className={cn(
              "min-h-px flex-1 rounded-sm",
              day.day === window.untilDay ? "bg-foreground/70" : "bg-muted-foreground/35",
            )}
            style={{ height: `${peak > 0 ? (day.costUsd / peak) * 100 : 0}%` }}
          />
        ))}
      </ol>
    </HomeUsageLink>
  );
}
