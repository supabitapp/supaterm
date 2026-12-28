import {
  EnvironmentId,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ThreadId,
} from "@supaterm/contracts/baseSchemas";
import type {
  OrchestrationV2ShellSnapshot,
  OrchestrationV2ThreadShell,
} from "@supaterm/contracts/orchestrationV2";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import { mSource } from "gt-react-native";
import {
  agentActivityTimeline,
  buildAgentActivitySnapshot,
  liveActivityPreview,
} from "./agentActivitySnapshot";

const now = 1_800_000_000_000;
const instance = ProviderInstanceId.make("codex");
const projectId = ProjectId.make("project");

function shell(
  id: string,
  changes: Partial<OrchestrationV2ThreadShell>,
): OrchestrationV2ThreadShell {
  const threadId = ThreadId.make(id);
  const at = DateTime.makeUnsafe(now - 60_000);
  return {
    id: threadId,
    projectId,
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
    createdAt: at,
    updatedAt: at,
    archivedAt: null,
    doneOverride: null,
    doneAt: null,
    lastVisitedAt: null,
    deletedAt: null,
    ...changes,
  };
}

const snapshot = (...threads: OrchestrationV2ThreadShell[]) =>
  ({
    threads,
    projects: [{ id: projectId, title: "App", archivedAt: null }],
  }) as unknown as Pick<OrchestrationV2ShellSnapshot, "threads" | "projects">;

const build = (sources: Parameters<typeof buildAgentActivitySnapshot>[0]["sources"]) =>
  buildAgentActivitySnapshot({
    sources,
    now,
    home: "supaterm://",
    threadUrl: (environment, thread) => `supaterm://threads/${environment}/${thread}`,
    resolve: mSource,
  });

describe("buildAgentActivitySnapshot", () => {
  it("tells an unreachable phone apart from an idle one", () => {
    const away = EnvironmentId.make("away");
    expect(build([{ environmentId: away, snapshot: null }]).state).toBe("unavailable");
    expect(build([{ environmentId: away, snapshot: snapshot() }]).state).toBe("idle");
  });

  it("keeps working agents in the iPhone count and reserves rows for requests and failures", () => {
    const results = Array.from({ length: 6 }, (_, index) =>
      shell(`failed-${index}`, {
        status: "failed",
        latestRunId: RunId.make(`run-${index}`),
        latestRunCompletedAt: DateTime.makeUnsafe(now - 1000),
      }),
    );
    expect(liveActivityPreview(null, now)).toBeNull();
    expect(liveActivityPreview(snapshot(...results), now)).toBeNull();
    const active = shell("build", { status: "running", activeRunId: RunId.make("running") });
    const starting = shell("setup", {
      activityRunStatus: "starting",
      activeRunId: RunId.make("setup"),
    });
    const done = shell("done", {
      status: "completed",
      latestRunId: RunId.make("done"),
      latestRunCompletedAt: DateTime.makeUnsafe(now - 1000),
    });
    expect(JSON.parse(liveActivityPreview(snapshot(active, starting, done), now)!)).toMatchObject({
      working: 2,
      waiting: 0,
      failed: 0,
      rows: [],
    });
    const working = build([
      { environmentId: EnvironmentId.make("home"), snapshot: snapshot(active, starting, done) },
    ]);
    expect(working.headlines).toEqual([{ from: 0, title: "2 active agents", detail: "" }]);
    expect(working.rows).toEqual([]);
    const preview = JSON.parse(liveActivityPreview(snapshot(active, done, ...results), now)!);
    expect(preview).toMatchObject({ working: 1, waiting: 0, failed: 6 });
    expect(preview.rows).toHaveLength(5);
    expect(preview.rows[0]).toEqual(["failed-0", "failed-0", "App", "failed", 0]);
  });

  it("shows only requests and failures across environments and removes expired failures", () => {
    const home = EnvironmentId.make("home");
    const work = EnvironmentId.make("work");
    const result = build([
      {
        environmentId: home,
        snapshot: snapshot(
          shell("build", { status: "running", activeRunId: RunId.make("run") }),
          shell("test", {
            status: "failed",
            latestRunId: RunId.make("failed"),
            latestRunCompletedAt: DateTime.makeUnsafe(now - 1000),
          }),
        ),
      },
      {
        environmentId: work,
        snapshot: snapshot(
          shell("deploy", {
            pendingRuntimeRequest: {
              id: RuntimeRequestId.make("request"),
              kind: "command",
              createdAt: DateTime.makeUnsafe(now - 1000),
            },
          }),
        ),
      },
    ]);
    expect(result.rows.map((row) => [row.id, row.status])).toEqual([
      ["work/deploy", "approval"],
      ["home/test", "failed"],
    ]);
    expect(result.rows[0]?.url).toBe("supaterm://threads/work/deploy");
    const [current, later] = agentActivityTimeline(result, now);
    expect(current?.props.title).toBe("2 need attention");
    expect(current?.props.detail).toBe("1 active agent");
    expect(later?.props.title).toBe("1 needs attention");
    expect(later?.props.rows).toEqual([result.rows[0]]);
  });
});
