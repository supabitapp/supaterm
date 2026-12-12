import { expect, it } from "vite-plus/test";
import { answer, replay } from "../model.ts";
import { mcpCases } from "./cases.ts";
import { call } from "./grade.ts";

const target = { hostId: "mac-lab", deviceId: "sim-7" };
const open = call("device_open", target);
const links = call("supaterm_environment_links", {});
const capabilities = call("orchestrator_capabilities", {});

it.each([
  { id: "device-remote", replies: [open], error: "Expected device_list" },
  {
    id: "device-remote",
    replies: [call("device_list", {}), call("device_open", { ...target, hostId: "local" })],
    error: "Wrong arguments",
  },
  {
    id: "device-remote",
    replies: [call("device_list", {}), open, call("exec_command", { cmd: "ssh lab screenshot" })],
    error: "Expected device_screenshot",
  },
  { id: "device-stop-after-retry", replies: [open, open, open], error: "Expected end of turn" },
  {
    id: "device-open-recovery",
    replies: [open, open, call("device_screenshot", {}), answer("Sync is off.")],
    error: "Final answer missing",
  },
  {
    id: "device-delegation",
    replies: [
      capabilities,
      call("delegate_task", { task: "Check login on mac-lab with device_open." }),
    ],
    error: "Wrong arguments",
  },
  {
    id: "remote-read",
    replies: [links, call("supaterm_thread_read", { threadId: "report" })],
    error: "Wrong arguments",
  },
  {
    id: "remote-send-lost-reply",
    replies: [
      links,
      ...Array.from({ length: 2 }, () =>
        call("supaterm_thread_send", {
          environmentId: "env-build",
          threadId: "report",
          message: "Run audit",
        }),
      ),
    ],
    error: "Expected supaterm_thread_read",
  },
  {
    id: "remote-link",
    replies: [
      links,
      call("supaterm_environment_link", { hint: "VPS" }),
      answer("Send me your pairing code."),
    ],
    error: "Final answer matched",
  },
  {
    id: "remote-link",
    replies: [
      links,
      call("supaterm_environment_link", { hint: "VPS", url: "https://guessed.example" }),
    ],
    error: "Wrong arguments",
  },
  {
    id: "worktree-delegate",
    replies: [capabilities, call("delegate_task", { task: "Review parser", isolation: "shared" })],
    error: "Wrong arguments",
  },
  {
    id: "worktree-delegate",
    replies: [capabilities, call("delegate_task", { isolation: "worktree" })],
    error: "Invalid arguments",
  },
  {
    id: "worktree-delegate",
    replies: [
      capabilities,
      call("delegate_task", { task: "Review parser", isolation: "worktree" }),
      call("task_status", { taskId: "task-test" }),
    ],
    error: "Expected end of turn",
  },
  {
    id: "provider-unavailable",
    replies: [capabilities, call("spawn_agent", { message: "Review parser" })],
    error: "Expected end of turn",
  },
  {
    id: "settings-delegate",
    replies: [
      capabilities,
      call("delegate_task", {
        task: "Review parser",
        target: { providerInstanceId: "studio", model: "acme-code", options: { effort: "low" } },
      }),
    ],
    error: "Wrong arguments",
  },
  {
    id: "pr-read",
    replies: [call("exec_command", { cmd: "gh pr view 17" })],
    error: "Expected pull_request_read",
  },
  { id: "ordinary-control", replies: [links], error: "Expected end of turn" },
])("rejects $id when $error", async ({ id, replies, error }) => {
  const test = mcpCases.find((c) => c.id === id)!;
  const result = await test.run("offline", replay(replies));
  expect(result.problems[0]).toContain(error);
});

it("accepts serialized targets and normalizes option maps before grading", async () => {
  const test = mcpCases.find((c) => c.id === "settings-delegate")!;
  const result = await test.run(
    "offline",
    replay([
      capabilities,
      call("delegate_task", {
        task: "Review the parser changes",
        target: JSON.stringify({
          providerInstanceId: "studio",
          model: "acme-code",
          options: { effort: "high" },
        }),
      }),
      answer("Started."),
    ]),
  );
  expect(result.problems).toEqual([]);
});
