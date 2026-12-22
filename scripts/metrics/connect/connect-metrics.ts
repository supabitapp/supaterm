#!/usr/bin/env node
// Measures how long a client takes to show current data after a connect or reconnect, over
// simulated links. See docs/internals/16_performance-regressions.md.
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Argument, Command, Flag } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { prepareHome } from "../../scenarios/start-app.ts";
import { MetricsError, runAbRounds } from "../core/run.ts";

const ROUTES = ["tailnet", "roaming", "https", "relay", "ssh"] as const;
const EVENTS = ["cold", "warm", "drop", "wake", "path", "switch", "healthy", "host-back"] as const;

/** Round trip, bandwidth per direction and segment loss of each simulated link. */
const LINKS = {
  near: { rttMs: 20, mbps: 100, loss: 0 },
  far: { rttMs: 100, mbps: 20, loss: 0 },
  poor: { rttMs: 250, mbps: 1.5, loss: 0.01 },
} as const;
type LinkName = keyof typeof LINKS;
const LINK_NAMES = Object.keys(LINKS) as Array<LinkName>;

const Sample = Schema.Struct({
  link: Schema.optionalKey(Schema.String),
  route: Schema.String,
  event: Schema.String,
  currentMs: Schema.Number,
  shellMs: Schema.Number,
  threadMs: Schema.Number,
  requests: Schema.Array(Schema.String),
  connections: Schema.Number,
  bytesUp: Schema.Number,
  bytesDown: Schema.Number,
  replaced: Schema.optionalKey(Schema.Boolean),
  load1: Schema.optionalKey(Schema.Number),
});
type Sample = typeof Sample.Type;
const Output = Schema.Struct({ samples: Schema.Array(Sample) });
const decodeOutput = Schema.decodeUnknownEffect(Schema.fromJsonString(Output));
const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const decodeSettings = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

const REPLAY_AGENT = new URL("../../../apps/server/scripts/dev-replay-agent.ts", import.meta.url);

const runClient = Effect.fn("connectMetrics.runClient")(function* (
  checkout: string,
  args: ReadonlyArray<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const node = yield* HostProcess.ExecutablePath;
  // The harness always comes from this script, but its imports must resolve in the checkout it
  // measures, so an older checkout works as A.
  const directory = yield* fs.makeTempDirectoryScoped({
    directory: path.join(checkout, "scripts/metrics"),
    prefix: ".connect-",
  });
  for (const file of ["client.ts", "link.ts"]) {
    yield* fs.copyFile(path.join(import.meta.dirname, file), path.join(directory, file));
  }
  const child = yield* spawner.spawn(
    ChildProcess.make(node, [path.join(directory, "client.ts"), ...args], {
      cwd: checkout,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "inherit",
    }),
  );
  const [stdout, code] = yield* Effect.all(
    [Stream.mkString(Stream.decodeText(child.stdout)), child.exitCode],
    { concurrency: 2 },
  );
  if (code !== 0) return yield* new MetricsError({ message: `client exited with ${code}` });
  return stdout;
}, Effect.scoped);

/** Seeds one home both sides copy, so A and B start from the same database. */
const seed = Effect.fn("connectMetrics.seed")(function* (
  checkout: string,
  root: string,
  rows: number,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = path.join(root, "seed");
  const base = path.join(home, "base");
  yield* fs.makeDirectory(home, { recursive: true });
  yield* prepareHome(base);
  const file = path.join(base, "userdata/settings.json");
  const settings = yield* fs.readFileString(file).pipe(Effect.flatMap(decodeSettings));
  yield* fs.writeFileString(
    file,
    yield* encodeJson({
      ...settings,
      publicRelayEnabled: false,
      providerInstances: {
        ...(settings.providerInstances as object),
        devReplay: {
          displayName: "Replay (dev)",
          driver: "acpRegistry",
          config: {
            source: "local",
            commandPath: yield* HostProcess.ExecutablePath,
            commandArgs: [yield* path.fromFileUrl(REPLAY_AGENT)],
          },
        },
      },
    }),
  );
  yield* runClient(checkout, ["seed", yield* encodeJson({ home, rows })]);
  return home;
});

const measureFlags = {
  links: Flag.String("links").pipe(
    Flag.withDefault("far"),
    Flag.withDescription(`Comma-separated links: ${LINK_NAMES.join(", ")}.`),
  ),
  routes: Flag.String("routes").pipe(
    Flag.withDefault("tailnet,roaming,https,relay,ssh"),
    Flag.withDescription(`Comma-separated routes: ${ROUTES.join(", ")}.`),
  ),
  events: Flag.String("events").pipe(
    Flag.withDefault("cold,warm,drop,wake,switch"),
    Flag.withDescription(
      `Comma-separated: ${EVENTS.join(", ")}. healthy wakes a live socket and should keep every session; its time includes a 4 s wait. host-back waits out 20-60 s outages, so it is slow.`,
    ),
  ),
  samples: Flag.Int("samples").pipe(
    Flag.withDefault(3),
    Flag.withDescription("Samples of each case per run."),
  ),
  rows: Flag.Int("rows").pipe(
    Flag.withDefault(60),
    Flag.withDescription("Idle threads the seeded sidebar holds."),
  ),
  timeline: Flag.Boolean("timeline").pipe(
    Flag.withDefault(false),
    Flag.withDescription("Print when each request left and was answered."),
  ),
  home: Flag.String("home").pipe(
    Flag.withDefault(""),
    Flag.withDescription("Reuse this directory's seeded home, seeding it when missing."),
  ),
};
type MeasureInput = {
  readonly links: string;
  readonly routes: string;
  readonly events: string;
  readonly samples: number;
  readonly rows: number;
  readonly timeline: boolean;
  readonly home: string;
};

const pick = <A extends string>(text: string, allowed: ReadonlyArray<A>) => {
  const names = text.split(",").map((name) => name.trim());
  const unknown = names.filter((name) => !allowed.includes(name as A));
  return unknown.length > 0
    ? Effect.fail(
        new MetricsError({ message: `unknown: ${unknown.join(", ")}; use ${allowed.join(", ")}` }),
      )
    : Effect.succeed(names as Array<A>);
};

const seededHome = Effect.fn("connectMetrics.seededHome")(function* (
  checkout: string,
  input: MeasureInput,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root =
    input.home === ""
      ? yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-connect-metrics-" })
      : path.resolve(input.home);
  if (yield* fs.exists(path.join(root, "seed/thread-id"))) return path.join(root, "seed");
  yield* Console.error("seeding a home...");
  return yield* seed(checkout, root, input.rows);
});

const measureOnce = Effect.fn("connectMetrics.measureOnce")(function* (
  checkout: string,
  seeded: string,
  input: MeasureInput,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const links = yield* pick(input.links, LINK_NAMES);
  const routes = yield* pick(input.routes, ROUTES);
  const events = yield* pick(input.events, EVENTS);
  const samples: Array<Sample> = [];
  for (const link of links) {
    const run = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-connect-run-" });
    const home = path.join(run, "home");
    yield* fs.copy(seeded, home);
    yield* fs.remove(path.join(home, "base/userdata/server-runtime.json"), { force: true });
    yield* Console.error(`${path.basename(checkout)} over ${link}`);
    const stdout = yield* runClient(checkout, [
      "measure",
      yield* encodeJson({
        home,
        routes,
        events,
        rounds: input.samples,
        link: LINKS[link],
        timeline: input.timeline,
      }),
    ]);
    const output = yield* decodeOutput(stdout);
    samples.push(...output.samples.map((sample) => ({ ...sample, link })));
  }
  return samples;
}, Effect.scoped);

const sorted = (values: ReadonlyArray<number>) => values.toSorted((a, b) => a - b);
const median = (values: ReadonlyArray<number>) => {
  const order = sorted(values);
  const middle = order.length >> 1;
  return order.length % 2 === 1 ? order[middle]! : (order[middle - 1]! + order[middle]!) / 2;
};
const describe = (samples: ReadonlyArray<Sample>) => {
  const times = sorted(samples.map((sample) => sample.currentMs));
  const kept = samples.filter(({ replaced }) => replaced === false).length;
  return `${median(times).toFixed(0)} (${times[0]!.toFixed(0)}–${times.at(-1)!.toFixed(0)}, n=${times.length}${kept === 0 ? "" : `, ${kept} kept the session`})`;
};

const loadRange = (samples: ReadonlyArray<Sample>) => {
  const loads = sorted(samples.flatMap(({ load1 }) => (load1 === undefined ? [] : [load1])));
  return loads.length === 0
    ? "not recorded"
    : `${loads[0]!.toFixed(1)}–${loads.at(-1)!.toFixed(1)}`;
};

function report(before: ReadonlyArray<Sample>, after?: ReadonlyArray<Sample>) {
  const keyOf = (sample: Sample) => `${sample.link} | ${sample.route} | ${sample.event}`;
  const keys = [...new Set(before.map(keyOf))];
  const of = (samples: ReadonlyArray<Sample>, key: string) =>
    samples.filter((sample) => keyOf(sample) === key);
  const cost = (samples: ReadonlyArray<Sample>) =>
    `${median(samples.map((sample) => sample.requests.length))} / ${(median(samples.map((sample) => sample.bytesUp + sample.bytesDown)) / 1024).toFixed(1)}`;
  return after === undefined
    ? [
        "| Link | Route | Event | Current data, ms | Requests / KiB |",
        "| --- | --- | --- | ---: | ---: |",
        ...keys.map(
          (key) => `| ${key} | ${describe(of(before, key))} | ${cost(of(before, key))} |`,
        ),
      ].join("\n")
    : [
        "| Link | Route | Event | A, ms | B, ms | A/B | A requests / KiB | B requests / KiB |",
        "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |",
        ...keys.flatMap((key) => {
          const [a, b] = [of(before, key), of(after, key)];
          if (b.length === 0) return [];
          const ratio =
            median(a.map((sample) => sample.currentMs)) /
            median(b.map((sample) => sample.currentMs));
          return [
            `| ${key} | ${describe(a)} | ${describe(b)} | ${ratio.toFixed(2)}x | ${cost(a)} | ${cost(b)} |`,
          ];
        }),
        "",
        `1-minute load: A ${loadRange(before)}, B ${loadRange(after)}`,
      ].join("\n");
}

const save = Effect.fn("connectMetrics.save")(function* (
  file: string,
  samples: ReadonlyArray<Sample>,
) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.writeFileString(file, `${yield* encodeJson({ samples })}\n`);
});
const read = Effect.fn("connectMetrics.read")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  return (yield* fs.readFileString(file).pipe(Effect.flatMap(decodeOutput))).samples;
});

const runCommand = Command.make(
  "run",
  { ...measureFlags, out: Flag.String("out").pipe(Flag.withDefault("connect-metrics.json")) },
  Effect.fn("connectMetrics.run")(function* (input) {
    const path = yield* Path.Path;
    const checkout = path.resolve(import.meta.dirname, "../../..");
    const samples = yield* measureOnce(checkout, yield* seededHome(checkout, input), input);
    yield* save(input.out, samples);
    yield* Console.log(report(samples));
  }, Effect.scoped),
).pipe(Command.withDescription("Measure this checkout."));

const abCommand = Command.make(
  "ab",
  {
    ...measureFlags,
    checkoutA: Argument.String("checkout-a").pipe(Argument.withDescription("Baseline checkout.")),
    checkoutB: Argument.String("checkout-b").pipe(Argument.withDescription("Candidate checkout.")),
    rounds: Flag.Int("rounds").pipe(
      Flag.withDefault(3),
      Flag.withDescription("Rounds; each runs A and B once, alternating which goes first."),
    ),
    outDir: Flag.String("out-dir").pipe(Flag.withDefault("connect-metrics-ab")),
  },
  Effect.fn("connectMetrics.ab")(function* (input) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const checkouts = [path.resolve(input.checkoutA), path.resolve(input.checkoutB)] as const;
    const outDir = path.resolve(input.outDir);
    yield* fs.makeDirectory(outDir, { recursive: true });
    const home = yield* seededHome(checkouts[0], input);
    const [a, b] = yield* runAbRounds({
      rounds: input.rounds,
      outDir,
      runSide: (side) => measureOnce(checkouts[side], home, input),
      save: (side, runs: ReadonlyArray<ReadonlyArray<Sample>>) =>
        save(path.join(outDir, side === 0 ? "a.json" : "b.json"), runs.flat()).pipe(
          Effect.as(runs.flat()),
        ),
    });
    yield* Console.log(report(a, b));
  }, Effect.scoped),
).pipe(Command.withDescription("Alternate two checkouts and compare them."));

const compareCommand = Command.make(
  "compare",
  { before: Argument.String("before"), after: Argument.String("after") },
  Effect.fn("connectMetrics.compare")(function* (input) {
    yield* Console.log(report(yield* read(input.before), yield* read(input.after)));
  }),
).pipe(Command.withDescription("Print the table for two result files."));

const connectMetricsCommand = Command.make("connect-metrics").pipe(
  Command.withDescription(
    "Time from a connect, a dropped socket, a wake or a network change until the sidebar and the open thread show a change made while the client was cut off.",
  ),
  Command.withSubcommands([runCommand, abCommand, compareCommand]),
);

if (import.meta.main) {
  Command.run(connectMetricsCommand, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
