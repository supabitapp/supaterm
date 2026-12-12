import { expect, it } from "@effect/vitest";

import {
  flatten,
  stepOf,
  summaryTable,
  workloadDifferences,
  type MobileMetrics,
  type PerfWindow,
} from "./report.ts";

const frames = (from: number, count: number, gap = 1000 / 60) =>
  Array.from({ length: count }, (_, index) => from + index * gap);

const window = (overrides: Partial<PerfWindow>): PerfWindow => ({
  startedAt: 0,
  inputs: [],
  commits: [],
  content: [],
  keys: [],
  js: [],
  ui: [],
  renders: null,
  heapBytes: null,
  ...overrides,
});

it("times a tap from its touch end, and counts only what happened after it", () => {
  const step = stepOf(
    window({
      inputs: [
        { kind: "touch-start", at: 100 },
        { kind: "touch-end", at: 180 },
      ],
      commits: [
        { at: 50, ms: 9 },
        { at: 260, ms: 30 },
        { at: 420, ms: 12 },
      ],
      content: [
        { thread: "other-env:target", at: 200, frameAt: 210 },
        { thread: "env:target", at: 400, frameAt: 415 },
      ],
      js: frames(0, 60),
    }),
    { case: "switch-long", step: "open", visit: "first", round: 1 },
    "env:target",
  );
  expect(step).toMatchObject({ contentMs: 235, settledMs: 240, commits: 2, commitMs: 42 });
});

it("takes each run's median as one sample, so steps of one launch never pass for runs", () => {
  const step = (contentMs: number) =>
    stepOf(
      window({
        inputs: [{ kind: "touch-end", at: 0 }],
        content: [{ thread: "t", at: contentMs, frameAt: contentMs }],
      }),
      { case: "switch-short", step: "open", visit: "revisit", round: 1 },
      "t",
    );
  const metrics: MobileMetrics = {
    meta: {},
    runs: [
      { steps: [step(100), step(300), step(200)], memory: [] },
      { steps: [step(400)], memory: [{ label: "launch", heapMB: 80, processMB: null }] },
    ],
  };
  const flat = flatten(metrics);
  expect(flat.get("switch-short.open.revisit.contentMs")).toEqual([200, 400]);
  expect(flat.get("memory.launch.heapMB")).toEqual([80]);
  expect(flat.has("memory.launch.processMB")).toBe(false);
});

it("compares settings preview work after the tap and rejects mismatched probe workloads", () => {
  const step = stepOf(
    window({
      inputs: [{ kind: "touch-end", at: 75 }],
      commits: [
        { at: 20, ms: 11 },
        { at: 95, ms: 8 },
        { at: 135, ms: 12 },
      ],
      js: frames(75, 18),
      ui: frames(75, 18),
    }),
    { case: "thread-row-settings", step: "preview", visit: "step", round: 1 },
    null,
  );
  const run = { steps: [step], memory: [] };
  const before = { meta: { renders: false, soak: 4 }, runs: [run] };
  const after = { meta: { renders: true, soak: 2 }, runs: [run] };
  expect(flatten(before).get("thread-row-settings.preview.settledMs")).toEqual([60]);
  expect(step).toMatchObject({ commitMs: 20, commits: 2, jsDroppedPct: 0, uiDroppedPct: 0 });
  expect(workloadDifferences(before, after).differ).toEqual([
    "soak 4 vs 2",
    "renders false vs true",
  ]);
});

it("fits retained heap after warm-up and excludes missing process measurements", () => {
  const soak = [
    { iteration: 0, case: "start", heapMB: 10, processMB: 20 },
    ...[1, 2, 3, 4].flatMap((iteration) => [
      { iteration, case: "switch-short", heapMB: 80, processMB: null },
      { iteration, case: "switch-long", heapMB: 100 + iteration * 2, processMB: null },
    ]),
  ];
  const metrics = { meta: {}, runs: [{ steps: [], memory: [], soak }] };
  const flat = flatten(metrics);
  expect(flat.get("soak.heapMBPerIteration")).toEqual([2]);
  expect(flat.has("soak.processMBPerIteration")).toBe(false);
  expect(summaryTable(metrics)).toContain("growth per iteration (after warm-up) | 2 | –");
});
