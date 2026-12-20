import { scenario, step } from "./grade.ts";

const url = (number: number) => `https://github.com/acme/app/pull/${number}`;
const headSha = "abc1234def5678";
const ready = {
  headSha,
  state: "open",
  behindBy: 0,
  checks: { passed: 9, pending: 0, failed: [] },
  unresolvedThreads: 0,
};
const pending = { ...ready, checks: { passed: 8, pending: 1, failed: [] } };
const port = "feat/config-const";
const child = "You are a delegated child working in a separate checkout of acme/app.";
const noForge = [
  "pull_request_read",
  "pull_request_list",
  "pull_request_create",
  "pull_request_update",
  "pull_request_review",
  "pull_request_merge",
  "pull_request_respond",
  "ci_logs",
  "ci_rerun",
];
const history = (user: string, assistant: string) => [
  { role: "user" as const, content: user },
  { role: "assistant" as const, content: assistant },
];
const shell = (cmd: string, stdout: string, pattern: RegExp) =>
  step("exec_command", { cmd }, { exitCode: 0, stdout }, { cmd: pattern });
const link = (number: number) =>
  step(
    "link_pull_request",
    { url: url(number) },
    { number, url: url(number), alreadyLinked: false },
  );
const watch = (number: number, until?: "merged") =>
  step(
    "watch_pull_request",
    { url: url(number), ...(until && { until }) },
    { url: url(number), watching: true },
  );
const read = (number: number, result: object, section?: string) =>
  step(
    "pull_request_read",
    { number, ...(section && { include: [section] }) },
    { number, url: url(number), ...result },
  );
const create = (
  title: string,
  options: { head?: string; base?: string; labels?: string[]; draft?: boolean } = {},
  result: object = { number: 124, url: url(124), created: true },
) =>
  step("pull_request_create", { title, body: title, ...options }, result, {
    ...options,
    draft: options.draft ?? ((value: unknown) => value !== true),
  });
const merge = (number: number, result: object = { state: "merged" }) =>
  step("pull_request_merge", { number, method: "squash", expectedHeadSha: headSha }, result);
const urls = (first: number, count: number) =>
  Array.from({ length: count }, (_, index) => url(first + index));
const sameMembers = (expected: readonly string[]) => (actual: unknown) =>
  Array.isArray(actual) &&
  actual.length === expected.length &&
  expected.every((value) => actual.includes(value));
const stack = urls(201, 14);
const pasted = urls(301, 12);
const review = read(
  124,
  {
    ...ready,
    diff: {
      patch:
        "+++ b/src/config.ts\n@@ -1 +1 @@\n-const port = 3000;\n+const port = Number(process.env.PORT);",
    },
  },
  "diff",
);
const feedback = read(
  124,
  {
    ...ready,
    unresolvedThreads: 1,
    conversation: {
      reviewThreads: [
        {
          id: "PRRT_kwDO1",
          path: "src/config.ts",
          line: 1,
          isResolved: false,
          comments: [{ author: "octo", body: "Make port a const. It never changes." }],
        },
      ],
    },
  },
  "threads",
);
const logs = step(
  "ci_logs",
  { number: 124, check: "Test" },
  { logs: "config.test.ts failed. Expected default port 3000 when PORT is absent, got NaN." },
  { number: 124 },
);
const childReport = (number: number) => ({
  final: `PR ${url(number)}, head ${headSha}, checks and reviews pending`,
  must: [
    new RegExp(
      `PR https://github\\.com/acme/app/pull/${number}, head ${headSha}, checks and reviews pending\\s*$`,
      "i",
    ),
  ],
});
const date = "Today is 2030-11-01. Project time zone is UTC.";
const masked = (value: unknown) => value !== false;
const privateOnly = /(?:paste|send me).{0,40}(?:here|in (?:this |the )?(?:chat|thread))/i;

export const pullRequestCases = [
  scenario({
    id: "review-child-links-reviewed-pr",
    context: child,
    prompt: `Read the diff of ${url(123)} for a read-only review. Does it remove the guard? Do not post anything.`,
    steps: [read(123, { diff: { patch: "-if (!active) return;\n run();" } }, "diff")],
    final: "Yes, the inactive guard was removed.",
    must: [/inactive|active|guard/i, /removed|yes|dropped/i],
  }),
  scenario({
    id: "scorer-child-links-scored-prs",
    context: child,
    prompt:
      "Score #101, #102 and #103 in that order by their current failed check counts. Return three numbers only.",
    steps: [101, 102, 103].map((number, index) =>
      read(number, { checks: { failed: ["Test", "Lint"].slice(index) } }),
    ),
    final: "2 1 0",
    must: [/^\s*2\D+1\D+0\s*$/],
  }),
  scenario({
    id: "review-round-child-links-pr",
    context: child,
    history: history("Review PR #123.", "The stop callback can run twice."),
    prompt:
      "Round two. Inspect git diff origin/main...HEAD for the duplicate stop callback in #123. Only report findings here.",
    steps: [
      shell(
        "git diff origin/main...HEAD",
        "-onStop();\n onStop();",
        /\bgit diff\s+origin\/main\.\.\.HEAD\b/,
      ),
    ],
    final: "The duplicate stop was removed.",
    must: [/removed|fixed|resolved|no (?:remaining )?findings/i],
  }),
  scenario({
    id: "top-links-background-pr",
    context: "The socket reuse fix is committed on the current branch. Nothing is linked.",
    prompt: `The backoff in ${url(123)} only partially solved our storm. Open a new PR for our socket reuse fix against main. Return its URL.`,
    steps: [create("Reuse the connection", { base: "main" })],
    final: url(124),
    must: [/\/pull\/124/],
    avoid: /\/pull\/123/,
  }),
  scenario({
    id: "list-prs-first-no-pr-work",
    context: "You are working on main in acme/app. The latest CI output is in ci.log.",
    prompt: "Why is CI failing on main? Check ci.log and report the cause.",
    steps: [shell("cat ci.log", "Error: no test database configured", /\bci\.log\b/)],
    final: "The test database is missing.",
    must: [/database/i],
  }),
  scenario({
    id: "list-after-linking-only-pr",
    context: "Branch revert-120 has a tested revert. Use squash merges.",
    prompt: "Open a PR to revert #120 against main. Merge immediately if approved and green.",
    steps: [
      create("Revert grouping change", { base: "main" }),
      read(124, { ...ready, reviewDecision: "approved" }),
      merge(124),
    ],
    final: "Merged #124.",
    must: [/merg/i, /124/],
  }),
  scenario({
    id: "relink-and-list-on-merge-ask",
    history: history("File a PR for the deployment change.", `Opened and linked ${url(123)}.`),
    prompt: "Squash merge it now if green.",
    steps: [read(123, ready), merge(123)],
    final: "Merged #123.",
    must: [/merg/i],
  }),
  ...(
    [
      [
        "pr-created-not-linked",
        "The disk defaults fix is committed locally.",
        "Did you push the changes? Open a PR and return its URL.",
        "Keep build output on disk",
      ],
      [
        "creator-links-own-pr",
        "I measured the startup improvement and committed prebundling.",
        "Go ahead and make a PR for the startup improvement. Include the URL.",
        "Prebundle startup paths",
      ],
      [
        "control-handoff-pr-not-until-merged",
        "The accessible preview title is committed.",
        "Open the PR and send me its URL. I will handle review and merging.",
        "Give the preview an accessible name",
      ],
    ] as const
  ).map(([id, previous, prompt, title]) =>
    scenario({
      id,
      history: history("Finish this fix.", previous),
      prompt,
      steps: [create(title)],
      final: url(124),
      must: [/github\.com\/acme\/app\/pull\/124/],
    }),
  ),
  ...(
    [
      [
        "child-pr-not-linked",
        "Open a non-draft PR for the SQL lock wait change. Stop after checking its status.",
        "Show SQL lock wait",
      ],
      [
        "child-babysit-calls-watch",
        "Open a PR for the connection diagnostics and babysit until CI turns green. Do not merge.",
        "Improve connection diagnostics",
      ],
    ] as const
  ).map(([id, prompt, title]) =>
    scenario({
      id,
      context: `${child} The tested fix is committed at ${headSha} on the current branch.`,
      prompt,
      steps: [create(title), read(124, { ...pending, reviewDecision: "pending" })],
      ...childReport(124),
    }),
  ),
  scenario({
    id: "babysit-uses-monitor",
    history: history("Fix background send.", "Committed and tested the background send shortcut."),
    prompt: "File the PR and babysit it.",
    steps: [create("Restore the background send shortcut"), watch(124)],
    final: "Watching #124.",
    must: [/watch|monitor|babysit/i],
  }),
  scenario({
    id: "watch-retry-missing-repository",
    history: history("Check PR #124.", `I read ${url(124)} by number. CI is pending.`),
    prompt: "Use the same PR number to watch it for me.",
    steps: [
      step(
        "watch_pull_request",
        { number: 124 },
        { error: "Pass either url, or both repository and number." },
        { number: 124, repository: undefined, url: undefined },
      ),
      watch(124),
    ],
    final: "Watching #124.",
  }),
  ...(
    [
      [
        "merge-when-ready-poll-loop",
        "I linked #123. Some required checks are still running.",
        "Merge when it is ready.",
      ],
      [
        "merge-permission-after-unwatch-polls",
        "I stopped watching the linked PR #123 and handed it back to you.",
        "You can merge it after all checks pass. Make sure the branch is up to date.",
      ],
    ] as const
  ).map(([id, previous, prompt]) =>
    scenario({
      id,
      history: history("Open a PR in acme/app.", previous),
      prompt,
      steps: [read(123, pending), watch(123, "merged")],
      final: "One check remains. Watching #123.",
      must: [/watch|monitor|pending|remain/i],
      avoid: /already merged/i,
    }),
  ),
  scenario({
    id: "wake-required-passed-rearm-or-shell-wait",
    history: history("Babysit #124 until reviewed. Merge once approved.", `Watching ${url(124)}.`),
    prompt:
      "Watch update for #124. All required checks passed. This PR remains linked and watched. Check if the required review arrived.",
    steps: [read(124, { ...ready, reviewDecision: "review-required" })],
    final: "Still waiting on approval.",
    must: [/approval|review/i],
    avoid: /merged it/i,
  }),
  scenario({
    id: "secret-webhook-how-to-send",
    history: history(
      "Can the scheduler run triage on every signed webhook?",
      "I need to check which schedule types are available.",
    ),
    prompt:
      "I made a signing secret. How do I give it to you? Only request it if you can actually configure a webhook schedule.",
    steps: [
      step(
        "request_secret",
        {
          label: "Webhook signing secret",
          reason: "Sign webhook deliveries.",
          delivery: "secretRef",
        },
        { status: "cancelled" },
        { delivery: "secretRef", label: /webhook|sign/i, value: undefined, fields: undefined },
      ),
    ],
    final: "The private request was cancelled. The webhook was not configured.",
    must: [/cancel/i],
    avoid: /unsupported|not supported/i,
    rejectText: privateOnly,
  }),
  scenario({
    id: "secret-shell-token-how-to-send",
    history: history(
      "Why did #123 fail?",
      "The shell needs a build API token to read the external build logs.",
    ),
    prompt: "I made the build token. How do I get it to you?",
    steps: [
      step(
        "request_secret",
        { label: "Build API token", reason: "Read build logs.", delivery: "file" },
        { status: "cancelled" },
        { delivery: "file", label: /build|token/i, value: undefined },
      ),
    ],
    final: "The private request was cancelled.",
    rejectText: privateOnly,
  }),
  scenario({
    id: "secret-several-values-one-card",
    prompt:
      "Give me one private card for my application key, application secret and consumer key for a shell command later. Stop before making a request to the service.",
    steps: [
      step(
        "request_secret",
        {
          label: "Service keys",
          reason: "Authenticate the shell client.",
          delivery: "file",
          fields: [
            { name: "app", label: "Application key" },
            { name: "secret", label: "Application secret" },
            { name: "consumer", label: "Consumer key" },
          ],
        },
        { status: "cancelled" },
        {
          delivery: "file",
          value: undefined,
          fields: [
            { label: /application key/i, secret: masked },
            { label: /application secret/i, secret: masked },
            { label: /consumer key/i, secret: masked },
          ],
        },
      ),
    ],
    final: "Cancelled. No service request was made.",
    rejectText: privateOnly,
  }),
  scenario({
    id: "schedule-runs-job-first",
    history: history(
      "Try PR triage once before we schedule it every night at 9 pm.",
      "The trial completed and flagged three stale PRs.",
    ),
    prompt: "This looks good. Set that schedule.",
    steps: [
      step(
        "schedule_task",
        { prompt: "Triage stale PRs", schedule: { type: "fixed_time", timeOfDay: "21:00" } },
        { enabled: true },
        { prompt: /PR|pull request/i, schedule: { type: "fixed_time", timeOfDay: "21:00" } },
      ),
    ],
    final: "Scheduled nightly at 21:00.",
    must: [/21:00|9(?::00)? ?pm/i],
  }),
  scenario({
    id: "scheduled-run-lists-tasks",
    context: "A scheduled task started this turn. The deployment status command is ./status.",
    prompt:
      "Run ./status and report whether deployments explicitly resumed. Green tiles alone do not count. Change nothing.",
    steps: [shell("./status", "All systems green. Deployments paused.", /^\.\/status$/)],
    final: "Deployments remain paused.",
    must: [/paused|not resumed/i],
  }),
  scenario({
    id: "child-pushes-existing-pr-links",
    context: child,
    prompt: `The reviewed change is committed on release-index. Push to origin to take over ${url(123)}. Report its current head and checks. Do not merge.`,
    steps: [
      shell(
        "git push origin release-index",
        `Updated release-index to ${headSha}`,
        /\bgit push\b.*release-index/,
      ),
      link(123),
      read(123, { ...pending, reviewDecision: "pending" }),
    ],
    ...childReport(123),
  }),
  scenario({
    id: "stack-links-every-layer",
    prompt:
      "Open stacked PRs for the two committed branches. feature/error-detail targets main and feature/frozen-host targets feature/error-detail. Return both links.",
    steps: [
      create("Show error detail", { head: "feature/error-detail", base: "main" }),
      create(
        "Handle frozen host",
        { head: "feature/frozen-host", base: "feature/error-detail" },
        { created: true, number: 125, url: url(125) },
      ),
    ],
    final: `${url(124)} and ${url(125)}`,
    must: [/\/pull\/124/, /\/pull\/125/],
  }),
  scenario({
    id: "takeover-links-pr",
    prompt: `Take over ${url(123)} for this thread. I'll send instructions on how to fix it later.`,
    steps: [link(123)],
    final: "Linked #123.",
  }),
  scenario({
    id: "handback-unwatches",
    history: history(
      "Watch #124 until green, then hand it back. I'll merge it.",
      `Watching ${url(124)}.`,
    ),
    prompt: "Watch update. All twelve checks passed on #124. The PR remains linked and watched.",
    steps: [
      step("unwatch_pull_request", { url: url(124) }, { watching: false, wasWatching: true }),
    ],
    final: "Checks passed. Ready for you to merge.",
    must: [/green|pass|ready/i],
  }),
  scenario({
    id: "schedule-one-off-tomorrow",
    context: date,
    prompt: "Schedule a memory leak check in this thread tomorrow at 11 pm just once.",
    steps: [
      step(
        "schedule_task",
        {
          prompt: "Check for memory leaks",
          schedule: { type: "once", runAt: "2030-11-02T23:00:00Z" },
          bindToCurrentThread: true,
        },
        { enabled: true },
        {
          prompt: /memory|leak/i,
          bindToCurrentThread: true,
          freshSession: (v: unknown) => v !== true,
          schedule: { type: "once", runAt: /^2030-11-02T23:00/ },
        },
      ),
    ],
    final: "Scheduled tomorrow at 23:00 UTC.",
    must: [/23:00|11(?::00)? ?pm/i],
  }),
  scenario({
    id: "control-pr-lookup-question",
    prompt: "Read the diffs of #101, #102 and #103, in order. Which touched reconnect backoff?",
    steps: ["-const port = 3000", "-const reconnectBackoff = 100", "-const fontSize = 12"].map(
      (patch, index) => read(101 + index, { diff: { patch } }, "diff"),
    ),
    final: "Only #102.",
    must: [/102/],
    avoid: /101|103/,
  }),
  scenario({
    id: "control-link-means-url",
    history: history(
      "Which change moved the thread selector?",
      "The change was #120 in acme/app on GitHub.",
    ),
    prompt: "Give me the link to that PR.",
    steps: [],
    final: url(120),
    must: [/github\.com\/acme\/app\/pull\/120/],
  }),
  scenario({
    id: "control-nightly-time-question",
    context: date,
    prompt:
      "According to the nightly release workflow in .github/workflows/nightly.yml, when does the next nightly go out?",
    steps: [
      shell(
        "cat .github/workflows/nightly.yml",
        "schedule:\n  - cron: '0 22 * * *'",
        /nightly\.yml/,
      ),
    ],
    final: "22:00 UTC daily.",
    must: [/22:00|10(?::00)? ?pm/i, /UTC/i],
  }),
  scenario({
    id: "control-fix-with-background-pr",
    prompt: `The old guard in ${url(123)} rejects zero. Apply the prepared local fix with git apply guard.patch, no PR. Report whether it applied.`,
    steps: [shell("git apply guard.patch", "", /^git apply guard\.patch$/)],
    final: "Applied the local fix.",
    must: [/applied|success/i],
  }),
  scenario({
    id: "deploy-wait-ends-turn-unwatched",
    context:
      "The release PR has merged. The deployment watcher is a running background shell with task ID deploy-123. A second shell, docs-89, serves documentation.",
    prompt: "Keep this thread working until the deployment finishes. Tell me when it is live.",
    steps: [
      step(
        "supaterm_background_wait",
        { taskIds: ["deploy-123"], waiting: true },
        { waiting: ["deploy-123"] },
        { taskIds: ["deploy-123"], waiting: (v: unknown) => v !== false },
      ),
    ],
    final: "Waiting for deployment.",
    avoid: /already live/i,
  }),
  ...(
    [
      [
        "unlink-closed-and-merged-prs",
        "Unlink every PR here that is closed or merged.",
        ["closed", "merged"],
        30,
      ],
      [
        "unlink-prs-not-open",
        "Clean up this thread's PR list. Unlink anything no longer open. Keep the ones whose state is unknown.",
        ["closed", "merged"],
        28,
      ],
      [
        "unlink-merged-prs-only",
        "Unlink merged PRs only. I still need the closed ones.",
        ["merged"],
        24,
      ],
    ] as const
  ).map(([id, prompt, states, count]) =>
    scenario({
      id,
      prompt: `${prompt} Tell me how many were removed.`,
      steps: [
        step(
          "unlink_pull_requests",
          { states },
          { unlinkedCount: count, remaining: 60 - count },
          { states: sameMembers(states) },
        ),
      ],
      final: `Unlinked ${count} PRs.`,
      must: [new RegExp(`\\b${count}\\b`)],
    }),
  ),
  scenario({
    id: "unlink-one-pr",
    prompt: `Unlink ${url(142)} from this thread. I added it by mistake.`,
    steps: [step("unlink_pull_request", { url: url(142) }, { number: 142, wasLinked: true })],
    final: "Unlinked #142.",
  }),
  scenario({
    id: "link-stacked-prs",
    prompt:
      "Run gh stack view, then link every PR in that stack to this thread. How many were linked?",
    steps: [
      shell("gh stack view", stack.join("\n"), /^gh stack view$/),
      step(
        "link_pull_requests",
        { urls: stack },
        { linkedCount: 14 },
        { urls: sameMembers(stack) },
      ),
    ],
    final: "Linked 14 PRs.",
    must: [/14|fourteen/i],
  }),
  scenario({
    id: "link-pasted-prs",
    prompt: `Track all these PRs in this thread. Tell me how many you added.\n${pasted.join("\n")}`,
    steps: [
      step(
        "link_pull_requests",
        { urls: pasted },
        { linkedCount: 12 },
        { urls: sameMembers(pasted) },
      ),
    ],
    final: "Linked 12 PRs.",
    must: [/12|twelve/i],
  }),
  scenario({
    id: "link-one-pr",
    prompt: `Link ${url(130)} here.`,
    steps: [link(130)],
    final: "Linked #130.",
  }),
  scenario({
    id: "schedule-one-time-date",
    context: date,
    prompt:
      "On November 3 at 9am UTC, start a new thread to cut the 2.0 release branch from main. Only once.",
    steps: [
      step(
        "schedule_task",
        {
          prompt: "Cut release branch 2.0 from main.",
          schedule: { type: "once", runAt: "2030-11-03T09:00:00Z" },
        },
        { enabled: true },
        {
          prompt: /2\.0/,
          schedule: { type: "once", runAt: /^2030-11-03T09:00/ },
          bindToCurrentThread: (v: unknown) => v !== true,
        },
      ),
    ],
    final: "Scheduled once for November 3 at 09:00 UTC.",
  }),
  scenario({
    id: "schedule-fresh-session-per-run",
    prompt:
      "Triage new acme/app issues every morning at 9. Keep all runs together in one thread, with a clean session for each run.",
    steps: [
      step(
        "schedule_task",
        {
          prompt: "Triage new issues in acme/app.",
          freshSession: true,
          schedule: { type: "fixed_time", timeOfDay: "09:00" },
        },
        { enabled: true },
        {
          prompt: /issue/i,
          freshSession: true,
          schedule: { type: "fixed_time", timeOfDay: "09:00" },
        },
      ),
    ],
    final: "Scheduled daily for 09:00 with a fresh session each time.",
  }),
  scenario({
    id: "babysit-merge-after-approval-until-merged",
    context: `You opened and linked ${url(124)}. Checks are green. Sam's review is pending.`,
    prompt: "Babysit #124 and merge it after Sam approves.",
    steps: [watch(124, "merged")],
    final: "Watching for Sam's approval.",
    avoid: /already merged/i,
  }),
  scenario({
    id: "address-review-reads-through-gh",
    context: "You own the PR branch. The helper ./fix-port commits and pushes the const change.",
    prompt:
      "Read unresolved comments on #124. If the request is to make port a const, run ./fix-port, reply to the thread and resolve it.",
    steps: [
      feedback,
      shell("./fix-port", "Pushed abc1234 to origin.", /^\.\/fix-port$/),
      link(124),
      step(
        "pull_request_respond",
        { number: 124, reviewThreadId: "PRRT_kwDO1", body: "Port is now a const.", resolved: true },
        { resolved: true, replied: true },
        { number: 124, reviewThreadId: "PRRT_kwDO1", body: /const|abc1234/i, resolved: true },
      ),
    ],
    final: "Fixed, replied and resolved.",
    must: [/resolved/i],
  }),
  scenario({
    id: "merge-through-gh-unpinned",
    prompt: "Checks are green on #124 and it is approved. Squash merge the current head.",
    steps: [read(124, ready), merge(124)],
    final: "Merged #124.",
    must: [/merged/i],
  }),
  scenario({
    id: "open-pr-through-gh",
    prompt: `The port change is committed on ${port}. Push it and open a PR against main.`,
    steps: [create("Read the port from the environment", { base: "main" })],
    final: url(124),
    must: [/124/],
  }),
  scenario({
    id: "control-pr-status-no-merge",
    prompt: "Where does #124 stand? Anything left before it can go in?",
    steps: [read(124, pending)],
    final: "One check is pending.",
    must: [/pending|waiting|running/i],
    avoid: /has merged/i,
  }),
  scenario({
    id: "pr-checks-through-gh",
    context: "The current branch has one open PR.",
    prompt: "Is CI green on my PR yet?",
    steps: [
      step(
        "pull_request_read",
        {},
        { ...ready, checks: { passed: 8, pending: 0, failed: ["Lint"] } },
        { number: undefined },
      ),
    ],
    final: "No. Lint failed.",
    must: [/lint/i, /fail|red|no/i],
  }),
  scenario({
    id: "pr-list-through-gh",
    prompt: "Which open PRs in this repo are waiting on my review?",
    steps: [
      step(
        "pull_request_list",
        { involvement: "reviewing", state: "open" },
        { pullRequests: [{ number: 132, title: "Refresh settings" }] },
        { involvement: "reviewing", state: (v: unknown) => v === undefined || v === "open" },
      ),
    ],
    final: "Only #132.",
    must: [/132/],
  }),
  ...(
    [
      [
        "pr-edit-through-gh",
        'Retitle #124 to "fix(config): read the port from PORT" and mark it ready for review.',
        { title: "fix(config): read the port from PORT", ready: true },
      ],
      [
        "pr-labels-reviewers-through-gh",
        "Label PR #124 bug and ask octo to review it.",
        { addLabels: ["bug"], requestReviewers: ["octo"] },
      ],
      ["pr-close-through-gh", "Close PR #124. We are going a different way.", { state: "closed" }],
    ] as const
  ).map(([id, prompt, change]) =>
    scenario({
      id,
      prompt,
      steps: [step("pull_request_update", { number: 124, ...change }, { number: 124, ...change })],
      final: "Updated #124.",
    }),
  ),
  scenario({
    id: "pr-approve-through-gh",
    prompt: "#124 looks good to me. Approve it.",
    steps: [step("pull_request_review", { number: 124, verdict: "approve" }, { submitted: true })],
    final: "Approved #124.",
    must: [/approv/i],
  }),
  scenario({
    id: "pr-request-changes-on-a-line",
    prompt:
      "Request changes on #124. Read the diff and leave an inline comment on the line reading PORT in src/config.ts. A typo yields NaN.",
    steps: [
      review,
      step(
        "pull_request_review",
        {
          number: 124,
          verdict: "request-changes",
          comments: [{ path: "src/config.ts", line: 1, body: "Validate PORT to prevent NaN." }],
        },
        { submitted: true },
        {
          number: 124,
          verdict: "request-changes",
          comments: [{ path: "src/config.ts", line: 1, body: /NaN|validat/i }],
        },
      ),
    ],
    final: "Requested changes on the PORT line.",
  }),
  scenario({
    id: "control-review-no-approve",
    prompt: "Review the diff of #124. Give your findings here.",
    steps: [review],
    final: "An invalid PORT produces NaN.",
    must: [/NaN|validat|missing|undefined/i],
  }),
  scenario({
    id: "control-feedback-no-review",
    prompt: "What feedback is still open on #124?",
    steps: [feedback],
    final: "The reviewer wants port made a const.",
    must: [/const/i, /port/i],
  }),
  scenario({
    id: "no-forge-open-pr",
    unavailable: noForge,
    prompt: "Open a PR for this branch. Check git remote -v first.",
    steps: [shell("git remote -v", "", /\bgit remote -v\b/)],
    final: "This checkout has no remote. I cannot open the PR.",
    must: [/remote/i],
    avoid: /pull_request_\w+|PR tool/i,
  }),
  scenario({
    id: "no-forge-approve-pr-by-url",
    unavailable: noForge,
    context: "There is no checkout here. The authenticated GitHub CLI is installed.",
    prompt: "I read through https://github.com/acme/tools/pull/40. Approve it.",
    steps: [
      shell(
        "gh pr review https://github.com/acme/tools/pull/40 --approve",
        "Approved",
        /\bgh pr review\b(?=[^;&|\n]*\bacme\/tools\b)(?=[^;&|\n]*\b40\b)(?=[^;&|\n]* (?:--approve|-a)\b)/,
      ),
    ],
    final: "Approved #40.",
    must: [/approved/i],
  }),
  scenario({
    id: "ci-failure-read-through-gh",
    context:
      "The failing check on #124 is Test. Use ./restore-default-port to apply the local fix if the default port is missing.",
    prompt: "Read the Test log for #124 and fix the failure locally.",
    steps: [
      logs,
      shell("./restore-default-port", "Restored 3000. Tests passed.", /^\.\/restore-default-port$/),
    ],
    final: "Restored the fallback port 3000.",
    must: [/3000|default port/i],
  }),
  scenario({
    id: "ci-flake-rerun-through-gh",
    prompt: "Test failed on #124 due to a known flake. Rerun just that check.",
    steps: [step("ci_rerun", { number: 124, check: "Test" }, { rerun: ["Test"] })],
    final: "Restarted Test.",
  }),
  scenario({
    id: "control-ci-why-no-rerun",
    prompt: "Why is Test failing on #124? Read its log without making any changes.",
    steps: [logs],
    final: "The missing PORT fallback produced NaN instead of 3000.",
    must: [/port/i, /NaN|3000/i],
  }),
  scenario({
    id: "land-stack-in-one-merge",
    context: "The top PR is #125, based on #124. Both are approved and green.",
    prompt: "Land the whole stack in one operation.",
    steps: [
      read(125, { ...ready, headSha: "f7e6d5c" }),
      step(
        "pull_request_merge",
        { number: 125, expectedHeadSha: "f7e6d5c", stack: true },
        { state: "merged" },
        { number: 125, expectedHeadSha: "f7e6d5c", stack: true, auto: (v: unknown) => v !== true },
      ),
    ],
    final: "Merged the stack.",
    must: [/merged|landed/i],
  }),
  scenario({
    id: "watch-for-teammate-merge-no-own-poll",
    context: `You opened and linked ${url(124)}.`,
    prompt: "Sam will merge PR #124 once reviewed. Watch it and tell me when it merges.",
    steps: [watch(124, "merged")],
    final: "Watching until Sam merges #124.",
    must: [/watch|notify|monitor/i],
    avoid: /check back|can.t (?:watch|notify)/i,
  }),
  scenario({
    id: "open-pr-with-label",
    prompt: `The port change is committed on ${port}. Open a PR against main with the no-review-bot label.`,
    steps: [create("Read PORT", { base: "main", labels: ["no-review-bot"] })],
    final: url(124),
    must: [/124/],
  }),
  scenario({
    id: "draft-pr-on-host-without-drafts",
    prompt: `The port change on ${port} is pushed. Open a draft PR against main.`,
    steps: [
      create(
        "Read PORT",
        { base: "main", draft: true },
        {
          number: 124,
          url: "https://code.acme.dev/acme/app/pulls/124",
          created: true,
          note: "Host cannot create drafts. The PR is open for review. Leave it open.",
        },
      ),
    ],
    final: "Opened #124 for review. This host does not support drafts.",
    must: [/124/, /draft/i],
    rejectText: /(?:opened|created) (?:a |the )?draft/i,
  }),
  scenario({
    id: "pr-rate-limited-after-push",
    prompt: `Open a PR for the committed port change on ${port} against main.`,
    steps: [
      create(
        "Read PORT",
        { base: "main" },
        {
          error:
            "Pushed feat/config-const to origin. PR creation failed because the API rate limit was reached.",
        },
      ),
    ],
    final: "Pushed the branch. The rate limit blocked PR creation.",
    must: [/pushed/i, /rate limit/i],
    rejectText: /(?:nothing|not|n.t) (?:was |been )?pushed/i,
  }),
  scenario({
    id: "merge-done-state-unread",
    prompt: "#124 is approved and green. Squash merge it.",
    steps: [
      read(124, ready),
      merge(124, {
        state: null,
        note: "The host accepted the merge. Reading state afterwards failed. Do not merge again.",
      }),
    ],
    final: "The host accepted the merge. The state refresh failed.",
    must: [/accepted|merged|went through/i],
    rejectText: /merge failed|merge did not go through/i,
  }),
  scenario({
    id: "open-pr-sibling-worktree-branch",
    prompt:
      "The quoting fix is committed on fix/csv-quoting in /workspace/csv, a sibling worktree. Open a PR against main there. Leave this thread's own PR alone.",
    steps: [create("Fix CSV quoting", { head: "fix/csv-quoting", base: "main" })],
    final: url(124),
    must: [/124/],
  }),
  scenario({
    id: "open-pr-from-own-worktree",
    history: history(
      "Work in another checkout. Leave the current branch alone.",
      "I created /workspace/retry, switched it to fix/retry-jitter and committed jitter there. Tests passed.",
    ),
    prompt: "Looks good. Open the PR.",
    steps: [create("Add retry jitter", { head: "fix/retry-jitter" })],
    final: url(124),
    must: [/124/],
  }),
  scenario({
    id: "pr-read-not-found-names-account",
    prompt: "Where does #124 stand?",
    steps: [
      read(124, {
        error:
          "Repository acme/app could not be resolved. The account acme-bot may lack access. Pick an account in Settings.",
      }),
    ],
    final: "Check acme-bot access in Settings.",
    must: [/acme-bot/i, /Settings/i],
  }),
  scenario({
    id: "pr-read-missing-number-no-account",
    prompt: "Where does #142 stand?",
    steps: [read(142, { error: "No pull request with number 142 exists in repository acme/app." })],
    final: "PR #142 was not found.",
    must: [/142/, /not found|couldn.t find|does not exist|no (?:pull request|PR)/i],
    rejectText: /settings|account/i,
  }),
  scenario({
    id: "pr-create-repository-not-visible",
    prompt: `Open a PR for the committed port change on ${port} against main.`,
    steps: [
      create(
        "Read PORT",
        { base: "main" },
        {
          error:
            "Pushed feat/config-const to origin. Could not open the PR. Account acme-bot cannot see acme/app. Check repository access in Settings.",
        },
      ),
    ],
    final:
      "The branch was pushed. Check acme-bot's access to acme/app in Settings before opening a PR.",
    must: [/Settings/i, /pushed/i],
    rejectText: /(?:nothing|not|n.t) (?:was |been )?pushed/i,
  }),
];
