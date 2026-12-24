#!/usr/bin/env node

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Command from "effect/cli/Command";
import * as Yaml from "effect/encoding/Yaml";

const WORKFLOWS = ".github/workflows";

// The standard runners GitHub gives public repositories for free. Any other GitHub label is billed:
// https://docs.github.com/en/actions/reference/runners/github-hosted-runners
const FREE_GITHUB_RUNNERS = new Set([
  "ubuntu-slim",
  "ubuntu-latest",
  "ubuntu-26.04",
  "ubuntu-24.04",
  "ubuntu-22.04",
  "ubuntu-26.04-arm",
  "ubuntu-24.04-arm",
  "ubuntu-22.04-arm",
  "windows-latest",
  "windows-2025",
  "windows-2025-vs2026",
  "windows-2022",
  "windows-11-arm",
  "windows-11-vs2026-arm",
  "macos-latest",
  "macos-26",
  "macos-26-intel",
  "macos-15",
  "macos-15-intel",
  "xcode-27",
]);

const isFree = (label: string) => label.startsWith("depot-") || FREE_GITHUB_RUNNERS.has(label);

const Input = Schema.Struct({
  type: Schema.optional(Schema.String),
  default: Schema.optional(Schema.Unknown),
  options: Schema.optional(Schema.Array(Schema.Unknown)),
});
const Trigger = Schema.NullOr(
  Schema.Struct({ inputs: Schema.optional(Schema.Record(Schema.String, Schema.NullOr(Input))) }),
);
const Job = Schema.Struct({
  "runs-on": Schema.optional(Schema.Unknown),
  uses: Schema.optional(Schema.String),
  with: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  strategy: Schema.optional(Schema.Struct({ matrix: Schema.optional(Schema.Unknown) })),
});
const Workflow = Schema.Struct({
  on: Schema.Unknown,
  jobs: Schema.Record(Schema.String, Job),
});
const Triggers = Schema.Struct({
  workflow_call: Schema.optional(Trigger),
  workflow_dispatch: Schema.optional(Trigger),
});
const Matrix = Schema.Record(Schema.String, Schema.Array(Schema.Unknown));
const MatrixEntry = Schema.Record(Schema.String, Schema.Unknown);

const decodeWorkflow = Schema.decodeUnknownEffect(Workflow);
const isTriggers = Schema.is(Triggers);
const isMatrix = Schema.is(Matrix);
const isMatrixEntry = Schema.is(MatrixEntry);

type Job = typeof Job.Type;
type Workflows = ReadonlyMap<string, typeof Workflow.Type>;

class PaidRunnerError extends Schema.TaggedError<PaidRunnerError>()("PaidRunnerError", {
  problems: Schema.Array(Schema.String),
}) {
  override get message(): string {
    return [
      "Every CI job must run on Depot or a free standard GitHub runner:",
      ...this.problems.map((problem) => `  ${problem}`),
    ].join("\n");
  }
}

/** Every label a `runs-on` value can take. `undefined` marks one that cannot be known statically. */
const possibleLabels = (
  workflows: Workflows,
  file: string,
  job: Job,
  value: unknown,
): ReadonlyArray<string | undefined> => {
  if (Array.isArray(value)) {
    return value.length === 0
      ? [undefined]
      : value.flatMap((label) => possibleLabels(workflows, file, job, label));
  }
  if (typeof value !== "string") return [undefined];
  if (!value.includes("${{")) return [value];

  const expression = /^\$\{\{((?:(?!\}\}).)*)\}\}$/s.exec(value.trim())?.[1]?.trim() ?? "";

  const choice = /^(?:(?!\|\|).)+&&\s*'([^']+)'\s*\|\|\s*'([^']+)'$/s.exec(expression);
  if (choice) return [choice[1], choice[2]];

  const [, context, key] = /^(matrix|inputs)\.([\w-]+)$/.exec(expression) ?? [];
  if (context === undefined || key === undefined) return [undefined];
  return context === "matrix"
    ? matrixLabels(workflows, file, job, key)
    : inputLabels(workflows, file, key);
};

const matrixLabels = (workflows: Workflows, file: string, job: Job, key: string) => {
  const matrix = job.strategy?.matrix;
  if (!isMatrix(matrix)) return [undefined];
  const include = matrix.include ?? [];
  if (!include.every(isMatrixEntry)) return [undefined];
  const values = [
    ...(matrix[key] ?? []),
    ...include.filter((entry) => key in entry).map((entry) => entry[key]),
  ];
  return values.length === 0
    ? [undefined]
    : values.flatMap((value) => possibleLabels(workflows, file, job, value));
};

const inputLabels = (
  workflows: Workflows,
  file: string,
  key: string,
): ReadonlyArray<string | undefined> => {
  const triggers = workflows.get(file)?.on;
  if (!isTriggers(triggers)) return [undefined];
  const called = triggers.workflow_call?.inputs?.[key];
  const dispatched = triggers.workflow_dispatch?.inputs?.[key];
  if (!called && !dispatched) return [undefined];

  const labels: Array<string | undefined> = [];
  for (const input of [called, dispatched]) {
    // An empty default selects no runner.
    if (typeof input?.default === "string" && input.default !== "") labels.push(input.default);
  }
  if (dispatched) {
    labels.push(
      ...(dispatched.type === "choice" && dispatched.options
        ? dispatched.options.map((option) => (typeof option === "string" ? option : undefined))
        : [undefined]),
    );
  }
  if (called) {
    for (const [caller, workflow] of workflows) {
      for (const job of Object.values(workflow.jobs)) {
        if (job.uses !== `./${WORKFLOWS}/${file}` || job.with?.[key] === undefined) continue;
        labels.push(...possibleLabels(workflows, caller, job, job.with[key]));
      }
    }
  }
  return labels;
};

const jobProblems = (workflows: Workflows, file: string, job: Job): ReadonlyArray<string> => {
  if (job.uses !== undefined) {
    return job.uses.startsWith(`./${WORKFLOWS}/`)
      ? []
      : [`calls ${job.uses}, whose runners this check cannot see`];
  }
  const labels = new Set(possibleLabels(workflows, file, job, job["runs-on"]));
  return [...labels].flatMap((label) => {
    if (label === undefined) {
      return [
        `has a runs-on this check cannot resolve: ${JSON.stringify(job["runs-on"])}. Use a literal label, \${{ <condition> && 'a' || 'b' }}, a static matrix, or an input with known values`,
      ];
    }
    return isFree(label) ? [] : [`runs on "${label}", which is not a known free runner`];
  });
};

const checkCiRunners = Effect.fn("checkCiRunners")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = path.join(yield* path.fromFileUrl(new URL("..", import.meta.url)), WORKFLOWS);
  const files = (yield* fs.readDirectory(directory)).filter((file) => /\.ya?ml$/.test(file)).sort();
  const workflows = new Map(
    yield* Effect.forEach(files, (file) =>
      fs.readFileString(path.join(directory, file)).pipe(
        Effect.flatMap((text) => Effect.fromResult(Yaml.parse(text))),
        Effect.flatMap(decodeWorkflow),
        Effect.map((workflow) => [file, workflow] as const),
        Effect.mapError(
          (cause) => new PaidRunnerError({ problems: [`${file} is unreadable: ${cause}`] }),
        ),
      ),
    ),
  );

  const problems = [...workflows].flatMap(([file, workflow]) =>
    Object.entries(workflow.jobs).flatMap(([name, job]) =>
      jobProblems(workflows, file, job).map(
        (problem) => `${WORKFLOWS}/${file}: ${name} ${problem}`,
      ),
    ),
  );
  if (problems.length > 0) return yield* new PaidRunnerError({ problems });
  yield* Console.log(`No job in ${files.length} workflows can use a paid GitHub runner.`);
});

if (import.meta.main) {
  Command.make("check-ci-runners", {}, checkCiRunners).pipe(
    Command.run({ version: "0.0.0" }),
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
