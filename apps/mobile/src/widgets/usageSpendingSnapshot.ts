import type { UsageProviderKind } from "@supaterm/contracts";
import { buildUsageCalendar, formatDayShort, formatUsd } from "@supaterm/shared/usageFormat";
import type { DailyTotals, EnvironmentUsage, MergedUsage } from "@supaterm/shared/usageMerge";
import { msg, mSource } from "gt-react-native";

import { PROVIDER_LABEL, providerColors } from "../features/usage/providerColors";
import type { MessageResolver } from "../i18n/messages";
import type { WidgetTheme } from "./widgetTheme";

export const USAGE_WIDGET_DAYS = 90;

export type SpendingPeriod = "today" | "week" | "month";

export interface SpendingProviderShare {
  name: string;
  colors: { light: string; dark: string };
  cost: string;
  share: number;
}

export interface SpendingPeriodSummary {
  label: string;
  total: string;
  inline: string;
  /** Empty when there is nothing to compare against. */
  comparison: string;
  /** Daily spend scaled to the busiest day shown, oldest first, ending today. */
  bars: { day: string; value: number }[];
  providers: SpendingProviderShare[];
}

export interface UsageHeatmapSummary {
  label: string;
  total: string;
  average: string;
  /** Empty when no day had spend. */
  peak: string;
  /** Monday-first weeks of heat levels 0 to 4; -1 marks a day outside the window. */
  weeks: { day: string; level: number }[][];
  months: { week: number; label: string }[];
}

export interface UsageSpendingSnapshot {
  theme?: WidgetTheme;
  url?: string;
  title: string;
  refresh: string;
  noUsage: string;
  /** Empty until an environment reports usage. */
  asOf: string;
  /** Local midnight, when the periods stop describing today. */
  expiresAt: number;
  periods?: Record<SpendingPeriod, SpendingPeriodSummary>;
  heatmap?: UsageHeatmapSummary;
}

const PERIOD_DAYS: Record<SpendingPeriod, number> = { today: 1, week: 7, month: 30 };

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

function shiftDay(day: string, offset: number) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
}

function midnightAfter(day: string) {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  return new Date(year, month - 1, date + 1).getTime();
}

function periodText(period: SpendingPeriod, total: string, resolve: MessageResolver) {
  switch (period) {
    case "today":
      return {
        label: resolve(msg({ context: "spending period" })`Today`),
        inline: resolve(msg`${{ total }} today`),
      };
    case "week":
      return {
        label: resolve(msg({ context: "spending period" })`Last 7 days`),
        inline: resolve(msg`${{ total }} in 7 days`),
      };
    case "month":
      return {
        label: resolve(msg({ context: "spending period" })`Last 30 days`),
        inline: resolve(msg`${{ total }} in 30 days`),
      };
  }
}

function comparisonText(
  period: SpendingPeriod,
  difference: number,
  locale: string,
  resolve: MessageResolver,
) {
  if (Math.abs(difference) < 0.005) return "";
  const amount = formatUsd(Math.abs(difference), locale);
  const more = difference > 0;
  switch (period) {
    case "today":
      return resolve(
        more ? msg`${{ amount }} more than yesterday` : msg`${{ amount }} less than yesterday`,
      );
    case "week":
      return resolve(
        more
          ? msg`${{ amount }} more than the 7 days before`
          : msg`${{ amount }} less than the 7 days before`,
      );
    case "month":
      return resolve(
        more
          ? msg`${{ amount }} more than the 30 days before`
          : msg`${{ amount }} less than the 30 days before`,
      );
  }
}

function periodTotal(
  period: SpendingPeriod,
  costs: readonly number[],
  locale: string,
  resolve: MessageResolver,
) {
  const amount = sum(costs.slice(-PERIOD_DAYS[period]));
  const total = formatUsd(amount, locale);
  return { amount, text: { ...periodText(period, total, resolve), total } };
}

export function spendingTotals(
  days: readonly string[],
  daily: readonly DailyTotals[],
  locale: string,
  resolve: MessageResolver,
) {
  const { costs } = dailyCosts(days, daily);
  return {
    today: periodTotal("today", costs, locale, resolve).text,
    week: periodTotal("week", costs, locale, resolve).text,
    expiresAt: midnightAfter(days.at(-1) ?? ""),
  };
}

function dailyCosts(days: readonly string[], daily: readonly DailyTotals[]) {
  const byDay = new Map(daily.map((totals) => [totals.day, totals]));
  return { byDay, costs: days.map((day) => byDay.get(day)?.costUsd ?? 0) };
}

function periodSummary(
  period: SpendingPeriod,
  days: readonly string[],
  costs: readonly number[],
  byDay: ReadonlyMap<string, DailyTotals>,
  locale: string,
  resolve: MessageResolver,
): SpendingPeriodSummary {
  const length = PERIOD_DAYS[period];
  const previous = costs.slice(-2 * length, -length);
  const { amount: total, text } = periodTotal(period, costs, locale, resolve);
  const providerCosts = new Map<UsageProviderKind, number>();
  for (const day of days.slice(-length)) {
    for (const [provider, totals] of byDay.get(day)?.byProvider ?? []) {
      providerCosts.set(provider, (providerCosts.get(provider) ?? 0) + totals.costUsd);
    }
  }
  const barCount = Math.max(7, length);
  const bars = costs.slice(-barCount);
  const barDays = days.slice(-barCount);
  const busiest = Math.max(...bars);
  return {
    ...text,
    comparison: comparisonText(period, total - sum(previous), locale, resolve),
    bars: bars.map((cost, index) => ({
      day: barDays[index] ?? "",
      value: busiest > 0 ? cost / busiest : 0,
    })),
    providers: [...providerCosts]
      .filter(([, cost]) => cost > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([provider, cost]) => ({
        name: PROVIDER_LABEL[provider],
        colors: {
          light: providerColors("light")[provider],
          dark: providerColors("dark")[provider],
        },
        cost: formatUsd(cost, locale),
        share: total > 0 ? cost / total : 0,
      })),
  };
}

function heatmapSummary(
  days: readonly string[],
  costs: readonly number[],
  locale: string,
  resolve: MessageResolver,
): UsageHeatmapSummary {
  const calendar = buildUsageCalendar(days, costs, locale);
  const lead = calendar.weeks[0]?.findIndex((cell) => cell !== null) ?? 0;
  const total = sum(costs);
  const { peak } = calendar;
  return {
    label: resolve(msg({ context: "spending period" })`Last 90 days`),
    total: formatUsd(total, locale),
    average: resolve(msg`${{ amount: formatUsd(total / days.length, locale) }} a day`),
    peak:
      peak === null
        ? ""
        : resolve(
            msg`Busiest ${{ day: formatDayShort(peak.day, locale) }}, ${{ amount: formatUsd(peak.value, locale) }}`,
          ),
    weeks: calendar.weeks.map((week, column) =>
      week.map((cell, slot) => ({
        day: cell?.day ?? shiftDay(days[0] ?? "", column * 7 + slot - lead),
        level: cell?.level ?? -1,
      })),
    ),
    months: [...calendar.months],
  };
}

export function buildUsageSpendingSnapshot({
  days,
  daily,
  checkedAt,
  url,
  locale,
  resolve = mSource,
}: {
  /** Every day in the window, oldest first, ending today. */
  readonly days: readonly string[];
  /** Null until an environment reports usage. */
  readonly daily: readonly DailyTotals[] | null;
  readonly checkedAt: number;
  readonly url: string;
  readonly locale: string;
  readonly resolve?: MessageResolver;
}): UsageSpendingSnapshot {
  const text = {
    url,
    title: resolve(msg({ context: "widget title, money spent on agents" })`Spending`),
    refresh: resolve(msg`Open ${{ app: "Supaterm" }} to refresh`),
    noUsage: resolve(msg`Open ${{ app: "Supaterm" }} to see spending`),
    expiresAt: midnightAfter(days.at(-1) ?? ""),
  };
  if (daily === null) return { ...text, asOf: "" };
  const { byDay, costs } = dailyCosts(days, daily);
  const summary = (period: SpendingPeriod) =>
    periodSummary(period, days, costs, byDay, locale, resolve);
  return {
    ...text,
    asOf: resolve(
      msg`As of ${{
        time: new Date(checkedAt).toLocaleString(locale, {
          hour: "numeric",
          minute: "2-digit",
          month: "short",
          day: "numeric",
        }),
      }}`,
    ),
    periods: { today: summary("today"), week: summary("week"), month: summary("month") },
    heatmap: heatmapSummary(days, costs, locale, resolve),
  };
}

export type WidgetUsage = EnvironmentUsage | "pending" | "offline" | "denied";

export function usageReadAt(
  environments: readonly WidgetUsage[],
  merged: Pick<MergedUsage, "contractMismatches" | "contributingEnvironments">,
): number[] | null {
  const clear = environments.includes("denied") || environments.length === 0;
  if (!clear && environments.includes("pending")) return null;
  const incompatible = new Set(merged.contractMismatches.map((mismatch) => mismatch.environmentId));
  const contributing = new Set(merged.contributingEnvironments);
  const readAt = environments.flatMap((source) => {
    if (typeof source === "string" || incompatible.has(source.environmentId)) return [];
    return contributing.has(source.environmentId) || source.summary.buckets.length === 0
      ? [Date.parse(source.summary.readAt)]
      : [];
  });
  return readAt.length || clear ? readAt : null;
}

export function usageSpendingTimeline(snapshot: UsageSpendingSnapshot, now: number) {
  return (snapshot.expiresAt > now ? [now, snapshot.expiresAt] : [now]).map((date) => ({
    date: new Date(date),
    props: snapshot,
  }));
}
