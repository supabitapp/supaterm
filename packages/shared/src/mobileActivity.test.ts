import { ProjectId, RunId, RuntimeRequestId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@supaterm/contracts/orchestrationV2";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import { activityRows } from "./mobileActivity.ts";

const at = (seconds: number) => DateTime.makeUnsafe(1_800_000_000_000 + seconds * 1000);
const instance = ProviderInstanceId.make("codex");

function shell(
  id: string,
  changes: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell {
  const threadId = ThreadId.make(id);
  return {
    id: threadId,
    projectId: ProjectId.make("project"),
    title: id,
    providerInstanceId: instance,
    modelSelection: { instanceId: instance, model: "model" },
    runtimeMode: "full-access",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    latestRunId: null,
    activeRunId: null,
    status: "idle",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: at(0),
    updatedAt: at(0),
    archivedAt: null,
    doneOverride: null,
    doneAt: null,
    lastVisitedAt: null,
    deletedAt: null,
    ...changes,
  };
}

const asks = (kind: "command" | "user_input", seconds: number, userOnly = false) => ({
  pendingRuntimeRequest: {
    id: RuntimeRequestId.make(`request:${kind}:${seconds}`),
    kind,
    createdAt: at(seconds),
    ...(userOnly ? { userOnly } : {}),
  },
});
const child = (
  id: string,
  kind: "subagent" | "sideChat",
  creationSource: "mcp" | "provider" = "mcp",
) => ({
  creationSource,
  createdBy: "agent" as const,
  activityRunStatus: "running" as const,
  lineage: {
    rootThreadId: ThreadId.make("parent"),
    parentThreadId: ThreadId.make("parent"),
    relationshipToParent: kind === "subagent" ? ("subagent" as const) : null,
    ...(kind === "sideChat" ? { sideChat: true } : {}),
  },
  id: ThreadId.make(id),
});

const rows = (threads: OrchestrationV2ThreadShell[]) => {
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  return activityRows(threads, (id) => byId.get(id), 1_800_000_100_000)
    .values()
    .filter((row) => !row.dismissed)
    .map((row) => [row.thread.id, row.status])
    .toArray();
};

describe("activityRows", () => {
  const parent = shell("parent");
  it.each([
    {
      case: "a coordinator-answerable subagent question stays off the card",
      threads: [
        parent,
        shell("child", { ...child("child", "subagent"), ...asks("user_input", 1) }),
      ],
      expected: [],
    },
    {
      case: "a live subagent approval reaches the parent",
      threads: [
        parent,
        shell("approver", { ...child("approver", "subagent"), ...asks("command", 1) }),
      ],
      expected: [["parent", "approval"]],
    },
    ...[
      { runningSubagentCount: 1, expected: [["parent", "approval"]] },
      { runningSubagentCount: 0, expected: [] },
    ].map(({ runningSubagentCount, expected }) => ({
      case: `an approval after the subagent's run ended, with ${runningSubagentCount} background agents`,
      threads: [
        parent,
        shell("ended", {
          ...child("ended", "subagent"),
          ...asks("command", 1),
          activityRunStatus: null,
          runningSubagentCount,
        }),
      ],
      expected,
    })),
    {
      case: "a side chat question reaches the parent instead of its own row",
      threads: [parent, shell("side", { ...child("side", "sideChat"), ...asks("user_input", 1) })],
      expected: [["parent", "user_input"]],
    },
    {
      case: "a finished side chat announces its own result and a finished subagent does not",
      threads: [
        parent,
        ...(["sideChat", "subagent"] as const).map((kind) =>
          shell(kind, {
            ...child(kind, kind),
            activityRunStatus: null,
            status: "completed",
            latestRunId: RunId.make(`run:${kind}`),
            latestRunCompletedAt: at(5),
          }),
        ),
      ],
      expected: [["sideChat", "completed"]],
    },
    {
      case: "a finished side chat stays quiet while its parent is snoozed",
      threads: [
        { ...parent, snoozedUntil: at(600), snoozedAt: at(1) },
        shell("sideChat", {
          ...child("sideChat", "sideChat"),
          activityRunStatus: null,
          status: "completed",
          latestRunId: RunId.make("run:sideChat"),
          latestRunCompletedAt: at(5),
        }),
      ],
      expected: [],
    },
    {
      case: "an archived child cannot put its parent back in the approval queue",
      threads: [
        parent,
        shell("archived", {
          ...child("archived", "subagent"),
          ...asks("command", 1),
          archivedAt: at(2),
        }),
      ],
      expected: [],
    },
    {
      case: "a provider-native subagent adds nothing",
      threads: [
        parent,
        shell("native", { ...child("native", "subagent", "provider"), ...asks("command", 1) }),
      ],
      expected: [],
    },
    {
      case: "a preparing run reads as starting",
      threads: [shell("setup", { status: "preparing", activeRunId: RunId.make("run:setup") })],
      expected: [["setup", "starting"]],
    },
    {
      case: "the newest of six waits ranks first and work ranks after results",
      threads: [
        ...Array.from({ length: 6 }, (_, index) => shell(`wait-${index}`, asks("command", index))),
        shell("done", {
          status: "completed",
          latestRunId: RunId.make("run:done"),
          latestRunCompletedAt: at(9),
        }),
        shell("busy", { status: "running", activeRunId: RunId.make("run:busy") }),
      ],
      expected: [
        ...Array.from({ length: 6 }, (_, index) => [`wait-${5 - index}`, "approval"]),
        ["done", "completed"],
        ["busy", "working"],
      ],
    },
    {
      case: "a result opened since it finished leaves and an unread one stays",
      threads: ["read", "unread"].map((id) =>
        shell(id, {
          status: "completed",
          latestRunId: RunId.make(`run:${id}`),
          latestRunCompletedAt: at(5),
          lastVisitedAt: at(id === "read" ? 6 : 4),
        }),
      ),
      expected: [["unread", "completed"]],
    },
  ])("$case", ({ threads, expected }) => {
    expect(rows(threads)).toEqual(expected);
  });
});
