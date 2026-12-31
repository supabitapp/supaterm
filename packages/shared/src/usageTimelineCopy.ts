// oxlint-disable effecttsgo/global-date -- Calendar days are labeled in the viewer's locale through Intl.
import { msg, mSource, part, plural, type M } from "gt-i18n";

import {
  formatCount,
  dateTimeFormatter,
  enumerateDays,
  formatDayShort,
  formatUsageRange,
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

const TICK_HOURS = 6;
/** Day-to-day swings alone move a week this much, so a smaller change is not news. */
const SIMILAR_WEEK = 0.2;
const MAX_WEEK_CHANGE = 9;
const SMALL_MODEL_SHARE = 0.02;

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
  { unit, periods, ends, timeZone, labelsBars, sinceDay, untilDay }: UsageTimeline,
  { locale, hour12 }: UsageClock,
): readonly { readonly index: number; readonly label: string }[] {
  const every = (label: (period: string) => string | null) =>
    periods.flatMap((period, index) => {
      const text = label(period);
      return text === null ? [] : [{ index, label: text }];
    });
  if (unit === "hour") {
    const hour = dateTimeFormatter("en-US", { timeZone, hour: "2-digit", hourCycle: "h23" });
    return every((period) =>
      Number(hour.format(new Date(period))) % TICK_HOURS === 0
        ? formatHourShort(period, timeZone, hour12, locale)
        : null,
    );
  }
  if (unit === "week") {
    const crossesYear = sinceDay.slice(0, 4) !== untilDay.slice(0, 4);
    const month = dayFormat(
      locale,
      crossesYear ? { month: "short", year: "2-digit" } : { month: "short" },
    );
    const ticks = periods.flatMap((start, index) => {
      const first = enumerateDays(start, ends[index] ?? start).find((day) => day.endsWith("-01"));
      return first === undefined ? [] : [{ index, label: month(first) }];
    });
    const stride = Math.ceil(ticks.length / 4);
    return ticks.filter((_, index) => index % stride === 0);
  }
  if (labelsBars) return every(dayFormat(locale, { weekday: "short" }));
  return every((day) => (utc(day).getUTCDay() === 1 ? formatDayShort(day, locale) : null));
}

function weekLabel(
  { periods, ends, complete, includesToday }: UsageTimeline,
  index: number,
  locale: string,
  resolve: M,
): string {
  const start = periods[index] ?? "";
  const end = ends[index] ?? start;
  if (complete[index] === true || (includesToday && index > 0)) {
    return resolve(msg`Week of ${{ day: formatDayShort(start, locale) }}`);
  }
  return start === end
    ? dayName(start, locale)
    : resolve(
        msg`${{ start: formatDayShort(start, locale) }} to ${{ end: formatDayShort(end, locale) }}`,
      );
}

/** Names one bar, for a pointer or finger resting on it. */
export function usagePeriodLabel(
  timeline: UsageTimeline,
  index: number,
  { locale, hour12 }: UsageClock,
  resolve: M = mSource,
): string {
  const { unit, periods, timeZone, referenceTime } = timeline;
  const period = periods[index];
  if (period === undefined) return "";
  if (unit === "hour") {
    return formatRelativeHourShort(
      period,
      referenceTime ?? period,
      timeZone,
      hour12,
      resolve,
      locale,
    );
  }
  const day =
    unit === "week" ? weekLabel(timeline, index, locale, resolve) : dayName(period, locale);
  return timeline.includesToday && index === periods.length - 1
    ? resolve(msg`${{ day }} so far`)
    : day;
}

/** One calendar day and what it came to. */
export function usageDayFigure(
  { day, value }: { readonly day: string; readonly value: number },
  metric: UsageTimelineMetric,
  locale: string,
): string {
  return `${dayName(day, locale)} · ${metric === "cost" ? formatUsd(value, locale) : formatTokens(value, locale)}`;
}

/** A round gridline value, without the cents it does not have. */
export function formatUsageGridline(value: number, metric: UsageTimelineMetric, locale: string) {
  if (metric === "tokens") return formatTokens(value, locale);
  return new Intl.NumberFormat(formatLocale(locale), {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: Number.isInteger(value) ? 0 : 2,
  }).format(value);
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

function weekSentence(
  { recent, typical }: NonNullable<UsageTimeline["week"]>,
  brief: (value: number) => string,
  locale: string,
  resolve: M,
) {
  const change = recent / typical - 1;
  if (change > MAX_WEEK_CHANGE) return null;
  const amounts = { recent: brief(recent), typical: brief(typical) };
  if (Math.abs(change) < SIMILAR_WEEK) {
    return resolve(
      msg`The last 7 full days came to ${{ recent: amounts.recent }}, close to the typical week in this period (${{ typical: amounts.typical }}).`,
    );
  }
  const percent = formatPercent(Math.abs(change), 0, locale);
  return resolve(
    change > 0
      ? msg`The last 7 full days came to ${{ recent: amounts.recent }}, ${{ percent }} more than the typical week in this period (${{ typical: amounts.typical }}).`
      : msg`The last 7 full days came to ${{ recent: amounts.recent }}, ${{ percent }} less than the typical week in this period (${{ typical: amounts.typical }}).`,
  );
}

export function usageDisplay(
  merged: MergedUsage,
  timeline: UsageTimeline,
  clock: UsageClock,
  resolve: M = mSource,
) {
  const { metric, unit, typical, typicalDay, week, busiest, peak, max, periods } = timeline;
  const { locale, hour12 } = clock;
  const brief = (value: number) => formatUsageBrief(value, metric, locale);
  const busiestSentence = ({ part: period, value }: NonNullable<UsageTimeline["busiest"]>) =>
    resolve(
      unit === "hour"
        ? msg`The busiest hour was ${{ time: usagePeriodLabel(timeline, periods.indexOf(period), clock, resolve) }}, at ${{ amount: brief(value) }}.`
        : msg`The busiest day was ${{ time: dayName(period, locale) }}, at ${{ amount: brief(value) }}.`,
    );
  const detail = () => {
    if (timeline.idle) return [resolve(msg("No activity in this window."))];
    if (busiest === null) {
      return [
        resolve(
          timeline.costUnknown
            ? msg("None of this usage has a known price.")
            : msg("This usage had no API cost."),
        ),
      ];
    }
    return [
      unit === "hour"
        ? resolve(
            msg`Active in ${{ active: timeline.activeParts }} of the past ${{ hours: timeline.partCount }} hours.`,
          )
        : typicalDay > 0 && (unit === "day" || week === null)
          ? resolve(msg`A typical active day is ${{ amount: brief(typicalDay) }}.`)
          : null,
      (week === null ? null : weekSentence(week, brief, locale, resolve)) ??
        busiestSentence(busiest),
    ];
  };
  const { costUnknown } = timeline;
  const unpriced = resolve(msg({ context: "model with no known price" })`Unpriced`);
  const { value, other } = usageFigures(merged, metric, locale, resolve);
  // Some agents report more reasoning than output.
  const thinking = Math.min(merged.outputTokens, merged.reasoningTokens);
  return {
    headline: costUnknown && metric === "cost" ? unpriced : value,
    detail: detail()
      .filter((sentence) => sentence !== null)
      .join(" "),
    facts: [
      metric === "cost" && !costUnknown ? resolve(msg("API estimate")) : null,
      metric === "cost"
        ? other
        : costUnknown
          ? unpriced
          : resolve(msg`${{ amount: other }} API estimate`),
      usageSessionsLabel(merged.sessions, locale, resolve),
    ]
      .filter((fact) => fact !== null)
      .join(" · "),
    title:
      unit === "hour"
        ? resolve(msg("Past 24 hours"))
        : timeline.includesToday && timeline.partCount > 1
          ? resolve(msg`Past ${{ count: timeline.partCount }} days`)
          : formatUsageRange(
              new Date(timeline.sinceDay + "T00:00:00"),
              new Date(timeline.untilDay + "T00:00:00"),
              locale,
            ),
    typical:
      typical <= 0
        ? null
        : unit === "week"
          ? resolve(msg`${{ amount: brief(typical) }} typical week`)
          : resolve(msg`${{ amount: brief(typical) }} typical active day`),
    /** Printed on the tallest bar when the others carry no value of their own. */
    peak:
      peak === null || timeline.labelsBars
        ? null
        : `${brief(max)} · ${
            unit === "hour"
              ? formatHourShort(periods[peak] ?? "", timeline.timeZone, hour12, locale)
              : unit === "week"
                ? weekLabel(timeline, peak, locale, resolve)
                : formatDayShort(periods[peak] ?? "", locale)
          }`,
    busiestDay:
      timeline.calendar === null || timeline.calendar.peak === null
        ? null
        : resolve(msg`Busiest: ${{ day: usageDayFigure(timeline.calendar.peak, metric, locale) }}`),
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
        // Zero in the other metric means it was never split out, not that it was free.
        other: (metric === "cost" ? row.totalTokens : row.costUsd) > 0 ? other : null,
      };
    }),
    speeds: usageSpeeds(merged).map((row) => ({
      kind: row.kind,
      share: row.share,
      label: speedLabel(row.kind, resolve),
      detail: formatPercent(row.share, undefined, locale),
      value: formatUsd(row.costUsd, locale),
      other: null,
    })),
    cacheSavings:
      merged.cachedInputTokens > 0
        ? resolve(
            msg`Cache savings ${{ amount: formatCacheSavings(merged.costQuality, resolve, locale) }}`,
          )
        : null,
    premium: resolve(
      msg`${{ amount: formatUsd(merged.speedCost.premium, locale) }} extra for speed`,
    ),
    unpriced:
      merged.costQuality.unpricedShare > 0 && !costUnknown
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
  const { metric, amounts, providers, models, costUnknown } = timeline;
  const figures = (totals: UsageAmount, split: readonly UsageAmount[]) =>
    usageFigures(selected === null ? totals : (split[selected] ?? totals), metric, locale, resolve);
  const share = (totals: { readonly costShare: number; readonly tokenShare: number }) =>
    formatPercent(metric === "cost" ? totals.costShare : totals.tokenShare, undefined, locale);
  const picked = selected === null ? undefined : amounts[selected];
  const unpriced = resolve(msg({ context: "model with no known price" })`Unpriced`);
  // An unknown price is not a price of zero.
  const withoutCost = (known: ReturnType<typeof usageFigures>) =>
    metric === "cost" ? { ...known, value: "-" } : { ...known, other: unpriced };
  const priced = new Set(
    models.flatMap(({ totals }) => (isModelCostUnknown(totals) ? [] : [totals.provider])),
  );
  const pickedFigures = picked === undefined ? null : usageFigures(picked, metric, locale, resolve);
  return {
    picked: pickedFigures !== null && costUnknown ? withoutCost(pickedFigures) : pickedFigures,
    providersMax: usageRowsMax(providers, metric),
    modelsMax: usageRowsMax(models, metric),
    providers: providers.map(({ totals, amounts: split }) => ({
      provider: totals.provider,
      detail: `${share(totals)} · ${usageSessionsLabel(totals.sessions, locale, resolve)}`,
      amounts: split,
      ...(priced.has(totals.provider)
        ? figures(totals, split)
        : withoutCost(figures(totals, split))),
    })),
    models: models.map(({ totals, amounts: split }) => {
      const known = figures(totals, split);
      const unknown = isModelCostUnknown(totals);
      return {
        key: `${totals.provider}:${totals.model}`,
        provider: totals.provider,
        model: totals.model,
        detail: unknown && metric === "cost" ? unpriced : share(totals),
        small:
          !unknown &&
          (metric === "cost" ? totals.costShare : totals.tokenShare) < SMALL_MODEL_SHARE,
        unknown,
        totals: { costUsd: totals.costUsd, totalTokens: totals.totalTokens },
        amounts: split,
        ...(unknown ? withoutCost(known) : known),
      };
    }),
  };
}

type UsageModelRow = ReturnType<typeof usageRows>["models"][number];

/** Splits off models too small to read as bars. Unpriced ones stay, since only a price fixes them. */
export function foldUsageModels(
  models: readonly UsageModelRow[],
  limit: number,
  metric: UsageTimelineMetric,
  locale: string,
) {
  const folded = models.filter((model, index) => !model.unknown && (model.small || index >= limit));
  // Hiding one row would not save the space its button takes.
  if (folded.length < 2) return { shown: models, folded: null };
  const totals = { costUsd: 0, totalTokens: 0 };
  for (const model of folded) {
    totals.costUsd += model.totals.costUsd;
    totals.totalTokens += model.totals.totalTokens;
  }
  return {
    shown: models.filter((model) => !folded.includes(model)),
    folded: { count: folded.length, amount: usageFigures(totals, metric, locale).value },
  };
}

/** Short weekday names, Monday first like the calendar's rows. */
export function usageWeekdays(locale: string): readonly string[] {
  const name = dayFormat(locale, { weekday: "short" });
  return enumerateDays("2024-01-01", "2024-01-07").map(name);
}
