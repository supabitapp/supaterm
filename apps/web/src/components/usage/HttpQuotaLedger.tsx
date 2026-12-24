import type { UsageLimitSourceSnapshot } from "@supaterm/contracts/providerUsageLimits";
import { remainingPercent, usageLimitDisplayPercent } from "@supaterm/shared/usageLimits";
import { formatResetsIn } from "@supaterm/shared/usageLimitsCopy";
import { GlobeIcon } from "@supaterm/icons";
import { useGT, useMessages } from "gt-react";

import { useClientSettings } from "../../hooks/useSettings";

export function HttpQuotaLedger({
  source,
  now,
}: {
  readonly source: UsageLimitSourceSnapshot;
  readonly now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  return (
    <section className="flex min-w-0 flex-col gap-2 wrap-anywhere">
      <h2 className="flex items-center gap-2 text-sm font-medium">
        <GlobeIcon aria-hidden className="size-4 shrink-0" />
        {source.label}
      </h2>
      <ul className="border-y border-border/60 text-xs tabular-nums">
        {source.quotaAccounts?.map((account) => (
          <li
            key={account.id}
            className="grid gap-x-5 gap-y-3 border-b border-border/60 py-3 last:border-b-0 sm:grid-cols-[12rem_minmax(0,1fr)]"
          >
            <h3 className="text-sm">{account.label}</h3>
            <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-x-7 gap-y-3">
              {account.windows.map((window) => {
                const remaining = remainingPercent(window);
                const value = usageLimitDisplayPercent(remaining, showUsed);
                const reset = formatResetsIn(window, now, m);
                return (
                  <div key={window.id} className="grid min-w-0 gap-1.5">
                    <div className="flex flex-wrap items-baseline gap-x-2 text-muted-foreground">
                      <span>{window.label}</span>
                      <span className="text-sm text-foreground">
                        {showUsed ? gt`${{ used: value }}% used` : gt`${{ remaining }}% left`}
                      </span>
                      {reset && <span className="ms-auto text-end">{reset}</span>}
                    </div>
                    <div className="h-1.25 rounded-full bg-foreground/10" aria-hidden>
                      <div
                        className="h-full rounded-full bg-foreground"
                        style={{ width: `${value}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
