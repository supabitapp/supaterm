#!/usr/bin/env node

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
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

const decodeWorkflow = Schema.decodeUnknownEffect(Workflow);
const isTriggers = Schema.is(Triggers);
const isMatrix = Schema.is(Matrix);
const isMatrixEntry = Schema.is(Schema.Record(Schema.String, Schema.Unknown));

type Job = typeof Job.Type;
type Workflow = typeof Workflow.Type;

class WorkflowReadError extends Schema.TaggedError<WorkflowReadError>()("WorkflowReadError", {
  file: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `Could not read ${WORKFLOWS}/${this.file}.`;
  }
}

class PaidRunnerError extends Schema.TaggedError<PaidRunnerError>()("PaidRunnerError", {
  problems: Schema.Array(Schema.String),
}) {
  override get message(): string {
    return [
      "Every CI job must run on Depot or a free standard GitHub runner:",
      ...this.problems.map((problem) => `  ${problem}`),
      "Set runs-on to a label, ${{ <condition> && 'a' || 'b' }}, a static matrix value, or an input with known values.",
    ].join("\n");
  }
}

const matrixValues = (matrix: unknown, key: string): ReadonlyArray<unknown> =>
  isMatrix(matrix)
    ? [
        ...(matrix[key] ?? []),
        ...(matrix.include ?? []).map((entry) => (isMatrixEntry(entry) ? entry[key] : entry)),
      ]
    : [];

const inputValues = (
  workflows: ReadonlyArray<Workflow>,
  triggers: unknown,
  key: string,
): ReadonlyArray<unknown> => {
  if (!isTriggers(triggers)) return [];
  const called = triggers.workflow_call?.inputs?.[key];
  const dispatched = triggers.workflow_dispatch?.inputs?.[key];
  if (dispatched && dispatched.type !== "choice") return [];
  return [
    called?.default,
    ...(dispatched?.options ?? []),
    ...(called
      ? workflows.flatMap(({ jobs }) => Object.values(jobs).map((job) => job.with?.[key]))
      : []),
  ];
};

/** Every value `runs-on` can take. An expression that cannot be resolved stands for itself. */
const possibleLabels = (
  workflows: ReadonlyArray<Workflow>,
  workflow: Workflow,
  job: Job,
): ReadonlyArray<unknown> => {
  const runsOn = job["runs-on"];
  if (typeof runsOn !== "string") return [runsOn];

  const choice = /^\$\{\{(?:(?!\|\||\}\}).)+&&\s*'([^']+)'\s*\|\|\s*'([^']+)'\s*\}\}$/s.exec(
    runsOn,
  );
  if (choice) return choice.slice(1);

  const [, context, key] = /^\$\{\{\s*(matrix|inputs)\.([\w-]+)\s*\}\}$/.exec(runsOn) ?? [];
  if (key === undefined) return [runsOn];
  const values = (
    context === "matrix"
      ? matrixValues(job.strategy?.matrix, key)
      : inputValues(workflows, workflow.on, key)
  ).filter((value) => value !== undefined && value !== "");
  return values.length > 0 ? values : [runsOn];
};

const jobProblems = (
  workflows: ReadonlyArray<Workflow>,
  workflow: Workflow,
  job: Job,
): ReadonlyArray<string> => {
  if (job.uses !== undefined) {
    return job.uses.startsWith(`./${WORKFLOWS}/`)
      ? []
      : [`calls ${job.uses}, whose runners this check cannot see`];
  }
  return [...new Set(possibleLabels(workflows, workflow, job))].flatMap((label) =>
    typeof label === "string" && isFree(label)
      ? []
      : [`may run on ${JSON.stringify(label)}, which is not a known free runner`],
  );
};

const checkCiRunners = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = path.join(yield* path.fromFileUrl(new URL("..", import.meta.url)), WORKFLOWS);
  const files = (yield* fs.readDirectory(directory)).filter((file) => /\.ya?ml$/.test(file)).sort();
  const workflows = yield* Effect.forEach(files, (file) =>
    fs.readFileString(path.join(directory, file)).pipe(
      // GitHub ignores the case of labels and of matrix and input names.
      Effect.flatMap((text) => Effect.fromResult(Yaml.parse(text.toLowerCase()))),
      Effect.flatMap(decodeWorkflow),
      Effect.mapError((cause) => new WorkflowReadError({ file, cause })),
    ),
  );

  const problems = workflows.flatMap((workflow, index) =>
    Object.entries(workflow.jobs).flatMap(([name, job]) =>
      jobProblems(workflows, workflow, job).map(
        (problem) => `${WORKFLOWS}/${files[index]}: ${name} ${problem}`,
      ),
    ),
  );
  if (problems.length > 0) return yield* new PaidRunnerError({ problems });
  yield* Console.log(`No job in ${files.length} workflows can use a paid GitHub runner.`);
});

if (import.meta.main) {
  checkCiRunners.pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
}
