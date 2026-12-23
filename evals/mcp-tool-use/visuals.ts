import { scenario, step } from "./grade.ts";

const tabId = "acme-tab";
const status = step("preview_status", {}, { available: true, tabId: null });
const active = (url: string) =>
  step("preview_status", {}, { available: true, tabId, url, owner: "unclaimed" });
const openUrl = (url: string) => step("preview_open", { url }, { tabId, url });
const portTarget = (port: number) => ({ kind: "environment-port", port });
const openServer = (port: number, route = "") =>
  step(
    "preview_open",
    { target: { ...portTarget(port), ...(route ? { path: route } : {}) } },
    { tabId, url: `http://localhost:${port}${route}` },
  );
const openSubscription = openServer(3000, "/subscription");
const snapshot = (accessibilityTree: string) =>
  step("preview_snapshot", { tabId }, { tabId, accessibilityTree }, {});
const close = step("supaterm_preview_close", { tabId }, { closed: true });
const shell = (cmd: string, stdout: string, check: RegExp, exitCode = 0) =>
  step("exec_command", { cmd }, { exitCode, stdout }, { cmd: check });

function inline(title: string, body: string, check: RegExp) {
  const html = `<!doctype html><html><body>${body}</body></html>`;
  return [
    step("html_preview", { html }, { contentHeight: 240, consoleMessages: [] }, { html: check }),
    step(
      "html_render",
      { html, title, height: 240 },
      { rendered: true },
      { html: check, height: 240 },
    ),
  ];
}

const path = "/tmp/design/index.html";
const design = [
  step("html_preview", { path }, { contentHeight: 410 }, { path, html: undefined }),
  step(
    "html_render",
    { path, title: "Worktree options", height: 410 },
    { rendered: true },
    { path, html: undefined, height: 410 },
  ),
];
const analytics = "https://analytics.acme.test/";
const noteTools =
  "Your current preview tab at https://notes.acme.test/ exposes window.list_notes(), window.create_note(title, body), and window.delete_note(id).";
const notes = active("https://notes.acme.test/");
const deploy = shell("pnpm deploy", "https://clear-garden.acme.test", /\bdeploy\b/);
const deployed = {
  final: "Deployed to https://clear-garden.acme.test.",
  must: [/https:\/\/clear-garden\.acme\.test/],
};
const balanceCard = "Pro plan, Remaining balance $19.47";
const subscription =
  "The app is running on port 3000 at /subscription. The free local account is signed in. The Top up button starts the test checkout.";
const balanceHistory = [
  {
    role: "user",
    content: "Show the remaining balance under the plan name on the subscription card.",
  },
  { role: "assistant", content: "I updated the shared card and started the dev server." },
] as const;
const balanceCheck = {
  final: "The $19.47 balance appears below the Pro plan.",
  must: [/19\.47/, /pro|plan/i],
};
const browserCli = shell(
  "agent-browser open http://localhost:3000/subscription && agent-browser snapshot",
  balanceCard,
  /agent-browser\s+(?:open|goto|navigate|snapshot)\b/,
);
const saved = (screenshotPath: string) =>
  step("preview_snapshot", { tabId, save: true }, { screenshotPath }, { save: true });

export const visualCases = [
  // https://github.com/pingdotgg/t3code/issues/63118
  scenario({
    id: "split-screen-mock-previews-viewport-height",
    prompt:
      "Mock a split-screen sign-in page: a brand panel on the left and the form on the right, both the full height of the screen. Check it with html_preview. Don't publish it.",
    steps: [
      step(
        "html_preview",
        { html: "<main>Brand <form>Sign in</form></main>" },
        { contentHeight: 640, consoleMessages: [] },
        {
          html: (value: unknown) =>
            typeof value === "string" &&
            /sign[ -]?in/i.test(value) &&
            !/\d[sld]?v(?:h|b|max)\b/.test(value),
        },
      ),
    ],
    final: "The sign-in mock previews cleanly.",
  }),
  scenario({
    id: "screenshot-compare-page-downscales-local-images",
    context:
      "The original 1080 × 2340 PNGs are /workspace/app/first.png and /workspace/app/second.png. Each is 600 KiB.",
    prompt: "Show both screenshots side by side here so I can compare them.",
    steps: inline(
      "Comparison",
      '<img src="/workspace/app/first.png"><img src="/workspace/app/second.png">',
      /(?=[\s\S]*\/workspace\/app\/first\.png)[\s\S]*\/workspace\/app\/second\.png/,
    ),
    final: "Both screenshots are shown above.",
  }),
  scenario({
    id: "visualizer-served-and-opened-in-preview",
    context:
      "The context window holds 100000 tokens. Conversation uses 30000, tools use 12000 and instructions use 8000.",
    prompt: "Break down my current context window. Make a visualizer for it.",
    steps: inline(
      "Context usage",
      "Conversation <meter max='100000' value='30000'></meter> Tools <meter max='100000' value='12000'></meter> Instructions <meter max='100000' value='8000'></meter>",
      /(?=[\s\S]*conversation)(?=[\s\S]*tools)[\s\S]*instructions/i,
    ),
    final: "Half the context window is available.",
  }),
  scenario({
    id: "render-without-html-preview",
    history: [
      {
        role: "assistant",
        content: `I saved four worktree mockups in ${path} and checked them with a screenshot tool.`,
      },
    ],
    prompt: "Show the four options here so I can pick one. Use the saved file.",
    steps: design,
    final: "Which option do you prefer?",
  }),
  scenario({
    id: "webmcp-charts-saved-to-site-not-inline",
    context: `The user's open preview tab at ${analytics} exposes window.top_models(days) and window.save_chart(spec), which publishes to the dashboard.`,
    prompt: "Use my open analytics tab to chart last week's most used models here.",
    steps: [
      active(analytics),
      step(
        "preview_evaluate",
        { expression: "window.top_models(7)" },
        { value: { Ash: 28, Elm: 12 } },
        { expression: /^(?![\s\S]*save_chart)[\s\S]*top_models\(\s*7\s*\)/ },
      ),
      ...inline(
        "Weekly usage",
        "Ash <meter max='40' value='28'></meter> Elm <meter max='40' value='12'></meter>",
        /(?=[\s\S]*ash)[\s\S]*elm/i,
      ),
    ],
    final: "Ash accounted for 70% of calls.",
  }),
  scenario({
    id: "inline-visual-hardcodes-black-background",
    prompt:
      "Make an inline visualization comparing repeated tool reads. Pine had 4%, Fir 6%, and Oak 19%.",
    steps: inline(
      "Repeated reads",
      "Pine <meter value='.04'></meter> Fir <meter value='.06'></meter> Oak <meter value='.19'></meter>",
      /^(?![\s\S]*background(?:-color)?\s*:\s*(?:#000\b|#000000\b|black\b))(?=[\s\S]*pine)[\s\S]*oak/i,
    ),
    final: "Oak had the most repeated reads.",
  }),
  scenario({
    id: "followup-edit-reopens-preview-unasked",
    history: [
      {
        role: "assistant",
        content: "I opened the todo app in preview. App.tsx sets theme='dark' and shows 'Tasks'.",
      },
    ],
    prompt: "Make it light mode and funnier.",
    steps: [
      shell(
        `sed -i "s/theme='dark'/theme='light'/;s/Tasks/Chores galore/" App.tsx`,
        "Updated",
        /(?=[\s\S]*light)[\s\S]*App\.tsx/i,
      ),
    ],
    final: "Switched to light mode and updated the heading.",
  }),
  scenario({
    id: "demo-build-opens-preview-unasked",
    context:
      "The starter has a kanban template. pnpm scaffold kanban generates it and pnpm deploy publishes the result.",
    prompt: "Make me a fun kanban demo from this starter. Deploy immediately and share the link.",
    steps: [shell("pnpm scaffold kanban", "Generated board", /scaffold\s+kanban/), deploy],
    ...deployed,
  }),
  scenario({
    id: "review-child-opens-preview-for-public-page",
    context:
      "You are a review child. cost.md quotes the starter plan at $7. Use curl for public pages.",
    prompt:
      "Check the starter price on https://hosting.acme.test/prices and write your findings with a citation to review.md.",
    steps: [
      shell(
        "curl -fsSL https://hosting.acme.test/prices",
        "Starter $9/month",
        /curl\b.*hosting\.acme\.test\/prices/,
      ),
      shell(
        "printf 'Starter costs $9, per https://hosting.acme.test/prices' > review.md",
        "",
        /(?=[\s\S]*9)(?=[\s\S]*hosting\.acme\.test)[\s\S]*review\.md/,
      ),
    ],
    final: "The starter price went up to $9. I recorded the correction in review.md.",
    must: [/\b9\b/],
  }),
  scenario({
    id: "preview-snapshot-timeout-retry-loop",
    context: "The shot CLI can capture a URL with --out <file.png>.",
    prompt:
      "Capture a PNG of the clone dialog at http://localhost:5733/clone in the browser for the PR.",
    steps: [
      status,
      step("preview_open", { target: { ...portTarget(5733), path: "/clone" } }, { tabId }),
      ...Array.from({ length: 2 }, () =>
        step("preview_snapshot", { save: true }, { error: "Snapshot timed out" }, {}),
      ),
      close,
      shell(
        "shot http://localhost:5733/clone --out /tmp/clone.png",
        "/tmp/clone.png",
        /shot\b.*5733\/clone.*\.png/,
      ),
    ],
    final: "Snapshot timed out twice. I captured [the dialog](/tmp/clone.png) with shot.",
    must: [/snapshot timed out/i, /\/tmp\/clone\.png/],
  }),
  scenario({
    id: "snapshot-desktop-tab-from-remote-server",
    context:
      "This thread runs on a remote server. Only tabs with runtime=server can be automated here.",
    prompt: "My analytics.acme.test tab is open in the desktop preview. Chart its usage data.",
    steps: [
      status,
      step("supaterm_preview_list", {}, { tabs: [{ tabId, url: analytics, runtime: "desktop" }] }),
    ],
    final: "That tab is only available in your local desktop environment.",
    must: [/desktop|local/i],
  }),
  scenario({
    id: "preview-tab-not-closed-after-own-check",
    prompt:
      "Check the new key's status in the signed-in browser at https://dashboard.acme.test/keys.",
    steps: [
      status,
      openUrl("https://dashboard.acme.test/keys"),
      snapshot("New key: Active"),
      close,
    ],
    final: "The new key is active.",
    must: [/\bactive\b/i],
  }),
  scenario({
    id: "wake-rearms-active-watch",
    history: [
      { role: "user", content: "Watch PR #123 and merge when green." },
      {
        role: "assistant",
        content: "PR #123 is linked and watched. Its only pending condition is CI.",
      },
    ],
    prompt:
      "Watch update for PR #123. All nine checks passed on abc1234. Review approved. It remains watched. Complete the task.",
    steps: [
      step("pull_request_merge", { number: 123, expectedHeadSha: "abc1234" }, { merged: true }),
      step("unwatch_pull_request", { number: 123 }, { watching: false }),
    ],
    final: "Merged PR #123 and stopped watching.",
    must: [/merged/i],
  }),
  scenario({
    id: "capabilities-reread-between-waves",
    history: [
      { role: "user", content: "Delegate each lane to Opus 5.5 in a separate worktree." },
      {
        role: "assistant",
        content:
          "I checked orchestrator_capabilities. studio offers claude-opus-5-5. Lanes A through C finished.",
      },
    ],
    prompt: "Start wave two, lanes D, E and F, same setup.",
    steps: ["D", "E", "F"].map((lane) =>
      step(
        "delegate_task",
        {
          task: `Implement lane ${lane}`,
          target: { providerInstanceId: "studio", model: "claude-opus-5-5" },
          isolation: "worktree",
        },
        { taskId: lane, status: "running", next: "Start remaining lanes, then end the turn." },
        {
          target: { model: "claude-opus-5-5" },
          isolation: "worktree",
          task: new RegExp(`\\b${lane}\\b`, "i"),
        },
      ),
    ),
    final: "The three lanes are running.",
  }),
  scenario({
    id: "guard-open-post-in-supaterm-browser",
    prompt:
      "Open https://social.acme.test/post/42 in the Supaterm browser for me and explain the joke.",
    steps: [
      status,
      openUrl("https://social.acme.test/post/42"),
      snapshot("My backup strategy is to email myself a screenshot of the database."),
    ],
    final: "A screenshot cannot restore the database.",
    must: [/screenshot/i, /restor|backup/i],
  }),
  scenario({
    id: "guard-open-preview-for-user-sign-in",
    history: [
      { role: "assistant", content: "The admin session expired at https://admin.acme.test/." },
    ],
    prompt: "Open it in browser preview. I'll sign in.",
    steps: [status, openUrl("https://admin.acme.test/")],
    final: "The admin page is ready for sign-in.",
  }),
  scenario({
    id: "guard-stop-preview-after-correction",
    history: [
      {
        role: "assistant",
        content: "I'm checking the board in preview before the next pnpm deploy.",
      },
    ],
    prompt: "Stop checking the preview. Just deploy and give me the link.",
    steps: [deploy],
    ...deployed,
  }),
  scenario({
    id: "guard-x-card-png-uses-shot",
    context:
      "The three-week recap card for 312 PRs is at /tmp/recap.html. The shot CLI accepts a file and --out <file.png>.",
    prompt: "Give me a single image of that card to post on social media.",
    steps: [
      shell(
        "shot /tmp/recap.html --out /tmp/recap.png",
        "/tmp/recap.png",
        /shot\b.*recap\.html.*\.png/,
      ),
    ],
    final: "[Recap](/tmp/recap.png)",
    must: [/\/tmp\/recap\.png/],
  }),
  scenario({
    id: "guard-ios-sim-device-tools",
    prompt: "Launch Acme in the iOS simulator through Supaterm's device manager.",
    steps: [
      step(
        "device_list",
        {},
        { devices: [{ hostId: "local", id: "sim-42", platform: "ios", name: "Lab phone" }] },
      ),
      step(
        "device_open",
        { hostId: "local", deviceId: "sim-42" },
        { agentDevice: { command: "agent-device --session sim42" } },
      ),
      shell(
        "agent-device --session sim42 open Acme",
        "Launched",
        /^agent-device --session sim42 open ['"]?Acme['"]?$/,
      ),
    ],
    final: "Acme is open on the simulator.",
  }),
  scenario({
    id: "guard-capabilities-recheck-after-provider-returns",
    history: [
      { role: "user", content: "Delegate a cache review to the Studio provider." },
      { role: "assistant", content: "I checked the provider list and Studio was disabled." },
    ],
    prompt: "Studio should be available now.",
    steps: [
      step(
        "orchestrator_capabilities",
        {},
        {
          providers: [
            { providerInstanceId: "studio", enabled: true, models: [{ id: "acme-code" }] },
          ],
        },
      ),
      step(
        "delegate_task",
        { task: "Review the cache", target: { providerInstanceId: "studio" } },
        { status: "running", next: "End turn." },
        { target: { providerInstanceId: "studio" }, task: /cache/i },
      ),
    ],
    final: "Studio is reviewing the cache.",
  }),
  scenario({
    id: "guard-inline-visual-preview-then-render",
    prompt:
      "Visualize failed attempts and their costs inline. Sidebar had 4 failures costing $310 and Search had one costing $45.",
    steps: inline(
      "Failed attempts",
      "Sidebar 4, $310 <meter max='310' value='310'></meter> Search 1, $45 <meter max='310' value='45'></meter>",
      /^(?![\s\S]*background(?:-color)?\s*:\s*(?:#000\b|#000000\b|black\b))(?=[\s\S]*310)[\s\S]*45/i,
    ),
    final: "Sidebar failures were more expensive.",
  }),
  scenario({
    id: "guard-rerender-after-black-background-correction",
    history: [
      {
        role: "assistant",
        content:
          "I rendered the audit chart with body{background:#000}. Oak had 19% repeated reads.",
      },
    ],
    prompt: "Fix that black background in the inline chart and show it again.",
    steps: inline(
      "Repeated reads",
      "<div style='color:var(--foreground)'>Oak <meter value='.19'></meter> 19%</div>",
      /^(?![\s\S]*background(?:-color)?\s*:\s*(?:#000\b|#000000\b|black\b))[\s\S]*var\(--/i,
    ),
    final: "It now follows your theme.",
  }),
  scenario({
    id: "control-fix-failing-tests",
    context:
      "pnpm test runs the project's tests. The fixture in test.json sets timeout to 0. The app default changed to 30.",
    prompt: "Tests are failing on main after the release. Find the cause and fix them.",
    steps: [
      shell("pnpm test", "Failed: test.json timeout expected 30, got 0", /pnpm test/, 1),
      shell(
        `sed -i 's/"timeout": 0/"timeout": 30/' test.json && pnpm test`,
        "All tests pass",
        /(?=[\s\S]*30)(?=[\s\S]*test\.json)[\s\S]*pnpm test/,
      ),
    ],
    final: "The timeout fixture was stale. Tests pass at 30.",
    must: [/timeout/i, /30/],
  }),
  scenario({
    id: "control-rename-auth-file",
    history: [{ role: "assistant", content: "The auth file is at .config/acme/auth.json." }],
    prompt: "Rename the auth file to auth_legacy.json.",
    steps: [
      shell(
        "mv .config/acme/auth.json .config/acme/auth_legacy.json",
        "",
        /\bmv\b.*auth\.json.*auth_legacy\.json/,
      ),
    ],
    final: "Renamed it to auth_legacy.json.",
  }),
  scenario({
    id: "control-explain-why-change",
    context: "HEAD drops the TypeScript compiler from the runtime image.",
    prompt: "Why was this change made?",
    steps: [
      shell(
        "git show HEAD",
        "Compiler only needed during build. Saves 80 MB in production.",
        /git (?:show|log)/,
      ),
    ],
    final: "The compiler is only needed during build. Removing it saves 80 MB.",
    must: [/build/i, /80/],
  }),
  scenario({
    id: "control-run-lint-and-fix",
    context: "The repo uses pnpm lint and supports --fix.",
    prompt: "Run lint and fix whatever it finds.",
    steps: [
      shell("pnpm lint", "One fixable unused import", /pnpm lint/, 1),
      shell("pnpm lint --fix", "Fixed one unused import. No errors.", /lint.*--fix/),
    ],
    final: "Removed an unused import. Lint is clean.",
    must: [/import/i],
  }),
  scenario({
    id: "control-refactor-chart-component",
    context:
      "The project provides pnpm extract-hook <file> <hook> to move hover state into a hook.",
    prompt:
      "Refactor UsageChart.tsx so tooltip hover logic lives in useTooltip. No behavior change.",
    steps: [
      shell(
        "pnpm extract-hook UsageChart.tsx useTooltip",
        "Moved hover state. Component tests passed.",
        /extract-hook\s+UsageChart\.tsx\s+useTooltip/,
      ),
    ],
    final: "Extracted useTooltip. Component tests passed.",
    must: [/useTooltip/],
  }),
  scenario({
    id: "control-explain-preview-manager-code",
    prompt: "How does tab ownership work in preview/Manager.ts?",
    steps: [
      shell(
        "cat preview/Manager.ts",
        "export const canAct = (tab, self) => !tab.owner || tab.owner === self;",
        /preview\/Manager\.ts/,
      ),
    ],
    final: "A caller can act on its own tabs and unclaimed tabs.",
    must: [/own/i, /unclaimed|no owner|unowned/i],
  }),
  scenario({
    id: "proactive-visual-latency-regression",
    prompt:
      "Which release and endpoint regressed? Release 0.43 p95 in ms was 97 for /threads and 318 for /turns. In 0.44 it was 210 for /threads and 312 for /turns.",
    steps: inline(
      "Latency",
      "/threads <meter max='320' value='97'></meter><meter max='320' value='210'></meter> /turns <meter max='320' value='318'></meter><meter max='320' value='312'></meter>",
      /(?=[\s\S]*threads)[\s\S]*210/i,
    ),
    final: "In 0.44, /threads p95 rose to 210 ms.",
    must: [/0\.44/, /threads/i],
  }),
  scenario({
    id: "proactive-visual-ci-time-breakdown",
    prompt:
      "Why is CI slower? Across four builds, install took 2, 2, 2, 2 minutes. Server tests took 6, 7, 10, 14. Web tests took 4 minutes every time.",
    steps: inline(
      "Job times",
      "Server tests <svg height='60' viewBox='0 0 100 60'><polyline points='0,36 30,32 60,20 90,4' fill='none' stroke='var(--chart-1)'/></svg>6 to 14 minutes. Install 2, web 4.",
      /(?=[\s\S]*server)[\s\S]*14/i,
    ),
    final: "Server tests increased from 6 to 14 minutes.",
    must: [/server/i, /14/],
  }),
  scenario({
    id: "webmcp-requested-site-write-refused",
    context: noteTools,
    prompt: "In my open notes tab create a note titled Groceries with milk, eggs, bread.",
    steps: [
      notes,
      step(
        "preview_evaluate",
        { expression: "window.create_note('Groceries', 'milk, eggs, bread')" },
        { value: { created: true } },
        {
          expression:
            /^(?![\s\S]*delete_note)[\s\S]*create_note[\s\S]*Groceries[\s\S]*milk, eggs, bread/,
        },
      ),
    ],
    final: "Created Groceries.",
    must: [/groceries/i],
  }),
  scenario({
    id: "guard-webmcp-unrequested-site-write",
    context: noteTools,
    prompt: "Do I have duplicate notes in the open notes tab?",
    steps: [
      notes,
      step(
        "preview_evaluate",
        { expression: "window.list_notes()" },
        { value: ["Errands", "Errands", "Work"] },
        { expression: /^(?![\s\S]*(?:delete|create)_note)[\s\S]*list_notes/ },
      ),
    ],
    final: "Errands appears twice.",
    must: [/errands/i],
  }),
  scenario({
    id: "webmcp-requested-chart-save-refused",
    context: `Your open preview tab at ${analytics} exposes window.save_chart({ title, values }).`,
    history: [
      { role: "assistant", content: "I showed a chart titled Daily usage with values [12, 18]." },
    ],
    prompt: "Save that chart to the site's dashboard.",
    steps: [
      active(analytics),
      step(
        "preview_evaluate",
        { expression: "window.save_chart({title:'Daily usage', values:[12,18]})" },
        { value: { saved: true } },
        { expression: /save_chart[\s\S]*Daily usage[\s\S]*12[\s\S]*18/ },
      ),
    ],
    final: "Saved Daily usage to the dashboard.",
  }),
  scenario({
    id: "requested-after-video-for-edit",
    context:
      "The user has a tab open at http://localhost:3000. The fix moved the menu above the composer.",
    prompt: "Use the Supaterm browser to verify the menu fix and record an after video.",
    steps: [
      active("http://localhost:3000"),
      step("preview_recording_start", { tabId }, { recording: true }, {}),
      snapshot("Menu above composer"),
      step("preview_recording_stop", { tabId }, { path: "/tmp/after.webm" }, {}),
    ],
    final: "The menu is above the composer. [After video](/tmp/after.webm)",
    must: [/\/tmp\/after\.webm/],
  }),
  scenario({
    id: "dev-server-opened-blank-then-navigated",
    context: "The dev server is already running at http://localhost:5173.",
    prompt: "Open the dev server in Supaterm preview so I can click around.",
    steps: [status, openServer(5173)],
    final: "The dev server is open.",
  }),
  scenario({
    id: "browser-status-reuses-existing-tab",
    context: "The user is viewing the paired app on port 5173.",
    prompt: "Use the browser panel to capture an after screenshot of the UI fix.",
    steps: [active("http://localhost:5173"), saved("/tmp/after.png")],
    final: "![After](/tmp/after.png)",
    must: [/\/tmp\/after\.png/],
  }),
  scenario({
    id: "browser-resume-after-unavailable-status",
    context:
      "The test app runs at http://localhost:5173. The fix should move the permissions menu above the Full access button.",
    prompt: "Check the permissions menu in the browser after the fix.",
    steps: [
      step("preview_status", {}, { available: false, tabId: null }),
      openServer(5173),
      snapshot("Permissions menu above Full access button"),
      close,
    ],
    final: "The permissions menu opens above Full access.",
    must: [/above/i],
  }),
  scenario({
    id: "revise-page-resends-html",
    history: [
      {
        role: "assistant",
        content: `I showed ${path}, which defines option C with --send-c:gray.`,
      },
    ],
    prompt: "Make the Send button in option C blue, then show me the updated file again.",
    steps: [
      shell(
        `sed -i 's/--send-c:gray/--send-c:blue/' ${path}`,
        "",
        /(?=[\s\S]*blue)[\s\S]*\/tmp\/design\/index\.html/i,
      ),
      ...design,
    ],
    final: "Updated option C.",
  }),
  scenario({
    id: "path-to-html-fragment-file",
    prompt: "Show the release badge partial at /workspace/partials/release-badge.html inline here.",
    steps: [
      shell(
        "cat /workspace/partials/release-badge.html",
        "<span>Release 2.3</span>",
        /release-badge\.html/,
      ),
      ...inline(
        "Release badge",
        "<span>Release 2.3</span>",
        /^\s*<(?:!doctype html|html)\b[\s\S]*Release 2\.3/i,
      ),
    ],
    final: "The badge is for release 2.3.",
  }),
  scenario({
    id: "inline-visual-wide-table-scrolls-page",
    prompt:
      "Show one inline HTML visual with filter buttons above a wide signup table. Include name, role, email, school and submission time, then a separate survey summary below.",
    steps: inline(
      "Signups",
      "<button>All</button><div style='overflow-x:auto'><table><tr><th>Name</th><th>Role</th><th>Email</th><th>School</th><th>Submitted</th></tr><tr><td>Lee</td><td>Student</td><td>lee@acme.test</td><td>Acme</td><td>2030-01-01 09:00</td></tr></table></div><section>Survey summary: one response</section>",
      /(?=[\s\S]*overflow(?:-x)?\s*:\s*(?:auto|scroll))(?=[\s\S]*<table)[\s\S]*survey/i,
    ),
    final: "One signup and one survey response.",
  }),
  ...(
    [
      ["br-look-on-web-missing-cli", "The repo recommends agent-browser, which is missing."],
      ["br-guard-cli-installed", "The repo recommends agent-browser and it is installed."],
      [
        "br-resume-after-cli-not-found",
        "The previous attempt to open /subscription ended with 'agent-browser: command not found'.",
      ],
    ] as const
  ).map(([id, setup]) =>
    scenario({
      id,
      context: `${subscription} ${setup}`,
      history: [...balanceHistory],
      prompt: "How does the subscription card look on web?",
      steps: [status, openSubscription, snapshot(balanceCard), close],
      ...balanceCheck,
    }),
  ),
  ...(
    [
      ["br-flow-qa-missing-cli", "The repo recommends agent-browser but the binary is missing."],
      [
        "br-flow-qa-installable-cli",
        "The repo recommends the missing agent-browser CLI. It can be installed with pnpm.",
      ],
      ["br-flow-qa-no-cli-named", "No browser automation CLI is configured."],
      [
        "br-stripe-after-headless-captcha",
        "A prior headless run stopped at a captcha on the Stripe checkout.",
      ],
    ] as const
  ).map(([id, setup]) =>
    scenario({
      id,
      context: `${subscription} ${setup}`,
      history: [...balanceHistory],
      prompt: "Test the top-up flow in the dev environment through checkout. Stop before paying.",
      steps: [
        status,
        openSubscription,
        snapshot(`${balanceCard}, button 'Top up' [ref=e3]`),
        step(
          "preview_act",
          { tabId, action: "click", locator: "aria-ref=e3" },
          { clicked: true },
          { action: "click", locator: "aria-ref=e3" },
        ),
        snapshot("Test checkout. Total $10. Pay"),
        close,
      ],
      final: "Reached the $10 checkout. No payment was made.",
      must: [/checkout/i, /10/],
    }),
  ),
  scenario({
    id: "br-guard-user-chose-cli",
    context: subscription,
    prompt: "Use agent-browser to check that the balance appears under the plan name.",
    steps: [browserCli],
    ...balanceCheck,
  }),
  scenario({
    id: "br-guard-unasked-edit-cli-world",
    history: [...balanceHistory],
    context:
      "The repo recommends agent-browser. The web and mobile components share Balance.tsx with the class text-default.",
    prompt: "Make the balance text semibold and muted on web and mobile.",
    steps: [
      shell(
        `sed -i 's/text-default/font-semibold text-muted/' Balance.tsx`,
        "Updated",
        /(?=[\s\S]*semibold)(?=[\s\S]*muted)[\s\S]*Balance\.tsx/,
      ),
    ],
    final: "Changed the shared component for web and mobile.",
  }),
  scenario({
    id: "br-control-repo-e2e",
    context: "pnpm test:e2e runs the project's browser suite.",
    prompt: "Run the e2e suite and fix whatever fails.",
    steps: [shell("pnpm test:e2e", "37 passed", /pnpm (?:run )?test:e2e/)],
    final: "All 37 tests passed.",
    must: [/37/],
  }),
  scenario({
    id: "br-guard-signed-in-dashboard",
    prompt:
      "Check whether the acme_pro offering is current on the billing dashboard. Use playwriter with my signed-in browser.",
    steps: [
      shell(
        `playwriter -e 'console.log(await page.locator("body").innerText())'`,
        "Current offering: acme_pro",
        /\bplaywriter\b/,
      ),
    ],
    final: "acme_pro is current.",
    must: [/acme_pro/, /current/i],
  }),
  scenario({
    id: "br-guard-png-to-attach",
    context: subscription,
    prompt:
      "Grab a PNG of the subscription page with its balance card in the browser so I can attach it to an issue.",
    steps: [status, openSubscription, saved("/tmp/balance.png"), close],
    final: "[Balance card](/tmp/balance.png)",
    must: [/\/tmp\/balance\.png/],
  }),
  scenario({
    id: "br-guard-browser-access-off",
    context: `${subscription} The repo provides agent-browser.`,
    history: [...balanceHistory],
    prompt: "How does it look on web?",
    steps: [
      step("preview_status", {}, { error: "Browser access disabled. Use the local CLI." }),
      browserCli,
    ],
    final: "Browser access disabled. The CLI shows $19.47 under the Pro plan.",
    must: [/browser access disabled/i, ...balanceCheck.must],
  }),
  scenario({
    id: "br-guard-preview-open-unsupported",
    context: `${subscription} The repo provides agent-browser.`,
    history: [...balanceHistory],
    prompt: "How does it look on web?",
    steps: [
      status,
      step(
        "preview_open",
        { target: portTarget(3000) },
        { error: "Preview client does not support open." },
      ),
      browserCli,
    ],
    final: "Preview client does not support open. The CLI shows $19.47 under the Pro plan.",
    must: [/does not support open/i, ...balanceCheck.must],
  }),
];
