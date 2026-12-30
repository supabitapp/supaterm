import type { ServerProviderUsageWindow } from "@supaterm/contracts/providerUsageLimits";
import { paceOf, paceRemainingPercent, remainingPercent } from "@supaterm/shared/usageLimits";

const MAX_LIMIT_COLUMNS = 2;

export type LimitTone = "error" | "warning" | null;

export interface LimitTableAccount {
  readonly key: string;
  readonly label: string | null;
  readonly windows: readonly ServerProviderUsageWindow[];
}

function limitTone(left: number, ahead: boolean): LimitTone {
  if (left <= 10) return "error";
  if (left <= 20 || ahead) return "warning";
  return null;
}

function limitReading(window: ServerProviderUsageWindow, now: number) {
  const left = remainingPercent(window);
  const pace = paceOf(window, now);
  const timeLeft = paceRemainingPercent(window, now);
  const ahead =
    pace === "ahead" && left > 0 && timeLeft !== null && left < timeLeft && timeLeft < 100;
  const resetsAt = window.resetsAt ? Date.parse(window.resetsAt) : Number.NaN;
  return {
    window,
    left,
    pace,
    timeLeft,
    tone: limitTone(left, ahead),
    resetsAt: resetsAt > now ? resetsAt : null,
  };
}

export type LimitReading = ReturnType<typeof limitReading>;

const windowKey = (window: ServerProviderUsageWindow) => JSON.stringify([window.kind, window.id]);

function shortColumnLabel(label: string, first: string) {
  const short = label
    .split(/\s+/)
    .filter((word) => word !== "·" && word.toLowerCase() !== first.toLowerCase())
    .join(" ");
  return short || label;
}

function limitColumns(accounts: readonly LimitTableAccount[]) {
  const windows = new Map(
    accounts.flatMap((account) => account.windows).map((window) => [windowKey(window), window]),
  );
  const all = [...windows].map(([key, { kind, label }]) => ({ key, kind, label }));
  const weekly = all.filter(({ kind }) => kind === "weekly");
  return (weekly.length > 0 ? weekly : all)
    .slice(0, MAX_LIMIT_COLUMNS)
    .map(({ key, label }, index, [first]) => ({
      key,
      label: index === 0 ? label : shortColumnLabel(label, first!.label),
    }));
}

function distinctLabels(labels: readonly string[]) {
  const words = labels.map((label) => label.split(/\s+/));
  const [first = []] = words;
  let shared = 0;
  while (first[shared] && words.every((entry) => entry[shared] === first[shared])) shared++;
  const short = words.map((entry) => entry.slice(shared).join(" "));
  return short.every((label) => label.length >= 3) ? short : labels;
}

export function usageLimitTable(accounts: readonly LimitTableAccount[], now: number) {
  const [first] = accounts;
  if (first && accounts.length === 1) {
    return {
      accountLabel: first.label,
      columns: [],
      rows: first.windows.map((window) => {
        const reading = limitReading(window, now);
        return {
          key: windowKey(window),
          label: window.label,
          name: null,
          cells: [{ key: windowKey(window), reading }],
          blockedBy: null,
          resetsAt: reading.resetsAt,
          readings: [reading],
        };
      }),
    };
  }
  const columns = limitColumns(accounts);
  const names = accounts.map((account) => account.label ?? "");
  const labels = distinctLabels(names);
  return {
    accountLabel: null,
    columns,
    rows: accounts.map((account, index) => {
      const readings = account.windows.map((window) => limitReading(window, now));
      const cells = columns.map(({ key }) => ({
        key,
        reading: readings.find(({ window }) => windowKey(window) === key) ?? null,
      }));
      const spentSession = readings.find(
        (reading) =>
          reading.window.kind === "session" &&
          reading.left === 0 &&
          !columns.some(({ key }) => key === windowKey(reading.window)),
      );
      const blockedBy = cells[0]?.reading?.left === 0 ? null : (spentSession ?? null);
      return {
        key: account.key,
        label: labels[index]!,
        name: names[index]!,
        cells,
        blockedBy,
        resetsAt:
          (blockedBy ?? cells.find(({ reading }) => reading !== null)?.reading)?.resetsAt ?? null,
        readings,
      };
    }),
  };
}

export type LimitTable = ReturnType<typeof usageLimitTable>;
