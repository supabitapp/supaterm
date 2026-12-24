import { formatPercent, formatTokens, formatUsd } from "@supaterm/shared/usageFormat";
import { isModelCostUnknown, type ModelTotals } from "@supaterm/shared/usageMerge";
import { usageTimeline, type UsageTimelineMetric } from "@supaterm/shared/usageTimeline";
import { usageDisplay, usageRows, type UsageClock } from "@supaterm/shared/usageTimelineCopy";
import type { UsageSummaryInput } from "@supaterm/contracts/usage";
import { useRef } from "react";

import {
  mergeAnsweredUsage,
  type EnvironmentUsageStatus,
} from "@supaterm/client-runtime/state/usage-selection";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import {
  UsageTypicalKey,
  UsageAxis,
  UsageMix,
  UsagePeriodsForReaders,
  UsageTotalPlot,
  useUsageProbe,
} from "./UsageTimeline";
import { cacheHitRate, costPerMillionTokens } from "./usageBreakdown";
import { PROVIDER_PRESENTATION } from "./usageProviders";
import { T, useGT, useLocale, useMessages, plural, part } from "gt-react";

export function UsageModelDialog({
  model,
  environments,
  metric,
  window,
  hour12,
  onSetPrice,
  onClose,
}: {
  readonly model: ModelTotals;
  readonly environments: readonly EnvironmentUsageStatus[];
  readonly metric: UsageTimelineMetric;
  readonly window: UsageSummaryInput;
  readonly hour12: boolean;
  readonly onSetPrice: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const usage = mergeAnsweredUsage(
    environments,
    (bucket) => bucket.provider === model.provider && bucket.model === model.model,
  );
  const presentation = PROVIDER_PRESENTATION[model.provider];
  const costUnknown = isModelCostUnknown(model);
  // Unpriced cost is unknown, not zero, so its trend shows tokens.
  const timeline = usageTimeline(usage, window, costUnknown ? "tokens" : metric);
  const clock: UsageClock = { locale, hour12 };
  const display = usageDisplay(usage, timeline, clock, m);
  const { axisRef, probe, scope } = useUsageProbe(timeline.periods.length);
  const { picked } = usageRows(timeline, probe, locale, m);
  const hitRate = cacheHitRate(model);
  const perMillion = costPerMillionTokens(model);
  const popupRef = useRef<HTMLDivElement>(null);
  const stats = [
    { label: gt`Cost`, value: costUnknown ? gt`Unpriced` : formatUsd(model.costUsd, locale) },
    { label: gt`Tokens`, value: formatTokens(model.totalTokens, locale) },
    perMillion === null ? null : { label: gt`Per 1M tokens`, value: formatUsd(perMillion, locale) },
    hitRate === null
      ? null
      : { label: gt`Cache hit`, value: formatPercent(hitRate, undefined, locale) },
  ].filter((stat) => stat !== null);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup ref={popupRef} initialFocus={popupRef} className="max-w-3xl">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <ProviderInstanceIcon
              driverKind={presentation.driverKind}
              displayName={presentation.label}
              iconClassName="size-5"
            />
            <DialogTitle>{model.model}</DialogTitle>
          </div>
          <DialogDescription>
            {presentation.label}
            {costUnknown
              ? ""
              : ` · ${gt`${{ share: formatPercent(model.costShare, undefined, locale) }} of cost`}`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="@container/lanes flex flex-col gap-8">
            <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
              {stats.map((stat) => (
                <div key={stat.label} className="flex min-w-0 flex-col gap-0.5">
                  <dt className="text-xs text-muted-foreground">{stat.label}</dt>
                  <dd className="text-2xl font-semibold text-foreground">{stat.value}</dd>
                </div>
              ))}
            </dl>

            <section className="flex flex-col gap-2" aria-label={display.title} {...scope}>
              <div className="flex items-baseline justify-between gap-4 text-xs text-muted-foreground tabular-nums">
                <h3 className="text-sm font-medium text-foreground">{display.title}</h3>
                <span>
                  <span className="text-foreground">{picked?.value}</span> {picked?.other}
                </span>
              </div>
              <div className={timeline.gridlines.length > 0 ? "pl-12" : undefined}>
                <UsageTotalPlot
                  timeline={timeline}
                  clock={clock}
                  probe={probe}
                  peakLabel={display.peak}
                />
                <UsageAxis ref={axisRef} timeline={timeline} clock={clock} probe={probe} />
              </div>
              <UsagePeriodsForReaders timeline={timeline} clock={clock} caption={display.title} />
              {display.typical === null ? null : (
                <div className="text-xs text-muted-foreground tabular-nums">
                  <UsageTypicalKey>{display.typical}</UsageTypicalKey>
                </div>
              )}
            </section>

            <UsageMix display={display} showSpeeds />
          </div>
        </DialogPanel>
        {model.unpricedTokens > 0 ? (
          <DialogFooter variant="bare" className="items-center sm:justify-between">
            <span className="text-xs text-muted-foreground sm:flex-1">
              {gt`${plural(
                { n: Math.round(model.unpricedTokens) },
                {
                  one: part`${{ tokens: formatTokens(model.unpricedTokens, locale) }} token has no known price`,
                  other: part`${{ tokens: formatTokens(model.unpricedTokens, locale) }} tokens have no known price`,
                },
              )}`}
            </span>
            <Button onClick={onSetPrice}>
              <T>Set price</T>
            </Button>
          </DialogFooter>
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}
