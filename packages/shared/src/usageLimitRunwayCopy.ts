// oxlint-disable effecttsgo/global-date -- Lanes mark hours and days in the viewer's own zone.
import { msg, mSource, type M } from "gt-i18n";

import {
  usageRunway,
  type RunwayEntry,
  type RunwayKind,
  type RunwayLane,
} from "./usageLimitRunway.ts";
import { limitPageWindows, type LimitPool } from "./usageLimits.ts";
import {
  formatDuration,
  ledgerAccountNames,
  ledgerBalance,
  ledgerWindowCopy,
} from "./usageLimitsCopy.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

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

export interface RunwayTimes {
  /** Times of day when set, otherwise countdowns. */
  readonly clock: boolean;
  readonly hour12?: boolean;
}

/** Keep one per render so rows share its formatters. */
export function runwayClock(now: number, options: { readonly hour12?: boolean }) {
  const formats = (time: Intl.DateTimeFormatOptions) => ({
    today: new Intl.DateTimeFormat(undefined, { ...time, ...options }),
    week: new Intl.DateTimeFormat(undefined, { weekday: "short", ...time, ...options }),
  });
  const exact = formats({ hour: "numeric", minute: "2-digit" });
  // A bare hour on a 24-hour clock reads as a plain number.
  const hourly = exact.today.resolvedOptions().hour12 ? formats({ hour: "numeric" }) : exact;
  const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
  const day = (at: number) => {
    const local = new Date(at);
    return Date.UTC(local.getFullYear(), local.getMonth(), local.getDate()) / DAY;
  };
  const today = day(now);
  return (at: number, wholeHour = false) => {
    const days = day(at) - today;
    const format = wholeHour ? hourly : exact;
    return (days <= 0 ? format.today : days < 7 ? format.week : date).format(at);
  };
}

function runwayTimes(now: number, times: RunwayTimes, resolve: M) {
  const clock = runwayClock(now, times);
  const countdown = (ms: number) =>
    resolve(
      msg({
        context: "time until a usage window resets",
      })`in ${{ duration: formatDuration(ms, resolve) }}`,
    );
  return {
    at: (at: number) => (times.clock ? clock(at) : countdown(at - now)),
    /** A forecast is not accurate to the minute, so it should not read as if it were. */
    forecast: ({ at, early }: { readonly at: number; readonly early: number }) => {
      const left = at - now;
      const step = left >= 5 * HOUR && early >= HOUR ? HOUR : early >= 5 * MINUTE ? 5 * MINUTE : 0;
      if (!times.clock) {
        return countdown(Math.max(MINUTE, step ? Math.round(left / step) * step : left));
      }
      if (step !== HOUR) return clock(step ? Math.max(now, Math.round(at / step) * step) : at);
      // Local, because some zones sit at half past the UTC hour.
      return clock(new Date(at + HOUR / 2).setMinutes(0, 0, 0), true);
    },
  };
}

function runwayVerdict(
  { outlook, cell }: RunwayEntry,
  time: ReturnType<typeof runwayTimes>,
  resolve: M,
): { readonly title: string; readonly detail: string | null } {
  const resets = (at: number) => resolve(msg`Resets ${{ resetsAt: time.at(at) }}`);
  switch (outlook.kind) {
    case "stale":
      return { title: resolve(msg("Refresh needed")), detail: resolve(msg("Last reported")) };
    case "locked":
      return {
        title: resolve(msg("Locked")),
        detail: [
          Number.isFinite(outlook.until)
            ? resolve(msg`Unlocks ${{ time: time.at(outlook.until) }}`)
            : resolve(msg("Unlock time unknown")),
          cell.at !== null && cell.window.usedPercent > 0
            ? resolve(msg`Refills ${{ time: time.at(cell.at) }}`)
            : null,
        ]
          .filter((part) => part !== null)
          .join(" · "),
      };
    case "spent":
      return {
        title: resolve(msg("Used up")),
        detail:
          outlook.until === null
            ? resolve(msg("Reset time unknown"))
            : resolve(msg`Back ${{ time: time.at(outlook.until) }}`),
      };
    case "short":
      return {
        title: resolve(msg`Runs out ${{ time: time.forecast(outlook) }}`),
        detail: resolve(msg`${{ duration: formatDuration(outlook.early, resolve) }} before reset`),
      };
    case "late":
      return { title: resolve(msg("Reset later than usual")), detail: resets(outlook.at) };
    case "unpaced":
      return {
        title: cell.low ? resolve(msg("Low")) : resolve(msg("No forecast")),
        detail:
          outlook.at !== null
            ? resets(outlook.at)
            : cell.window.id === "monthly_spend"
              ? null
              : resolve(msg("Reset time unknown")),
      };
    case "lasts":
      return {
        title: resolve(msg({ context: "a usage limit that will not run out early" })`Lasts`),
        detail: outlook.at === null ? null : resets(outlook.at),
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
    readonly showOtherModels?: boolean;
    readonly times: RunwayTimes;
    readonly providerLabel: (driver: LimitPool["driver"]) => string;
  },
  resolve: M = mSource,
) {
  const { reveal, showUsed, showOtherModels = true, providerLabel } = options;
  const time = runwayTimes(now, options.times, resolve);
  const { lanes, lead, ready, total } = usageRunway(pools, now, showOtherModels);
  const names = new Map(
    pools.flatMap((pool) => [...ledgerAccountNames(pool.accounts, reveal, resolve)]),
  );
  const rowTitle = ({ window, pool }: RunwayEntry) => {
    const { label, generic } = ledgerWindowCopy(window, pool, resolve);
    return generic ? providerLabel(pool.driver) : `${providerLabel(pool.driver)} · ${label}`;
  };
  const headline = () => {
    switch (lead.kind) {
      case "refresh":
        return resolve(msg("Refresh to see current limits"));
      case "unpaced":
        return resolve(msg("No forecast for these limits"));
      case "none":
        return resolve(
          msg`No account is ready. The next one is back ${{ time: time.at(lead.until) }}.`,
        );
      case "short":
        return resolve(
          msg`${{ account: `${rowTitle(lead.entry)} · ${names.get(lead.entry.row.account.key)}` }} runs out ${{ time: time.forecast(lead.outlook) }}`,
        );
      case "back":
        return resolve(
          msg`${{ account: `${providerLabel(lead.pool.driver)} · ${names.get(lead.account.key)}` }} is back ${{ time: time.at(lead.until) }}`,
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
          msg`That is ${{ duration: formatDuration(lead.outlook.early, resolve) }} before the limit resets.`,
        )
      : null,
    total > 1 && (lead.kind === "short" || lead.kind === "back" || lead.kind === "lasts")
      ? resolve(msg`${{ ready }} of ${{ total }} accounts are ready now.`)
      : null,
    lead.kind === "short" || lead.kind === "lasts"
      ? resolve(msg("Forecasts assume you keep your average pace."))
      : null,
  ]
    .filter((part) => part !== null)
    .join(" ");
  const descriptions = pools.flatMap((pool) =>
    limitPageWindows(pool, showOtherModels).windows.flatMap((window) => {
      const { label, description } = ledgerWindowCopy(window, pool, resolve);
      return description
        ? [{ title: `${providerLabel(pool.driver)} · ${label}`, description }]
        : [];
    }),
  );
  // An account sits on several lanes. The soonest row carries what is true of the whole account.
  const accountRows = new Map<string, string>();
  for (const { key, row } of lanes.flatMap((lane) => lane.entries)) {
    if (!accountRows.has(row.account.key)) accountRows.set(row.account.key, key);
  }
  return {
    headline: headline(),
    detail,
    descriptions,
    lanes: lanes.map((lane) => ({
      ...lane,
      title: runwayLaneTitle(lane.kind, resolve),
      rows: lane.entries.map((entry) => ({
        entry,
        title: rowTitle(entry),
        name: names.get(entry.row.account.key)!,
        balance: ledgerBalance(entry.cell, showUsed, resolve),
        verdict: runwayVerdict(entry, time, resolve),
        speaksForAccount: accountRows.get(entry.row.account.key) === entry.key,
      })),
    })),
  };
}
