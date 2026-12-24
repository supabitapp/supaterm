// oxlint-disable effecttsgo/global-date -- Calendar days are labeled in the viewer's locale through Intl.
import { msg, mSource, part, plural, type M } from "gt-i18n";

import {
  formatCount,
  dateTimeFormatter,
  formatDayShort,
  formatHourShort,
  formatLocale,
  formatPercent,
  formatTokens,
  formatUsd,
} from "./usageFormat.ts";
import { formatCacheSavings, formatRelativeHourShort } from "./usageFormatCopy.ts";
import { isModelCostUnknown, type MergedUsage, type UsageAmount } from "./usageMerge.ts";
import {
  usageMix,
  usageRowsMax,
  usageSpeeds,
  type UsageMixRow,
  type UsageSpeedRow,
  type UsageTimeline,
  type UsageTimelineMetric,
} from "./usageTimeline.ts";

const WEEK = 7;
const MONTH = 31;
const TICK_HOURS = 6;

export interface UsageClock {
  readonly locale: string;
  readonly hour12: boolean;
}

const utc = (day: string) => new Date(`${day}T00:00:00Z`);

function dayFormat(locale: string, options: Intl.DateTimeFormatOptions) {
  const format = dateTimeFormatter(formatLocale(locale), { timeZone: "UTC", ...options });
  return (day: string) => format.format(utc(day));
}

const dayName = (day: string, locale: string) =>
  dayFormat(locale, { weekday: "short", month: "short", day: "numeric" })(day);

/** Labels for the round marks inside a timeline: hours, weekdays, Mondays, or months. */
export function usageTicks(
  { hourly, periods, timeZone }: Pick<UsageTimeline, "hourly" | "periods" | "timeZone">,
  { locale, hour12 }: UsageClock,
): readonly { readonly index: number; readonly label: string }[] {
  const every = (marks: (period: string) => boolean, label: (period: string) => string) =>
    periods.flatMap((period, index) => (marks(period) ? [{ index, label: label(period) }] : []));
  if (hourly) {
    const hour = dateTimeFormatter("en-US", {
      timeZone,
      hour: "2-digit",
      hourCycle: "h23",
    });
    return every(
      (period) => Number(hour.format(new Date(period))) % TICK_HOURS === 0,
      (period) => formatHourShort(period, timeZone, hour12, locale),
    );
  }
  if (periods.length <= WEEK) return every(() => true, dayFormat(locale, { weekday: "short" }));
  if (periods.length <= MONTH) {
    return every(
      (day) => utc(day).getUTCDay() === 1,
      (day) => formatDayShort(day, locale),
    );
  }
  return every((day) => day.endsWith("-01"), dayFormat(locale, { month: "short" }));
}

/** Names one period, for a pointer or finger resting on it. */
export function usagePeriodLabel(
  { hourly, periods, timeZone, referenceTime, settledCount }: UsageTimeline,
  index: number,
  { locale, hour12 }: UsageClock,
  resolve: M = mSource,
): string {
  const period = periods[index];
  if (period === undefined) return "";
  if (hourly) {
    return formatRelativeHourShort(
      period,
      referenceTime ?? period,
      timeZone,
      hour12,
      resolve,
      locale,
    );
  }
  const day = dayName(period, locale);
  return index >= settledCount ? resolve(msg`${{ day }} so far`) : day;
}

/** Whole dollars once cents stop mattering, for prose and chart labels. */
export function formatUsageBrief(value: number, metric: UsageTimelineMetric, locale: string) {
  if (metric === "tokens") return formatTokens(value, locale);
  if (value < 100) return formatUsd(value, locale);
  return new Intl.NumberFormat(formatLocale(locale), {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(value);
}

function usageTokensLabel(tokens: number, locale: string, resolve: M = mSource) {
  const formatted = formatTokens(tokens, locale);
  return resolve(
    msg`${plural(
      { count: Math.round(tokens) },
      { one: part`${{ formatted }} token`, other: part`${{ formatted }} tokens` },
    )}`,
  );
}

function usageSessionsLabel(count: number, locale: string, resolve: M = mSource) {
  const formatted = formatCount(count, locale);
  return resolve(
    msg`${plural(
      { count },
      { one: part`${{ formatted }} session`, other: part`${{ formatted }} sessions` },
    )}`,
  );
}

/** An amount in the metric on screen, then the same usage in the other one. */
export function usageFigures(
  amount: UsageAmount,
  metric: UsageTimelineMetric,
  locale: string,
  resolve: M = mSource,
) {
  const cost = formatUsd(amount.costUsd, locale);
  return metric === "cost"
    ? { value: cost, other: usageTokensLabel(amount.totalTokens, locale, resolve) }
    : { value: formatTokens(amount.totalTokens, locale), other: cost };
}

function mixLabel(kind: UsageMixRow["kind"], resolve: M) {
  switch (kind) {
    case "cacheRead":
      return resolve(msg("Cache read"));
    case "cacheWrite":
      return resolve(msg("Cache write"));
    case "input":
      return resolve(msg({ context: "input tokens" })`Input`);
    case "output":
      return resolve(msg({ context: "output tokens" })`Output`);
    case "unsplit":
      return resolve(msg({ context: "cost category" })`Other`);
  }
}

function speedLabel(kind: UsageSpeedRow["kind"], resolve: M) {
  switch (kind) {
    case "standard":
      return resolve(msg({ context: "model speed tier" })`Standard`);
    case "fast":
      return resolve(msg({ context: "model speed tier" })`Fast`);
    case "ultrafast":
      return resolve(msg({ context: "model speed tier" })`Ultrafast`);
  }
}

function trendSentence(trend: number, locale: string, resolve: M) {
  const percent = formatPercent(Math.abs(trend), 0, locale);
  if (Math.abs(trend) < 0.01) {
    return resolve(msg("The last 7 days were about the same as the 7 before."));
  }
  return resolve(
    trend > 0
      ? msg`The last 7 days were ${{ percent }} higher than the 7 before.`
      : msg`The last 7 days were ${{ percent }} lower than the 7 before.`,
  );
}

export function usageDisplay(
  merged: MergedUsage,
  timeline: UsageTimeline,
  clock: UsageClock,
  resolve: M = mSource,
) {
  const { metric, hourly, average, trend, peak, max, periods, labelsBars } = timeline;
  const { locale } = clock;
  const brief = (value: number) => formatUsageBrief(value, metric, locale);
  const rate = () => {
    const amount = brief(average);
    return resolve(
      hourly ? msg`${{ amount }} an hour on average.` : msg`${{ amount }} a day on average.`,
    );
  };
  const busiest = (index: number) => {
    const time = hourly
      ? usagePeriodLabel(timeline, index, clock, resolve)
      : dayName(periods[index] ?? "", locale);
    return resolve(
      hourly
        ? msg`The busiest hour was ${{ time }}, at ${{ amount: brief(max) }}.`
        : msg`The busiest day was ${{ time }}, at ${{ amount: brief(max) }}.`,
    );
  };
  const detail =
    peak === null
      ? [resolve(msg("No activity in this window."))]
      : [
          average > 0 ? rate() : null,
          trend === null ? busiest(peak) : trendSentence(trend, locale, resolve),
        ];
  const { value: headline, other } = usageFigures(merged, metric, locale, resolve);
  // Some agents report more reasoning than output.
  const thinking = Math.min(merged.outputTokens, merged.reasoningTokens);
  return {
    headline,
    detail: detail.filter((sentence) => sentence !== null).join(" "),
    facts: [
      metric === "cost" ? other : resolve(msg`${{ amount: other }} API estimate`),
      usageSessionsLabel(merged.sessions, locale, resolve),
      metric === "cost" ? resolve(msg("API estimate")) : null,
    ]
      .filter((fact) => fact !== null)
      .join(" · "),
    title: hourly
      ? resolve(msg("Past 24 hours"))
      : resolve(msg`Past ${{ count: periods.length }} days`),
    average: average > 0 ? resolve(msg`${{ amount: brief(average) }} average`) : null,
    // A week labels every bar already.
    peak:
      peak === null || labelsBars
        ? null
        : {
            value: brief(max),
            other: resolve(
              msg`Highest ${{ period: hourly ? usagePeriodLabel(timeline, peak, clock, resolve) : formatDayShort(periods[peak] ?? "", locale) }}`,
            ),
          },
    mix: usageMix(merged, metric).map((row) => {
      const { value, other } = usageFigures(row, metric, locale, resolve);
      const percent = formatPercent(row.share, undefined, locale);
      return {
        kind: row.kind,
        share: row.share,
        label: mixLabel(row.kind, resolve),
        detail:
          row.kind === "output" && thinking > 0
            ? `${percent} · ${resolve(msg`incl. ${{ tokens: formatTokens(thinking, locale) }} thinking`)}`
            : percent,
        value,
        other: row.kind === "unsplit" ? null : other,
      };
    }),
    speeds:
      metric === "cost"
        ? usageSpeeds(merged).map((row) => ({
            kind: row.kind,
            share: row.share,
            label: speedLabel(row.kind, resolve),
            detail: formatPercent(row.share, undefined, locale),
            value: formatUsd(row.costUsd, locale),
            other: null,
          }))
        : [],
    cacheSavings:
      merged.cachedInputTokens > 0
        ? resolve(
            msg`Cache savings ${{ amount: formatCacheSavings(merged.costQuality, resolve, locale) }}`,
          )
        : null,
    premium: resolve(msg`Premium ${{ amount: formatUsd(merged.speedCost.premium, locale) }}`),
    unpriced:
      merged.costQuality.unpricedShare > 0
        ? resolve(
            msg`API estimate excludes ${{ share: formatPercent(merged.costQuality.unpricedShare, undefined, locale) }} of records, which have no known price.`,
          )
        : null,
  };
}

export type UsageDisplay = ReturnType<typeof usageDisplay>;

/** Agent and model rows, showing the period at `selected` when a pointer or finger rests on one. */
export function usageRows(
  timeline: UsageTimeline,
  selected: number | null,
  locale: string,
  resolve: M = mSource,
) {
  const { metric, amounts, providers, models } = timeline;
  const figures = (totals: UsageAmount, split: readonly UsageAmount[]) =>
    usageFigures(selected === null ? totals : (split[selected] ?? totals), metric, locale, resolve);
  const share = (totals: { readonly costShare: number; readonly tokenShare: number }) =>
    formatPercent(metric === "cost" ? totals.costShare : totals.tokenShare, undefined, locale);
  const picked = selected === null ? undefined : amounts[selected];
  const unpriced = resolve(msg({ context: "model with no known price" })`Unpriced`);
  return {
    picked: picked === undefined ? null : usageFigures(picked, metric, locale, resolve),
    providersMax: usageRowsMax(providers, metric),
    modelsMax: usageRowsMax(models, metric),
    providers: providers.map(({ totals, amounts: split }) => ({
      provider: totals.provider,
      detail: `${share(totals)} · ${usageSessionsLabel(totals.sessions, locale, resolve)}`,
      amounts: split,
      ...figures(totals, split),
    })),
    models: models.map(({ totals, amounts: split }) => {
      const known = figures(totals, split);
      const row = {
        key: `${totals.provider}:${totals.model}`,
        provider: totals.provider,
        model: totals.model,
        detail: share(totals),
        amounts: split,
        ...known,
      };
      // An unknown price is not a price of zero.
      if (!isModelCostUnknown(totals)) return row;
      return metric === "cost"
        ? { ...row, detail: unpriced, value: "-" }
        : { ...row, other: unpriced };
    }),
  };
}
