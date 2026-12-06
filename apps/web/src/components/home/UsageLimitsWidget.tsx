import { useAtomValue } from "@effect/atom-react";
import {
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  nextLimitRefill,
} from "@supaterm/shared/usageLimits";
import { cursorUsageWindowDetails, formatDuration } from "@supaterm/shared/usageLimitsCopy";
import { useGT, useMessages } from "gt-react";

import { useLiveRefresh } from "../../hooks/useLiveRefresh";
import { useNowMinuteMs } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { environmentPresentations } from "../../state/presentation";
import { usageLimitsEnvironmentIds, useRefreshUsageLimits } from "../../state/usage";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerClients } from "../settings/providerDriverMeta";
import { barColor } from "../usage/usageProviders";
import { HomeUsageLink, OpenUsageButton } from "./HomeUsageLink";
import {
  HOME_WIDGET_ROW_CLASS,
  HOME_WIDGET_ROW_DETAIL_CLASS,
  HomeWidgetEmpty,
} from "./HomeWidgetCard";

export function UsageLimitsWidget() {
  const gt = useGT();
  const m = useMessages();
  const now = useNowMinuteMs();
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const refreshLimits = useRefreshUsageLimits();
  useLiveRefresh(
    () => {
      void refreshLimits(usageLimitsEnvironmentIds(presentations), true);
    },
    { key: "home-usage-limits", refreshOnShow: true },
  );

  const rows = collectLimitPools(collectLimitAccounts(presentations), now).flatMap((pool) =>
    displayLimitWindows(pool).map((window) => ({ pool, window })),
  );
  if (rows.length === 0) {
    return (
      <HomeWidgetEmpty
        title={gt`No limits reported`}
        hint={gt`Providers with a subscription limit show here. Some report it only once you allow agent usage.`}
        action={<OpenUsageButton metric="limits" />}
      />
    );
  }
  return (
    <ul className="grid grid-cols-[auto_minmax(0,max-content)_minmax(2rem,1fr)_auto_auto]">
      {rows.map(({ pool, window }) => {
        const provider = providerClients.get(pool.driver)?.label ?? String(pool.driver);
        const label =
          (pool.driver === "cursor"
            ? cursorUsageWindowDetails(window.id, pool, m)?.label
            : undefined) ?? window.label;
        const refill = nextLimitRefill(window, now);
        return (
          <li key={`${pool.driver}:${window.kind}:${window.id}`} className="contents">
            <HomeUsageLink
              metric="limits"
              className={cn(HOME_WIDGET_ROW_CLASS, "col-span-full grid grid-cols-subgrid")}
            >
              <ProviderInstanceIcon
                driverKind={pool.driver}
                displayName={provider}
                className="size-4"
                iconClassName="size-3.5 text-foreground/80"
              />
              <span className="flex min-w-0 items-baseline gap-1.5">
                <span className="truncate">{provider}</span>
                <span className="truncate text-xs text-muted-foreground">{label}</span>
              </span>
              <span aria-hidden className="h-1 rounded-full bg-muted">
                <span
                  className="block h-full rounded-full"
                  style={{
                    width: `${window.remainingPercent}%`,
                    backgroundColor: barColor(pool.driver),
                  }}
                />
              </span>
              <span className="text-end text-xs font-medium tabular-nums">
                {gt`${{ remaining: window.remainingPercent }}% left`}
              </span>
              <span className={cn(HOME_WIDGET_ROW_DETAIL_CLASS, "tabular-nums")}>
                {refill ? gt`resets in ${{ duration: formatDuration(refill.at - now, m) }}` : null}
              </span>
            </HomeUsageLink>
          </li>
        );
      })}
    </ul>
  );
}
