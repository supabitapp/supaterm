// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-json-in-effect -- writes result files.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import { CASES } from "./cases.ts";
import { DeviceError } from "./device.ts";
import { checkFails, resultsFor, summarize, type CaseResult, type SampleRow } from "./grade.ts";
import { SCENARIOS, type ScenarioContext } from "./scenarios.ts";
import { startSession, type Build } from "./session.ts";
import type { DeviceTarget } from "./target.ts";

export const runCases = Effect.fn("mobileBehavior.runCases")(function* (input: {
  build: Build;
  target: DeviceTarget;
  directory: string;
  requested: typeof CASES;
  explicitCases: boolean;
  host: string;
  label: string | undefined;
  longTurns: number;
  samples: number;
  baseline?: readonly CaseResult[];
  onSample: (line: string) => void;
}) {
  const { target, directory, requested } = input;
  const startedAt = yield* Clock.currentTimeMillis;
  const { env, device, longThread, seeded, relaunch } = yield* startSession({
    out: directory,
    build: input.build,
    host: input.host,
    platform: "ios",
    abi: "x86_64",
    target,
    longTurns: input.longTurns,
  });
  const { deviceType } = yield* device.state;
  const label = input.label ?? deviceType;
  const selected = requested.filter((test) => !test.deviceType || test.deviceType === deviceType);
  if (input.explicitCases && selected.length !== requested.length) {
    const unavailable = requested.filter((test) => !selected.includes(test));
    return yield* new DeviceError({
      message: `Cannot run on ${deviceType}: ${unavailable.map((test) => `${test.id} requires ${test.deviceType}`).join(", ")}.`,
    });
  }
  const ctx: ScenarioContext = {
    env,
    device,
    fixtures: { longThread },
  };
  const scenarios = [...new Set(selected.map((testCase) => testCase.scenario))];
  const reset = input.build === "release" ? relaunch : device.reload(seeded);
  const rows: SampleRow[] = [];
  const resultsFile = NodeFS.openSync(NodePath.join(directory, "results.jsonl"), "w");
  yield* Effect.addFinalizer(() => Effect.sync(() => NodeFS.closeSync(resultsFile)));
  for (const scenario of scenarios) {
    const cases = selected.filter((testCase) => testCase.scenario === scenario);
    for (let sample = 1; sample <= input.samples; sample++) {
      const outcome = yield* env.interruptAll().pipe(
        Effect.andThen(env.archiveAllExcept(longThread)),
        Effect.andThen(rows.length === 0 ? Effect.void : reset),
        Effect.andThen(SCENARIOS[scenario](ctx)),
        Effect.map((metrics) => ({ metrics, error: undefined })),
        Effect.catch((error) => Effect.succeed({ metrics: {}, error: error.message })),
        Effect.catchDefect((defect) => Effect.succeed({ metrics: {}, error: String(defect) })),
      );
      for (const testCase of cases) {
        const failures = outcome.error
          ? []
          : testCase.checks.flatMap((check) => checkFails(check, outcome.metrics) ?? []);
        const row: SampleRow = {
          id: testCase.id,
          device: label,
          sample,
          pass: outcome.error ? null : failures.length === 0,
          failures,
          metrics: outcome.metrics,
          ...(outcome.error ? { error: outcome.error } : {}),
        };
        rows.push(row);
        NodeFS.writeSync(resultsFile, `${JSON.stringify(row)}\n`);
        input.onSample(
          `${testCase.id} #${sample}: ${row.pass === null ? row.error : row.pass ? "pass" : `FAIL ${failures.join("; ")}`}`,
        );
      }
    }
  }
  const minutes = Math.round(((yield* Clock.currentTimeMillis) - startedAt) / 60_000);
  const results = resultsFor(rows, CASES);
  const summary = summarize({
    cases: selected,
    results,
    ...(input.baseline ? { baseline: input.baseline } : {}),
    header: `# Mobile behavior: ${label} · ${input.build}\n\n${label}, ${input.samples} samples per case, ${minutes} min. Cells show pass or FAIL and the key metric's median.`,
  });
  NodeFS.writeFileSync(NodePath.join(directory, "summary.md"), summary);
  yield* Console.log(summary);
  return results;
});
