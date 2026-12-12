import type { Build } from "./session.ts";
import type { AxNode, FeedSample } from "./device.ts";

export type Metrics = Readonly<Record<string, number | boolean | string | null>>;

export interface Check {
  readonly metric: string;
  readonly max?: number;
  readonly min?: number;
  readonly equals?: number | boolean | string | null;
}

const percentile = (sorted: ReadonlyArray<number>, p: number) =>
  sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]!;

function median(values: ReadonlyArray<number>): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

const round = (value: number, digits = 1) => Number(value.toFixed(digits));

export function frameStats(
  timestamps: ReadonlyArray<number>,
  prefix: string,
  refreshMs?: number,
): Metrics {
  const gaps = timestamps.slice(1).map((time, index) => time - timestamps[index]!);
  if (gaps.length < 10) return { [`${prefix}Frames`]: gaps.length };
  const sorted = [...gaps].sort((a, b) => a - b);
  const refresh = refreshMs ?? (percentile(sorted, 0.05) < 12 ? 1000 / 120 : 1000 / 60);
  const dropped = gaps.reduce(
    (total, gap) => total + Math.max(0, Math.round(gap / refresh) - 1),
    0,
  );
  return {
    [`${prefix}Frames`]: gaps.length,
    [`${prefix}RefreshHz`]: Math.round(1000 / refresh),
    [`${prefix}P50Ms`]: round(percentile(sorted, 0.5)),
    [`${prefix}P95Ms`]: round(percentile(sorted, 0.95)),
    [`${prefix}P99Ms`]: round(percentile(sorted, 0.99)),
    [`${prefix}MaxMs`]: round(sorted.at(-1)!),
    [`${prefix}DroppedPct`]: round((100 * dropped) / (gaps.length + dropped)),
  };
}

export function visibleHeaderTitle(nodes: ReadonlyArray<AxNode>, title: string) {
  const screen = nodes[0]?.rect;
  if (!screen) return false;
  return nodes.some((node) => {
    const rect = node.rect;
    if (node.label !== title || !rect || rect.width <= 0 || rect.height <= 0) return false;
    const inside = (bounds: NonNullable<AxNode["rect"]>) =>
      rect.x >= bounds.x &&
      rect.y >= bounds.y &&
      rect.x + rect.width <= bounds.x + bounds.width &&
      rect.y + rect.height <= bounds.y + bounds.height;
    return (
      inside(screen) &&
      nodes.some((bar) => bar.kind === "navigation-bar" && bar.rect && inside(bar.rect))
    );
  });
}

const TELEPORT_PX = 400;

function rowStep(before: Record<string, number>, after: Record<string, number>) {
  let step: number | undefined;
  for (const [key, y] of Object.entries(before)) {
    if (after[key] === undefined) continue;
    const delta = after[key] - y;
    if (step === undefined || Math.abs(delta) > Math.abs(step)) step = delta;
  }
  return step;
}

export function scrollMotion(frames: ReadonlyArray<Record<string, number>>) {
  let backwardPx = 0;
  let largestStepPx = 0;
  let teleports = 0;
  let movedPx = 0;
  let untrackedSteps = 0;
  for (let index = 1; index < frames.length; index++) {
    const step = rowStep(frames[index - 1]!, frames[index]!);
    if (step === undefined) {
      untrackedSteps++;
      continue;
    }
    movedPx += Math.abs(step);
    largestStepPx = Math.max(largestStepPx, Math.abs(step));
    if (Math.abs(step) > TELEPORT_PX) teleports++;
    backwardPx = Math.max(backwardPx, -step);
  }
  return { samples: frames.length, movedPx, backwardPx, largestStepPx, teleports, untrackedSteps };
}

export function feedMotion(recording: ReadonlyArray<FeedSample>): Metrics {
  const samples = recording.filter((sample) => sample.ready);
  let largest = 0;
  let moved = 0;
  for (let index = 1; index < samples.length; index++) {
    const before = samples[index - 1]!;
    const after = samples[index]!;
    const step =
      rowStep(before.rows ?? {}, after.rows ?? {}) ??
      (before.content === after.content ? (before.scroll ?? 0) - (after.scroll ?? 0) : 0);
    moved += Math.abs(step);
    largest = Math.max(largest, Math.abs(step));
  }
  const fromEnd = samples.flatMap((sample) =>
    sample.fromEnd === undefined ? [] : [sample.fromEnd],
  );
  return {
    samples: samples.length,
    movedPx: Math.round(moved),
    largestStepPx: Math.round(largest),
    maxFromEndPx: fromEnd.length ? Math.max(...fromEnd) : null,
    finalFromEndPx: fromEnd.at(-1) ?? null,
  };
}

export function checkFails(check: Check, metrics: Metrics): string | null {
  const value = metrics[check.metric];
  if (value === undefined) return `${check.metric} missing`;
  if (check.equals !== undefined)
    return value === check.equals ? null : `${check.metric}=${value}, want ${check.equals}`;
  if (typeof value !== "number" || !Number.isFinite(value))
    return `${check.metric}=${value}, want a number`;
  if (check.max !== undefined && value > check.max)
    return `${check.metric}=${value} > ${check.max}`;
  if (check.min !== undefined && value < check.min)
    return `${check.metric}=${value} < ${check.min}`;
  return null;
}

export interface SampleRow {
  readonly id: string;
  readonly device: string;
  readonly build?: Build;
  readonly sample: number;
  readonly pass: boolean | null;
  readonly failures: ReadonlyArray<string>;
  readonly metrics: Metrics;
  readonly error?: string;
}

export interface CaseResult {
  readonly id: string;
  readonly device: string;
  readonly samples: number;
  readonly passed: number;
  readonly errors: number;
  readonly pass: boolean | null;
  readonly key: number | boolean | string | null;
}

export function caseResult(
  id: string,
  device: string,
  key: string,
  rows: ReadonlyArray<SampleRow>,
): CaseResult {
  const graded = rows.filter((row) => row.pass !== null);
  const errors = rows.filter((row) => row.error !== undefined).length;
  const passed = graded.filter((row) => row.pass).length;
  const values = graded.map((row) => row.metrics[key]);
  const numbers = values.filter((value): value is number => typeof value === "number");
  return {
    id,
    device,
    samples: graded.length,
    passed,
    errors,
    pass: graded.length === 0 || errors > graded.length ? null : passed > graded.length / 2,
    key:
      numbers.length === values.length && numbers.length > 0
        ? round(median(numbers))
        : (values[Math.floor(values.length / 2)] ?? null),
  };
}

const mark = (result: CaseResult) =>
  `${result.pass === null ? "incomplete" : result.pass ? "pass" : "FAIL"} ${result.passed}/${result.samples + result.errors}`;

export function summarize(input: {
  readonly cases: ReadonlyArray<{
    readonly id: string;
    readonly kind: string;
    readonly key: string;
  }>;
  readonly results: ReadonlyArray<CaseResult>;
  readonly baseline?: ReadonlyArray<CaseResult>;
  readonly header: string;
}): string {
  const devices = [...new Set(input.results.map((result) => result.device))];
  const cell = (result: CaseResult | undefined) =>
    result ? `${mark(result)} (${result.key ?? "-"})` : "-";
  const lines = [
    input.header,
    "",
    `| Case | Kind | Key metric | ${devices.join(" | ")} |`,
    `| --- | --- | --- | ${devices.map(() => "---").join(" | ")} |`,
  ];
  for (const testCase of input.cases) {
    const cells = devices.map((device) => {
      const now = input.results.find((r) => r.id === testCase.id && r.device === device);
      const before = input.baseline?.find((r) => r.id === testCase.id && r.device === device);
      return before ? `${cell(now)} was ${cell(before)}` : cell(now);
    });
    if (cells.every((value) => value === "-")) continue;
    lines.push(
      `| \`${testCase.id}\` | ${testCase.kind} | ${testCase.key} | ${cells.join(" | ")} |`,
    );
  }
  const ran = input.results.filter((result) => result.pass !== null);
  const incomplete = input.results.length - ran.length;
  lines.push(
    "",
    `${ran.filter((r) => r.pass).length} of ${ran.length} case runs pass${incomplete ? `, ${incomplete} incomplete` : ""}.`,
  );
  return `${lines.join("\n")}\n`;
}

export function resultsFor(
  rows: ReadonlyArray<SampleRow>,
  cases: ReadonlyArray<{ readonly id: string; readonly key: string }>,
): ReadonlyArray<CaseResult> {
  const keys = [...new Set(rows.map((row) => `${row.id}\u0000${row.device}`))];
  return keys.map((key) => {
    const [id, device] = key.split("\u0000") as [string, string];
    return caseResult(
      id,
      device,
      cases.find((entry) => entry.id === id)?.key ?? "",
      rows.filter((row) => row.id === id && row.device === device),
    );
  });
}

export function blockingResults(
  results: ReadonlyArray<CaseResult>,
  cases: ReadonlyArray<{ readonly id: string; readonly kind: string }>,
): ReadonlyArray<CaseResult> {
  return results.filter(
    (result) =>
      result.pass !== true && cases.find((entry) => entry.id === result.id)?.kind !== "bad",
  );
}
