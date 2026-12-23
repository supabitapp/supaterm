// oxlint-disable effecttsgo/global-date -- Lanes mark hours and days in the viewer's own zone.
import { msg, mSource, type M } from "gt-i18n";

import {
  usageRunway,
  type RunwayEntry,
  type RunwayKind,
  type RunwayLane,
  type RunwayOutlook,
} from "./usageLimitRunway.ts";
import { displayLimitWindows, type LimitAccount, type LimitPool } from "./usageLimits.ts";
import {
  formatDuration,
  ledgerAccountNames,
  ledgerBalance,
  ledgerWindowCopy,
} from "./usageLimitsCopy.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const GENERIC_WINDOW_LABELS = new Set(["Session", "Weekly", "Monthly"]);

function runwayWindowSuffix({ window, pool }: RunwayEntry, resolve: M) {
  const { reported } = window.members[0]!;
  if (reported.id === "five_hour" || GENERIC_WINDOW_LABELS.has(reported.label)) return null;
  return ledgerWindowCopy(window, pool, resolve).label;
}

/** Round clock and calendar marks inside a lane, as percentages of its width. */
export function runwayTicks(
  lane: Pick<RunwayLane, "kind" | "span">,
  now: number,
  options: { readonly hour12?: boolean },
) {
  const cursor = new Date(now);
  const session = lane.kind === "session";
  const label = new Intl.DateTimeFormat(
    undefined,
    session
      ? { hour: "numeric", ...options }
      : lane.kind === "weekly"
        ? { weekday: "short" }
        : { month: "short", day: "numeric" },
  );
  const advance = () => {
    if (session) cursor.setHours(cursor.getHours() + 1, 0, 0, 0);
    else {
      cursor.setHours(0, 0, 0, 0);
      cursor.setDate(cursor.getDate() + (lane.kind === "weekly" ? 1 : 7));
    }
  };
  const ticks: { readonly at: number; readonly left: number; readonly label: string }[] = [];
  for (advance(); cursor.getTime() < now + lane.span; advance()) {
    const at = cursor.getTime();
    ticks.push({ at, left: ((at - now) / lane.span) * 100, label: label.format(at) });
  }
  return ticks;
}

interface RunwayTimeStyle {
  /** Forecasts hours away read to the hour. */
  readonly forecast?: boolean;
  /** Says "tomorrow" instead of the weekday. */
  readonly sentence?: boolean;
}

type RunwayTime = (at: number, style?: RunwayTimeStyle) => string;

/** Formats a reset or run-out time. Keep one per render so rows share its formatters. */
export function runwayClock(
  now: number,
  options: { readonly hour12?: boolean },
  resolve: M = mSource,
): RunwayTime {
  const formats = (time: Intl.DateTimeFormatOptions) => ({
    clock: new Intl.DateTimeFormat(undefined, { ...time, ...options }),
    weekday: new Intl.DateTimeFormat(undefined, { weekday: "short", ...time, ...options }),
  });
  const exact = formats({ hour: "numeric", minute: "2-digit" });
  // A bare hour on a 24-hour clock reads as a plain number.
  const coarse = exact.clock.resolvedOptions().hour12 ? formats({ hour: "numeric" }) : exact;
  const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
  const day = (at: number) => {
    const local = new Date(at);
    return Date.UTC(local.getFullYear(), local.getMonth(), local.getDate()) / DAY;
  };
  const today = day(now);
  return (at, style) => {
    const days = day(at) - today;
    const { clock, weekday } = style?.forecast && at - now >= 5 * HOUR ? coarse : exact;
    if (days <= 0) return clock.format(at);
    if (days === 1 && style?.sentence) {
      return resolve(msg`tomorrow at ${{ time: clock.format(at) }}`);
    }
    return (days < 7 ? weekday : date).format(at);
  };
}

/** A forecast is not accurate to the minute, so it should not read as if it were. */
function roundForecast(at: number, now: number) {
  const step = at - now < 5 * HOUR ? 5 * MINUTE : HOUR;
  return Math.max(now, Math.round(at / step) * step);
}

function runwayVerdict(
  outlook: RunwayOutlook,
  now: number,
  time: RunwayTime,
  resolve: M,
): { readonly title: string; readonly detail: string | null } {
  switch (outlook.kind) {
    case "stale":
      return { title: resolve(msg("Refresh needed")), detail: resolve(msg("Last reported")) };
    case "locked":
      return {
        title: resolve(msg("Locked")),
        detail: Number.isFinite(outlook.until)
          ? resolve(msg`Unlocks ${{ time: time(outlook.until) }}`)
          : resolve(msg("Unlock time unknown")),
      };
    case "spent":
      return {
        title: resolve(msg("Used up")),
        detail:
          outlook.until === null
            ? resolve(msg("Reset time unknown"))
            : resolve(msg`Back ${{ time: time(outlook.until) }}`),
      };
    case "short":
      return {
        title: resolve(
          msg`Runs out ${{ time: time(roundForecast(outlook.at, now), { forecast: true }) }}`,
        ),
        detail: resolve(msg`${{ duration: formatDuration(outlook.early, resolve) }} before reset`),
      };
    case "late":
      return {
        title: resolve(msg("Reset later than usual")),
        detail: resolve(msg`Resets ${{ resetsAt: time(outlook.at) }}`),
      };
    case "lasts":
      return {
        title: resolve(msg({ context: "a usage limit that will not run out early" })`Lasts`),
        detail: outlook.at === null ? null : resolve(msg`Resets ${{ resetsAt: time(outlook.at) }}`),
      };
  }
}

function runwayLaneTitle(kind: RunwayKind, resolve: M) {
  switch (kind) {
    case "session":
      return resolve(msg("Next 5 hours"));
    case "weekly":
      return resolve(msg("Next 7 days"));
    case "monthly":
      return resolve(msg("Next 30 days"));
    case "other":
      return resolve(msg("Other limits"));
  }
}

export function runwayDisplay(
  pools: readonly LimitPool[],
  now: number,
  options: {
    readonly reveal: boolean;
    readonly showUsed: boolean;
    readonly time: RunwayTime;
    readonly providerLabel: (driver: LimitPool["driver"]) => string;
  },
  resolve: M = mSource,
) {
  const { reveal, showUsed, time, providerLabel } = options;
  const { lanes, lead, ready, total } = usageRunway(pools, now);
  const names = new Map(
    pools.flatMap((pool) => [...ledgerAccountNames(pool.accounts, reveal, resolve)]),
  );
  const accountTitle = (pool: LimitPool, account: LimitAccount) =>
    `${providerLabel(pool.driver)} · ${names.get(account.key)}`;
  const headline = () => {
    switch (lead.kind) {
      case "refresh":
        return resolve(msg("Refresh to see current limits"));
      case "none":
        return resolve(
          msg`No account is ready until ${{ time: time(lead.until, { sentence: true }) }}`,
        );
      case "short":
        return resolve(
          msg`${{ account: accountTitle(lead.entry.pool, lead.entry.row.account) }} runs out ${{ time: time(roundForecast(lead.at, now), { forecast: true, sentence: true }) }}`,
        );
      case "back":
        return resolve(
          msg`${{ account: accountTitle(lead.pool, lead.account) }} is back ${{ time: time(lead.until, { sentence: true }) }}`,
        );
      case "lasts":
        return resolve(msg("Every limit lasts until it resets"));
      case "ready":
        return resolve(msg`${{ ready }} of ${{ total }} ready now`);
    }
  };
  const detail = [
    lead.kind === "short"
      ? resolve(
          msg`That is ${{ duration: formatDuration(lead.early, resolve) }} before the limit resets.`,
        )
      : null,
    total > 1 && lead.kind !== "ready" && lead.kind !== "refresh"
      ? resolve(msg`${{ ready }} of ${{ total }} accounts are ready now.`)
      : null,
    lead.kind === "short" || lead.kind === "lasts"
      ? resolve(msg("Forecasts assume you keep your average pace."))
      : null,
  ]
    .filter((part) => part !== null)
    .join(" ");
  const descriptions = pools.flatMap((pool) =>
    displayLimitWindows(pool).flatMap((window) => {
      const { label, description } = ledgerWindowCopy(window, pool, resolve);
      return description
        ? [{ title: `${providerLabel(pool.driver)} · ${label}`, description }]
        : [];
    }),
  );
  const seen = new Set<string>();
  const isFirst = (key: string) => !seen.has(key) && Boolean(seen.add(key));
  return {
    headline: headline(),
    detail,
    descriptions,
    lanes: lanes.map((lane) => ({
      ...lane,
      title: runwayLaneTitle(lane.kind, resolve),
      rows: lane.entries.map((entry) => {
        const suffix = runwayWindowSuffix(entry, resolve);
        const provider = providerLabel(entry.pool.driver);
        return {
          entry,
          title: suffix ? `${provider} · ${suffix}` : provider,
          name: names.get(entry.row.account.key)!,
          balance: ledgerBalance(entry.cell, showUsed, resolve),
          verdict: runwayVerdict(entry.outlook, now, time, resolve),
          /** An account sits on several lanes. Its reset credits show on the soonest one. */
          showCredits: isFirst(entry.row.account.key),
        };
      }),
    })),
  };
}
