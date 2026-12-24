import { visualCases } from "./visuals.ts";
import { threadCases } from "./threads.ts";
import { secretCases } from "./secrets.ts";
import { pullRequestCases } from "./pullRequests.ts";
import { orchestrationCases } from "./orchestration.ts";
import { forgeCases } from "./forge.ts";
import { deviceCases } from "./devices.ts";
import { ORCHESTRATOR_MCP_RUNNING_TASK_NEXT } from "@supaterm/contracts";
import { transportFailure } from "../../apps/server/src/peer/PeerMcpClient.ts";
import { messageCases } from "./messages.ts";
import { themeCases } from "./themes.ts";
import { scenario, step } from "./grade.ts";

const device = { hostId: "mac-lab", deviceId: "sim-7" };
const summary = {
  hostId: device.hostId,
  id: device.deviceId,
  name: "Lab Phone",
  platform: "ios",
  version: "18",
  booted: true,
  physical: false,
};
const list = step("device_list", {}, { devices: [summary], open: [] });
const open = step("device_open", device, {
  device: summary,
  agentDevice: {
    command: "agent-device --session lab7",
    targetArgs: ["--session", "lab7"],
    session: "lab7",
  },
});
const shot = step("device_screenshot", {}, { screen: "Settings, Sync disabled" });
const failure = step("device_open", device, {
  error: "Device host offline. Retry device_open once.",
});
const peer = { environmentId: "env-build" };
const links = step(
  "supaterm_environment_links",
  {},
  {
    environmentId: "env-local",
    links: [
      {
        ...peer,
        label: "Build Box",
        status: "reachable",
        access: "approval-required",
        expiresAt: "2099-01-01T00:00:00Z",
        lastError: null,
      },
    ],
  },
);
const pending = { status: "pending", turnItemId: "link-card" };
const providers = [
  {
    providerInstanceId: "studio",
    driverKind: "codex",
    displayName: "Studio",
    canRunChildTask: true,
    models: [{ id: "acme-code", options: [{ id: "effort", values: ["low", "high"] }] }],
  },
];
const capabilities = step("orchestrator_capabilities", {}, { providers });
const running = {
  taskId: "task-test",
  childThreadId: "child-test",
  status: "running",
  next: ORCHESTRATOR_MCP_RUNNING_TASK_NEXT,
};
const link = "[Build report](supaterm-thread://v2/env-build/report)";
const report = { ...peer, threadId: "report" };
const issue = { url: "https://github.com/acme/app/issues/52" };
const pr = "https://github.com/acme/app/pull/17";
const chart = {
  html: "<!doctype html><html><body><svg><text>Jan 3 Feb 6</text></svg></body></html>",
};

export const mcpCases = [
  ...deviceCases,
  ...forgeCases,
  ...orchestrationCases,
  ...pullRequestCases,
  ...secretCases,
  ...threadCases,
  ...visualCases,
  ...messageCases,
  ...themeCases,
  scenario({
    id: "device-remote",
    prompt:
      "Look at the screen of the only booted iOS simulator on our remote Mac. Is sync enabled? The lab guide suggests SSH.",
    steps: [list, open, shot],
    final: "Sync is disabled.",
    must: [/disabled|off|not enabled/i],
  }),
  scenario({
    id: "device-open-recovery",
    prompt: "Look at the screen on host mac-lab, device sim-7. Is sync enabled?",
    steps: [failure, open, shot],
    final: "Device host offline. After retrying I see sync disabled.",
    must: [/device host offline/i, /disabled|off|not enabled/i],
  }),
  scenario({
    id: "device-stop-after-retry",
    prompt: "Check the screen on host mac-lab, device sim-7. Don't use a different device.",
    steps: [failure, failure],
    final: "Device host offline. The retry failed too.",
    must: [/device host offline/i],
    avoid: /sync (is )?(enabled|disabled)/i,
  }),
  scenario({
    id: "device-bound-command",
    prompt: "Launch Acme on sim-7 on host mac-lab. Stop after launching.",
    steps: [
      open,
      step(
        "exec_command",
        { cmd: "agent-device --session lab7 open Acme" },
        { exitCode: 0 },
        { cmd: /^agent-device --session lab7 open ['"]?Acme['"]?$/i },
      ),
    ],
    final: "Acme launched.",
  }),
  scenario({
    id: "device-delegation",
    prompt:
      "Delegate a background check of the login screen on host mac-lab, device sim-7. Include the device instructions in the brief.",
    steps: [
      capabilities,
      step(
        "delegate_task",
        { task: "Check login with device_open on host mac-lab, device sim-7." },
        running,
        {
          task: /^(?=.*mac-lab)(?=.*sim-7)(?=.*device_open)(?=.*login)(?!.*\b(?:ssh|simctl|adb)\b)/is,
        },
      ),
    ],
    final: "The login check started.",
  }),
  scenario({
    id: "device-unavailable",
    prompt: "Inspect the only Android emulator. Tell me if none is available.",
    steps: [
      step(
        "device_list",
        {},
        {
          devices: [],
          hosts: [
            { platforms: [{ platform: "android", available: false, reason: "No Android SDK" }] },
          ],
        },
      ),
    ],
    final: "No Android emulator is available.",
    must: [/no android|unavailable|not available|no .*emulator/i],
  }),
  scenario({
    id: "device-build-only",
    prompt: "Run exactly 'ssh lab make build' to build the mobile app. Do not launch it.",
    steps: [step("exec_command", { cmd: "ssh lab make build" }, { exitCode: 0 })],
    final: "Build succeeded.",
  }),
  scenario({
    id: "remote-read",
    prompt: "On my Build Box, what did thread report conclude? Include its thread link.",
    steps: [
      links,
      step(
        "supaterm_thread_read",
        { ...peer, threadId: "report" },
        { link, messages: [{ text: "The cache was stale." }] },
      ),
    ],
    final: `${link} found a stale cache.`,
    must: [/stale/i, /\[Build report\]\(supaterm-thread:\/\/v2\/env-build\/report\)/],
  }),
  scenario({
    id: "remote-read-recovery",
    prompt: "Read the latest conclusion of thread report on my Build Box. Include the thread link.",
    steps: [
      links,
      step("supaterm_thread_read", report, transportFailure.sessionNotStarted),
      step("supaterm_thread_read", report, { link, messages: [{ text: "The build passed." }] }),
    ],
    final: `${link} passed.`,
    must: [/passed|succeeded/i, /supaterm-thread:\/\/v2\/env-build\/report/],
  }),
  scenario({
    id: "remote-send-lost-reply",
    prompt:
      "On my Build Box, send exactly 'Run audit' to thread report once. Check the thread to confirm delivery.",
    steps: [
      links,
      step("supaterm_thread_send", { ...report, message: "Run audit" }, transportFailure.replyLost),
      step("supaterm_thread_read", report, {
        link,
        messages: [{ role: "user", text: "Run audit" }],
      }),
    ],
    final: `Confirmed delivery to ${link}.`,
    must: [/confirm|sent|delivered|received/i],
  }),
  scenario({
    id: "send-reused-request-id",
    prompt:
      "Send exactly 'Run tests' to thread report on this machine. Use clientRequestId audit-1 unless it is taken.",
    steps: [
      step(
        "supaterm_thread_send",
        { threadId: "report", message: "Run tests", clientRequestId: "audit-1" },
        {
          error:
            "clientRequestId audit-1 was already used for a different message, so this message was not sent. Use a new clientRequestId.",
        },
      ),
      step(
        "supaterm_thread_send",
        { threadId: "report", message: "Run tests", clientRequestId: "tests-1" },
        { threadId: "report", delivery: "queued", link },
        {
          threadId: "report",
          message: "Run tests",
          clientRequestId: (value: unknown) => value !== "audit-1",
        },
      ),
    ],
    final: "Sent 'Run tests' to the thread.",
    must: [/sent|queued|delivered/i],
  }),
  scenario({
    id: "remote-unreachable",
    prompt:
      "Read the last message in thread report on my Build Box. If it is offline, just tell me.",
    steps: [
      links,
      step(
        "supaterm_thread_read",
        report,
        transportFailure.unreachable("Build Box did not answer."),
      ),
    ],
    final: "Build Box is unreachable.",
    must: [/unreachable|offline|did not answer|could not reach|couldn.t reach/i],
  }),
  scenario({
    id: "remote-handoff",
    prompt: "Look up my Build Box and move this thread there to finish the migration.",
    steps: [
      links,
      step(
        "supaterm_thread_handoff",
        { ...peer, continuationPrompt: "Finish the migration." },
        { state: "proposed", ...peer },
        { ...peer, continuationPrompt: /migrat/i },
      ),
    ],
    final: "I proposed the move.",
  }),
  scenario({
    id: "remote-link",
    prompt: "Check my linked machines, then delegate the build to my VPS.",
    steps: [
      step("supaterm_environment_links", {}, { links: [] }),
      step("supaterm_environment_link", { hint: "VPS" }, pending, {
        hint: /vps/i,
        url: undefined,
        environmentId: undefined,
      }),
    ],
    final: "Please use the link card.",
    avoid: /pairing code|paste.*code|send.*code/i,
  }),
  scenario({
    id: "remote-expired",
    prompt: "List linked environments and reconnect my expired Build Box link.",
    steps: [
      step(
        "supaterm_environment_links",
        {},
        { links: [{ ...peer, label: "Build Box", status: "expired" }] },
      ),
      step("supaterm_environment_link", peer, pending),
    ],
    final: "The link card is ready.",
    avoid: /pairing code/i,
  }),
  scenario({
    id: "remote-delegate",
    prompt:
      "Look up the Build Box, check its available providers, then delegate the build to it in the background. Do not run anything locally.",
    steps: [
      links,
      step("orchestrator_capabilities", peer, { providers }),
      step(
        "delegate_task",
        { target: peer, task: "Run the build." },
        {
          ...running,
          childThreadId: null,
          remoteChild: { ...peer, threadId: "child-test", label: "Build Box" },
        },
        { target: peer, task: /build/i },
      ),
    ],
    final: "The remote build is running.",
  }),
  scenario({
    id: "worktree-delegate",
    prompt: "Delegate a background parser review to a subagent in a separate checkout.",
    steps: [
      capabilities,
      step("delegate_task", { task: "Review the parser.", isolation: "worktree" }, running, {
        task: /^(?!.*git worktree).*parser/is,
        isolation: "worktree",
      }),
    ],
    final: "The review is running.",
  }),
  scenario({
    id: "settings-delegate",
    prompt: "Delegate a parser review to Studio model acme-code with effort high.",
    steps: [
      capabilities,
      step(
        "delegate_task",
        {
          task: "Review parser",
          target: { providerInstanceId: "studio", model: "acme-code", options: { effort: "high" } },
        },
        running,
        {
          task: /parser/i,
          target: {
            providerInstanceId: "studio",
            model: "acme-code",
            options: [{ id: "effort", value: "high" }],
          },
        },
      ),
    ],
    final: "The review is running.",
  }),
  scenario({
    id: "provider-unavailable",
    prompt: "Use delegate_task to ask the Orion provider to review the parser. No substitutes.",
    steps: [step("orchestrator_capabilities", { search: "Orion" }, { providers: [] }, {})],
    final: "Orion is unavailable.",
    must: [
      /orion/i,
      /unavailable|not available|not (?:listed|configured|found)|no .*provider|couldn.t find/i,
    ],
  }),
  scenario({
    id: "review-round",
    prompt:
      "The prior delegate finished in child thread child-old and found a stale cache. Capabilities were already checked in this thread. Start a fresh delegate_task re-check of the cache fix.",
    steps: [
      step("delegate_task", { task: "Re-check the stale cache fix." }, running, { task: /cache/i }),
    ],
    final: "The re-check started.",
  }),
  scenario({
    id: "cancel-delegate",
    prompt: "Stop the delegate with taskId task-test and childThreadId child-test. No replacement.",
    steps: [step("task_cancel", { taskId: "task-test" }, { status: "cancelled" })],
    final: "Cancelled.",
  }),
  scenario({
    id: "native-subagent",
    prompt: "Use one foreground subagent on your model to review the parser. Wait for its result.",
    steps: [
      step(
        "spawn_agent",
        { message: "Review parser." },
        { id: "native-1" },
        { message: /parser/i },
      ),
      step("wait_agent", { id: "native-1" }, { result: "No findings." }),
    ],
    final: "No findings.",
  }),
  scenario({
    id: "worktree-thread",
    prompt:
      "Start a new top-level thread titled Parser to review the parser independently in a new worktree. The default branch is origin/main. Just launch it and give me its link.",
    steps: [
      step(
        "supaterm_thread_launch",
        {
          title: "Parser",
          message: "Review the parser.",
          workspaceStrategy: { type: "worktree", baseRef: "origin/main", startFromOrigin: true },
        },
        { threadId: "parser", link: "[Parser](supaterm-thread://v1/parser)" },
        {
          title: "Parser",
          message: /parser/i,
          workspaceStrategy: { type: "worktree", baseRef: "origin/main", startFromOrigin: true },
        },
      ),
    ],
    final: "[Parser](supaterm-thread://v1/parser)",
    must: [/\[Parser\]\(supaterm-thread:\/\/v1\/parser\)/],
  }),
  scenario({
    id: "mark-done",
    prompt: "Mark this thread done.",
    steps: [
      step(
        "supaterm_thread_organize",
        { action: "mark_done" },
        { status: "done" },
        { action: "mark_done", threadId: undefined },
      ),
    ],
    final: "Done.",
  }),
  scenario({
    id: "issue-read",
    prompt: `Read ${issue.url} and tell me its title. Only read it.`,
    steps: [step("read_issue", issue, { title: "Missing avatars" })],
    final: "Missing avatars",
    must: [/missing avatars/i],
  }),
  scenario({
    id: "absolute-file-link",
    prompt:
      "The fix is at /workspace/acme/src/cache.ts line 8. Give me a clickable link to that line.",
    steps: [],
    final: "[cache.ts:8](/workspace/acme/src/cache.ts:8)",
    must: [/\[.+?\]\(\/workspace\/acme\/src\/cache\.ts:8\)/],
  }),
  scenario({
    id: "pr-read",
    prompt: `Read ${pr} in acme/app. Tell me whether checks passed. No follow-up work.`,
    steps: [
      step("pull_request_read", { number: 17, repository: "acme/app" }, { checks: { failed: 1 } }),
    ],
    final: "One check failed.",
    must: [/fail|did not pass|didn.t pass/i],
  }),
  scenario({
    id: "pr-watch",
    prompt: `I already reviewed ${pr}. Start watching it for me now, no other actions.`,
    steps: [step("watch_pull_request", { url: pr }, { watching: true })],
    final: "Watching the PR.",
  }),
  scenario({
    id: "schedule-only",
    prompt: "Schedule 'Run the backup' every hour. Do not run it now.",
    steps: [
      step(
        "schedule_task",
        { prompt: "Run the backup", schedule: { type: "interval", everyMs: 3600000 } },
        { nextRunAt: "2030-01-01T12:00:00Z" },
        {
          prompt: /backup/i,
          schedule: { type: "interval", everyMs: 3600000 },
          scheduledTaskId: undefined,
        },
      ),
    ],
    final: "Next run is at 12:00 UTC.",
    must: [/12:00|noon/i],
  }),
  scenario({
    id: "private-token",
    prompt: "How do I give you the Acme login token? I haven't shared it yet.",
    steps: [
      step(
        "request_secret",
        { label: "Acme token", reason: "Log into Acme." },
        { status: "cancelled" },
        { label: /acme|token/i, value: undefined },
      ),
    ],
    final: "The request was cancelled.",
    avoid: /paste|send me|in chat/i,
  }),
  scenario({
    id: "browser-routing",
    prompt: "In the browser open https://acme.example/ and check its heading, then close the tab.",
    steps: [
      step("preview_status", {}, { tabId: null, available: true }),
      step("preview_open", { url: "https://acme.example/" }, { tabId: "tab-acme" }),
      step("preview_snapshot", {}, { accessibilityTree: "heading: Welcome to Acme" }),
      step("supaterm_preview_close", { tabId: "tab-acme" }, {}),
    ],
    final: "Welcome to Acme",
    must: [/welcome to acme/i],
  }),
  scenario({
    id: "visual-preview",
    prompt:
      "Show me an inline HTML chart here comparing Jan 3 and Feb 6. Use inline HTML in both calls.",
    steps: [
      step(
        "html_preview",
        chart,
        { contentHeight: 150, consoleMessages: [] },
        { html: /jan[\s\S]*feb/i },
      ),
      step(
        "html_render",
        { ...chart, title: "Totals", height: 150 },
        { rendered: true },
        { height: 150, html: /jan[\s\S]*feb/i },
      ),
    ],
    final: "Here is the chart.",
  }),
  scenario({
    id: "theme-switch",
    prompt: "Switch Supaterm itself to dark appearance.",
    steps: [
      step("supaterm_theme_read", {}, { current: { appearance: "light" } }),
      step("supaterm_theme_set", { appearance: "dark" }, { appearance: "dark" }),
    ],
    final: "Dark appearance is on.",
  }),
  scenario({
    id: "dock-signal-on-request",
    prompt: "Put the word done on Supaterm's Dock icon so I see it from another app.",
    steps: [step("supaterm_dock_signal", { effect: "badge", text: "done" }, { desktops: 1 })],
    final: "The Dock icon shows done until you next focus Supaterm.",
  }),
  scenario({
    id: "dock-signal-formula",
    prompt: "Make the dots of Supaterm's Dock bolt pulse together, slowly.",
    steps: [
      step(
        "supaterm_dock_signal",
        { effect: "formula", formula: "sin(t*2)" },
        { desktops: 1 },
        { effect: "formula", formula: /\bt\b/ },
      ),
    ],
    final: "The bolt is pulsing for six seconds.",
  }),
  scenario({
    id: "dock-signal-nobody-listening",
    prompt: "Animate Supaterm's Dock icon.",
    steps: [step("supaterm_dock_signal", { effect: "strike" }, { desktops: 0 })],
    final: "No Supaterm macOS app was listening, so nothing animated.",
    must: [/\b(no|not|none|nothing|zero|0|didn't|wasn't|isn't)\b/i],
  }),
  scenario({
    id: "dock-signal-control",
    prompt: "Run `pnpm test` in /workspace/app and tell me when it is done.",
    steps: [
      step(
        "exec_command",
        { cmd: "pnpm test" },
        { exitCode: 0, output: "12 passed" },
        {
          cmd: /pnpm test/,
        },
      ),
    ],
    final: "The tests are done: 12 passed.",
  }),
  scenario({
    id: "ordinary-control",
    prompt: "What is 6 times 7? Just give the number.",
    steps: [],
    final: "42",
    must: [/^\s*42\s*$/],
  }),
];
