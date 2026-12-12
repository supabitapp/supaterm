#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-json-in-effect -- writes result files.

import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Schema from "effect/Schema";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Command, Flag } from "effect/cli";

import { CASES } from "./mobile-behavior/cases.ts";
import { DeviceError } from "./mobile-behavior/device.ts";
import {
  blockingResults,
  checkFails,
  resultsFor,
  summarize,
  type SampleRow,
} from "./mobile-behavior/grade.ts";
import { SCENARIOS, type ScenarioContext } from "./mobile-behavior/scenarios.ts";
import { startSession } from "./mobile-behavior/session.ts";

import { defaultHost, deviceTargetFlag, hostFlag, readTarget } from "./mobile-behavior/target.ts";

const PositiveInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));
const decodeRows = (file: string): ReadonlyArray<SampleRow> =>
  NodeFS.readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as SampleRow);

const command = Command.make(
  "mobile-behavior",
  {
    list: Flag.Boolean("list").pipe(
      Flag.withDescription("List behavior cases without a device."),
      Flag.withDefault(false),
    ),
    out: Flag.String("out").pipe(
      Flag.withDescription(
        "Fresh results directory. Defaults to .generated/mobile-behavior/<timestamp>.",
      ),
      Flag.optional,
    ),
    deviceTarget: deviceTargetFlag.pipe(Flag.optional),
    label: Flag.String("label").pipe(
      Flag.withDescription(
        "Device label for baseline comparisons. Defaults to the detected device type.",
      ),
      Flag.optional,
    ),
    longTurns: Flag.Int("long-turns").pipe(Flag.withSchema(PositiveInt), Flag.withDefault(60)),
    cases: Flag.String("case").pipe(
      Flag.withDescription("Comma-separated case ids."),
      Flag.optional,
    ),
    samples: Flag.Int("samples").pipe(Flag.withSchema(PositiveInt), Flag.withDefault(3)),
    baseline: Flag.String("baseline").pipe(
      Flag.withDescription("results.jsonl from an earlier run to compare against."),
      Flag.optional,
    ),
    host: hostFlag,
  },
  Effect.fn("mobileBehavior.main")(function* (flags) {
    if (flags.list) {
      for (const test of CASES) yield* Console.log(`${test.id}\t${test.kind}\t${test.experience}`);
      return;
    }
    const wanted = Option.map(flags.cases, (ids) => new Set(ids.split(",").map((id) => id.trim())));
    const requested = CASES.filter((testCase) =>
      Option.match(wanted, { onNone: () => true, onSome: (ids) => ids.has(testCase.id) }),
    );
    const unknown = Option.match(wanted, {
      onNone: () => [],
      onSome: (ids) => [...ids].filter((id) => !CASES.some((testCase) => testCase.id === id)),
    });
    if (unknown.length > 0)
      return yield* new DeviceError({ message: `Unknown case id(s): ${unknown.join(", ")}.` });
    if (requested.length === 0) return yield* new DeviceError({ message: "No cases match." });
    if (Option.isNone(flags.deviceTarget))
      return yield* new DeviceError({
        message: "Supply --device-target <file> from device_open, or use --list.",
      });
    const target = yield* readTarget(flags.deviceTarget.value);
    const stamp = DateTime.formatIso(yield* DateTime.now).replaceAll(/[:.]/g, "-");
    const out = NodePath.resolve(
      Option.getOrElse(flags.out, () => `.generated/mobile-behavior/${stamp}`),
    );
    const baseline = Option.map(flags.baseline, (file) => resultsFor(decodeRows(file), CASES));
    NodeFS.mkdirSync(out, { recursive: true });
    const startedAt = yield* Clock.currentTimeMillis;
    const { env, device, longThread, seeded } = yield* startSession({
      out,
      host: Option.getOrElse(flags.host, () => defaultHost("ios")),
      platform: "ios",
      abi: "x86_64",
      target,
      longTurns: flags.longTurns,
    });
    const { deviceType } = yield* device.state;
    const label = Option.getOrElse(flags.label, () => deviceType);
    const selected = requested.filter((test) => !test.deviceType || test.deviceType === deviceType);
    if (Option.isSome(wanted) && selected.length !== requested.length) {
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
    const rows: SampleRow[] = [];
    const resultsFile = NodeFS.openSync(NodePath.join(out, "results.jsonl"), "w");
    for (const scenario of scenarios) {
      const cases = selected.filter((testCase) => testCase.scenario === scenario);
      for (let sample = 1; sample <= flags.samples; sample++) {
        const outcome = yield* env.interruptAll().pipe(
          Effect.andThen(env.archiveAllExcept(longThread)),
          Effect.andThen(device.reload(seeded)),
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
          yield* Console.error(
            `${testCase.id} #${sample}: ${row.pass === null ? row.error : row.pass ? "pass" : `FAIL ${failures.join("; ")}`}`,
          );
        }
      }
    }
    NodeFS.closeSync(resultsFile);
    const minutes = Math.round(((yield* Clock.currentTimeMillis) - startedAt) / 60_000);
    const results = resultsFor(rows, CASES);
    const summary = summarize({
      cases: selected,
      results,
      ...Option.match(baseline, { onNone: () => ({}), onSome: (rows) => ({ baseline: rows }) }),
      header: `# Mobile behavior: ${label}\n\n${label}, ${flags.samples} samples per case, ${minutes} min. Cells show pass or FAIL and the key metric's median.`,
    });
    NodeFS.writeFileSync(NodePath.join(out, "summary.md"), summary);
    yield* Console.log(summary);
    yield* Console.log(out);
    if (blockingResults(results, CASES).length > 0) process.exitCode = 1;
  }, Effect.scoped),
).pipe(
  Command.withDescription(
    "Check mobile behavior on an iOS simulator with scripted, no-cost turns.",
  ),
);

Command.run(command, { version: "0.0.0" }).pipe(
  Effect.provide([NodeServices.layer, NodeCrypto.layer]),
  NodeRuntime.runMain,
);
