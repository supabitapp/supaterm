// oxlint-disable effecttsgo/global-date -- Calendar controls exchange Date objects in the device's local time zone.
import { UsageDay, type UsageSummaryInput } from "@supaterm/contracts/usage";
import { formatUsageRange, makeWindow, usageTimeZone } from "@supaterm/shared/usageFormat";
import * as Schema from "effect/Schema";
import { msg, type M } from "gt-i18n";

export const USAGE_PRESETS = [
  {
    days: 1,
    label: msg("Past 24 hours"),
    short: msg({ context: "short label for the past 24 hours" })`24h`,
    command: "usage.period.day",
  },
  {
    days: 7,
    label: msg("Past 7 days"),
    short: msg({ context: "short label for the past 7 days" })`7d`,
    command: "usage.period.week",
  },
  {
    days: 30,
    label: msg("Past 30 days"),
    short: msg({ context: "short label for the past 30 days" })`30d`,
    command: "usage.period.month",
  },
  {
    days: 90,
    label: msg("Past 90 days"),
    short: msg({ context: "short label for the past 90 days" })`90d`,
    command: "usage.period.quarter",
  },
] as const;

export type UsagePreset = (typeof USAGE_PRESETS)[number]["days"];

export const FIRST_USAGE_DAY = "1970-01-01";

function validDay(day: string) {
  const date = new Date(day + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

export const UsagePeriod = Schema.Union([
  Schema.Literals([1, 7, 30, 90]),
  Schema.Struct({ sinceDay: UsageDay, untilDay: UsageDay }).check(
    Schema.makeFilter(
      ({ sinceDay, untilDay }) =>
        sinceDay >= FIRST_USAGE_DAY &&
        sinceDay <= untilDay &&
        untilDay <= localUsageDay(new Date()) &&
        validDay(sinceDay) &&
        validDay(untilDay),
    ),
  ),
]);
export type UsagePeriod = typeof UsagePeriod.Type;

export function usageWindow(period: UsagePeriod, now = new Date()): UsageSummaryInput {
  if (typeof period === "number") return makeWindow(period, now, period === 1 ? "hour" : "day");
  return { ...period, timeZone: usageTimeZone().timeZone };
}

export function refreshUsageWindow(
  period: UsagePeriod,
  current: UsageSummaryInput,
  now = new Date(),
) {
  const next = usageWindow(period, now);
  return next.sinceDay === current.sinceDay &&
    next.untilDay === current.untilDay &&
    next.sinceTime === current.sinceTime &&
    next.untilTime === current.untilTime &&
    next.timeZone === current.timeZone
    ? current
    : next;
}

export interface UsageDateDraft {
  readonly preset?: UsagePreset;
  readonly from: Date | undefined;
  readonly to: Date | undefined;
}

export function usageDateDraft(period: UsagePeriod, now = new Date()): UsageDateDraft {
  const { sinceDay, untilDay } = typeof period === "number" ? usageWindow(period, now) : period;
  return {
    ...(typeof period === "number" ? { preset: period } : {}),
    from: new Date(sinceDay + "T00:00:00"),
    to: new Date(untilDay + "T00:00:00"),
  };
}

export function localUsageDay(date: Date) {
  return UsageDay.make(
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`,
  );
}

export function selectedUsagePeriod({ preset, from, to }: UsageDateDraft): UsagePeriod | null {
  if (preset !== undefined) return preset;
  if (!from || !to) return null;
  return { sinceDay: localUsageDay(from), untilDay: localUsageDay(to) };
}

export function usageDateLabel(
  { from, to, preset }: UsageDateDraft,
  locale: string | undefined,
  m: M,
) {
  if (!from) return m(msg("Choose a start date"));
  if (preset === 1) return m(msg("Past 24 hours"));
  if (!to) return m(msg`${{ date: formatUsageRange(from, from, locale) }} – Choose an end date`);
  return formatUsageRange(from, to, locale);
}

export function usagePeriodLabel(period: UsagePeriod, locale: string | undefined, m: M) {
  const preset = USAGE_PRESETS.find((option) => option.days === period);
  return preset ? m(preset.label) : usageDateLabel(usageDateDraft(period), locale, m);
}
