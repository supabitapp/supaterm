#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-json-in-effect -- writes result files.

import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Cause from "effect/Cause";
import * as Console from "effect/Console";
import * as Schema from "effect/Schema";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";

import { CASES } from "./mobile-behavior/cases.ts";
import { DeviceError } from "./mobile-behavior/device.ts";
import { blockingResults, resultsFor, summarize, type SampleRow } from "./mobile-behavior/grade.ts";
import { leaseDevice, poolHost, requirePool } from "./mobile-behavior/pool.ts";
import type { Build } from "./mobile-behavior/session.ts";
import { runCases } from "./mobile-behavior/run.ts";
import {
  defaultHost,
  deviceTargetFlag,
  hostFlag,
  readTarget,
  prepareDevClient,
} from "./mobile-behavior/target.ts";

const TARGETS = [
  { id: "iphone-18-pro", device: "iPhone 18 Pro" },
  { id: "ipad-pro-13", device: "iPad Pro 13-inch (M5)" },
] as const;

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
      Flag.withDescription("List devices and behavior cases without a pool."),
      Flag.withDefault(false),
    ),
    out: Flag.String("out").pipe(
      Flag.withDescription(
        "Fresh results directory. Defaults to .generated/mobile-behavior/<timestamp>.",
      ),
      Flag.optional,
    ),
    devices: Flag.Literals(
      "device",
      TARGETS.map((target) => target.id),
    ).pipe(
      Flag.withDescription(
        "Simlock device to lease. Repeat to select multiple devices. Defaults to both.",
      ),
      Flag.atLeast(0),
    ),
    deviceTarget: deviceTargetFlag.pipe(Flag.optional),
    label: Flag.String("label").pipe(
      Flag.withDescription(
        "Baseline label for one device. Defaults to its pool id or the detected device type.",
      ),
      Flag.optional,
    ),
    build: Flag.Literals("build", ["dev", "release"]).pipe(
      Flag.withDescription(
        "Runs including long-thread scroll guards or jank cases default to optimized Hermes bytecode. Override with dev for diagnostics.",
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
      Flag.withDescription("Earlier results.jsonl or a pooled run directory to compare against."),
      Flag.optional,
    ),
    host: hostFlag,
  },
  Effect.fn("mobileBehavior.main")(function* (flags) {
    if (flags.list) {
      for (const target of TARGETS) yield* Console.log(`${target.id}\t${target.device}`);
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
    if (Option.isSome(flags.deviceTarget) && flags.devices.length > 0)
      return yield* new DeviceError({ message: "Use either --device or --device-target." });
    const targets = TARGETS.filter(
      (target) => flags.devices.length === 0 || flags.devices.includes(target.id),
    );
    if (Option.isNone(flags.deviceTarget) && targets.length > 1 && Option.isSome(flags.label))
      return yield* new DeviceError({ message: "Select one --device to use --label." });
    const stamp = DateTime.formatIso(yield* DateTime.now).replaceAll(/[:.]/g, "-");
    const out = NodePath.resolve(
      Option.getOrElse(flags.out, () => `.generated/mobile-behavior/${stamp}`),
    );
    const build = Option.getOrElse(flags.build, (): Build =>
      requested.some((test) => test.build === "release") ? "release" : "dev",
    );
    const baselineRows = Option.match(flags.baseline, {
      onNone: () => undefined,
      onSome: (file) => {
        const rows = NodeFS.statSync(file).isDirectory()
          ? targets.flatMap(({ id }) => decodeRows(NodePath.join(file, id, "results.jsonl")))
          : decodeRows(file);
        return rows;
      },
    });
    if (baselineRows?.some((row) => (row.build ?? "dev") !== build))
      return yield* new DeviceError({
        message: `Baseline build differs from ${build}. Match the baseline with --build.`,
      });
    const baseline = baselineRows && resultsFor(baselineRows, CASES);
    if (Option.isNone(flags.deviceTarget) && baseline) {
      for (const { id } of targets) {
        const label = Option.getOrElse(flags.label, () => id);
        if (!baseline.some((row) => row.device === label))
          return yield* new DeviceError({
            message: `No baseline for ${label}. Select one --device and use --label to match an earlier run.`,
          });
      }
    }
    NodeFS.mkdirSync(out, { recursive: true });
    const logger = yield* Console.Console;
    const options = {
      build,
      requested,
      explicitCases: Option.isSome(wanted),
      longTurns: flags.longTurns,
      samples: flags.samples,
      ...(baseline ? { baseline } : {}),
    };
    if (Option.isSome(flags.deviceTarget)) {
      const results = yield* runCases({
        ...options,
        target: yield* readTarget(flags.deviceTarget.value),
        directory: out,
        host: Option.getOrElse(flags.host, () => defaultHost("ios")),
        label: Option.getOrUndefined(flags.label),
        onSample: (line) => logger.error(line),
      });
      yield* Console.log(out);
      if (blockingResults(results, CASES).length > 0) process.exitCode = 1;
      return;
    }

    yield* requirePool;
    yield* prepareDevClient("ios");

    const runTarget = Effect.fn("mobileBehavior.runTarget")(function* ({
      id,
      device,
    }: (typeof TARGETS)[number]) {
      const directory = NodePath.join(out, id);
      NodeFS.mkdirSync(directory, { recursive: true });
      const transcript = NodePath.join(directory, "run.log");
      NodeFS.writeFileSync(transcript, "");
      const write = (line: string) => NodeFS.appendFileSync(transcript, `${line}\n`);
      return yield* leaseDevice("ios", device).pipe(
        Effect.flatMap((target) =>
          runCases({
            ...options,
            target,
            directory,
            host: Option.getOrElse(flags.host, () => poolHost("ios")),
            label: Option.getOrElse(flags.label, () => id),
            onSample: (line) => {
              write(line);
              logger.error(`[${id}] ${line}`);
            },
          }),
        ),
        Effect.scoped,
        Effect.provideService(Console.Console, {
          ...logger,
          log: write,
          error: write,
        }),
        Effect.matchCause({
          onSuccess: (results) => ({ results, stopped: [] }),
          onFailure: (cause) => {
            write(Cause.pretty(cause));
            const error = Cause.squash(cause);
            return {
              results: [],
              stopped: [{ id, error: error instanceof Error ? error.message : String(error) }],
            };
          },
        }),
      );
    });
    const runs = yield* Effect.forEach(targets, runTarget, { concurrency: "unbounded" });
    const results = runs.flatMap((entry) => entry.results);
    const stopped = runs.flatMap((entry) => entry.stopped);
    const summary = summarize({
      cases: CASES,
      results,
      ...(baseline ? { baseline } : {}),
      header: [
        `# Mobile behavior · ${build} · ${stamp}`,
        "",
        "Cells show pass or FAIL, passed/samples, and the key metric's median. `bad` cases reproduce known bugs and are expected to fail until they are fixed.",
        ...stopped.map((entry) => `\n**${entry.id} did not finish:** ${entry.error}`),
      ].join("\n"),
    });
    const summaryFile = NodePath.join(out, "summary.md");
    NodeFS.writeFileSync(summaryFile, summary);
    const blocking = blockingResults(results, CASES);
    for (const result of blocking)
      yield* Console.error(
        `[${result.device}] ${result.id}: ${result.pass === null ? "incomplete" : "FAIL"}`,
      );
    for (const entry of stopped) yield* Console.error(`[${entry.id}] ${entry.error}`);
    yield* Console.log(
      JSON.stringify({
        summary: summaryFile,
        cases: results.length,
        blocking: blocking.length,
        stopped: stopped.length,
      }),
    );
    if (blocking.length || stopped.length) process.exitCode = 1;
  }, Effect.scoped),
).pipe(
  Command.withDescription(
    "Check mobile behavior on Simlock iOS simulators or one attached device with scripted, no-cost turns.",
  ),
);

Command.run(command, { version: "0.0.0" }).pipe(
  Effect.provide([NodeServices.layer, NodeCrypto.layer]),
  NodeRuntime.runMain,
);
