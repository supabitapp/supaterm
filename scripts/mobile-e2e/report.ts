// oxlint-disable effecttsgo/node-builtin-import -- Builds a portable, offline HTML report.
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";
import { run } from "./device.ts";
import type { Step } from "./journey.ts";

const Review = Schema.Struct({
  findings: Schema.Array(
    Schema.Struct({
      step: Schema.String,
      severity: Schema.Literals(["low", "medium", "high"]),
      issue: Schema.String,
    }),
  ),
});

const decodeReview = Schema.decodeSync(Schema.fromJsonString(Review));

export interface Result {
  readonly id: string;
  readonly steps: Step[];
  error?: string;
  stopped?: string;
  review?: typeof Review.Type;
}

export async function review(command: string, steps: Step[]) {
  const request = {
    prompt:
      "Review Supaterm mobile screenshots for clipped text, overlap, unreadable contrast and broken navigation. Report concrete visual defects only. Return JSON with findings, each with step, severity (low, medium, high) and issue.",
    screenshots: steps.map((s) => ({ step: s.name, path: s.screenshot, viewport: s.viewport })),
  };
  const { stdout } = await run(command, [JSON.stringify(request)], 600_000);
  const result = decodeReview(stdout);
  if (result.findings.some((f) => !steps.some((s) => s.name === f.step)))
    throw new Error("Unknown review step");
  return result;
}

export const failed = (result: Result) =>
  !!result.error || result.steps.some((step) => step.checks.some((c) => !c.pass));

const escape = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export function renderReport(results: Result[], directory: string) {
  const url = (path: string) =>
    NodePath.relative(directory, path).split(NodePath.sep).map(encodeURIComponent).join("/");
  const image = (path: string) =>
    `<a href="${url(path)}"><img loading="lazy" alt="Screen capture" src="${url(path)}"></a>`;
  const rows = results
    .map((result) => {
      const cards = result.steps
        .map((step) => {
          const failures = step.checks.filter((c) => !c.pass);
          const checks = step.checks
            .map(
              (c) =>
                `<li class="${c.pass ? "pass" : "fail"}">${c.pass ? "✓" : "✗"} ${escape(c.name)} · ${escape(c.detail)}</li>`,
            )
            .join("");
          const audit = step.findings
            .map((f) => `<li>${escape(f.kind)} · ${escape(f.label || f.identifier || f.role)}</li>`)
            .join("");
          const notes =
            result.review?.findings
              .filter((f) => f.step === step.name)
              .map((f) => `<li>${f.severity} · ${escape(f.issue)}</li>`)
              .join("") ?? "";
          return `<article><h3>${escape(step.name)}</h3><small>${escape(step.viewport)}</small>
        ${image(step.screenshot)}${step.lagFrame ? image(step.lagFrame) : ""}
        <p><a href="${url(step.raw)}">Snapshot</a> · <a href="${url(step.audit)}">Audit (${step.findings.length})</a>
        ${step.video ? ` · <a href="${url(step.video)}">Video</a>` : ""}</p>
        <details ${failures.length ? "open" : ""}><summary class="${failures.length ? "fail" : "pass"}">${step.checks.length - failures.length}/${step.checks.length} checks passed</summary><ul>${checks}</ul></details>
        ${audit ? `<details><summary>Accessibility findings</summary><ul>${audit}</ul></details>` : ""}
        ${notes ? `<h4>Visual review</h4><ul>${notes}</ul>` : ""}</article>`;
        })
        .join("");
      return `<h2>${escape(result.id)} · ${failed(result) ? "Failed" : "Passed"}</h2>
      ${result.error ? `<p class="fail">${escape(result.error)}</p>` : ""}
      <section>${cards}${result.stopped ? `<article><h3>Stopped</h3>${image(result.stopped)}</article>` : ""}</section>`;
    })
    .join("");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Supaterm mobile layout</title><style>
  body{font:15px/1.45 system-ui;color:#1d2939;margin:24px;background:#f4f6f8;overflow-wrap:anywhere}
  section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));gap:18px;align-items:start}
  article{background:white;border:1px solid #dde3ea;border-radius:12px;padding:16px}
  img{display:block;width:100%;max-height:560px;object-fit:contain;margin-top:12px}
  h3{margin:0}small{color:#566473}a{color:#13599b}ul{padding-left:18px}summary{cursor:pointer}
  .pass{color:#126348}.fail{color:#b42318}
  </style><h1>Supaterm mobile layout</h1><p>${results.filter(failed).length} of ${results.length} runs failed · <a href="report.json">JSON report</a></p>${rows}</html>`;
}
