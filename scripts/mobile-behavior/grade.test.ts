import { expect, it } from "@effect/vitest";
import {
  blockingResults,
  caseResult,
  checkFails,
  feedMotion,
  resultsFor,
  summarize,
  visibleHeaderTitle,
  type SampleRow,
} from "./grade.ts";

it("fails a case when half or more of its graded samples fail", () => {
  const row = (pass: boolean | null, value: number): SampleRow => ({
    id: "c",
    device: "phone",
    sample: 1,
    pass,
    failures: [],
    metrics: { backwardPx: value },
  });
  expect(
    caseResult("c", "phone", "backwardPx", [row(true, 1), row(true, 3), row(false, 90)]),
  ).toMatchObject({
    pass: true,
    key: 3,
  });
  expect(caseResult("c", "phone", "backwardPx", [row(true, 1), row(false, 90)]).pass).toBe(false);
  expect(caseResult("c", "phone", "backwardPx", [row(null, 0)]).pass).toBe(null);

  const errored: SampleRow = { ...row(null, 0), error: "Inspector timed out" };
  expect(caseResult("c", "phone", "backwardPx", [row(true, 1), errored, errored])).toMatchObject({
    pass: null,
    errors: 2,
  });
});

it("distinguishes anchored content growth from a reversal and a jump to different rows", () => {
  const sample = { threadId: "long", ready: true, content: 1400 };
  const motion = feedMotion(
    [
      { ...sample, scroll: 900, rows: { a: 40 } },
      { threadId: "long", ready: false },
      { ...sample, content: 1500, scroll: 1000, rows: { a: 40 } },
      { ...sample, content: 1500, scroll: 1030, rows: { a: 10 } },
      { ...sample, content: 1500, scroll: 500, rows: { b: 50 } },
    ],
    1,
  );
  expect(motion).toMatchObject({
    samples: 4,
    movedPx: 560,
    backwardPx: 30,
    largestStepPx: 530,
    teleports: 1,
  });
  expect(checkFails({ metric: "backwardPx", max: 24 }, motion)).not.toBeNull();
  const native = (rows: Record<string, number>) => ({ threadId: "long", ready: true, rows });
  expect(
    feedMotion([native({ a: 20 }), native({}), native({ a: 460 }), native({ b: 10 })], 1),
  ).toMatchObject({
    teleports: 1,
    untrackedSteps: 1,
  });
});

it("blocks incomplete guards and reports diagnostic failures alongside their baseline", () => {
  expect(checkFails({ metric: "gap", max: 4 }, { gap: NaN })).not.toBeNull();
  const cases = [
    { id: "visited", kind: "guard", key: "afterVisit" },
    { id: "stream", kind: "bad", key: "gap" },
  ];
  const row = {
    device: "ios",
    sample: 1,
    failures: [],
    metrics: { afterVisit: "ready", gap: 240 },
  };
  const results = resultsFor(
    [
      { ...row, id: "visited", pass: null, error: "No feed" },
      { ...row, id: "stream", pass: false },
    ],
    cases,
  );
  expect(blockingResults(results, cases).map((result) => result.id)).toEqual(["visited"]);
  const baseline = resultsFor([{ ...row, id: "visited", pass: true }], cases);
  const table = summarize({ cases, results, baseline, header: "Results" });
  expect(table).toContain("incomplete 0/1 (-) was pass 1/1 (ready)");
  expect(table).toContain("FAIL 0/1 (240)");
});

it("requires the selected thread title inside a visible navigation bar", () => {
  const screen = { rect: { x: 0, y: 0, width: 390, height: 840 } };
  const bar = { kind: "navigation-bar", rect: { x: 0, y: 48, width: 390, height: 44 } };
  const title = { label: "Next", rect: { x: 40, y: 56, width: 80, height: 24 } };
  const row = { ...title, rect: { ...title.rect, y: 122 } };
  const hidden = { ...title, rect: { ...title.rect, x: 430 } };
  const hiddenBar = { ...bar, rect: { ...bar.rect, x: 390 } };
  expect(visibleHeaderTitle([screen, bar, row, hiddenBar, hidden], "Next")).toBe(false);
  expect(visibleHeaderTitle([screen, bar, row, title], "Next")).toBe(true);
});
