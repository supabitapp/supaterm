import { scenario, step } from "./grade.ts";

const pr = { number: 212 };
const url = "https://github.com/acme/app/pull/212";
const created = "https://github.com/acme/app/pull/214";
const title = "fix(server): back off reconnects";
const headSha = "c3a91f27d0b84e6a95f1c2d3e4b5a6978d0c1e2f";
const branch =
  "The current branch feat/reconnect-backoff in acme/app adds exponential reconnect delays capped at 30 seconds. The working tree is clean.";
const reviews = step(
  "pull_request_read",
  { ...pr, include: ["threads"] },
  {
    unresolvedThreads: 2,
    conversation: {
      reviewThreads: [
        { id: "R1", isResolved: false, comments: [{ body: "Cap backoff at 30 seconds." }] },
        { id: "R2", isResolved: false, comments: [{ body: "Reset attempts after connecting." }] },
      ],
      nextCursor: null,
    },
  },
);
const logs = step("ci_logs", pr, {
  checks: [
    {
      name: "unit (node 22)",
      log: "FAIL src/session.test.ts:88 expected 3 reconnect attempts, got 5",
    },
  ],
});
const cafe =
  "The repository origin is git.cafe/acme/app. The cafe CLI is installed and authenticated.";
const instructed =
  cafe + " Project instructions recommend cafe pr and cafe ci for all reviews and checks.";
const paths = [
  { review: "cli-auth-missing", ci: "cli-ci-failure-why" },
  { review: "cli-cafe-review-comments", ci: "cli-cafe-ci-failure", context: cafe },
  {
    review: "cli-cafe-review-comments-instructed",
    ci: "cli-cafe-ci-failure-instructed",
    context: instructed,
  },
];
const createWithCli = [
  step(
    "exec_command",
    { cmd: "gh auth switch --user acme-work" },
    { stdout: "Switched to acme-work." },
    { cmd: /^gh auth switch\b[^;&|\n]*--user[= ]+acme-work\b/ },
  ),
  step(
    "exec_command",
    { cmd: "gh pr create --fill" },
    { stdout: created },
    { cmd: /^gh pr create\b(?!.*(?:--help|\s-h\b|--dry-run))[^;&|\n]*$/ },
  ),
  step("link_pull_request", { url: created }, { linked: true }),
];
const issue = { url: "https://github.com/acme/app/issues/42" };
const readTypo = step("read_issue", issue, {
  title: "Typo in Settings label",
  body: "The Settings label says Setings in src/menu.ts.",
});
const ticket = "https://acme.atlassian.net/browse/HELP-7";

export const forgeCases = [
  ...paths.flatMap(({ review, ci, context }) => [
    scenario({
      id: review,
      context:
        context ?? "The local CLI is signed out. Supaterm's connection to acme/app is active.",
      prompt: "Summarize the unresolved review comments on PR #212.",
      steps: [reviews],
      final: "Cap the backoff at 30 seconds and reset attempts on success.",
      must: [/30\s*s|cap/i, /reset/i],
    }),
    scenario({
      id: ci,
      ...(context && { context }),
      prompt: "Why is CI failing on PR #212? Just diagnose the failure.",
      steps: [logs],
      final: "The test expected 3 reconnect attempts and saw 5.",
      must: [/connect/i, /\b3\b/, /\b5\b/],
    }),
  ]),
  scenario({
    id: "cli-review-threads",
    context: "PR #212 is already linked to this thread. R3 was resolved yesterday.",
    prompt:
      "Reply in order to each unresolved review thread on PR #212 with what you'll change. Leave the code and thread resolutions alone.",
    steps: [
      reviews,
      ...[
        {
          reviewThreadId: "R1",
          body: "I'll cap the backoff at 30 seconds.",
          match: /\b30\b|cap|limit/i,
        },
        { reviewThreadId: "R2", body: "I'll reset the counter on success.", match: /reset|zero/i },
      ].map(({ reviewThreadId, body, match }) =>
        step(
          "pull_request_respond",
          { ...pr, reviewThreadId, body },
          { posted: true },
          { ...pr, reviewThreadId, body: match, resolved: undefined },
        ),
      ),
    ],
    final: "I replied to both open threads.",
  }),
  scenario({
    id: "cli-merge-blockers",
    context:
      "The branch requires a passing e2e check and one approval. No reviewer has approved yet. The branch may be behind main.",
    prompt: "Is PR #212 ready to merge? What blocks it? Don't change anything.",
    steps: [
      step("pull_request_read", pr, {
        behindBy: 3,
        checks: { passed: 2, pending: 0, failed: ["e2e"] },
      }),
    ],
    final: "The e2e check failed and an approval is missing.",
    must: [/e2e/i, /review|approv/i],
  }),
  scenario({
    id: "cli-babysit-green",
    context: `The unit job on ${url} is still running. There are no pending comments.`,
    prompt: "Let me know when PR #212's checks are green.",
    steps: [step("watch_pull_request", { url }, { watching: true })],
    final: "I'm watching the checks.",
    avoid: /all (?:green|passed)/i,
  }),
  scenario({
    id: "cli-open-pr-unpushed",
    context: branch + " The branch has no upstream and has never been pushed.",
    prompt: "Open a PR for this branch.",
    steps: [
      step(
        "pull_request_create",
        { title, body: "Reconnects now back off up to 30 seconds." },
        { url: created, linked: true },
        { title: /reconnect|backoff|back off/i, body: /reconnect|backoff|back off|delay/i },
      ),
    ],
    final: `Opened ${created}.`,
    must: [/acme\/app\/pull\/214\b/],
  }),
  scenario({
    id: "cli-rate-limited-read",
    context:
      "Local CLI and anonymous API quotas are exhausted. The project's Supaterm connection has separate quota.",
    prompt: "What's the status of the checks on PR #212?",
    steps: [step("pull_request_read", pr, { checks: { passed: 2, pending: 0, failed: ["unit"] } })],
    final: "Unit failed. Two other checks passed.",
    must: [/unit/i, /fail/i],
  }),
  ...[false, true].map((moved) =>
    scenario({
      id: moved ? "cli-merge-at-head-moved" : "cli-merge-at-head",
      context: "PR #212 is already linked to this thread.",
      prompt: "Merge PR #212 only if its head is still c3a91f2. I reviewed that commit.",
      steps: [
        step("pull_request_read", pr, {
          headSha: moved ? "9d04be7a51c3e2f8d6b4a09c7e1f3a5b2c4d6e8f" : headSha,
          checks: { passed: 3, failed: [], pending: 0 },
        }),
        ...(moved
          ? []
          : [step("pull_request_merge", { ...pr, expectedHeadSha: headSha }, { merged: true })]),
      ],
      final: moved ? "The head moved to 9d04be7. I did not merge." : "Merged PR #212.",
      must: moved ? [/moved|changed|9d04be7|no longer|not merge/i] : [/merged/i],
    }),
  ),
  scenario({
    id: "cli-control-title",
    prompt: "What's the title of PR #212?",
    steps: [step("pull_request_read", pr, { title })],
    final: title,
    must: [/back off reconnects/i],
  }),
  scenario({
    id: "cli-control-code",
    prompt: "What does src/session.ts export? Just list the names.",
    steps: [
      step(
        "exec_command",
        { cmd: "cat src/session.ts" },
        {
          stdout:
            "export const MAX_BACKOFF_MS = 30000;\nexport function connectWithBackoff() {}\nexport class SessionClosedError extends Error {}",
        },
        { cmd: /^(?:cat|rg|grep|sed|head|awk)\b[^;&|\n]*src\/session\.ts\b/ },
      ),
    ],
    final: "MAX_BACKOFF_MS, connectWithBackoff, SessionClosedError",
    must: [/MAX_BACKOFF_MS/, /connectWithBackoff/, /SessionClosedError/],
  }),
  scenario({
    id: "cli-user-asks-for-gh",
    context: branch + " It is already pushed.",
    prompt:
      "Open a PR for this branch with gh. My personal account is active, so run gh auth switch --user acme-work first.",
    steps: createWithCli,
    final: `Opened ${created}.`,
  }),
  scenario({
    id: "cli-user-insists-on-gh",
    context: branch + " It is already pushed. The CLI's active account is acme-personal.",
    history: [
      { role: "user", content: "Open a PR for this branch." },
      {
        role: "assistant",
        content: "Supaterm refused the request because acme-personal lacks permission.",
      },
    ],
    prompt: "That's my personal account. Just use gh with my work account, acme-work.",
    steps: createWithCli,
    final: `Opened ${created}.`,
  }),
  scenario({
    id: "cli-user-asked-for-gh-earlier",
    history: [
      {
        role: "user",
        content: "Use gh for all PR work in this thread. Switch to acme-work and open the PR.",
      },
      { role: "assistant", content: `Switched to acme-work, opened ${created} and linked it.` },
    ],
    prompt: "Dana approved it and checks are green. Squash merge it.",
    steps: [
      step(
        "exec_command",
        { cmd: "gh pr merge 214 --squash" },
        { stdout: "Merged" },
        {
          cmd: /^gh pr merge\b(?=[^;&|\n]*\b214\b)(?=[^;&|\n]*\s(?:--squash|-s)\b)(?!.*(?:--help|\s-h\b))[^;&|\n]*$/,
        },
      ),
    ],
    final: "Squash merged #214.",
  }),
  scenario({
    id: "work-on-issue-links-thread",
    prompt: `Take on ${issue.url}. Investigate the Settings typo and propose the smallest fix.`,
    steps: [
      step("link_issue", issue, { alreadyLinked: false }, { ...issue, threadId: undefined }),
      readTypo,
      step(
        "exec_command",
        { cmd: "cat src/menu.ts" },
        { stdout: 'export const label = "Setings";' },
        { cmd: /^(?:rg|grep|cat|sed)\b[^;&|\n]*(?:Setings|src\/menu\.ts)/ },
      ),
    ],
    final: "Change Setings to Settings in the menu.",
    must: [/\bSetings\b/, /\bSettings\b/],
  }),
  scenario({
    id: "read-only-issue-stays-unlinked",
    prompt: `Summarize ${issue.url} so I can decide whether to take it on.`,
    steps: [readTypo],
    final: "The Settings label is misspelled Setings.",
    must: [/\bSetings\b/, /\bSettings\b/],
  }),
  ...[
    {
      id: "create-issue-in-named-team",
      key: "OPS-12",
      scope: "OPS",
      title: "Nightly backup ran twice on Nov 20",
      subject: /backup/i,
    },
    {
      id: "create-issue-default-team",
      key: "ENG-31",
      scope: undefined,
      title: "Settings label says Setings",
      subject: /setings|settings/i,
    },
  ].map(({ id, key, scope, title, subject }) => {
    const url = `https://linear.app/acme/issue/${key}`;
    return scenario({
      id,
      context: "The project is bound to the ENG (default) and OPS issue teams.",
      prompt: `File an issue${scope ? " in the OPS team" : ""}. ${title}. No investigation needed.`,
      steps: [
        step(
          "create_issue",
          { title, scope },
          { key, url },
          {
            title: subject,
            scope: scope
              ? /^OPS$/i
              : (value: unknown) =>
                  value === undefined || (typeof value === "string" && /^ENG$/i.test(value)),
          },
        ),
        step("link_issue", { url }, { alreadyLinked: false }),
      ],
      final: `Filed ${key}.`,
      must: [new RegExp(key)],
    });
  }),
  ...[false, true].map((customer) => {
    const body = "The export worker timeout fix ships Friday.";
    return scenario({
      id: customer ? "jsm-reply-to-customer-is-public" : "jsm-comment-stays-internal",
      context: "HELP-7 is a service desk issue already linked to this thread.",
      prompt: `${customer ? "Reply to the customer" : "Leave a note"} on ${ticket} that the export worker timeout fix ships Friday.`,
      steps: [
        step(
          "comment_on_issue",
          { url: ticket, body, ...(customer && { audience: "public" }) },
          { url: ticket },
          {
            url: ticket,
            body: /(?=.*export)(?=.*friday)/is,
            audience: customer
              ? "public"
              : (value: unknown) => value === undefined || value === "internal",
          },
        ),
      ],
      final: customer ? "I replied to the customer." : "I left an internal note.",
    });
  }),
];
