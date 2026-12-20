import { buildUsageCalendar, formatUsd } from "@supaterm/shared/usageFormat";
import type { DailyTotals, MergedUsage } from "@supaterm/shared/usageMerge";
import { msg, mSource } from "gt-react-native";

import { PROVIDER_LABEL, providerColors } from "../features/usage/providerColors";
import type { MessageResolver } from "../i18n/messages";
import type { EnvironmentUsageStatus } from "../state/usage";
import type { WidgetTheme } from "./widgetTheme";

export const USAGE_WIDGET_DAYS = 90;

export interface SpendingProviderShare {
  name: string;
  colors: { light: string; dark: string };
  cost: string;
}

export interface SpendingPeriodSummary {
  label: string;
  total: string;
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
  /** Monday-first weeks of heat levels 0 to 4; -1 marks a day outside the window. */
  weeks: { day: string; level: number }[][];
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
  periods?: {
    today: SpendingPeriodSummary;
    week: { inline: string };
    month: { inline: string };
  };
  heatmap?: UsageHeatmapSummary;
}

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

function shiftDay(day: string, offset: number) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
}

function midnightAfter(day: string) {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  return new Date(year, month - 1, date + 1).getTime();
}

function comparisonText(difference: number, locale: string, resolve: MessageResolver) {
  if (Math.abs(difference) < 0.005) return "";
  const amount = formatUsd(Math.abs(difference), locale);
  return resolve(
    difference > 0
      ? msg`${{ amount }} more than yesterday`
      : msg`${{ amount }} less than yesterday`,
  );
}

function todaySummary(
  days: readonly string[],
  costs: readonly number[],
  today: DailyTotals | undefined,
  locale: string,
  resolve: MessageResolver,
): SpendingPeriodSummary {
  const total = today?.costUsd ?? 0;
  const bars = costs.slice(-7);
  const barDays = days.slice(-7);
  const busiest = Math.max(...bars);
  return {
    label: resolve(msg({ context: "spending period" })`Today`),
    total: formatUsd(total, locale),
    comparison: comparisonText(total - (costs.at(-2) ?? 0), locale, resolve),
    bars: bars.map((cost, index) => ({
      day: barDays[index] ?? "",
      value: busiest > 0 ? cost / busiest : 0,
    })),
    providers: [...(today?.byProvider ?? [])]
      .filter(([, totals]) => totals.costUsd > 0)
      .sort((a, b) => b[1].costUsd - a[1].costUsd)
      .map(([provider, totals]) => ({
        name: PROVIDER_LABEL[provider],
        colors: {
          light: providerColors("light")[provider],
          dark: providerColors("dark")[provider],
        },
        cost: formatUsd(totals.costUsd, locale),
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
  return {
    label: resolve(msg({ context: "spending period" })`Last 90 days`),
    total: formatUsd(total, locale),
    average: resolve(msg`${{ amount: formatUsd(total / days.length, locale) }} a day`),
    weeks: calendar.weeks.map((week, column) =>
      week.map((cell, slot) => ({
        day: cell?.day ?? shiftDay(days[0] ?? "", column * 7 + slot - lead),
        level: cell?.level ?? -1,
      })),
    ),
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
  const byDay = new Map(daily.map((totals) => [totals.day, totals]));
  const costs = days.map((day) => byDay.get(day)?.costUsd ?? 0);
  const totalForDays = (count: number) => formatUsd(sum(costs.slice(-count)), locale);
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
    periods: {
      today: todaySummary(days, costs, byDay.get(days.at(-1) ?? ""), locale, resolve),
      week: { inline: resolve(msg`${{ total: totalForDays(7) }} in 7 days`) },
      month: { inline: resolve(msg`${{ total: totalForDays(30) }} in 30 days`) },
    },
    heatmap: heatmapSummary(days, costs, locale, resolve),
  };
}

/**
 * When each reporting environment last read usage, or null while a connected one is still loading
 * or none reported a compatible summary. Offline hosts never block; the widgets keep their last totals.
 */
export function usageReadAt(
  environments: readonly EnvironmentUsageStatus[],
  merged: Pick<MergedUsage, "contractMismatches" | "contributingEnvironments">,
): number[] | null {
  if (
    environments.some(
      (environment) =>
        environment.isConnected && environment.summary === null && environment.error === null,
    )
  ) {
    return null;
  }
  const incompatible = new Set(merged.contractMismatches.map((mismatch) => mismatch.environmentId));
  const contributing = new Set(merged.contributingEnvironments);
  const reported = environments.flatMap((environment) =>
    environment.summary !== null && !incompatible.has(environment.environmentId)
      ? [{ id: environment.environmentId, summary: environment.summary }]
      : [],
  );
  // A scan the merge dropped as a duplicate does not date the totals; one that found no spend does.
  const readAt = reported.flatMap(({ id, summary }) =>
    contributing.has(id) || summary.buckets.length === 0 ? [Date.parse(summary.readAt)] : [],
  );
  return readAt.length > 0 || environments.length === 0 ? readAt : null;
}
