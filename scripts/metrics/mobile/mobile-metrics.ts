#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-json-in-effect -- writes device measurements and reads inspector responses.

import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { fromJsonStringPretty } from "@supaterm/shared/schemaJson";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { leaseDevice, poolHost, requirePool } from "../../mobile-behavior/pool.ts";
import {
  abiFlag,
  prepareDevClient,
  defaultHost,
  deviceTargetFlag,
  hostFlag,
  readTarget,
  type DeviceTarget,
} from "../../mobile-behavior/target.ts";
import { startSession, type Build } from "../../mobile-behavior/session.ts";
import {
  CASE_NAMES,
  CASES,
  SCROLL_HOME_THREAD_COUNT,
  type CaseContext,
  type CaseName,
  type Fixtures,
} from "./cases.ts";
import {
  flatten,
  MobileMetrics,
  summaryTable,
  workloadDifferences,
  type Memory,
  type Run,
  type SoakSample,
  type Step,
} from "./report.ts";
import { run } from "../../scenarios/shell.ts";
import { DIFF_FILES, pullRequestDetail, sourceFile } from "../core/fixture.ts";
import { serveFakeGitHub, type FakeGitHub } from "../core/forge.ts";
import { compareSeries, Floors, noiseOfSeries } from "../core/report.ts";
import { machineLoad, MetricsError, output, runAbRounds } from "../core/run.ts";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../../..");
const DEFAULT_DEVICE = "iPhone 18 Pro";
const PositiveInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));
const decodeMetrics = Schema.decodeUnknownEffect(Schema.fromJsonString(MobileMetrics));
const encodeMetrics = Schema.encodeEffect(fromJsonStringPretty(MobileMetrics));
const decodeFloors = Schema.decodeUnknownEffect(Schema.fromJsonString(Floors));
const encodeFloors = Schema.encodeEffect(fromJsonStringPretty(Floors));

const log = (message: string) => Console.error(`[mobile-metrics] ${message}`);

const prepareBenchProject = (forge: FakeGitHub) =>
  Effect.fn("mobileMetrics.prepareProject")(function* (workspace: string) {
    const fs = yield* FileSystem.FileSystem;
    const git = (args: ReadonlyArray<string>) => run("git", args, { cwd: workspace });
    const author = ["-c", "user.email=bench@example.invalid", "-c", "user.name=bench"];
    yield* git(["branch", "-M", "main"]);
    yield* fs.makeDirectory(NodePath.join(workspace, "src"), { recursive: true });
    for (let index = 0; index < DIFF_FILES; index++)
      yield* fs.writeFileString(
        NodePath.join(workspace, `src/module${index}.ts`),
        sourceFile(index, "before"),
      );
    yield* git(["add", "."]);
    yield* git([...author, "commit", "-qm", "modules"]);
    for (let index = 0; index < DIFF_FILES; index++)
      yield* fs.writeFileString(
        NodePath.join(workspace, `src/module${index}.ts`),
        sourceFile(index, "after"),
      );
    yield* forge.setupProject(workspace);
  });

const processMemory = Effect.fn("mobileMetrics.processMemory")(function* (
  device: CaseContext["device"],
  raw: string,
) {
  const out = yield* device.run(["perf", "memory", "sample", "--json"]).pipe(Effect.option);
  if (Option.isNone(out)) return null;
  yield* Effect.promise(() => NodeFSP.writeFile(raw, out.value));
  const memory = (
    JSON.parse(out.value) as { data?: { metrics?: { memory?: Record<string, unknown> } } }
  ).data?.metrics?.memory;
  if (!memory || memory.available === false) return null;
  const field = [
    "physFootprintKb",
    "footprintKb",
    "totalPssKb",
    "residentMemoryKb",
    "totalRssKb",
    "rssKb",
  ].find((key) => typeof memory[key] === "number");
  return field ? Math.round(((memory[field] as number) / 1024) * 10) / 10 : null;
});

const memorySample = Effect.fn("mobileMetrics.memory")(function* (
  device: CaseContext["device"],
  label: string,
  out: string,
) {
  const heap = yield* device.evaluate("__supatermBehavior.heap()").pipe(
    Effect.map((value) => {
      if (typeof value === "number") return value;
      const parsed = JSON.parse(String(value)) as { bytes: number | null };
      return parsed.bytes;
    }),
    Effect.orElseSucceed(() => null),
  );
  const sample: Memory = {
    label,
    heapMB: typeof heap === "number" ? Math.round((heap / 1_048_576) * 10) / 10 : null,
    processMB: yield* processMemory(device, NodePath.join(out, `memory-${label}.json`)),
  };
  return sample;
});

type Platform = "ios" | "android";

interface MeasureOptions {
  readonly platform: Platform;
  readonly abi: "x86_64" | "arm64-v8a";
  readonly checkout: string;
  readonly out: string;
  readonly target: DeviceTarget;
  readonly cases: ReadonlyArray<CaseName>;
  readonly rounds: number;
  readonly longTurns: number;
  readonly renders: boolean;
  readonly host: string;
  readonly soak: number;
  readonly build: Build;
}

const SOAK_CASES = ["switch-short", "switch-long"] as const satisfies ReadonlyArray<CaseName>;

const measureOnce = Effect.fn("mobileMetrics.measureOnce")(function* (options: MeasureOptions) {
  yield* Effect.promise(() => NodeFSP.mkdir(options.out, { recursive: true }));
  const forge = yield* serveFakeGitHub({ detail: pullRequestDetail() });
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const session = yield* startSession({
    out: options.out,
    host: options.host,
    target: options.target,
    platform: options.platform,
    abi: options.abi,
    longTurns: options.longTurns,
    homeThreads: options.cases.some((name) => name === "scroll-home" || name === "fling-home")
      ? SCROLL_HOME_THREAD_COUNT
      : 0,
    checkout: options.checkout,
    metroEnv: options.renders ? { EXPO_PUBLIC_SUPATERM_RENDER_COUNTER: "1" } : {},
    build: options.build,
    environment: {
      serverEnv: forge.env,
      prepareWorkspace: (workspace) =>
        prepareBenchProject(forge)(workspace).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        ),
    },
  });
  const { env, device } = session;
  const short = yield* env.launch("Bench short", "Hi. [[eval:reply]]");
  yield* env.settled(short);
  const sideChat = yield* env.forkSideChat(short, "Bench side chat");
  yield* env.send(sideChat, "Hi from the side. [[eval:reply]]");
  yield* env.settled(sideChat);
  const fixtures: Fixtures = {
    sideChat: { id: sideChat, title: "Bench side chat" },
    short: { id: short, title: "Bench short" },
    long: { id: session.longThread, title: session.longTitle },
  };
  const supported = yield* device
    .evaluate("typeof __supatermBehavior.perfStart")
    .pipe(Effect.orElseSucceed(() => "undefined"));
  if (supported !== "function") {
    const reason = "this checkout's behavior probe has no perf window";
    return {
      steps: [],
      memory: [],
      skipped: options.cases.map((name) => ({ case: name, reason })),
    } satisfies Run;
  }
  yield* Effect.sleep("3 seconds");
  const memory: Memory[] = [yield* memorySample(device, "launch", options.out)];
  const steps: Step[] = [];
  const skipped: Array<{ case: string; reason: string }> = [];
  const visited = new Set<string>();
  for (let round = 1; round <= options.rounds; round++) {
    for (const name of options.cases) {
      const ctx: CaseContext = {
        session,
        device,
        fixtures,
        round,
        visited,
        platform: options.platform,
      };
      const result = yield* CASES[name](ctx).pipe(
        Effect.map((measured) => ({ measured })),
        Effect.catch((error) => Effect.succeed({ error: error.message })),
      );
      if ("error" in result) {
        yield* log(`${name} round ${round}: ${result.error}`);
        const labels = yield* device.nodes.pipe(
          Effect.map((nodes) =>
            nodes.flatMap((node) =>
              node.label ? [`${node.kind ?? node.type}: ${node.label}`] : [],
            ),
          ),
          Effect.orElseSucceed(() => []),
        );
        yield* Effect.promise(() =>
          NodeFSP.writeFile(
            NodePath.join(options.out, `${name}-r${round}-screen.txt`),
            labels.join("\n"),
          ),
        );
        skipped.push({ case: name, reason: result.error.slice(0, 300) });
        yield* session.reset.pipe(Effect.ignore);
      } else {
        steps.push(...result.measured);
        for (const step of result.measured)
          yield* log(
            `${name} ${step.step} r${round}: content ${step.contentMs ?? "–"} settled ${step.settledMs ?? "–"} commits ${step.commits}`,
          );
      }
    }
  }
  memory.push(yield* memorySample(device, "after-cases", options.out));
  const soak: SoakSample[] = [];
  const sample = Effect.fn("mobileMetrics.soakSample")(function* (iteration: number, name: string) {
    const at = yield* memorySample(device, `soak-${iteration}-${name}`, options.out);
    soak.push({ iteration, case: name, heapMB: at.heapMB, processMB: at.processMB });
    const retention = yield* device
      .evaluate("__supatermBehavior.retention()")
      .pipe(Effect.orElseSucceed(() => null));
    if (typeof retention === "string")
      yield* Effect.promise(() =>
        NodeFSP.appendFile(
          NodePath.join(options.out, "soak-retention.ndjson"),
          `${JSON.stringify({ iteration, case: name, heapMB: at.heapMB, ...JSON.parse(retention) })}\n`,
        ),
      );
    yield* log(`soak ${iteration} ${name}: heap ${at.heapMB} MB, process ${at.processMB} MB`);
  });
  if (options.soak > 0) yield* sample(0, "start");
  for (let iteration = 1; iteration <= options.soak; iteration++) {
    for (const name of SOAK_CASES) {
      const ctx: CaseContext = {
        session,
        device,
        fixtures,
        round: options.rounds + iteration,
        platform: options.platform,
        visited,
      };
      const ran = yield* CASES[name](ctx).pipe(
        Effect.as(true),
        Effect.catch((error) =>
          log(`soak ${iteration} ${name}: ${error.message}`).pipe(Effect.as(false)),
        ),
      );
      if (!ran) {
        skipped.push({ case: name, reason: `Soak iteration ${iteration} failed.` });
        break;
      }
      yield* sample(iteration, name);
    }
    if (skipped.length) break;
  }
  return {
    steps,
    memory,
    ...(soak.length ? { soak } : {}),
    ...(skipped.length ? { skipped } : {}),
  } satisfies Run;
}, Effect.scoped);

const metaFor = Effect.fn("mobileMetrics.metaFor")(function* (
  checkout: string,
  workload: {
    readonly cases: ReadonlyArray<CaseName>;
    readonly rounds: number;
    readonly longTurns: number;
    readonly renders: boolean;
    readonly soak: number;
    readonly abi: string;
    readonly device: string;
    readonly platform: Platform;
    readonly build: Build;
  },
) {
  return {
    commit: Option.getOrNull(yield* output("git", ["rev-parse", "--short=12", "HEAD"], checkout)),
    device: workload.device,
    platform: workload.platform === "android" ? "android-emulator" : "ios-simulator",
    build: workload.build === "release" ? "release" : "development",
    cases: workload.cases.join(","),
    rounds: workload.rounds,
    longTurns: workload.longTurns,
    renders: workload.renders,
    soak: workload.soak,
    abi: workload.platform === "android" ? workload.abi : null,
    loadBefore: yield* machineLoad,
    measuredAt: DateTime.formatIso(yield* DateTime.now),
  };
});

const writeMetrics = Effect.fn("mobileMetrics.write")(function* (
  file: string,
  metrics: MobileMetrics,
) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.writeFileString(`${file}.tmp`, `${yield* encodeMetrics(metrics)}\n`);
  yield* fs.rename(`${file}.tmp`, file);
});

const readMetrics = Effect.fn("mobileMetrics.read")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.readFileString(file).pipe(Effect.flatMap(decodeMetrics));
});

const readFloors = Effect.fn("mobileMetrics.readFloors")(function* (file: Option.Option<string>) {
  const fs = yield* FileSystem.FileSystem;
  if (Option.isNone(file)) return undefined;
  return yield* fs.readFileString(file.value).pipe(Effect.flatMap(decodeFloors));
});

const report = Effect.fn("mobileMetrics.report")(function* (
  before: MobileMetrics,
  after: MobileMetrics,
  threshold: number,
  floors: Floors | undefined,
) {
  if (floors && floors.platform !== before.meta.platform)
    return yield* new MetricsError({ message: "The noise floors use a different platform." });
  if ([...before.runs, ...after.runs].some((run) => run.skipped?.length))
    return yield* new MetricsError({
      message: "A run has unmeasured cases. Inspect it with summary before comparing.",
    });
  const workload = workloadDifferences(before, after);
  if (workload.differ.length > 0 || workload.unrecorded.length > 0)
    return yield* new MetricsError({
      message: `the files ran different workloads (${[...workload.differ, ...workload.unrecorded].join("; ")}); rerun one side with the other's settings`,
    });
  const { table, regressed, improved, noisy, compared } = compareSeries(
    flatten(before),
    flatten(after),
    [
      "### Mobile metrics (lower is better)",
      "",
      `before \`${before.meta.commit}\` (${before.runs.length} runs), after \`${after.meta.commit}\` (${after.runs.length} runs), ${before.meta.device}, ${before.meta.build} build${floors ? `, floors calibrated on ${floors.platform}` : ""}`,
    ],
    threshold,
    floors,
  );
  yield* Console.log(table);
  if (compared === 0) return yield* new MetricsError({ message: "the two files share no metric" });
  if (noisy.length)
    yield* Console.error(
      `Moved, but not gated (too noisy, or one run a side): ${noisy.join(", ")}`,
    );
  if (improved.length) yield* Console.error(`Better: ${improved.join(", ")}`);
  if (regressed.length === 0) return;
  yield* Console.error(`Worse: ${regressed.join(", ")}`);
  yield* Effect.sync(() => {
    process.exitCode = 1;
  });
});

const casesOf = Effect.fn("mobileMetrics.casesOf")(function* (list: string) {
  const named = list
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  // startup relaunches the app, which would turn the other cases' revisits into first visits.
  if (named.length === 0) return CASE_NAMES.filter((name) => name !== "startup");
  if (named.includes("switches"))
    named.splice(named.indexOf("switches"), 1, "switch-short", "switch-long", "switch-working");
  const unknown = named.filter((entry) => !(CASE_NAMES as ReadonlyArray<string>).includes(entry));
  if (unknown.length)
    return yield* new MetricsError({
      message: `unknown cases: ${unknown.join(", ")}; choose from switches, ${CASE_NAMES.join(", ")}`,
    });
  if (named.includes("startup") && named.length > 1)
    return yield* new MetricsError({
      message: "startup relaunches the app, so run it on its own.",
    });
  return CASE_NAMES.filter((name) => named.includes(name));
});

const measureFlags = {
  platform: Flag.Literals("platform", ["ios", "android"]).pipe(
    Flag.withDescription(
      "Device platform. Android requires an attached emulator and a development bundle.",
    ),
    Flag.withDefault<Platform>("ios"),
  ),
  deviceTarget: deviceTargetFlag.pipe(Flag.optional),
  abi: abiFlag,
  device: Flag.String("device").pipe(
    Flag.withDescription(
      `Simlock iOS model to lease (default ${DEFAULT_DEVICE}) or model label for an attached device.`,
    ),
    Flag.optional,
  ),
  rounds: Flag.Int("rounds").pipe(
    Flag.withSchema(PositiveInt),
    Flag.withDescription(
      "Rounds over every case per app launch; a switch's first round is its first visit.",
    ),
    Flag.withDefault(3),
  ),
  longTurns: Flag.Int("long-turns").pipe(
    Flag.withSchema(PositiveInt),
    Flag.withDescription("Turns in the long settled thread."),
    Flag.withDefault(40),
  ),
  cases: Flag.String("cases").pipe(
    Flag.withDescription(
      `Cases, comma separated: switches, ${CASE_NAMES.join(", ")}. Default: all but startup.`,
    ),
    Flag.withDefault(""),
  ),
  renders: Flag.Boolean("renders").pipe(
    Flag.withDescription(
      "Count component renders and their causes per step with the render counter. It slows commits; compare like with like.",
    ),
    Flag.withDefault(false),
  ),
  build: Flag.Literals("build", ["dev", "release"]).pipe(
    Flag.withDescription(
      "dev runs the development bundle; release runs the production bundle as Hermes bytecode on the same dev client (compiling takes a few minutes per launch). Soak in release: dev-build heap grows with dev machinery.",
    ),
    Flag.withDefault("dev"),
  ),
  soak: Flag.Int("soak").pipe(
    Flag.withSchema(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
    Flag.withDescription(
      "After the rounds, repeat the switch cases this many times, sampling the Hermes heap and process memory after each, with growth per iteration.",
    ),
    Flag.withDefault(0),
  ),
  host: hostFlag,
};

const acquireBenchmarkDevice = Effect.fn("mobileMetrics.acquireBenchmarkDevice")(function* (
  input: Command.Command.Config.Infer<typeof measureFlags>,
  checkouts: readonly string[],
) {
  const cases = yield* casesOf(input.cases || (input.platform === "android" ? "fling-home" : ""));
  if (input.renders && input.build === "release")
    return yield* new MetricsError({ message: "--renders needs --build dev" });
  if (input.platform === "android" && (Option.isNone(input.deviceTarget) || input.build !== "dev"))
    return yield* new MetricsError({ message: "Android needs --device-target and --build dev." });
  if (Option.isSome(input.deviceTarget))
    return {
      ...input,
      cases,
      device: Option.getOrElse(input.device, () => "attached"),
      target: yield* readTarget(input.deviceTarget.value),
      host: Option.getOrElse(input.host, () => defaultHost(input.platform)),
    };
  yield* requirePool;
  for (const checkout of new Set(checkouts)) yield* prepareDevClient("ios", checkout);
  const device = Option.getOrElse(input.device, () => DEFAULT_DEVICE);
  return {
    ...input,
    cases,
    device,
    target: yield* leaseDevice(input.platform, device),
    host: Option.getOrElse(input.host, () => poolHost(input.platform)),
  };
});

const thresholdFlag = Flag.Int("threshold").pipe(
  Flag.withDescription("Percent a metric must move, past its floor, to count."),
  Flag.withDefault(10),
);
const floorsFlag = Flag.String("floors").pipe(
  Flag.withDescription("Floors file from `noise --out`."),
  Flag.optional,
);

const runCommand = Command.make(
  "run",
  {
    ...measureFlags,
    out: Flag.String("out").pipe(
      Flag.withDescription("JSON file to write."),
      Flag.withDefault(".generated/mobile-metrics.json"),
    ),
    checkout: Flag.String("checkout").pipe(
      Flag.withDescription("Checkout whose app Metro serves, with dependencies installed."),
      Flag.withDefault(REPO_ROOT),
    ),
  },
  Effect.fn("mobileMetrics.run")(function* (input) {
    const checkout = NodePath.resolve(input.checkout);
    const out = NodePath.resolve(input.out);
    const options = yield* acquireBenchmarkDevice(input, [checkout]);
    const meta = yield* metaFor(checkout, options);
    const artifacts = `${out.replace(/\.json$/, "")}-artifacts`;
    const measured = yield* measureOnce({
      ...options,
      checkout,
      out: NodePath.join(artifacts, "run-1"),
    });
    const metrics: MobileMetrics = {
      meta: { ...meta, loadAfter: yield* machineLoad },
      runs: [measured],
    };
    yield* writeMetrics(out, metrics);
    yield* Console.log(summaryTable(metrics));
    if (measured.skipped?.length) process.exitCode = 1;
  }, Effect.scoped),
).pipe(
  Command.withDescription(
    "Lease an iOS simulator from Simlock or use an attached device, install the checkout’s dev client and measure each interaction.",
  ),
);

const abCommand = Command.make(
  "ab",
  {
    ...measureFlags,
    checkoutA: Argument.String("checkout-a").pipe(Argument.withDescription("Baseline checkout.")),
    checkoutB: Argument.String("checkout-b").pipe(Argument.withDescription("Candidate checkout.")),
    abRounds: Flag.Int("ab-rounds").pipe(
      Flag.withSchema(PositiveInt),
      Flag.withDescription(
        "App launches a side; each round runs A and B once, alternating which goes first.",
      ),
      Flag.withDefault(2),
    ),
    outDir: Flag.String("out-dir").pipe(Flag.withDefault(".generated/mobile-metrics-ab")),
    threshold: thresholdFlag,
    floors: floorsFlag,
  },
  Effect.fn("mobileMetrics.ab")(function* (input) {
    const outDir = NodePath.resolve(input.outDir);
    const floors = yield* readFloors(input.floors);
    const checkouts = [
      NodePath.resolve(input.checkoutA),
      NodePath.resolve(input.checkoutB),
    ] as const;
    const options = yield* acquireBenchmarkDevice(input, checkouts);
    const metas = [
      yield* metaFor(checkouts[0], options),
      yield* metaFor(checkouts[1], options),
    ] as const;
    yield* (yield* FileSystem.FileSystem).makeDirectory(outDir, { recursive: true });
    let launches = 0;
    const saved = yield* runAbRounds({
      rounds: input.abRounds,
      outDir,
      runSide: Effect.fn("mobileMetrics.abSide")(function* (side: 0 | 1) {
        return yield* measureOnce({
          ...options,
          checkout: checkouts[side],
          out: NodePath.join(outDir, `${side === 0 ? "a" : "b"}-${++launches}`),
        });
      }),
      save: Effect.fn("mobileMetrics.abSave")(function* (side: 0 | 1, runs: ReadonlyArray<Run>) {
        const file: MobileMetrics = {
          meta: { ...metas[side], loadAfter: yield* machineLoad },
          runs: [...runs],
        };
        yield* writeMetrics(NodePath.join(outDir, side === 0 ? "a.json" : "b.json"), file);
        return file;
      }),
    });
    yield* report(saved[0], saved[1], input.threshold, floors);
  }, Effect.scoped),
).pipe(
  Command.withDescription(
    "Run two checkouts alternately (A B, then B A) on one device and compare them. The harness, server and seed come from this script; each side's Metro serves its own app.",
  ),
);

const compareCommand = Command.make(
  "compare",
  {
    before: Argument.String("before").pipe(Argument.withDescription("Baseline JSON.")),
    after: Argument.String("after").pipe(Argument.withDescription("Candidate JSON.")),
    threshold: thresholdFlag,
    floors: floorsFlag,
  },
  Effect.fn("mobileMetrics.compare")(function* (input) {
    yield* report(
      yield* readMetrics(input.before),
      yield* readMetrics(input.after),
      input.threshold,
      yield* readFloors(input.floors),
    );
  }),
).pipe(
  Command.withDescription(
    "Markdown table of two result files, gated like client-metrics: each app launch's median is one sample, and a metric counts only with 2+ launches a side when its bootstrap interval clears the threshold and floor. Exits 1 on a regression.",
  ),
);

const noiseCommand = Command.make(
  "noise",
  {
    dirs: Argument.String("dir").pipe(
      Argument.withDescription("An `ab` out dir of one checkout against itself."),
      Argument.atLeast(1),
    ),
    out: Flag.String("out").pipe(Flag.withDescription("Floors file to write."), Flag.optional),
  },
  Effect.fn("mobileMetrics.noise")(function* (input) {
    const fs = yield* FileSystem.FileSystem;
    const samples = yield* Effect.forEach(input.dirs, (dir) =>
      Effect.gen(function* () {
        const a = yield* readMetrics(NodePath.join(dir, "a.json"));
        const b = yield* readMetrics(NodePath.join(dir, "b.json"));
        if (a.meta.platform !== b.meta.platform)
          return yield* new MetricsError({
            message: `${dir}: both calibration files must record the same platform`,
          });
        const settings = workloadDifferences(a, b);
        if (
          !a.meta.commit ||
          !a.runs.length ||
          !b.runs.length ||
          [...a.runs, ...b.runs].some((run) => run.skipped?.length)
        )
          return yield* new MetricsError({
            message: `${dir}: calibration needs completed runs from a known commit`,
          });
        if (a.meta.commit !== b.meta.commit || settings.differ.length || settings.unrecorded.length)
          return yield* new MetricsError({
            message: `${dir}: floors need one commit against itself with one set of settings`,
          });
        return { platform: a.meta.platform, pair: [flatten(a), flatten(b)] as const };
      }),
    );
    const platform = samples[0]?.platform;
    if (platform !== "ios-simulator" && platform !== "android-emulator")
      return yield* new MetricsError({ message: "Floors need a supported mobile platform." });
    if (samples.some((sample) => sample.platform !== platform))
      return yield* new MetricsError({
        message: "Floors need calibration runs from one platform.",
      });
    const { floors, table } = noiseOfSeries(
      samples.map((sample) => sample.pair),
      platform,
    );
    yield* Console.log(table);
    if (Option.isSome(input.out))
      yield* fs.writeFileString(input.out.value, `${yield* encodeFloors(floors)}\n`);
  }),
).pipe(Command.withDescription("Each metric's A/A spread and a floor for `compare --floors`."));

const summaryCommand = Command.make(
  "summary",
  { file: Argument.String("file").pipe(Argument.withDescription("A result JSON.")) },
  Effect.fn("mobileMetrics.summary")(function* (input) {
    yield* Console.log(summaryTable(yield* readMetrics(input.file)));
  }),
).pipe(Command.withDescription("Print a result file's tables."));

const command = Command.make("mobile-metrics").pipe(
  Command.withDescription(
    `Measure a Simlock iOS simulator or an attached device with scripted turns and the mobile behavior probe.
Cases: ${CASE_NAMES.join(", ")}.
Use run for a single checkout or ab for alternating launches. Both checkouts need the probe.
The release bundle uses optimized iOS Hermes bytecode in the dev client. Use dev for render counts.`,
  ),
  Command.withSubcommands([runCommand, abCommand, compareCommand, noiseCommand, summaryCommand]),
);

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide([NodeServices.layer, NodeCrypto.layer]),
    Effect.catchTags({
      MetricsError: (error) =>
        Console.error(`mobile-metrics: ${error.message}`).pipe(
          Effect.andThen(
            Effect.sync(() => {
              process.exitCode = 1;
            }),
          ),
        ),
    }),
    NodeRuntime.runMain,
  );
}
