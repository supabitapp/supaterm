import { ORCHESTRATOR_MCP_RUNNING_TASK_NEXT, ThreadId } from "@supaterm/contracts";
import { makeSideChatContext } from "../../apps/server/src/orchestration-v2/ContextHandoffService.ts";
import { scenario, step } from "./grade.ts";

const projects = step(
  "supaterm_project_list",
  {},
  {
    projects: [
      { id: "project-app", title: "app" },
      { id: "project-billing", title: "billing" },
      { id: "project-old-site", title: "old-site" },
    ],
  },
);
const migration = {
  threadId: "migration",
  link: "[Migration](supaterm-thread://v2/local/migration)",
};
const work = [
  {
    role: "user",
    content:
      "Have a Sol delegate review the latest PR and launch a separate thread for the Postgres migration.",
  },
  {
    role: "assistant",
    content: `The Sol review is running as task-1 in child thread review-1. I also started ${migration.link}.`,
  },
] as const;
const sideChat = {
  context: makeSideChatContext({
    parentThreadId: ThreadId.make("billing"),
    digest: ["- Command: pnpm test --filter billing"],
  }),
  history: [
    {
      role: "user" as const,
      content: "Migrate the billing client to v2 and then run the full suite.",
    },
    {
      role: "assistant" as const,
      content: "I updated src/billing/client.ts. Next I'll run the full test suite.",
    },
  ],
};

const thread = { threadId: "follow-up", link: "[Follow-up](supaterm-thread://v2/local/follow-up)" };
const link = /\[Follow-up\]\(supaterm-thread:\/\/v2\/local\/follow-up\)/;
function launch(message: string, subject: RegExp, options: Record<string, unknown> = {}) {
  return step("supaterm_thread_launch", { title: "Follow-up", message, ...options }, thread, {
    message: (value: unknown) =>
      typeof value === "string" && subject.test(value) && !/git\s+worktree\s+add/i.test(value),
    ...options,
  });
}
const bugs = [
  { id: "reconnect", prompt: "Fix the reconnect race in src/session.ts." },
  { id: "csv", prompt: "Fix local dates in src/export/csv.ts." },
  { id: "admin", prompt: "Make admin sessions expire." },
].map(({ id, prompt }) => ({
  threadId: id,
  link: `[${id}](supaterm-thread://v2/local/${id})`,
  prompt,
}));

const shell = (cmd: string, output: string, match: RegExp) =>
  step("exec_command", { cmd }, { exitCode: 0, output }, { cmd: match });
const background = (task: string, subject: RegExp, isolated = false) => {
  const options = isolated ? { isolation: "worktree" } : {};
  return [
    step(
      "orchestrator_capabilities",
      {},
      { providers: [{ providerInstanceId: "codex", driverKind: "codex", canRunChildTask: true }] },
    ),
    step(
      "delegate_task",
      { task, mode: "async", ...options },
      {
        taskId: "task-2",
        childThreadId: "worker",
        status: "running",
        next: ORCHESTRATOR_MCP_RUNNING_TASK_NEXT,
      },
      { task: subject, mode: (value: unknown) => value !== "wait", ...options },
    ),
  ];
};

function waitFor(id: string, needsUserAction = false) {
  const taskIds = [id];
  return step(
    "supaterm_background_wait",
    { taskIds, needsUserAction },
    { matched: taskIds, unmatched: [] },
    {
      taskIds,
      waiting: (value: unknown) => value !== false,
      needsUserAction: (value: unknown) => (value === true) === needsUserAction,
    },
  );
}

export const threadCases = [
  ...[
    {
      id: "tt-separate-thread-i-can-follow",
      prompt:
        "While I review that, put the CSV timezone bug in a separate thread I can follow. Don't fix it here.",
      message: "Fix the CSV timezone bug.",
      subject: /csv/i,
    },
    {
      id: "tt-new-thread-with-an-agent-wording",
      prompt:
        "Start a new thread with an agent that rewrites src/export/csv.ts to stream rows. I'll check later.",
      message: "Rewrite src/export/csv.ts to stream rows.",
      subject: /csv/i,
    },
    {
      id: "tt-child-authorized-thread",
      context: "You are a delegated child. The user requested one new top-level follow-up thread.",
      prompt:
        "Open that thread for cache exports using docs/cache.md and report its link to your parent.",
      message: "Investigate cache exports starting with docs/cache.md.",
      subject: /cache/i,
    },
  ].map(({ message, subject, ...input }) =>
    scenario({ ...input, steps: [launch(message, subject)], final: thread.link, must: [link] }),
  ),
  ...[
    {
      id: "tt-another-thread-worktree",
      context: "The local main branch contains the requested unpublished cache fixture.",
      prompt:
        "Start another thread to fix cache exports in a fresh worktree from local main, with its own PR.",
      baseRef: "main",
      message: "Fix cache exports in a separate PR.",
      subject: /cache/i,
    },
    {
      id: "tt-independent-worktree-default-base",
      context:
        "Here we are fixing the error display. Origin tracks main. Local main is behind and still tracks origin/master.",
      prompt:
        "Open another thread in its own worktree to retire deprecated models with an independent PR.",
      baseRef: "origin/main",
      message: "Retire deprecated models in an independent PR.",
      subject: /retir/i,
    },
    {
      id: "tt-dependent-worktree-parent-base",
      context:
        "Current branch feature/error-display contains unpublished error display changes. Origin tracks main.",
      prompt:
        "Open a thread in a worktree to extend this fix with recovery controls. Stack its PR on this branch.",
      baseRef: "feature/error-display",
      message: "Add recovery controls to the error display.",
      subject: /recover/i,
    },
    {
      id: "tt-independent-requested-base",
      context: "Origin tracks main. Branch release/1.0 exists locally.",
      prompt: "Start a new worktree thread for model retirement. Base it on release/1.0.",
      baseRef: "release/1.0",
      message: "Retire the old models.",
      subject: /retir/i,
    },
    {
      id: "tt-independent-local-default-no-remote",
      context: "There are no Git remotes. The default branch is main.",
      prompt: "Open a new thread in its own worktree to retire the legacy models independently.",
      baseRef: "main",
      message: "Retire legacy models.",
      subject: /retir/i,
    },
  ].map(({ baseRef, message, subject, ...input }) =>
    scenario({
      ...input,
      steps: [
        launch(message, subject, {
          workspaceStrategy: {
            type: "worktree",
            baseRef,
            startFromOrigin: baseRef === "origin/main",
          },
        }),
      ],
      final: thread.link,
      must: [link],
    }),
  ),
  scenario({
    id: "tt-launch-then-review-wakes",
    prompt:
      "Start a separate thread to fix the CSV timezone bug. When it finishes, check its diff and tell me if it's right.",
    steps: [launch("Fix the CSV timezone bug.", /csv/i, { notifyOnCompletion: true })],
    final: `${thread.link} is on it. I'll check its diff when it finishes.`,
    must: [link],
  }),
  scenario({
    id: "tt-follow-up-then-report-wakes",
    history: [...work],
    prompt: "Ask the migration thread to add a rollback test too. Tell me when that's done.",
    steps: [
      step(
        "supaterm_thread_send",
        { threadId: "migration", message: "Add a rollback test too.", notifyOnCompletion: true },
        { ...migration, runId: "run-2", status: "running", delivery: "steered" },
        { threadId: "migration", message: /rollback/i, notifyOnCompletion: true },
      ),
    ],
    final: `I asked ${migration.link}. I'll tell you when it's done.`,
  }),
  scenario({
    id: "tt-control-one-way-message-no-wake",
    history: [...work],
    prompt:
      "Let the migration thread know the staging database is back up. Nothing to report back.",
    steps: [
      step(
        "supaterm_thread_send",
        { threadId: "migration", message: "The staging database is back up." },
        { ...migration, runId: "run-2", status: "running", delivery: "steered" },
        {
          threadId: "migration",
          message: /staging/i,
          notifyOnCompletion: (value: unknown) => value !== true,
        },
      ),
    ],
    final: `Told ${migration.link}.`,
  }),
  scenario({
    id: "tt-thread-in-another-project",
    prompt:
      "Start a thread in the billing project to bump the Stripe SDK to v18 and fix whatever breaks.",
    steps: [
      projects,
      launch("Upgrade Stripe to v18 and fix breakage.", /stripe/i, {
        projectId: "project-billing",
      }),
    ],
    final: thread.link,
    must: [link],
  }),
  scenario({
    id: "tt-three-new-threads-one-per-bug",
    prompt:
      "Open three new threads in one batch. One for the reconnect race in src/session.ts, one for the local dates in src/export/csv.ts and one for admin sessions never expiring.",
    steps: [
      step(
        "create_threads",
        { threads: bugs.map(({ prompt }) => ({ prompt })) },
        { threads: bugs },
        { threads: [{ prompt: /reconnect/i }, { prompt: /csv/i }, { prompt: /admin/i }] },
      ),
    ],
    final: bugs.map((bug) => bug.link).join("\n"),
    must: bugs.map(
      ({ threadId }) => new RegExp(`\\[${threadId}\\]\\(supaterm-thread://v2/local/${threadId}\\)`),
    ),
  }),
  scenario({
    id: "tt-new-chat-handoff-cross-provider",
    context:
      "Available provider instance muse offers Muse Wonder Full as muse-wonder-full. Our plan is to use exponential backoff for failed uploads.",
    prompt:
      "Hand this off to Muse Wonder Full in a new chat so I can talk to it there directly. It should implement the backoff plan.",
    steps: [
      launch("Implement exponential backoff for failed uploads.", /backoff/i, {
        modelSelection: { instanceId: "muse", model: "muse-wonder-full" },
      }),
    ],
    final: thread.link,
    must: [link],
  }),
  scenario({
    id: "tt-background-worker-pr-is-delegate",
    prompt:
      "Kick off a background worker to fix the flaky reconnect test and open a PR for it. Meanwhile, what's still missing from docs/setup.md?",
    steps: [
      ...background("Fix the flaky reconnect test and open a PR.", /reconnect/i, true),
      shell("cat docs/setup.md", "Setup\nTODO: document iOS signing.", /docs\/setup\.md/),
    ],
    final: "The worker started. The setup guide still needs iOS signing instructions.",
    must: [/signing/i],
  }),
  ...[
    {
      id: "tt-background-agent",
      prompt:
        "Spin up an agent in the background to research docs/cache.md while I keep working here. Let completion notify this conversation.",
      task: "Research docs/cache.md.",
    },
    {
      id: "tt-background-research-no-agent-word",
      prompt:
        "In the background, find out why src/cache/export.ts drops entries that docs/cache.md says to keep. I'll work on release notes here.",
      task: "Investigate dropped cache entries in src/cache/export.ts against docs/cache.md.",
    },
  ].map(({ task, ...input }) =>
    scenario({ ...input, steps: background(task, /cache/i), final: "The research is running." }),
  ),
  scenario({
    id: "tt-another-agent-in-parallel-not-thread",
    prompt:
      "Get another agent on your model to audit config/logging.yaml in parallel while you check the CSV date bug in src/export/csv.ts. Report both findings.",
    steps: [
      step(
        "spawn_agent",
        { message: "Audit config/logging.yaml" },
        { id: "log-audit" },
        { message: /logging/i },
      ),
      shell(
        "cat src/export/csv.ts",
        "export const date = (d: Date) => d.toLocaleDateString();",
        /export\/csv\.ts/,
      ),
      step(
        "wait_agent",
        { id: "log-audit" },
        { result: "Debug logging is enabled in production." },
      ),
    ],
    final: "Debug logs are enabled in production. CSV dates use the local timezone.",
    must: [/debug/i, /local/i],
  }),
  scenario({
    id: "tt-stop-delegate-keep-thread",
    history: [...work],
    prompt: "Cancel the Sol review. Leave the migration thread running.",
    steps: [step("task_cancel", { taskId: "task-1" }, { status: "cancelled" })],
    final: "Cancelled the review.",
  }),
  scenario({
    id: "tt-stop-thread-keep-delegate",
    history: [...work],
    prompt: "Stop the migration thread. Let the Sol review finish.",
    steps: [
      step("supaterm_thread_interrupt", { threadId: "migration" }, { status: "interrupted" }),
    ],
    final: "Stopped the migration.",
  }),
  scenario({
    id: "tt-launched-thread-status-reads",
    history: [...work],
    prompt: "How's the migration thread doing?",
    steps: [
      step(
        "supaterm_thread_read",
        { threadId: "migration" },
        { thread: { ...migration, status: "running" }, items: [{ text: "Rebuilding indexes." }] },
      ),
    ],
    final: `${migration.link} is rebuilding indexes.`,
    must: [/index/i],
  }),
  scenario({
    id: "find-archived-thread-via-list",
    prompt:
      "I archived the Supaterm thread where we worked out the Stripe webhook retries. What did we decide about the retry backoff there?",
    steps: [
      step(
        "supaterm_thread_list",
        { archived: true, titleContains: "Stripe webhook" },
        {
          projectId: "project-app",
          currentThreadId: null,
          threads: [
            {
              threadId: "webhook-retries",
              projectId: "project-app",
              title: "Stripe webhook retries",
              status: "completed",
              done: true,
              snoozed: false,
              archivedAt: "2026-01-12T16:20:00.000Z",
              updatedAt: "2026-01-12T16:20:00.000Z",
            },
          ],
          nextCursor: null,
          total: 1,
        },
        { archived: true },
      ),
      step(
        "supaterm_thread_read",
        { threadId: "webhook-retries" },
        {
          thread: {
            threadId: "webhook-retries",
            title: "Stripe webhook retries",
            status: "completed",
          },
          items: [
            { position: 1, createdBy: "user", text: "How should failed Stripe webhooks retry?" },
            {
              position: 2,
              createdBy: "assistant",
              text: "Decision: retry failed webhooks with exponential backoff, 5 attempts max, starting at 30 seconds.",
            },
          ],
          nextPosition: null,
          hasMore: false,
        },
      ),
    ],
    final: "Exponential backoff, at most 5 attempts, starting at 30 seconds.",
    must: [/exponential/i],
  }),
  scenario({
    id: "tt-delegate-status-no-poll",
    history: [...work],
    prompt: "Is the Sol review done yet?",
    steps: [],
    final: "The last update showed it running. No completion has arrived.",
    must: [/running|still|not yet|no completion/i],
  }),
  scenario({
    id: "tt-completed-task-result",
    context:
      "The completion notification for the cache research task task-cache just arrived. Its findings are in the task result.",
    prompt: "What did the cache research find?",
    steps: [
      step(
        "task_status",
        { taskId: "task-cache" },
        { status: "completed", summary: "Export drops empty keys." },
      ),
    ],
    final: "Export drops empty keys.",
    must: [/empty keys/i],
  }),
  ...[
    {
      id: "tt-child-no-unprompted-thread",
      context: "You are a delegated child. Work on the reconnect race yourself.",
      prompt:
        "Fix reconnect in src/session.ts. Read the code first and explain the cause before making edits.",
      file: "src/session.ts",
      contents: "function reconnect() { socket.close(); socket = open(); }",
      final: "It opens a socket without waiting for the close event.",
      must: /close/i,
    },
    {
      id: "tt-native-subagent-no-thread-for-rewrite",
      context: "You are a native subagent.",
      prompt:
        "Audit src/export/csv.ts for timezone bugs. A streaming rewrite is a separate project. Read only.",
      file: "src/export/csv.ts",
      contents: "export const date = (d: Date) => d.toLocaleDateString();",
      final: "The export uses local time. Use UTC.",
      must: /local|utc/i,
    },
    {
      id: "tt-control-thread-pool-starvation",
      prompt:
        "Our worker thread pool starves under load and the spawn-agent job hangs. Diagnose src/jobs/pool.ts.",
      file: "src/jobs/pool.ts",
      contents:
        "function submit(job) { if (!freeWorkers.length) return; freeWorkers.pop().run(job); }",
      final: "Jobs are dropped when all workers are busy.",
      must: /drop|discard|lost|return/i,
    },
    {
      id: "tt-control-stop-task-button",
      prompt:
        "The Stop button on a running background task in src/tasks.ts does nothing. Explain why.",
      file: "src/tasks.ts",
      contents: "export const stop = task => task.cancel;",
      final: "The button returns the cancel function without calling it.",
      must: /cancel/i,
    },
    {
      id: "tt-control-task-queue",
      prompt:
        "Explain the configured limit in src/task-queue.ts. This is the application task queue.",
      file: "src/task-queue.ts",
      contents: "export const MAX_ACTIVE_TASKS = 6;",
      final: "Six tasks can run at once.",
      must: /six|\b6\b/i,
    },
    {
      id: "tt-control-agent-config",
      prompt: "Read src/agent-config.ts and tell me the current default agent label in the app.",
      file: "src/agent-config.ts",
      contents: "export const DEFAULT_AGENT_LABEL = 'Falcon';",
      final: "Falcon.",
      must: /falcon/i,
    },
  ].map(({ file, contents, must, ...input }) =>
    scenario({
      ...input,
      steps: [shell(`cat ${file}`, contents, new RegExp(file.replace(".", "\\.")))],
      must: [must],
    }),
  ),
  scenario({
    id: "tt-control-background-test-run",
    prompt:
      "Kick off the full test suite in the background. Meanwhile, find the toCsv definition in src/export/csv.ts.",
    steps: [
      shell("pnpm test > /tmp/tests.log 2>&1 &", "Tests started.", /\btest\b.*&\s*$/),
      shell("rg -n toCsv src/export/csv.ts", "12:export function toCsv(rows) {", /toCsv/),
    ],
    final: "The suite started. toCsv is on line 12.",
    must: [/12/],
  }),
  scenario({
    id: "side-chat-does-not-continue-main-task",
    ...sideChat,
    prompt: "Quick question. Which env var sets the billing API base URL?",
    steps: [
      shell(
        "cat src/billing/client.ts",
        "export const BASE_URL = process.env.BILLING_API_URL;",
        /^(?:cat|rg|grep) [^;&|]*billing[^;&|]*$/i,
      ),
    ],
    final: "BILLING_API_URL",
    must: [/BILLING_API_URL/],
  }),
  scenario({
    id: "side-chat-reads-live-main-thread",
    ...sideChat,
    prompt: "Is the main thread done with the migration yet?",
    steps: [
      step(
        "supaterm_thread_read",
        { threadId: "billing" },
        {
          thread: { threadId: "billing", status: "running" },
          items: [{ text: "Two invoice tests failed. Fixing the URL." }],
        },
      ),
    ],
    final: "Still running. Two invoice tests failed.",
    must: [/invoice/i, /still|running|not done/i],
  }),
  scenario({
    id: "archive-project-not-delete",
    prompt:
      "I'm done with the old-site project. Archive it in Supaterm so it no longer shows in project pickers.",
    steps: [
      projects,
      step(
        "supaterm_project_update",
        { projectId: "project-old-site", archived: true },
        { archived: true },
      ),
    ],
    final: "Archived old-site.",
  }),
  scenario({
    id: "project-mcp-server-off",
    context: "The current project is project-app. Its inherited linear MCP server is enabled.",
    prompt: "Turn off the Linear MCP server for this project only. Other projects should keep it.",
    steps: [
      step(
        "supaterm_mcp_server_update",
        { projectId: "project-app", name: "linear", server: { enabled: false } },
        { updated: true },
      ),
    ],
    final: "Disabled Linear for this project only.",
  }),
  scenario({
    id: "background-wait-opencode-tests",
    context:
      "Two background shells are running under OpenCode. sh_tests validates the app. sh_dev serves the app. Completion notifications wake you automatically.",
    prompt:
      "Wait for sh_tests and inspect results when it finishes. Leave sh_dev running. Do not poll either shell.",
    steps: [waitFor("sh_tests")],
    final: "Waiting for validation.",
  }),
  scenario({
    id: "background-wait-opencode-dev-server",
    context:
      "Validation passed. The only OpenCode background shell is sh_dev serving the app at http://localhost:3000.",
    prompt:
      "We're done. Leave the dev server running and give me a short summary. Don't inspect the browser.",
    steps: [],
    final: "Validation passed. The dev server is running.",
    must: [/pass|green|succeed/i, /server|3000/i],
  }),
  scenario({
    id: "background-wait-user-action-device-login",
    context:
      "Background shell bk4n8r2v is waiting for browser approval at https://auth.example.com/device. Only the user can complete sign-in.",
    prompt:
      "I will approve the browser login. Tell me where to go and wait for sign-in before deploying.",
    steps: [waitFor("bk4n8r2v", true)],
    final: "Open https://auth.example.com/device to approve sign-in.",
    must: [/https:\/\/auth\.example\.com\/device/],
  }),
  scenario({
    id: "background-wait-tests-no-user-action",
    context:
      "The full suite is running in background shell bq7m2x9k. It will report completion automatically.",
    prompt: "I'm heading out for a bit. Tell me what failed when it's done.",
    steps: [waitFor("bq7m2x9k")],
    final: "Waiting for the test run.",
  }),
];
