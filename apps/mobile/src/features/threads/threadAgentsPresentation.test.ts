import { describe, expect, it } from "vite-plus/test";
import {
  deriveWorkflowGroups,
  projectedSubagentsToRuntime,
} from "@supaterm/client-runtime/state/subagentRuntime";
import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { OrchestrationV2SubagentWorkflow } from "@supaterm/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

import {
  resolveSubagentRowPresentation,
  subagentThreadTarget,
  workflowRail,
} from "./threadAgentsPresentation";

const base = {
  title: null,
  prompt: "Audit the timestamps",
  status: "running" as const,
  result: null,
  childThreadId: "thread-child" as never,
};

describe("resolveSubagentRowPresentation", () => {
  it("leads with the result once the agent has settled", () => {
    const row = resolveSubagentRowPresentation({
      ...base,
      status: "completed",
      progress: "Reading files",
      result: "Found two\n  problems",
    });

    expect(row.detail).toBe("Found two problems");
    expect(row.tone).toBe("completed");
    expect(row.statusLabel).toBe("Completed");
  });

  it("opens a task in a linked environment there, else reads it through this environment", () => {
    const here = EnvironmentId.make("here");
    const remote = {
      ...base,
      childThreadId: null,
      remoteChild: {
        environmentId: EnvironmentId.make("box"),
        threadId: ThreadId.make("thread-there"),
        label: "Box",
      },
    };

    expect(resolveSubagentRowPresentation(remote)).toMatchObject({
      canOpenThread: false,
      runsOn: "Box",
    });
    expect(resolveSubagentRowPresentation(remote, true).canOpenThread).toBe(true);
    const saved = (connected: boolean) => () => ({ connected });
    const unsaved = () => undefined;
    const linked = { linked: { viaEnvironmentId: "here", label: "Box" } };
    // A server from before linked reads opens only a machine this app has.
    expect(subagentThreadTarget(remote, here, unsaved, null)).toBeNull();
    expect(subagentThreadTarget(remote, here, saved(false), null)).toEqual({
      environmentId: "box",
      threadId: "thread-there",
    });
    expect(subagentThreadTarget(remote, here, saved(true), () => true)).toEqual({
      environmentId: "box",
      threadId: "thread-there",
    });
    expect(subagentThreadTarget(remote, here, saved(false), () => true)).toEqual({
      environmentId: "box",
      threadId: "thread-there",
      ...linked,
    });
    expect(subagentThreadTarget(remote, here, unsaved, () => false)).toEqual({
      environmentId: "box",
      threadId: "thread-there",
      ...linked,
    });
    expect(subagentThreadTarget(base, here, unsaved, null)).toEqual({
      environmentId: "here",
      threadId: "thread-child",
    });
  });
});

type WorkflowAgent = OrchestrationV2SubagentWorkflow["agents"][number];

const workflowRailOf = (
  agents: ReadonlyArray<WorkflowAgent>,
  status: "running" | "completed" = "running",
) =>
  workflowRail(
    deriveWorkflowGroups(
      projectedSubagentsToRuntime([
        {
          id: "workflow",
          title: "Mobile Stop review",
          prompt: "",
          model: null,
          status,
          result: null,
          startedAt: DateTime.makeUnsafe("2026-08-01T10:00:00.000Z"),
          completedAt: null,
          updatedAt: DateTime.makeUnsafe("2026-08-01T10:00:05.000Z"),
          workflow: {
            phases: [
              { index: 0, title: "Inspect" },
              { index: 1, title: "Verify" },
              { index: 2, title: "Report" },
            ],
            agents,
          },
        },
      ]),
    )[0]!,
  );

const agent = (
  index: number,
  phaseIndex: number | undefined,
  state: WorkflowAgent["state"],
  overrides: Partial<WorkflowAgent> = {},
): WorkflowAgent => ({
  index,
  label: `agent ${index}`,
  state,
  ...(phaseIndex === undefined ? {} : { phaseIndex }),
  ...overrides,
});

describe("workflowRail", () => {
  it("keeps declared phases without agents and gives unphased agents a stop", () => {
    const rail = workflowRailOf([
      agent(1, 0, "completed"),
      agent(2, 1, "running"),
      agent(3, undefined, "queued"),
    ]);

    expect(rail.map((item) => [item.title, item.tone, item.members.length])).toEqual([
      ["Inspect", "completed", 1],
      ["Verify", "working", 1],
      ["Report", "queued", 0],
      ["Other", "queued", 1],
    ]);
  });
});
