import type { ServerProviderUsageWindow } from "@supaterm/contracts";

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
  | { readonly kind: "lasts"; readonly at: number | null };

const URGENCY = { spent: 0, short: 1, locked: 2, stale: 3, late: 4, lasts: 5 } as const;

/** Percent spent per millisecond, averaged over the window so far. */
function burnRate({ window, timeLeft }: LedgerCell, now: number) {
  const elapsed = timeLeft === null ? null : elapsedShare(window, now);
  return elapsed && window.windowDurationMins
    ? window.usedPercent / (elapsed * window.windowDurationMins * MINUTE)
    : 0;
}

export function runwayOutlook(cell: LedgerCell, now: number): RunwayOutlook {
  const { window, at } = cell;
  if (cell.stale) return { kind: "stale" };
  if (cell.locked) return { kind: "locked", until: cell.unlock };
  if (window.usedPercent >= 100) return { kind: "spent", until: at };
  if (at === null) return { kind: "lasts", at };
  if (cell.late) return { kind: "late", at };
  const rate = burnRate(cell, now);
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
}

export interface RunwayLane {
  readonly kind: RunwayKind;
  readonly span: number;
  readonly entries: readonly RunwayEntry[];
}

export type RunwayLead =
  | { readonly kind: "refresh" }
  | { readonly kind: "none"; readonly until: number }
  | {
      readonly kind: "short";
      readonly entry: RunwayEntry;
      readonly at: number;
      readonly early: number;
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
    return soonest ? { kind: "none", until: soonest.row.readyAt } : { kind: "refresh" };
  }
  const [short] = entries
    .flatMap((entry) =>
      entry.outlook.kind === "short" && !entry.cell.scoped ? [{ entry, ...entry.outlook }] : [],
    )
    .sort((a, b) => a.at - b.at);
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
  if (outlook.kind === "spent" || outlook.kind === "locked") return outlook.until ?? Infinity;
  return outlook.kind === "short" ? outlook.at : cell.remaining;
};

/** Every reported limit on the timeline it resets on, most urgent first. */
export function usageRunway(pools: readonly LimitPool[], now: number) {
  const accounts: { pool: LimitPool; row: LedgerRow }[] = [];
  const entries: RunwayEntry[] = [];
  for (const pool of pools) {
    const { rows, windows } = usageLimitRows(pool, now);
    for (const row of rows) {
      accounts.push({ pool, row });
      windows.forEach((window, index) => {
        const cell = row.cells[index];
        if (!cell) return;
        entries.push({
          key: `${row.account.key}:${window.kind}:${window.id}`,
          pool,
          window,
          row,
          cell,
          outlook: runwayOutlook(cell, now),
        });
      });
    }
  }
  const lanes = LANES.flatMap(({ kind, span }): RunwayLane[] => {
    const inLane = entries
      .filter((entry) => entry.window.kind === kind)
      .sort(
        (a, b) =>
          URGENCY[a.outlook.kind] - URGENCY[b.outlook.kind] || orderWithin(a) - orderWithin(b) || 0,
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
export function runwayLeftAt({ cell, outlook }: RunwayEntry, now: number, time: number) {
  if (outlook.kind === "stale" || outlook.kind === "locked" || cell.at === null) return null;
  const rate = burnRate(cell, now);
  const left =
    time < cell.at
      ? 100 - cell.window.usedPercent - rate * (time - now)
      : 100 - rate * (time - cell.at);
  return Math.max(0, Math.round(left));
}

/** Polygons in a 100 by 100 box, where x is time and y is quota left, drawn down from the top. */
export function runwayShape({ cell, outlook }: RunwayEntry, now: number, span: number) {
  const x = (time: number) => Math.max(0, Math.min(100, ((time - now) / span) * 100));
  const end = now + span;
  const rate = burnRate(cell, now);
  const wedge = (from: number, left: number, limit: number) => {
    const to = Math.min(limit, rate > 0 ? from + left / rate : limit);
    const after = Math.max(0, left - rate * (to - from));
    return `${x(from)},${100 - left} ${x(to)},${100 - after} ${x(to)},100 ${x(from)},100`;
  };
  const left = 100 - cell.window.usedPercent;
  const reset = outlook.kind === "stale" || outlook.kind === "locked" ? null : cell.at;
  const resets = reset !== null && reset < end;
  const empty = outlook.kind === "spent" ? now : outlook.kind === "short" ? outlook.at : null;
  return {
    held: left > 0 ? wedge(now, left, Math.min(reset ?? end, end)) : null,
    gap: empty !== null && empty < end ? { from: x(empty), to: x(reset ?? end) } : null,
    refill: resets ? wedge(reset, 100, end) : null,
    reset: resets ? x(reset) : null,
  };
}
