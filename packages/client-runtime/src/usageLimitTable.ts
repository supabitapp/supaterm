import type { ServerProviderUsageWindow } from "@supaterm/contracts/providerUsageLimits";
import {
  paceOf,
  paceRemainingPercent,
  remainingPercent,
  resetMillis,
  usageWindowExpired,
} from "@supaterm/shared/usageLimits";

const MAX_LIMIT_COLUMNS = 2;
const MIN_DISTINCT_LABEL_LENGTH = 3;

export type LimitTone = "error" | "warning" | null;

export interface LimitTableAccount {
  readonly key: string;
  readonly label: string;
  readonly windows: readonly ServerProviderUsageWindow[];
}

function limitTone(left: number, ahead: boolean): LimitTone {
  if (left <= 10) return "error";
  if (left <= 20 || ahead) return "warning";
  return null;
}

function limitWindowReading(window: ServerProviderUsageWindow, now: number) {
  const left = remainingPercent(window);
  const pace = paceOf(window, now);
  const timeLeft = paceRemainingPercent(window, now);
  const ahead =
    pace === "ahead" && left > 0 && timeLeft !== null && left < timeLeft && timeLeft < 100;
  const resetsAt = resetMillis(window);
  return {
    window,
    left,
    pace,
    timeLeft,
    tone: limitTone(left, ahead),
    spent: window.usedPercent >= 100 && !usageWindowExpired(window, now),
    resetsAt: resetsAt !== null && resetsAt > now ? resetsAt : null,
  };
}

export type LimitWindowReading = ReturnType<typeof limitWindowReading>;

const windowKey = (window: ServerProviderUsageWindow) => JSON.stringify([window.kind, window.id]);

function shortColumnLabel(label: string, first: string) {
  const short = label
    .split(/\s+/)
    .filter((word) => word !== "·" && word.toLowerCase() !== first.toLowerCase())
    .join(" ");
  return short || label;
}

function limitColumns(accounts: readonly LimitTableAccount[]) {
  const windows = [
    ...new Map(
      accounts.flatMap((account) => account.windows).map((window) => [windowKey(window), window]),
    ).values(),
  ];
  const preferred = windows.filter(({ kind }) => kind === "weekly");
  if (preferred.length === 1) {
    const session = windows.find(({ kind }) => kind === "session");
    if (session) preferred.push(session);
  }
  return (preferred.length > 0 ? preferred : windows)
    .slice(0, MAX_LIMIT_COLUMNS)
    .map((window, index, [first]) => ({
      key: windowKey(window),
      label: index === 0 ? window.label : shortColumnLabel(window.label, first!.label),
    }));
}

function distinctLabels(labels: readonly string[]) {
  const words = labels.map((label) => label.split(/\s+/));
  const [first = []] = words;
  let shared = 0;
  while (first[shared] && words.every((entry) => entry[shared] === first[shared])) shared++;
  const short = words.map((entry) => entry.slice(shared).join(" "));
  return short.every((label) => label.length >= MIN_DISTINCT_LABEL_LENGTH) ? short : labels;
}

export interface LimitTable {
  readonly columns: readonly { readonly key: string; readonly label: string | null }[];
  readonly rows: readonly {
    readonly key: string;
    readonly label: string;
    readonly accountName: string | null;
    readonly cells: readonly {
      readonly key: string;
      readonly reading: LimitWindowReading | null;
    }[];
    readonly override: LimitWindowReading | null;
    readonly spent: boolean;
    readonly resetsAt: number | null;
    readonly readings: readonly LimitWindowReading[];
  }[];
}

export function windowLimitTable(
  windows: readonly ServerProviderUsageWindow[],
  now: number,
): LimitTable {
  return {
    columns: [{ key: "balance", label: null }],
    rows: windows.map((window) => {
      const reading = limitWindowReading(window, now);
      return {
        key: windowKey(window),
        label: window.label,
        accountName: null,
        cells: [{ key: "balance", reading }],
        override: null,
        spent: reading.spent,
        resetsAt: reading.resetsAt,
        readings: [reading],
      };
    }),
  };
}

function longestBlocking(readings: readonly LimitWindowReading[], main?: LimitWindowReading) {
  return readings
    .filter(
      (reading) =>
        reading.spent &&
        (reading === main ||
          reading.window.kind === "session" ||
          reading.window.kind === "monthly"),
    )
    .sort((left, right) => (right.resetsAt ?? Infinity) - (left.resetsAt ?? Infinity))[0];
}

export function accountLimitTable(accounts: readonly LimitTableAccount[], now: number): LimitTable {
  const columns = limitColumns(accounts);
  const labels = distinctLabels(accounts.map((account) => account.label));
  return {
    columns,
    rows: accounts.map((account, index) => {
      const readings = account.windows.map((window) => limitWindowReading(window, now));
      const cells = columns.map(({ key }) => ({
        key,
        reading: readings.find(({ window }) => windowKey(window) === key) ?? null,
      }));
      const main = cells.find(({ reading }) => reading !== null)?.reading ?? undefined;
      const blocking = longestBlocking(readings, main);
      const lead =
        blocking ?? main ?? [...readings].sort((left, right) => left.left - right.left)[0] ?? null;
      return {
        key: account.key,
        label: labels[index]!,
        accountName: account.label,
        cells,
        override: cells.some(({ reading }) => reading === lead) ? null : lead,
        spent: lead?.spent ?? false,
        resetsAt: lead?.resetsAt ?? null,
        readings,
      };
    }),
  };
}
