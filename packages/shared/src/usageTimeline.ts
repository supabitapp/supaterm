import type { UsageSummaryInput } from "@supaterm/contracts";

import { enumerateDays, enumerateHourStarts, periodAverage } from "./usageFormat.ts";
import type { MergedUsage, ModelTotals, ProviderTotals, UsageAmount } from "./usageMerge.ts";

export type UsageTimelineMetric = "cost" | "tokens";

/** Weekly totals smooth out weekends, so a trend compares two whole weeks. */
const TREND_DAYS = 7;
const MAX_TREND = 9;
/** Few enough bars to print a value on each. */
const LABELED_BARS = 7;

export interface UsageTimelineRow<Totals> {
  readonly totals: Totals;
  /** One entry per period, oldest first. */
  readonly amounts: readonly UsageAmount[];
}

export interface UsageMixRow {
  readonly kind: "cacheRead" | "cacheWrite" | "input" | "output" | "unsplit";
  readonly costUsd: number;
  readonly totalTokens: number;
  readonly share: number;
}

export interface UsageSpeedRow {
  readonly kind: "standard" | "fast" | "ultrafast";
  readonly costUsd: number;
  readonly share: number;
}

const NOTHING: UsageAmount = { costUsd: 0, totalTokens: 0 };

export function usageAmount(amount: UsageAmount, metric: UsageTimelineMetric): number {
  return metric === "cost" ? amount.costUsd : amount.totalTokens;
}

function usagePeriods(window: UsageSummaryInput) {
  return window.resolution === "hour" &&
    window.sinceTime !== undefined &&
    window.untilTime !== undefined
    ? { hourly: true, periods: enumerateHourStarts(window.sinceTime, window.untilTime) }
    : { hourly: false, periods: enumerateDays(window.sinceDay, window.untilDay) };
}

/**
 * Change of the last seven full days against the seven before. Null when usage started partway
 * through the earlier week, or was so low then that the ratio says nothing.
 */
function weeklyTrend(settled: readonly number[]): number | null {
  const start = settled.length - 2 * TREND_DAYS;
  const first = settled.findIndex((value) => value > 0);
  if (start < 0 || first < 0 || first > start) return null;
  const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
  const before = sum(settled.slice(start, start + TREND_DAYS));
  const trend = sum(settled.slice(-TREND_DAYS)) / before - 1;
  return trend <= MAX_TREND ? trend : null;
}

export function usageTimeline(
  merged: MergedUsage,
  window: UsageSummaryInput,
  metric: UsageTimelineMetric,
) {
  const { hourly, periods } = usagePeriods(window);
  const byPeriod = new Map(
    hourly
      ? merged.hourly.map((hour) => [hour.hourStart, hour] as const)
      : merged.daily.map((day) => [day.day, day] as const),
  );
  const amounts = periods.map((period): UsageAmount => byPeriod.get(period) ?? NOTHING);
  const values = amounts.map((amount) => usageAmount(amount, metric));
  const max = Math.max(0, ...values);
  // Today is still filling up, so it would drag averages and trends down.
  const settledCount = hourly ? values.length : values.length - 1;
  const descending = (a: UsageAmount, b: UsageAmount) =>
    usageAmount(b, metric) - usageAmount(a, metric) ||
    b.costUsd - a.costUsd ||
    b.totalTokens - a.totalTokens;
  // Hermes lacks toSorted.
  const providers = [...merged.providers]
    .sort(descending)
    .flatMap((totals): UsageTimelineRow<ProviderTotals>[] =>
      totals.costUsd > 0 || totals.totalTokens > 0
        ? [
            {
              totals,
              amounts: periods.map(
                (period) => byPeriod.get(period)?.byProvider.get(totals.provider) ?? NOTHING,
              ),
            },
          ]
        : [],
    );
  const models = [...merged.models]
    .sort(descending)
    .map((totals): UsageTimelineRow<ModelTotals> => ({
      totals,
      amounts: periods.map((period) => totals.byPeriod.get(period) ?? NOTHING),
    }));
  const average = periodAverage(values, settledCount < values.length);
  return {
    /** Nothing ran. Usage without a known price is not idle, though it costs nothing here. */
    idle: merged.costUsd <= 0 && merged.totalTokens <= 0,
    costUnknown: merged.records > 0 && merged.costQuality.unpricedShare >= 1,
    hourly,
    periods,
    timeZone: window.timeZone,
    referenceTime: window.untilTime,
    metric,
    amounts,
    max,
    settledCount,
    labelsBars: periods.length <= LABELED_BARS,
    peak: max > 0 ? values.indexOf(max) : null,
    // Zero when it would print as zero.
    average: average >= (metric === "cost" ? 0.005 : 0.5) ? average : 0,
    trend: hourly ? null : weeklyTrend(values.slice(0, settledCount)),
    providers,
    models,
  };
}

export type UsageTimeline = ReturnType<typeof usageTimeline>;

export function usageMix(merged: MergedUsage, metric: UsageTimelineMetric): readonly UsageMixRow[] {
  const { categoryCost } = merged;
  const rows: readonly Omit<UsageMixRow, "share">[] = [
    { kind: "cacheRead", costUsd: categoryCost.cacheRead, totalTokens: merged.cachedInputTokens },
    {
      kind: "cacheWrite",
      costUsd: categoryCost.cacheWrite,
      totalTokens: merged.cacheCreationTokens,
    },
    { kind: "input", costUsd: categoryCost.input, totalTokens: merged.uncachedInputTokens },
    { kind: "output", costUsd: categoryCost.output, totalTokens: merged.outputTokens },
    // Reported cost with no rates to split it, or from older servers. Below a cent it is rounding.
    {
      kind: "unsplit",
      costUsd: categoryCost.unsplit >= 0.005 ? categoryCost.unsplit : 0,
      totalTokens: 0,
    },
  ];
  const total = usageAmount(merged, metric);
  return rows
    .flatMap((row) =>
      usageAmount(row, metric) > 0 ? [{ ...row, share: usageAmount(row, metric) / total }] : [],
    )
    .sort((a, b) => b.share - a.share);
}

/** Empty when nothing ran above standard speed. */
export function usageSpeeds({ speedCost, costUsd }: MergedUsage): readonly UsageSpeedRow[] {
  if (speedCost.fast + speedCost.ultrafast <= 0) return [];
  return (["standard", "fast", "ultrafast"] as const).flatMap((kind) =>
    speedCost[kind] > 0
      ? [{ kind, costUsd: speedCost[kind], share: speedCost[kind] / costUsd }]
      : [],
  );
}

/** Rows in one list share a scale, so their heights compare. */
export function usageRowsMax(
  rows: readonly Pick<UsageTimelineRow<unknown>, "amounts">[],
  metric: UsageTimelineMetric,
): number {
  let max = 0;
  for (const { amounts } of rows) {
    for (const amount of amounts) max = Math.max(max, usageAmount(amount, metric));
  }
  return max;
}

/** Models shown before "Show all"; hiding just one or two would not save the space the button takes. */
export function usagePreviewCount(total: number, preview: number): number {
  return total <= preview + 2 ? total : preview;
}

/** Wide slots would turn a week into seven slabs. */
export function usageBarShare(count: number): number {
  return count <= LABELED_BARS ? 0.42 : count <= 31 ? 0.7 : 0.76;
}

/** Bars on a canvas one unit wide per period and 100 tall. The period still filling up is its own path. */
export function usageBars(
  { settledCount, metric }: Pick<UsageTimeline, "settledCount" | "metric">,
  amounts: readonly UsageAmount[],
  max: number,
) {
  const width = usageBarShare(amounts.length);
  const scale = max > 0 ? 100 / max : 0;
  const bar = (amount: UsageAmount, index: number) => {
    const value = usageAmount(amount, metric);
    if (value <= 0) return "";
    const left = (index + (1 - width) / 2).toFixed(3);
    return `M${left} 100V${(100 - Math.max(3, value * scale)).toFixed(2)}h${width}V100z`;
  };
  const paths = amounts.map(bar);
  return {
    settled: paths.slice(0, settledCount).join(""),
    filling: paths.slice(settledCount).join(""),
  };
}
