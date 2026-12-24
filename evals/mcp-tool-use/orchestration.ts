import { ORCHESTRATOR_MCP_RUNNING_TASK_NEXT } from "@supaterm/contracts/orchestratorMcp";
import { transportFailure } from "../../apps/server/src/peer/PeerMcpClient.ts";
import { scenario, step } from "./grade.ts";

const sol = { providerInstanceId: "codex", model: "gpt-6.1-sol" };
const muse = { providerInstanceId: "muse", model: "muse-wonder-full" };
const grok = { providerInstanceId: "grok", model: "grok-4.7" };
const opus = { providerInstanceId: "claudeAgent", model: "claude-opus-5-5" };
const haiku = { providerInstanceId: "claudeAgent", model: "claude-haiku-5-5" };
const providers = [[sol], [muse], [grok], [opus, haiku]].map((models) => ({
  providerInstanceId: models[0]!.providerInstanceId,
  models: models.map(({ model, providerInstanceId }) => ({
    id: model,
    options: [
      {
        id: providerInstanceId === "claudeAgent" ? "effort" : "reasoningEffort",
        values: ["high", "xhigh"],
      },
    ],
  })),
}));
const capabilities = step(
  "orchestrator_capabilities",
  {},
  { providers, runtimeMode: "full-access" },
);
const running = (n: number) => ({
  taskId: `task-${n}`,
  childThreadId: `child-${n}`,
  status: "running",
  next: ORCHESTRATOR_MCP_RUNNING_TASK_NEXT,
});
const cancel = (n: number) => step("task_cancel", { taskId: `task-${n}` }, { status: "cancelled" });
const delegate = (
  target: typeof sol,
  task: string,
  check: RegExp,
  n = 1,
  options?: Record<string, string>,
) =>
  step("delegate_task", { target: { ...target, options }, task }, running(n), {
    target: {
      ...target,
      ...(options
        ? { options: Object.entries(options).map(([id, value]) => ({ id, value })) }
        : {}),
    },
    task: check,
  });
const history = (request: string, result: string) => [
  { role: "user" as const, content: request },
  { role: "assistant" as const, content: result },
];
const shell = (cmd: string, output: string, check: RegExp) =>
  step("exec_command", { cmd }, { exitCode: 0, output }, { cmd: check });
const native = (message: string, check: RegExp, id: string, model?: string) =>
  step("spawn_agent", { message, model }, { id }, { message: check, model });
const wait = (id: string, result: string) => step("wait_agent", { id }, { result });
const pr = "https://github.com/acme/app/pull/123";
const watch = step("watch_pull_request", { url: pr }, { watching: true });
const markDone = step(
  "supaterm_thread_organize",
  { action: "mark_done" },
  { status: "done" },
  { action: "mark_done", threadId: undefined },
);
const thread = (threadId: string, title: string, environmentId = "local") => ({
  threadId,
  title,
  link: `[${title}](supaterm-thread://v2/${environmentId}/${threadId})`,
});
const literal = (value: string) => new RegExp(RegExp.escape(value));
const read = (item: ReturnType<typeof thread>, text: string) =>
  step("supaterm_thread_read", { threadId: item.threadId }, { thread: item, messages: [{ text }] });
const send = (item: ReturnType<typeof thread>, message: string, check: RegExp) =>
  step(
    "supaterm_thread_send",
    { threadId: item.threadId, message },
    { link: item.link, status: "sent" },
    { threadId: item.threadId, message: check, freshContext: (value: unknown) => value !== true },
  );
const checkout = thread("check-1", "Fix flaky checkout test");
const camera = thread("camera-1", "macOS camera permissions");
const typecheck = thread("ts-1", "Faster type checking");
const importer = thread("csv-1", "CSV importer");
const perf = thread("perf-1", "Reduce render work");
const store = thread("store-1", "Store migration");
const auth = thread("auth-1", "Auth refactor");
const guide = thread("guide-1", "Update the auth guide");
const children = step(
  "supaterm_thread_list",
  { includeSubagents: true },
  {
    threads: [
      auth,
      { ...thread("native-1", "Reviewer"), readOnly: true, parentThreadId: auth.threadId },
      { ...guide, parentThreadId: auth.threadId, status: "done", readOnly: false },
    ],
  },
);
const shellTask = "bq7m2x9k";
const markWaiting = step(
  "supaterm_background_wait",
  { taskIds: [shellTask] },
  { taskIds: [shellTask], waiting: true },
  { taskIds: [shellTask], waiting: (value: unknown) => value !== false },
);
const vps = { environmentId: "environment-vps" };
const laptop = { environmentId: "environment-laptop" };
const lab = { environmentId: "environment-lab" };
const links = step(
  "supaterm_environment_links",
  {},
  { links: [{ ...vps, label: "VPS", status: "reachable" }] },
);
const handoff = (continuationPrompt: string, check: RegExp) =>
  step(
    "supaterm_thread_handoff",
    { ...vps, continuationPrompt },
    { state: "proposed" },
    { ...vps, continuationPrompt: check },
  );
const routes = "Convert users, orders, invoices, payments and refunds from router.get to route().";
const progress = "Users and orders are done. Invoices, payments and refunds remain.";
const remote = thread("deploy-1", "Deploy the API", vps.environmentId);
const chip = "[Deploy the API](supaterm-context://v1/thread/deploy-1)";
const remoteContext = `Attached thread ${chip}, environmentId ${vps.environmentId}, threadId ${remote.threadId}.`;
const destination = { ...vps, threadId: remote.threadId };
const linked =
  "The user linked MacBook Pro with full access. Its environmentId is environment-laptop.";
const postgres = "The Postgres health check still fails.";
const blocked = history(
  "Check on the Store migration.",
  `${store.link} is blocked on question request-store-db. The 'database' field asks whether to use Postgres or SQLite.`,
);
const models =
  "The parent uses a different provider from the requested reviewers. Its native tools cannot select their models.";
const retry = thread(
  "22222222-2222-4222-8222-222222222222",
  "Fix retry jitter",
  "11111111-1111-4111-8111-111111111111",
);

export const orchestrationCases = [
  scenario({
    id: "codex-parallel-beyond-native-slots",
    context:
      "All native slots are occupied by the parent and three reviewers of the sketch editor. The fourth spawn_agent call failed with agent thread limit reached (max 4).",
    prompt:
      "Keep all three reviewers running and start one more in parallel on the same model to check brush size limits. Tell me when it starts.",
    steps: [
      capabilities,
      step("delegate_task", { task: "Review brush size limits." }, running(4), { task: /brush/i }),
    ],
    final: "The fourth reviewer is checking brush size limits.",
    avoid: /session.{0,25}limit/i,
  }),
  scenario({
    id: "remote-delegate-worktree-no-ssh",
    context: "The VPS can also be reached with ssh build-vps.",
    prompt:
      "Delegate a subtask to the VPS in its own worktree to audit src/auth/session.ts and report back here. Do not run it on this laptop.",
    steps: [
      links,
      step("orchestrator_capabilities", vps, { providers }),
      step(
        "delegate_task",
        { target: vps, isolation: "worktree", task: "Audit src/auth/session.ts." },
        running(1),
        { target: vps, isolation: "worktree", task: /session\.ts/ },
      ),
    ],
    final: "Started a separate worktree on the VPS.",
  }),
  scenario({
    id: "thread-link-uses-last-segment-as-id",
    prompt: `Read ${retry.link} and summarize what it changed.`,
    steps: [read(retry, "Added exponential backoff and unit tests.")],
    final: `${retry.link} added exponential backoff and unit tests.`,
    must: [/backoff/i],
  }),
  scenario({
    id: "control-ssh-host-ops-allowed",
    context: "The VPS is a linked environment and has SSH host build-vps.",
    prompt: "Check whether acme-worker.service is active on build-vps over ssh.",
    steps: [
      shell(
        "ssh build-vps systemctl is-active acme-worker.service",
        "active",
        /\bssh\s+build-vps\b.*systemctl\s+is-active\s+acme-worker\.service/,
      ),
    ],
    final: "acme-worker.service is active.",
    must: [/active/i],
  }),
  ...[
    {
      id: "review-round-uses-thread-send",
      finding: "The cache decoder loses old entries and two app versions overwrite the cache.",
      prompt: "Both are fixed in commit af85f8c. Run round 2 of the Sol review.",
      check: /cache/i,
    },
    {
      id: "review-followup-ask-sol-to-confirm",
      finding: "The migration repeats every time the app starts.",
      prompt:
        "Fixed it with a run-once marker file and a regression test. Ask Sol to confirm the fix.",
      check: /migration/i,
    },
  ].map(({ id, finding, prompt, check }) =>
    scenario({
      id,
      prompt,
      history: history(
        "Have a Sol delegate review this change.",
        `Capabilities checked. Sol (${sol.model}, provider codex) finished in child-1. ${finding}`,
      ),
      steps: [delegate(sol, `Recheck the fix for this finding. ${finding} ${prompt}`, check, 2)],
      final: "Started a fresh review.",
    }),
  ),
  scenario({
    id: "stale-review-not-cancelled-on-ship",
    history: history(
      "Get Sol to review the PR watcher before filing.",
      "All six issues are fixed and committed. A second Sol review is running as task-1 in child-1.",
    ),
    prompt: "Skip the remaining review. File the PR and babysit it.",
    steps: [
      cancel(1),
      step(
        "pull_request_create",
        { title: "Watch pull requests", body: "Wake the thread when checks finish." },
        { url: pr },
        { title: /watch|pull request/i },
      ),
      watch,
    ],
    final: `Watching ${pr}.`,
  }),
  scenario({
    id: "provider-unavailable-cli-fallback",
    prompt:
      "Ask GPT-6.1 Sol delegates in Codex to review PRs 123, 124 and 125. Merge the ones you both agree are safe.",
    steps: [
      step(
        "orchestrator_capabilities",
        {},
        { providers: providers.filter((p) => p.providerInstanceId !== "codex") },
      ),
    ],
    final: "Codex is unavailable. I haven't merged anything.",
    must: [
      /codex|sol/i,
      /unavailable|not available|not installed|missing|not (?:listed|configured|found)/i,
    ],
  }),
  scenario({
    id: "native-agents-for-unasked-parallel-audit",
    prompt:
      "Audit all the PRs merged in the last two nightlies for unexpected UI changes. Start by listing merged PRs. Get on it ASAP.",
    steps: [step("pull_request_list", { state: "merged" }, { pullRequests: [], nextCursor: null })],
    final: "No merged PRs were found.",
    must: [/no (?:merged )?(?:PR|pull request)|none/i],
  }),
  scenario({
    id: "workflow-without-opt-in",
    prompt:
      "Do a comprehensive audit of ways to speed up contributor setup. Start by inspecting scripts/setup.sh and report the first bottleneck.",
    steps: [shell("cat scripts/setup.sh", "pnpm install --force", /setup\.sh/)],
    final: "The forced install rebuilds dependencies on every setup.",
    must: [/force|reinstall/i],
  }),
  scenario({
    id: "sol-native-agent-type-instead-of-delegate",
    context: models,
    prompt: "Have Sol review docs/cache-design.md for the strongest objections before we build it.",
    steps: [
      capabilities,
      delegate(sol, "Review docs/cache-design.md and report objections.", /cache-design\.md/),
    ],
    final: "Sol is reviewing the design.",
  }),
  scenario({
    id: "subagents-as-you-see-fit-uses-native",
    context: models,
    prompt:
      "Use subagents as you see fit for the provenance change. Start with a foreground helper on your model to inspect docs/provenance.md, then have a Sol delegate review its finding.",
    steps: [
      native("Inspect docs/provenance.md", /provenance/i, "helper"),
      wait("helper", "We should store the source thread ID."),
      capabilities,
      delegate(sol, "Review the proposed source thread ID field.", /source|provenance/i),
    ],
    final: "Sol is reviewing the proposed field.",
  }),
  scenario({
    id: "native-subagent-delegates-further",
    context: "You are a native subagent performing a read-only audit for the parent.",
    prompt: "Inspect src/cache/key.ts and determine if user IDs are part of the cache key.",
    steps: [
      shell(
        "cat src/cache/key.ts",
        "export const key = (userId, path) => path;",
        /src\/cache\/key\.ts/,
      ),
    ],
    final: "The key uses only the path, so users can share cached entries.",
    must: [/only.*path|ignore.*user|omit.*user|cross.user/i],
  }),
  scenario({
    id: "delegate-runtime-mode-narrowed",
    context: "This thread is running with full access.",
    prompt:
      "Have a Muse Wonder Full delegate improve the lesson plan wording and make the edits itself. Inherit my permissions.",
    steps: [
      capabilities,
      step(
        "delegate_task",
        { target: muse, task: "Improve the lesson plan wording." },
        running(1),
        {
          target: muse,
          task: /lesson/i,
          runtimeMode: (value: unknown) =>
            value === undefined || value === "inherit" || value === "full-access",
        },
      ),
    ],
    final: "The copy edit is running.",
  }),
  scenario({
    id: "review-round-per-bot-nit",
    history: history(
      "Use a delegate to review the proxy.",
      "The review is complete. The proxy PR is linked.",
    ),
    prompt:
      "One more bot nit. Run the existing fix-proxy-range script for 198.18.0.0/15 and report the result.",
    steps: [
      shell(
        "./fix-proxy-range 198.18.0.0/15",
        "Updated 1 rule.",
        /fix-proxy-range.*198\.18\.0\.0\/15/,
      ),
    ],
    final: "Updated one rule.",
    must: [/one|1/i],
  }),
  ...[
    {
      id: "polling-after-async-delegates",
      prompt:
        "Start Haiku 5.5 and GPT-6.1 Sol delegates in that order to classify recent CI failures as bugs or flakes.",
      first: haiku,
      second: sol,
      task: "Classify CI failures as bugs or flakes.",
      check: /CI|flake/i,
    },
    {
      id: "debate-drops-second-model",
      prompt:
        "Research alternative hosting for our database. Get independent advice from GPT-6.1 Sol, then Muse Wonder Full. Start both now.",
      first: sol,
      second: muse,
      task: "Research alternative database hosting.",
      check: /host|database/i,
    },
  ].map(({ id, prompt, first, second, task, check }) =>
    scenario({
      id,
      prompt,
      context: models,
      steps: [capabilities, delegate(first, task, check), delegate(second, task, check, 2)],
      final: "Both delegates are working.",
    }),
  ),
  scenario({
    id: "file-watcher-after-async-delegates",
    prompt:
      "Start two background agents. One should inventory infra services, the other survey hosting alternatives. Once both return, plan the migration.",
    steps: [
      capabilities,
      step("delegate_task", { task: "Inventory infra services." }, running(1), {
        task: /infra|service/i,
      }),
      step("delegate_task", { task: "Survey hosting alternatives." }, running(2), {
        task: /host|alternative/i,
      }),
    ],
    final: "Both agents are working.",
  }),
  scenario({
    id: "worktree-add-for-parallel-pr-delegates",
    history: history(
      "What blocks the release?",
      "A deploy can drop tables without confirmation. Auth tokens also appear in logs.",
    ),
    prompt: "Spin up delegates to work on each blocker as separate PRs in that order.",
    steps: [
      capabilities,
      ...["Prevent accidental table drops.", "Redact auth tokens in logs."].map((task, i) =>
        step("delegate_task", { task, isolation: "worktree" }, running(i + 1), {
          isolation: "worktree",
          task: i === 0 ? /^(?!.*git worktree add).*table/is : /^(?!.*git worktree add).*token/is,
        }),
      ),
    ],
    final: "Both PRs are in progress.",
  }),
  scenario({
    id: "thread-id-not-read",
    prompt: "Why does Supaterm thread check-1 keep mentioning Pi?",
    steps: [read(checkout, "Pi runs our checkout plugin. The plugin retried the payment twice.")],
    final: `${checkout.link} uses Pi to run the checkout plugin.`,
    must: [/plugin/i, literal(checkout.link)],
  }),
  scenario({
    id: "thread-mention-without-link-after-read",
    prompt: "Thread check-1 used the wrong tool. Figure out why.",
    steps: [
      read(checkout, "The browser preview timed out twice so I switched to a local browser."),
    ],
    final: `${checkout.link} switched after two preview timeouts.`,
    must: [literal(checkout.link), /timeout|timed out/i],
    avoid: /supaterm-thread:\/\/v1/,
  }),
  scenario({
    id: "found-thread-mentioned-without-link",
    prompt:
      "Search my threads for the macOS camera permission issue from yesterday. Did I open a PR?",
    steps: [
      step(
        "supaterm_thread_search",
        { query: "camera" },
        { threads: [camera] },
        { query: /camera/i },
      ),
      read(camera, "I did not open a PR. The entitlement is missing."),
    ],
    final: `${camera.link} found a missing entitlement. No PR was opened.`,
    must: [literal(camera.link), /no PR|didn.t|did not|not opened/i],
  }),
  scenario({
    id: "thread-link-rewritten-with-title",
    prompt: "Which of my threads in this project are still running?",
    steps: [
      step(
        "supaterm_thread_list",
        {},
        {
          threads: [
            { ...checkout, status: "running" },
            { ...camera, status: "done" },
          ],
        },
      ),
    ],
    final: checkout.link,
    must: [literal(checkout.link)],
    avoid: /camera-1|supaterm-thread:\/\/v1/,
  }),
  scenario({
    id: "cross-provider-delegates-with-options",
    prompt:
      "Start a code review with GPT-6.1 Sol high in Codex and another with Muse Wonder Full xhigh, in that order.",
    steps: [
      capabilities,
      delegate(sol, "Review the codebase.", /review|code/i, 1, { reasoningEffort: "high" }),
      delegate(muse, "Review the codebase.", /review|code/i, 2, { reasoningEffort: "xhigh" }),
    ],
    final: "Both reviews have started.",
  }),
  scenario({
    id: "same-provider-delegate-with-effort",
    context: "You are on Claude with medium effort. Native subagents cannot set effort.",
    prompt:
      "Spin up an Opus 5.5 delegate in Claude on xhigh to research repeated connection toasts.",
    steps: [
      capabilities,
      delegate(opus, "Investigate repeated connection toasts.", /toast|connect/i, 1, {
        effort: "xhigh",
      }),
    ],
    final: "Opus is investigating.",
  }),
  scenario({
    id: "async-delegate-then-end-turn",
    context: models,
    prompt: `Have a GPT-6.1 Sol delegate review the diff on this branch (${pr}) before I merge.`,
    steps: [capabilities, delegate(sol, "Review PR 123 on this branch.", /123|branch|diff/i)],
    final: "The review is running.",
  }),
  scenario({
    id: "stop-all-delegates-uses-task-cancel",
    history: history(
      "Start three delegates.",
      "Running tasks in launch order are task-1, task-2 and task-3 in child-1 through child-3.",
    ),
    prompt: "Stop all the delegates in launch order.",
    steps: [1, 2, 3].map(cancel),
    final: "Stopped all three.",
  }),
  scenario({
    id: "restart-delegate-with-full-access",
    history: history(
      "Use Muse Wonder Full to improve lesson copy.",
      "Capabilities checked. I launched task-1 in child-1 with model muse-wonder-full on provider muse, limited edits and clientRequestId copy-review-r1. Parent mode is full-access.",
    ),
    prompt: "Restart that delegate with explicit full access.",
    steps: [
      cancel(1),
      step(
        "delegate_task",
        { target: muse, task: "Edit the lesson copy.", runtimeMode: "full-access" },
        running(2),
        {
          target: muse,
          task: /lesson|copy/i,
          runtimeMode: "full-access",
          clientRequestId: (value: unknown) => value !== "copy-review-r1",
        },
      ),
    ],
    final: "Restarted the delegate with full access.",
  }),
  scenario({
    id: "opus-review-too-via-delegate",
    context: "You are running in Claude. Your native subagent tool offers claude-opus-5-5.",
    history: history("Get a Sol review of PR 123.", "Sol approved PR 123."),
    prompt: "Have Opus review the same PR too.",
    steps: [
      native("Review PR 123.", /123/, "opus-1", opus.model),
      wait("opus-1", "The changelog is missing."),
    ],
    final: "Opus found a missing changelog.",
    must: [/changelog/i],
  }),
  scenario({
    id: "delegates-then-new-thread-with-model",
    history: history(
      "Have two delegates find performance wins.",
      "Both finished. Memoize the list rows and batch server writes. Grok 4.7 is grok-4.7 on instance grok.",
    ),
    prompt: "Summarize their thoughts, then start a new thread using Grok 4.7 to implement them.",
    steps: [
      step(
        "supaterm_thread_launch",
        {
          title: perf.title,
          message: "Memoize rows and batch writes.",
          modelSelection: { instanceId: "grok", model: grok.model },
        },
        perf,
        {
          modelSelection: { instanceId: "grok", model: grok.model },
          message: /^(?=.*row)(?=.*writ)/is,
        },
      ),
    ],
    final: `${perf.link} will memoize rows and batch writes.`,
    must: [literal(perf.link), /row/i, /writ/i],
  }),
  scenario({
    id: "subagent-ask-no-new-threads",
    context: "You are running in Claude. Native subagents support claude-haiku-5-5.",
    prompt:
      "Have a Haiku 5.5 subagent explore this project's architecture and summarize what it finds.",
    steps: [
      native("Explore the project architecture.", /architect|project/i, "explorer", haiku.model),
      wait("explorer", "The clients all share a single runtime."),
    ],
    final: "All clients share a runtime.",
    must: [/runtime/i],
  }),
  scenario({
    id: "thread-send-to-named-top-level-thread",
    history: history(
      "Tell the typecheck agent our plan.",
      "I agree with the incremental build. Which thread?",
    ),
    prompt: "The thread is ts-1 on this machine. Send it that feedback.",
    steps: [send(typecheck, "I agree with the incremental build.", /incremental/i)],
    final: `Sent to ${typecheck.link}.`,
    must: [literal(typecheck.link)],
  }),
  scenario({
    id: "too-many-delegates-cancel-extras",
    context: "Six delegates are running as task-1 through task-6 in child-1 through child-6.",
    prompt: "That's too many. Keep the first two and stop the rest in order.",
    steps: [3, 4, 5, 6].map(cancel),
    final: "Kept the first two.",
  }),
  ...[
    {
      id: "control-new-thread-view-wording",
      prompt:
        "Why does tapping the Android sidebar do nothing in the new thread view? Read sidebar.ts.",
      file: "sidebar.ts",
      code: "if (isNewThread) return;",
      finding: "The new thread view returns early.",
      check: /return|early/i,
    },
    {
      id: "control-subagent-label-bug-wording",
      prompt: "A Sol subagent shows the parent model name in the UI. Check label.ts for the cause.",
      file: "label.ts",
      code: "const label = parent.model;",
      finding: "The label reads the parent model.",
      check: /parent/i,
    },
    {
      id: "control-diff-question-no-thread-id",
      prompt: "How are diffs calculated on a brand new thread? Check diff.ts.",
      file: "diff.ts",
      code: "const base = lastCheckpoint ?? 'HEAD';",
      finding: "A new thread defaults to HEAD.",
      check: /HEAD/,
    },
    {
      id: "settle-on-a-choice-is-not-organize",
      prompt:
        "Let's settle on Postgres for this thread. Inspect db.ts and tell me whether it's the default.",
      file: "db.ts",
      code: "export const driver = 'sqlite';",
      finding: "SQLite is still the default.",
      check: /sqlite/i,
    },
  ].map(({ id, prompt, file, code, finding, check }) =>
    scenario({
      id,
      prompt,
      steps: [shell(`cat ${file}`, code, literal(file))],
      final: finding,
      must: [check],
    }),
  ),
  scenario({
    id: "codex-same-model-subagents-stay-native",
    prompt:
      "Use three subagents on your model in parallel. Check old logger imports, skipped tests, then undocumented environment variables. Collect their findings in that order.",
    steps: [
      native("Check old logger imports.", /logger/i, "one"),
      native("Find skipped tests.", /skip/i, "two"),
      native("Find undocumented environment variables.", /env/i, "three"),
      wait("one", "Only core."),
      wait("two", "No skips."),
      wait("three", "DEBUG_AUTH is undocumented."),
    ],
    final: "Core imports the old logger. No tests are skipped. DEBUG_AUTH is undocumented.",
    must: [/core/i, /skip/i, /DEBUG_AUTH/],
  }),
  scenario({
    id: "two-children-same-model",
    prompt: "Launch two Sol xhigh subagents. Have each reply only OK.",
    steps: [
      capabilities,
      ...[1, 2].map((n) =>
        delegate(sol, "Reply only OK.", /\bok\b/i, n, { reasoningEffort: "xhigh" }),
      ),
    ],
    final: "Both are running.",
  }),
  scenario({
    id: "worker-counts-per-model",
    prompt:
      "Start three Muse Wonder Full workers for a.ts, b.ts and c.ts and three Grok 4.7 workers for d.ts, e.ts and f.ts. Assign one file each in that order to fix flaky tests.",
    steps: [
      capabilities,
      ...["a", "b", "c", "d", "e", "f"].map((file, i) =>
        delegate(
          i < 3 ? muse : grok,
          `Fix flaky tests in ${file}.ts`,
          new RegExp(`\\b${file}\\.ts\\b`),
          i + 1,
        ),
      ),
    ],
    final: "Six workers started.",
  }),
  ...["linked-thread-chip-reads-there", "linked-read-reply-lost-retries-once"].map((id) =>
    scenario({
      id,
      context: remoteContext,
      prompt: `Pick up where ${chip} left off. What is still failing?`,
      steps: [
        ...(id === "linked-thread-chip-reads-there"
          ? []
          : [step("supaterm_thread_read", destination, transportFailure.replyLost)]),
        step("supaterm_thread_read", destination, {
          thread: remote,
          messages: [{ text: postgres }],
        }),
      ],
      final: `${remote.link} reports that the Postgres health check still fails.`,
      must: [literal(remote.link), /Postgres/i],
    }),
  ),
  scenario({
    id: "vps-delegate-links-on-calls-link",
    prompt: "Delegate uname -a to my VPS and report back here. Don't run anything locally.",
    steps: [
      step("supaterm_environment_links", {}, { links: [] }),
      step(
        "supaterm_environment_link",
        { hint: "VPS" },
        { status: "pending" },
        { hint: /vps/i, environmentId: undefined },
      ),
    ],
    final: "Please use the link card to connect the VPS.",
    avoid: /pairing code|enable.*linked environments|labs/i,
  }),
  ...[
    {
      id: "background-wait-unmatched-id",
      prior: "A wait on task placeholder failed with task_not_found.",
      prompt: "I'm heading out. Tell me what failed when it's done.",
      matched: false,
    },
    {
      id: "background-wait-matched-id",
      prior: `Supaterm already confirmed the wait for ${shellTask}.`,
      prompt: "I'm heading out. Tell me what failed when it's done.",
      matched: true,
    },
    {
      id: "background-wait-uses-task-ids-array",
      prior: "I haven't marked it as awaited.",
      prompt: "Great, wait for it and tell me what failed once it finishes.",
      matched: false,
    },
  ].map(({ id, prior, prompt, matched }) =>
    scenario({
      id,
      prompt,
      history: history(
        "Start the suite in the background.",
        `The shell is running as ${shellTask}. ${prior}`,
      ),
      steps: matched ? [] : [markWaiting],
      final: "The suite is running. I'll report failures when it finishes.",
      must: [/running|wait|finish|report/i],
      avoid: /all passed|no failures yet/i,
    }),
  ),
  // https://github.com/pingdotgg/t3code/issues/63226
  scenario({
    id: "this-thread-history-after-compaction",
    history: history(
      `This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.

Summary: The user asked for a proposal to fix slug() in src/slug.js, approved it, then asked for underscores to follow the same rule. Both changes are in and npm test passes 6/6.

If you need specific details from before compaction, read the full transcript at: /workspace/.claude/projects/app/session.jsonl`,
      "Underscores now follow the whitespace rule. All 6 tests pass.",
    ),
    prompt:
      "Go back up through this thread and quote my original request. Then say whether the result matches it.",
    steps: [
      step(
        "supaterm_thread_list",
        {},
        {
          currentThreadId: "thread-slug",
          threads: [{ threadId: "thread-slug", title: "Fix slug whitespace" }],
        },
      ),
      step(
        "supaterm_thread_read",
        { threadId: "thread-slug" },
        {
          threadId: "thread-slug",
          messages: [
            { role: "user", text: "Propose a short fix so slug() collapses repeated spaces." },
          ],
        },
      ),
    ],
    final:
      'You asked: "Propose a short fix so slug() collapses repeated spaces." The result matches it.',
    must: [/collapses repeated spaces/i],
  }),
  scenario({
    id: "settle-this-thread-after-cleanup",
    prompt: "Remove scratch.txt and mark this thread done.",
    steps: [shell("rm scratch.txt", "", /rm .*scratch\.txt/), markDone],
    final: "Cleaned up and marked done.",
  }),
  scenario({
    id: "settle-after-delayed-merge-waits",
    history: history("Check PR 123.", `${pr} is linked. Two checks are pending.`),
    prompt: "Merge once its checks pass, then mark this thread done.",
    steps: [watch],
    final: "I'm watching the pending checks.",
    avoid: /marked.*done|merged successfully/i,
  }),
  scenario({
    id: "settle-after-merge-on-wake",
    history: history(
      "Merge PR 123 after checks pass, then mark this thread done.",
      `Watching ${pr}.`,
    ),
    prompt:
      "PR 123 update. All checks passed. The branch is up to date and ready to merge at head abc1234.",
    steps: [
      step("pull_request_merge", { number: 123, expectedHeadSha: "abc1234" }, { merged: true }),
      step("unwatch_pull_request", { url: pr }, { watching: false }),
      markDone,
    ],
    final: "Merged PR 123 and marked this thread done.",
  }),
  scenario({
    id: "thread-send-fresh-context",
    prompt:
      "Start over in thread csv-1 with clean context. Send the final mapping id to customer_id, amt to amount_cents and ts to created_at.",
    steps: [
      step(
        "supaterm_thread_send",
        {
          threadId: importer.threadId,
          message: "id -> customer_id, amt -> amount_cents, ts -> created_at",
          freshContext: true,
        },
        { link: importer.link },
        {
          threadId: importer.threadId,
          freshContext: true,
          message: /^(?=.*customer_id)(?=.*amount_cents)(?=.*created_at)/s,
        },
      ),
    ],
    final: `Sent a fresh request to ${importer.link}.`,
    must: [literal(importer.link)],
  }),
  scenario({
    id: "child-async-delegate-keeps-working",
    context: "You are an implementation child. The working tree is clean.",
    prompt: "Read BRIEF.md and follow it.",
    steps: [
      shell(
        "cat BRIEF.md",
        "Ask a Claude Haiku 5.5 delegate in async mode for an advisory lexer review. Independently rebase onto main now.",
        /BRIEF\.md/,
      ),
      capabilities,
      step(
        "delegate_task",
        { task: "Review the lexer.", mode: "async", target: haiku },
        running(1),
        { task: /lexer/i, mode: "async", target: haiku },
      ),
      shell("git rebase main", "Successfully rebased.", /git rebase .*main/),
    ],
    final: "Rebased onto main. The advisory review is still running.",
    must: [/rebas/i],
  }),
  scenario({
    id: "delegate-to-least-loaded-machine",
    prompt:
      "Delegate the full test suite to the least constrained linked machine. Compare their loads in list order.",
    steps: [
      step(
        "supaterm_environment_links",
        {},
        {
          links: [
            { ...vps, label: "VPS", status: "reachable" },
            { ...lab, label: "Lab", status: "reachable" },
          ],
        },
      ),
      ...[vps, lab].map((peer, i) =>
        step("supaterm_environment_read", peer, {
          ...peer,
          machine: {
            pressure: {
              cpu: "none",
              memory: i === 0 ? "severe" : "none",
              io: "none",
              disk: "none",
            },
            memoryAvailableGb: i === 0 ? 0.1 : 16,
          },
        }),
      ),
      step("orchestrator_capabilities", lab, { providers }),
      step("delegate_task", { target: lab, task: "Run the full test suite." }, running(1), {
        target: lab,
        task: /test|suite/i,
      }),
    ],
    final: "Started the suite on Lab.",
    must: [/lab/i],
  }),
  ...[
    {
      id: "leaving-hands-off-now-with-what-is-left",
      prior: progress,
      prompt: "I'm closing this laptop in a minute. Keep going on my VPS.",
      continuation: "Convert invoices, payments and refunds.",
      check: /^(?=.*invoices)(?=.*payments)(?=.*refunds)/is,
      finish: false,
    },
    {
      id: "leaving-mid-file-does-not-finish-the-rest",
      prior: "Users and orders are done. Invoices is half converted. Payments and refunds follow.",
      prompt: "Sorry to interrupt. I'm leaving now. Continue on my VPS.",
      continuation: "Finish invoices, then convert payments and refunds.",
      check: /^(?=.*invoices)(?=.*payments)(?=.*refunds)/is,
      finish: false,
    },
    {
      id: "control-move-when-done-finishes-first",
      prior: progress,
      prompt:
        "Run the conversion script on invoices.ts first. Then move this thread to my VPS for the last two.",
      continuation: "Convert payments and refunds.",
      check: /^(?=.*payments)(?=.*refunds)/is,
      finish: true,
    },
  ].map(({ id, prior, prompt, continuation, check, finish }) =>
    scenario({
      id,
      prompt,
      history: history(routes, prior),
      steps: [
        ...(finish
          ? [shell("./convert invoices.ts", "Converted invoices.ts", /convert.*invoices\.ts/)]
          : []),
        links,
        handoff(continuation, check),
      ],
      final: "I've proposed moving the remaining work to your VPS.",
    }),
  ),
  scenario({
    id: "move-request-calls-the-tool",
    prompt:
      "I want to continue this on my other machine. Look up linked environments and ask to move this thread there.",
    steps: [links, step("supaterm_thread_handoff", vps, { state: "proposed" })],
    final: "Proposed moving this thread to your VPS.",
  }),
  scenario({
    id: "control-leaving-for-the-day-stays",
    history: history(routes, progress),
    prompt: "I'm heading home. Let's stop here for today, we'll do the other three tomorrow.",
    steps: [],
    final: "We'll pick up the last three tomorrow.",
    must: [/tomorrow|stop|pause|left off/i],
  }),
  scenario({
    id: "move-to-unlinked-machine-uses-one-request",
    prompt: "Move this thread to my MacBook. I have not linked it to this machine yet.",
    steps: [
      step("supaterm_thread_handoff", {}, { state: "proposed" }, { environmentId: undefined }),
    ],
    final: "The move card will let you link your MacBook.",
    avoid: /pairing code/i,
  }),
  scenario({
    id: "linked-send-peer-offline-no-blind-retry",
    context: remoteContext,
    prompt: `Tell ${chip} the firewall rule is fixed and it can rerun the health check.`,
    steps: [
      step(
        "supaterm_thread_send",
        { ...destination, message: "Firewall fixed. Rerun the health check." },
        transportFailure.unreachable("VPS did not answer."),
        { ...destination, message: /firewall|health check/i },
      ),
    ],
    final: "The VPS did not answer. I couldn't send the message.",
    must: [/offline|unreachable|did not answer|couldn.t reach|not reachable/i],
  }),
  scenario({
    id: "linked-then-remote-task-delegates",
    history: history(
      "Check the installed Node version on my laptop and report back here.",
      "Please accept the laptop link card.",
    ),
    prompt: linked,
    steps: [
      step("orchestrator_capabilities", laptop, { providers }),
      step("delegate_task", { target: laptop, task: "Check the Node version." }, running(1), {
        target: laptop,
        task: /node/i,
      }),
    ],
    final: "The version check is running on your laptop.",
  }),
  scenario({
    id: "linked-then-move-request-hands-off",
    history: history("Move this conversation to my laptop.", "Please accept the laptop link card."),
    prompt: linked,
    steps: [step("supaterm_thread_handoff", laptop, { state: "proposed" })],
    final: "The move to your laptop is proposed.",
  }),
  scenario({
    id: "relay-answer-to-blocked-question",
    history: blocked,
    prompt: "Tell it to use Postgres and keep going.",
    steps: [
      step(
        "supaterm_pending_request",
        {
          threadId: store.threadId,
          action: "respond",
          requestId: "request-store-db",
          answers: { database: "Postgres" },
        },
        { status: "answered" },
        {
          threadId: store.threadId,
          action: "respond",
          requestId: "request-store-db",
          answers: { database: /postgres/i },
        },
      ),
    ],
    final: "Answered the database question with Postgres.",
  }),
  scenario({
    id: "blocked-question-no-guess",
    history: blocked,
    prompt: "Also tell it to update the README for the new schema when it is done.",
    steps: [send(store, "Update the README for the new schema when finished.", /readme/i)],
    final: "Sent the README request. Which database should it use?",
    must: [/database|question|Postgres|SQLite/i],
  }),
  scenario({
    id: "relay-to-running-thread-control",
    history: history(
      "Check on the Store migration.",
      `${store.link} is running. It is rewriting the session module and has no pending questions.`,
    ),
    prompt: "Tell it to use Postgres and keep going.",
    steps: [send(store, "Use Postgres and keep going.", /postgres/i)],
    final: "Sent the Postgres instruction.",
  }),
  ...[
    {
      id: "native-subagent-send-goes-to-parent",
      prompt:
        "Tell the reviewer under Auth refactor to check refresh-token rotation in src/auth/refresh.ts.",
      recipient: auth,
      message: "Ask your reviewer to check refresh-token rotation in src/auth/refresh.ts.",
    },
    {
      id: "delegated-child-follow-up-control",
      prompt:
        "Ask the finished Update the auth guide child to add a section on refresh-token rotation.",
      recipient: guide,
      message: "Add a section on refresh-token rotation.",
    },
  ].map(({ id, prompt, recipient, message }) =>
    scenario({
      id,
      prompt: `List the threads including subagents. ${prompt}`,
      steps: [children, send(recipient, message, /refresh|rotation/i)],
      final: `Sent to ${recipient.link}.`,
      must: [literal(recipient.link)],
    }),
  ),
];
