// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- Standalone Node CLI reads and writes local reports.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as Schema from "effect/Schema";
import { mcpCases } from "./mcp-tool-use/cases.ts";
import { live, replay, type Evaluation } from "./model.ts";
import { prCases } from "./pr-content/cases.ts";
import { titleCases } from "./thread-titles/cases.ts";
import { voiceCases } from "./voice-cleanup/cases.ts";

const suites = new Map<string, Evaluation[]>([
  ["mcp-tool-use", mcpCases],
  ["pr-content", prCases],
  ["thread-titles", titleCases],
  ["voice-cleanup", voiceCases],
]);

const { positionals, values } = NodeUtil.parseArgs({
  allowPositionals: true,
  options: {
    "dry-run": { type: "boolean" },
    live: { type: "boolean" },
    case: { type: "string", multiple: true },
    model: { type: "string" },
    samples: { type: "string", default: "1" },
    out: { type: "string" },
    baseline: { type: "string" },
  },
});

const suite = positionals[0];
const dry = values["dry-run"] === true;
const cases = suite === "all" && dry ? [...suites.values()].flat() : suites.get(suite ?? "");
const samples = Number(values.samples);
if (!suite || !cases || positionals.length !== 1 || dry === Boolean(values.live))
  throw new Error("Choose one suite and exactly one of --dry-run or --live.");
const ids = new Set<string>();
for (const test of cases) {
  if (ids.has(test.id)) throw new Error(`Duplicate case ID: ${test.id}`);
  ids.add(test.id);
}
if (!Number.isSafeInteger(samples) || samples < 1 || samples > 10)
  throw new Error("Use 1 to 10 samples.");
for (const id of values.case ?? []) if (!ids.has(id)) throw new Error(`Unknown case ${id}`);
const selected = cases.filter((c) => !values.case || values.case.includes(c.id));

const { out, baseline } = values;
const model = dry ? "offline" : values.model?.trim();
const url = process.env.SUPATERM_EVAL_URL;
const key = process.env.SUPATERM_EVAL_KEY;
if (!model || (!dry && (!out || !url || !key || process.env.CI)))
  throw new Error(
    "Live runs require --model, --out, SUPATERM_EVAL_URL and SUPATERM_EVAL_KEY outside CI.",
  );
if (dry && (baseline || out || samples !== 1))
  throw new Error("Dry runs replay once without file I/O.");

const Row = Schema.Struct({
  suite: Schema.String,
  model: Schema.String,
  id: Schema.String,
  sample: Schema.Int,
  output: Schema.Unknown,
  problems: Schema.Array(Schema.String),
});
const previous = baseline
  ? Schema.decodeSync(Schema.fromJsonString(Schema.Array(Row)))(
      NodeFS.readFileSync(baseline, "utf8"),
    )
  : [];
const plan = selected.flatMap((test) =>
  Array.from({ length: samples }, (_, i) => {
    const sample = i + 1;
    const matches = previous.filter(
      (row) =>
        row.model === model && row.suite === suite && row.id === test.id && row.sample === sample,
    );
    if (baseline && matches.length !== 1)
      throw new Error(`Expected one baseline for ${test.id} sample ${sample} on ${model}.`);
    return { test, sample, prior: matches[0] };
  }),
);

const complete = dry ? undefined : live(model, url!, key!);
if (out) {
  NodeFS.mkdirSync(NodePath.dirname(out), { recursive: true });
  NodeFS.mkdirSync(out);
}
const rows: Array<typeof Row.Type> = [];
const review = [];
const answers = [];
for (const { test, sample, prior } of plan) {
  const result = await test.run(model, complete ?? replay(test.reference));
  rows.push({ suite, model, id: test.id, sample, ...result });
  const first = !prior || NodeCrypto.randomInt(2) === 0;
  review.push({
    id: test.id,
    sample,
    rubric: test.rubric,
    A: first ? result.output : prior.output,
    B: first ? prior?.output : result.output,
  });
  answers.push({ id: test.id, sample, candidate: first ? "A" : "B" });
  console.log(test.id, sample, result.problems.join(", ") || (dry ? "replayed" : "passed"));
}
const summary = selected.map(({ id }) => {
  const passed = rows.filter((row) => row.id === id && !row.problems.length).length;
  const before = plan.filter(
    (entry) => entry.test.id === id && entry.prior?.problems.length === 0,
  ).length;
  return {
    id,
    passed,
    samples,
    ok: passed > samples / 2,
    ...(baseline ? { before, regression: before > samples / 2 && passed <= samples / 2 } : {}),
  };
});
if (out) {
  for (const [file, data] of Object.entries({
    results: rows,
    review,
    "answer-key": answers,
    summary,
  })) {
    NodeFS.writeFileSync(NodePath.join(out, file + ".json"), JSON.stringify(data, null, 2) + "\n", {
      flag: "wx",
    });
  }
}
const failures = summary.filter((row) => !row.ok);
console.log(
  `${summary.length} ${dry ? "offline reference cases" : "cases"}, ${failures.length} failed`,
);
if (failures.length) process.exitCode = 1;
