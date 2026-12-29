import "~/index.css";
import { RegistryContext } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { pullRequestEnvironment } from "~/state/pullRequests";
import {
  EnvironmentId,
  NodeId,
  ProjectId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@supaterm/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { mSource } from "gt-react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { pullRequestWatchTaskId } from "@supaterm/shared/orchestrationV2PendingBackgroundWork";
import { ThreadNow } from "./ThreadNow";
vi.mock(import("./CommandOutputPanel"), () => ({
  useCommandOutputStreaming: () => true,
  CommandOutputPanel: () => <div>Command output stream</div>,
}));

import { render } from "../../../test/render";
import { PopoverCreateHandle } from "../ui/popover";
import type { BackgroundTaskOutputTarget } from "./BackgroundWork";
import { backgroundWorkNowItems, runStopNowItem } from "./ThreadActivityBanners";

it("opens each listed task from the background work line while a subagent reports progress", async () => {
  const audit = "python3 audit.py -j 6\n> scratch/audit.log 2>&1";
  const at = DateTime.makeUnsafe("2026-11-25T00:00:00.000Z");
  const inspectThreadId = ThreadId.make("inspect-thread");
  const onOpenThread = vi.fn();
  const item = backgroundWorkNowItems({
    environmentId: EnvironmentId.make("test"),
    threadId: ThreadId.make("thread"),
    projectId: ProjectId.make("project"),
    locale: undefined,
    pullRequests: [],
    tasks: [
      {
        taskId: "serve",
        kind: "command",
        command: "bash -lc 'vp run dev'",
        description: "bash -lc 'vp run dev'",
      },
      { taskId: "audit", kind: "command", command: audit, description: "Audit", awaited: true },
      {
        taskId: "inspect",
        kind: "subagent",
        description: "Inspect",
        childThreadId: inspectThreadId,
      },
    ],
    turnItems: [
      {
        id: TurnItemId.make("inspect"),
        threadId: ThreadId.make("thread"),
        runId: null,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 0,
        status: "running",
        title: null,
        startedAt: at,
        completedAt: null,
        updatedAt: at,
        type: "subagent",
        subagentId: NodeId.make("inspect"),
        origin: "provider_native",
        driver: ProviderDriverKind.make("claudeAgent"),
        providerInstanceId: ProviderInstanceId.make("claudeAgent"),
        childThreadId: inspectThreadId,
        prompt: "Inspect the repository",
        progress: "Reading files",
        result: null,
      },
    ],
    outputHandle: PopoverCreateHandle<BackgroundTaskOutputTarget>(),
    stop: null,
    onOpenThread,
  }).background;
  await using screen = await render(
    <>
      {item?.description}
      {item?.actions}
      {item?.popover}
    </>,
  );
  await expect.element(screen.getByRole("button", { name: "Details" })).not.toBeInTheDocument();
  expect(screen.container.textContent).toContain("Inspect: Reading files");
  await screen.getByRole("button", { name: "Open subagent Inspect" }).click();
  expect(onOpenThread).toHaveBeenCalledWith(inspectThreadId, undefined, "primary");
  await screen.getByRole("button", { name: "vp run dev" }).click();
  await expect
    .element(page.getByRole("dialog").getByText("Command", { exact: true }))
    .toBeVisible();
  await screen.getByRole("button", { name: "Audit" }).click();
  const popup = page.getByRole("dialog", { name: "Output: Audit" });
  await vi.waitFor(() => expect(popup.element().textContent).toContain(audit));
  await expect.element(page.getByText("Command output stream")).toBeVisible();
  await expect.element(popup.getByText("Waiting", { exact: true })).toBeVisible();
});

it("keeps Stop visible and reveals the remaining watches and command output as space changes", async () => {
  const pullRequests = [921, 922, 923].map((number) => ({
    host: "github.com",
    repository: "acme/app",
    number,
    source: "agent" as const,
    watch: {
      startedAt: "2026-12-11T14:00:00Z",
      remarksThrough: "2026-12-11T14:00:00Z",
      headSha: "abc",
      failedChecks: [],
      passed: number !== 921,
      passedChecks: [],
      remarkIds: [],
      conflicting: false,
      wakes: 0,
      checksPending: number === 921,
      ...(number === 922 ? { until: "merged" as const } : {}),
    },
    linkedAt: "2026-12-11T14:00:00Z",
    url: `https://github.com/acme/app/pull/${number}`,
    snapshot: null,
    stack: null,
  }));
  const outputHandle = PopoverCreateHandle<BackgroundTaskOutputTarget>();
  const environmentId = EnvironmentId.make("test");
  const projectId = ProjectId.make("project");
  const checks = pullRequestEnvironment.checks({
    environmentId,
    input: { projectId, host: "github.com", repository: "acme/app", number: 922 },
  });
  const registry = AtomRegistry.make({
    initialValues: [
      [
        checks,
        AsyncResult.success({
          state: "open",
          checks: [{ name: "Build", status: "success", description: null, url: null }],
        }),
      ],
    ],
  });
  using _registry = { [Symbol.dispose]: () => registry.dispose() };
  const work = (withSubagent: boolean) =>
    backgroundWorkNowItems({
      environmentId,
      threadId: ThreadId.make("thread"),
      projectId,
      locale: undefined,
      pullRequests,
      tasks: [
        {
          taskId: "command",
          kind: "command",
          description: "Check",
          command: "vp run check:changed",
        },
        ...(withSubagent
          ? [{ taskId: "inspect", kind: "subagent" as const, description: "Inspect" }]
          : []),
        ...pullRequests.map((link) => ({
          kind: "monitor" as const,
          taskId: pullRequestWatchTaskId(link),
          ...(link.number !== 923 ? { awaited: true as const } : {}),
        })),
      ],
      turnItems: [],
      outputHandle,
      stop: { status: "ready", onStop: async () => {} },
      onOpenThread: vi.fn(),
    }).background;
  const line = (width: number, withSubagent = false) => (
    <div style={{ width }}>
      <RegistryContext value={registry}>
        <ThreadNow attention={null} work={work(withSubagent)} goal={null} />
      </RegistryContext>
    </div>
  );
  await using screen = await render(line(270));
  const more = screen.getByRole("button", { name: "Show 3 more" });
  await expect.element(more).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Stop" })).toBeVisible();
  const second = screen.getByRole("button", { name: "PR #922 · Awaiting merge" });
  await expect.element(second).not.toBeInTheDocument();
  await more.click();
  await screen.getByRole("button", { name: "PR #921 · Awaiting checks" }).click();
  await expect
    .element(page.getByRole("dialog").getByText(/waits for running checks/))
    .toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(screen.getByRole("button", { name: "PR #923 · Watching" })).toBeVisible();
  await second.click();
  await expect.element(page.getByRole("dialog").getByText("Build")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await screen.getByRole("button", { name: "Check" }).click();
  const output = page.getByRole("dialog", { name: "Output: Check" });
  await expect.element(output).toBeVisible();
  await screen.rerender(line(270, true));
  await expect.element(output).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await screen.getByRole("button", { name: "Show fewer" }).click();
  await expect.element(screen.getByRole("button", { name: "Check" })).not.toBeInTheDocument();
  await screen.rerender(line(730));
  await expect.element(screen.getByRole("button", { name: "Check" })).toBeVisible();
  await expect.element(more).not.toBeInTheDocument();
});

it("keeps the ticking timer out of the alert that says the agent ignored Stop", async () => {
  await using screen = await render(
    <ThreadNow
      attention={runStopNowItem({
        environmentId: EnvironmentId.make("test"),
        threadId: ThreadId.make("thread"),
        stop: {
          runId: RunId.make("run"),
          state: "unresponsive",
          requestedAt: "2026-11-09T00:00:00Z",
          background: false,
        },
        resolve: mSource,
        locale: "en",
        canForceStop: false,
        forceStopping: false,
        onForceStop: () => {},
      })}
      work={null}
      goal={null}
    />,
  );
  const alert = screen.getByRole("alert");
  await expect.element(alert).toBeVisible();
  expect(alert.element().textContent).toContain("Agent not responding to Stop");
  const timer = screen.getByText(/^\d.*[dhms]$/);
  await expect.element(timer).toBeVisible();
  // Every tick inside an alert is announced again.
  expect(timer.element().closest("[role=alert]")).toBeNull();
});
