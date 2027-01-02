import type { ServerProviderUsageWindow } from "@supaterm/contracts/providerUsageLimits";

import { usageLimitRows, type LedgerCell, type LedgerRow } from "./usageLimitLedger.ts";
import {
  elapsedShare,
  paceOf,
  type LimitAccount,
  type LimitPool,
  type LimitPoolWindow,
} from "./usageLimits.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export type RunwayKind = ServerProviderUsageWindow["kind"];

const LANES: readonly { readonly kind: RunwayKind; readonly span: number }[] = [
  { kind: "session", span: 5 * HOUR },
  { kind: "weekly", span: 7 * DAY },
  { kind: "monthly", span: 30 * DAY },
  { kind: "other", span: 30 * DAY },
];

export type RunwayOutlook =
  | { readonly kind: "spent"; readonly until: number | null }
  | { readonly kind: "short"; readonly at: number; readonly early: number }
  | { readonly kind: "locked"; readonly until: number }
  | { readonly kind: "stale" }
  | { readonly kind: "late"; readonly at: number }
  /** Without a reset time and a window length there is no pace to forecast from. */
  | { readonly kind: "unpaced"; readonly at: number | null }
  | { readonly kind: "lasts"; readonly at: number | null };

const URGENCY = {
  spent: 0,
  short: 1,
  locked: 2,
  stale: 3,
  late: 4,
  unpaced: 5,
  lasts: 6,
} as const;

/** Percent spent per millisecond, averaged over the window so far. */
function burnRate({ window, timeLeft }: LedgerCell, now: number) {
  const elapsed = timeLeft === null ? null : elapsedShare(window, now);
  return elapsed && window.windowDurationMins
    ? window.usedPercent / (elapsed * window.windowDurationMins * MINUTE)
    : 0;
}

function runwayOutlook(cell: LedgerCell, rate: number, now: number): RunwayOutlook {
  const { window, at } = cell;
  if (cell.stale) return { kind: "stale" };
  if (cell.locked) return { kind: "locked", until: cell.unlock };
  if (window.usedPercent >= 100) {
    // A longer limit can still block the account after this one refills.
    const until = at === null ? null : Math.max(at, cell.unlock);
    return { kind: "spent", until: until === Infinity ? null : until };
  }
  if (cell.late && at !== null) return { kind: "late", at };
  if (window.usedPercent === 0) return { kind: "lasts", at };
  if (at === null || cell.timeLeft === null) return { kind: "unpaced", at };
  const empty = rate > 0 ? now + (100 - window.usedPercent) / rate : Infinity;
  // Early in a window a small gap from even spending swings the forecast by days.
  const reliable = paceOf(window, now) === "ahead" || cell.low;
  return empty < at && reliable
    ? { kind: "short", at: empty, early: at - empty }
    : { kind: "lasts", at };
}

export interface RunwayEntry {
  readonly key: string;
  readonly pool: LimitPool;
  readonly window: LimitPoolWindow;
  readonly row: LedgerRow;
  readonly cell: LedgerCell;
  readonly outlook: RunwayOutlook;
  readonly rate: number;
  /** When the quota is full again, or null when nothing says so. */
  readonly refillAt: number | null;
  /** The balance is shown as reported, because spending it now cannot be forecast. */
  readonly paused: boolean;
}

export interface RunwayLane {
  readonly kind: RunwayKind;
  readonly span: number;
  readonly entries: readonly RunwayEntry[];
}

export type RunwayLead =
  | { readonly kind: "refresh" }
  | { readonly kind: "unpaced" }
  | { readonly kind: "none"; readonly until: number }
  | {
      readonly kind: "short";
      readonly entry: RunwayEntry;
      readonly outlook: Extract<RunwayOutlook, { readonly kind: "short" }>;
    }
  | {
      readonly kind: "back";
      readonly pool: LimitPool;
      readonly account: LimitAccount;
      readonly until: number;
    }
  | { readonly kind: "lasts" }
  | { readonly kind: "ready" };

function runwayLead(
  accounts: readonly { readonly pool: LimitPool; readonly row: LedgerRow }[],
  entries: readonly RunwayEntry[],
): RunwayLead {
  const [soonest] = accounts
    .filter(({ row }) => !row.ready && Number.isFinite(row.readyAt))
    .sort((a, b) => a.row.readyAt - b.row.readyAt);
  if (!accounts.some(({ row }) => row.ready)) {
    // An expired reading may hide an account that is already back.
    if (accounts.some(({ row }) => row.status === "stale")) return { kind: "refresh" };
    return soonest ? { kind: "none", until: soonest.row.readyAt } : { kind: "unpaced" };
  }
  const [short] = entries
    .flatMap((entry) =>
      entry.outlook.kind === "short" && !entry.cell.scoped && entry.cell.readyAt === 0
        ? [{ kind: "short" as const, entry, outlook: entry.outlook }]
        : [],
    )
    .sort((a, b) => a.outlook.at - b.outlook.at);
  if (short) return short;
  if (soonest) {
    return {
      kind: "back",
      pool: soonest.pool,
      account: soonest.row.account,
      until: soonest.row.readyAt,
    };
  }
  return { kind: entries.every((entry) => entry.outlook.kind === "lasts") ? "lasts" : "ready" };
}

const orderWithin = ({ outlook, cell }: RunwayEntry) => {
  if (outlook.kind === "spent" || outlook.kind === "locked") {
    return Math.min(outlook.until ?? Infinity, Number.MAX_SAFE_INTEGER);
  }
  return outlook.kind === "short" ? outlook.at : cell.remaining;
};

/** Every reported limit on the timeline it resets on, most urgent first. */
export function usageRunway(pools: readonly LimitPool[], now: number, showOtherModels = true) {
  const accounts: { pool: LimitPool; row: LedgerRow }[] = [];
  const entries: RunwayEntry[] = [];
  for (const pool of pools) {
    const { rows, windows } = usageLimitRows(pool, now, showOtherModels);
    for (const row of rows) {
      accounts.push({ pool, row });
      windows.forEach((window, index) => {
        const cell = row.cells[index];
        if (!cell) return;
        const rate = burnRate(cell, now);
        const outlook = runwayOutlook(cell, rate, now);
        const paused = outlook.kind === "stale" || outlook.kind === "locked";
        entries.push({
          key: `${row.account.key}:${window.kind}:${window.id}`,
          pool,
          window,
          row,
          cell,
          outlook,
          rate,
          refillAt: paused ? null : outlook.kind === "spent" ? outlook.until : cell.at,
          paused,
        });
      });
    }
  }
  const lanes = LANES.flatMap(({ kind, span }): RunwayLane[] => {
    const inLane = entries
      .filter((entry) => entry.window.kind === kind)
      .sort(
        (a, b) =>
          URGENCY[a.outlook.kind] - URGENCY[b.outlook.kind] || orderWithin(a) - orderWithin(b),
      );
    return inLane.length > 0 ? [{ kind, span, entries: inLane }] : [];
  });
  return {
    lanes,
    lead: runwayLead(accounts, entries),
    ready: accounts.filter(({ row }) => row.ready).length,
    total: accounts.length,
  };
}

/** Quota left at a later time if spending keeps its average pace, or null without a forecast. */
export function runwayLeftAt(entry: RunwayEntry, now: number, time: number) {
  const { cell, outlook, rate, refillAt } = entry;
  if (entry.paused || outlook.kind === "unpaced") return null;
  const refilled = refillAt !== null && time >= refillAt;
  const left = refilled
    ? 100 - rate * (time - refillAt)
    : 100 - cell.window.usedPercent - rate * (time - now);
  return Math.max(0, Math.round(left));
}

/** Polygons in a 100 by 100 box, where x is time and y is quota left, drawn down from the top. */
export function runwayShape(entry: RunwayEntry, now: number, span: number) {
  const { outlook, refillAt } = entry;
  const x = (time: number) => Math.max(0, Math.min(100, ((time - now) / span) * 100));
  const end = now + span;
  const rate = entry.paused ? 0 : entry.rate;
  const wedge = (from: number, left: number, limit: number) => {
    const to = Math.min(limit, rate > 0 ? from + left / rate : limit);
    const after = Math.max(0, left - rate * (to - from));
    return `${x(from)},${100 - left} ${x(to)},${100 - after} ${x(to)},100 ${x(from)},100`;
  };
  const left = 100 - entry.cell.window.usedPercent;
  const refills = refillAt !== null && refillAt < end;
  const empty = outlook.kind === "spent" ? now : outlook.kind === "short" ? outlook.at : null;
  return {
    held: left > 0 ? wedge(now, left, Math.min(refillAt ?? end, end)) : null,
    gap: empty !== null && empty < end ? { from: x(empty), to: x(refillAt ?? end) } : null,
    refill: refills ? wedge(refillAt, 100, end) : null,
    reset: refills ? x(refillAt) : null,
  };
}
