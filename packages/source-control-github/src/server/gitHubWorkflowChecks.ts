import type { PullRequestCheck } from "@supaterm/contracts/pullRequest";

import type { GitHubHeadWorkflowRun, GitHubWorkflowRunApproval } from "./gitHubPullRequestJson.ts";

const workflowRunIdOf = (url: string | null) =>
  url?.match(/\/actions\/runs\/(\d+)(?:\/|$)/)?.[1] ?? null;

export function withWorkflowApprovals(
  checks: ReadonlyArray<PullRequestCheck>,
  runs: ReadonlyArray<GitHubWorkflowRunApproval>,
  unavailable: boolean,
): ReadonlyArray<PullRequestCheck> {
  const representedRunIds = new Set<number>();
  for (const check of checks) {
    if (check.status !== "action-required" || check.url === null) continue;
    const id = workflowRunIdOf(check.url);
    if (id !== null) representedRunIds.add(Number(id));
  }
  const approvalChecks = runs.flatMap((run): ReadonlyArray<PullRequestCheck> =>
    representedRunIds.has(run.id)
      ? []
      : [
          {
            name: run.name,
            status: "action-required",
            description: "A maintainer must approve this workflow before it can run.",
            url: run.url,
          },
        ],
  );
  return [
    ...checks,
    ...approvalChecks,
    ...(unavailable
      ? [
          {
            name: "Workflow approval status",
            status: "action-required" as const,
            description: "GitHub could not determine whether workflows are awaiting approval.",
            url: null,
            placeholder: true,
          },
        ]
      : []),
  ];
}

// GitHub adds a run's check runs only as its jobs start, so a queued run can have none yet, and a
// run that fails to start never gets any. Null runs mean the read failed.
export function withMissingWorkflowChecks(
  checks: ReadonlyArray<PullRequestCheck>,
  runs: ReadonlyArray<GitHubHeadWorkflowRun> | null,
): ReadonlyArray<PullRequestCheck> {
  if (runs === null) {
    return [
      ...checks,
      {
        name: "Workflow run status",
        status: "neutral",
        description: "GitHub could not list the workflow runs on this commit.",
        url: null,
        placeholder: true,
      },
    ];
  }
  const startedRunIds = new Set<number>();
  const runningRunIds = new Set<number>();
  for (const check of checks) {
    const id = workflowRunIdOf(check.url);
    if (id === null) continue;
    startedRunIds.add(Number(id));
    if (check.status === "pending" || check.status === "action-required") {
      runningRunIds.add(Number(id));
    }
  }
  return [
    ...checks,
    ...runs.flatMap((run): ReadonlyArray<PullRequestCheck> => {
      if (run.state === "startup-failure") {
        return [
          {
            name: run.name,
            status: "failure",
            description: "This workflow run failed to start.",
            url: run.url,
          },
        ];
      }
      if (runningRunIds.has(run.id)) return [];
      if (run.state === "awaiting-review") {
        return [
          {
            name: run.name,
            status: "action-required",
            description: "This job is waiting for its environment's reviewers.",
            url: run.url,
          },
        ];
      }
      return run.state === "queued" && !startedRunIds.has(run.id)
        ? [
            {
              name: run.name,
              status: "pending",
              description: "This workflow run has not started.",
              url: run.url,
              notStarted: true,
            },
          ]
        : [
            {
              name: run.name,
              status: "pending",
              description: "This workflow run has not finished.",
              url: run.url,
            },
          ];
    }),
  ];
}
