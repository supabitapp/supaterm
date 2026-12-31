import type { UsageSummaryInput } from "@supaterm/contracts/usage";

import {
  buildUsageCalendar,
  enumerateDays,
  enumerateHourStarts,
  usageDayInZone,
  type UsageCalendar,
} from "./usageFormat.ts";
import type { MergedUsage, ModelTotals, ProviderTotals, UsageAmount } from "./usageMerge.ts";

export type UsageTimelineMetric = "cost" | "tokens";

export type UsageTimelineUnit = "hour" | "day" | "week";

/** The calendar's rows, Monday first. */
export const USAGE_WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

const WEEK_DAYS = USAGE_WEEKDAYS.length;
/** Past this many days a bar is thinner than its gaps, so days are added up into weeks. */
const MAX_DAILY_BARS = 31;
/** Few enough bars to print a value on each. */
const LABELED_BARS = 7;
/** Fewer earlier weeks, or active days, say little about what is typical. */
const MIN_TYPICAL_WEEKS = 3;
const MIN_TYPICAL_DAYS = 3;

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

export function usageAmount(amount: UsageAmount, metric: UsageTimelineMetric): number {
  return metric === "cost" ? amount.costUsd : amount.totalTokens;
}

const isActive = (value: number) => value > 0;
const total = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0);

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

/**
 * The last seven full days beside a typical earlier week. A median, because a few heavy days would
 * drag an average away from every real week. Weeks before the first usage are not quiet weeks.
 */
function compareWeek(settled: readonly number[]) {
  const first = settled.findIndex(isActive);
  const weeks: number[] = [];
  for (let end = settled.length; first >= 0 && end - WEEK_DAYS >= first; end -= WEEK_DAYS) {
    weeks.push(total(settled.slice(end - WEEK_DAYS, end)));
  }
  const [recent = 0, ...earlier] = weeks;
  const typical = earlier.length < MIN_TYPICAL_WEEKS ? 0 : median(earlier);
  return typical > 0 ? { recent, typical } : null;
}

interface UsageBin {
  /** The hours or days added up in this bar, oldest first. */
  readonly parts: readonly string[];
  readonly complete: boolean;
}

function usageBins(
  parts: readonly string[],
  includesToday: boolean,
  calendar: UsageCalendar | null,
): readonly UsageBin[] {
  if (calendar === null) {
    return parts.map((part, index) => ({
      parts: [part],
      complete: !includesToday || index < parts.length - 1,
    }));
  }
  return calendar.weeks.map((week, index) => {
    const days = week.flatMap((cell) => (cell === null ? [] : [cell.day]));
    return {
      parts: days,
      complete: days.length === WEEK_DAYS && (!includesToday || index < calendar.weeks.length - 1),
    };
  });
}

/** Two or three round values below the tallest bar. */
function usageGridlines(max: number, metric: UsageTimelineMetric): readonly number[] {
  if (max <= 0) return [];
  const magnitude = 10 ** Math.floor(Math.log10(max / 2));
  const fit = max / 2 / magnitude;
  const step = Math.max(
    (fit >= 5 ? 5 : fit >= 2 ? 2 : 1) * magnitude,
    metric === "cost" ? 0.01 : 1,
  );
  return [1, 2, 3, 4].flatMap((count) =>
    count * step <= max * (1 + Number.EPSILON * 8) ? [count * step] : [],
  );
}

/** `unit` keeps single days in a window long enough for weekly bars. */
export function usageTimeline(
  merged: MergedUsage,
  window: UsageSummaryInput,
  metric: UsageTimelineMetric,
  unit?: "day",
) {
  const hourly =
    window.resolution === "hour" &&
    window.sinceTime !== undefined &&
    window.untilTime !== undefined;
  const parts = hourly
    ? enumerateHourStarts(window.sinceTime!, window.untilTime!)
    : enumerateDays(window.sinceDay, window.untilDay);
  const shownUnit = unit ?? (hourly ? "hour" : parts.length > MAX_DAILY_BARS ? "week" : "day");
  const byPart = new Map(
    hourly
      ? merged.hourly.map((hour) => [hour.hourStart, hour] as const)
      : merged.daily.map((day) => [day.day, day] as const),
  );
  const partValues = parts.map((part) => {
    const amount = byPart.get(part);
    return amount === undefined ? 0 : usageAmount(amount, metric);
  });
  const includesToday = !hourly && window.untilDay === usageDayInZone(window.timeZone);
  const settledParts = includesToday ? partValues.slice(0, -1) : partValues;
  /** Weekly bars hide single days, so the same columns also list each day. */
  const calendar = shownUnit === "week" ? buildUsageCalendar(parts, partValues) : null;
  const bins = usageBins(parts, includesToday, calendar);
  const binned = (read: (part: string) => UsageAmount | undefined) =>
    bins.map((bin): UsageAmount => {
      let costUsd = 0;
      let totalTokens = 0;
      for (const part of bin.parts) {
        const amount = read(part);
        costUsd += amount?.costUsd ?? 0;
        totalTokens += amount?.totalTokens ?? 0;
      }
      return { costUsd, totalTokens };
    });
  const busiestValue = Math.max(0, ...partValues);
  const busiest = parts[partValues.indexOf(busiestValue)];

  const amounts = binned((part) => byPart.get(part));
  const values = amounts.map((amount) => usageAmount(amount, metric));
  const max = Math.max(0, ...values);
  // Idle days are left out: with quiet weekends, a figure for "every day" describes no real day.
  const activeDays = settledParts.filter(isActive);
  const typicalDay = hourly || activeDays.length < MIN_TYPICAL_DAYS ? 0 : median(activeDays);
  const week = hourly ? null : compareWeek(settledParts);
  const typical = shownUnit === "week" ? (week?.typical ?? 0) : typicalDay;

  const descending = (a: UsageAmount, b: UsageAmount) =>
    usageAmount(b, metric) - usageAmount(a, metric) ||
    b.costUsd - a.costUsd ||
    b.totalTokens - a.totalTokens;
  // Hermes lacks toSorted.
  const providers = [...merged.providers]
    .sort(descending)
    .flatMap((totals): UsageTimelineRow<ProviderTotals>[] =>
      totals.costUsd > 0 || totals.totalTokens > 0
        ? [{ totals, amounts: binned((part) => byPart.get(part)?.byProvider.get(totals.provider)) }]
        : [],
    );
  const models = [...merged.models]
    .sort(descending)
    .map((totals): UsageTimelineRow<ModelTotals> => ({
      totals,
      amounts: binned((part) => totals.byPeriod.get(part)),
    }));
  return {
    /** Nothing ran. Usage without a known price is not idle, though it costs nothing here. */
    idle: merged.costUsd <= 0 && merged.totalTokens <= 0,
    costUnknown: merged.records > 0 && merged.costQuality.unpricedShare >= 1,
    unit: shownUnit,
    /** Where each bar starts. */
    periods: bins.map((bin) => bin.parts[0] ?? ""),
    /** The last hour or day inside each bar. */
    ends: bins.map((bin) => bin.parts.at(-1) ?? ""),
    complete: bins.map((bin) => bin.complete),
    includesToday,
    sinceDay: window.sinceDay,
    untilDay: window.untilDay,
    partCount: parts.length,
    activeParts: partValues.filter(isActive).length,
    timeZone: window.timeZone,
    referenceTime: window.untilTime,
    metric,
    amounts,
    max,
    gridlines: bins.length <= LABELED_BARS ? [] : usageGridlines(max, metric),
    labelsBars: bins.length <= LABELED_BARS,
    peak: max > 0 ? values.indexOf(max) : null,
    /** What one bar usually comes to; zero with too little history, or when no bar reaches it. */
    typical: typical <= max ? typical : 0,
    typicalDay,
    week,
    busiest:
      busiest === undefined || busiestValue <= 0 ? null : { part: busiest, value: busiestValue },
    calendar,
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
  const whole = usageAmount(merged, metric);
  return rows
    .flatMap((row) =>
      usageAmount(row, metric) > 0 ? [{ ...row, share: usageAmount(row, metric) / whole }] : [],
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

/** Wide slots would turn a week into seven slabs. */
export function usageBarShare(count: number): number {
  return count <= LABELED_BARS ? 0.42 : count <= 14 ? 0.56 : 0.7;
}

/** Bars on a canvas one unit wide per period and 100 tall. Bars still filling up are their own path. */
export function usageBars(
  { complete, metric }: Pick<UsageTimeline, "complete" | "metric">,
  amounts: readonly UsageAmount[],
  max: number,
) {
  const width = usageBarShare(amounts.length);
  const scale = max > 0 ? 100 / max : 0;
  const paths = { complete: "", partial: "" };
  amounts.forEach((amount, index) => {
    const value = usageAmount(amount, metric);
    if (value <= 0) return;
    const left = (index + (1 - width) / 2).toFixed(3);
    paths[complete[index] === true ? "complete" : "partial"] +=
      `M${left} 100V${(100 - Math.max(3, value * scale)).toFixed(2)}h${width}V100z`;
  });
  return paths;
}
