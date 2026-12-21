import {
  EnvironmentId,
  type OrchestrationV2ShellSnapshot,
  type OrchestrationV2ThreadShell,
  ProjectId,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
} from "@supaterm/contracts";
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

  it("seeds the iPhone card from live work and counts recent results beyond the five shown rows", () => {
    const results = Array.from({ length: 6 }, (_, index) =>
      shell(`done-${index}`, {
        status: "completed",
        latestRunId: RunId.make(`run-${index}`),
        latestRunCompletedAt: DateTime.makeUnsafe(now - 1000),
      }),
    );
    expect(liveActivityPreview(null, now)).toBeNull();
    expect(liveActivityPreview(snapshot(...results), now)).toBeNull();
    const active = shell("build", { status: "running", activeRunId: RunId.make("running") });
    const preview = JSON.parse(liveActivityPreview(snapshot(active, ...results), now)!);
    expect(preview).toMatchObject({ working: 1, waiting: 0, completed: 6, failed: 0 });
    expect(preview.rows).toHaveLength(5);
    expect(preview.rows[0]).toEqual(["done-0", "done-0", "App", "completed", 0]);
  });

  it("leads with unread results and returns to running work once they are read or expire", () => {
    const environmentId = EnvironmentId.make("home");
    const done = (id: string, lastVisitedAt: number) =>
      shell(id, {
        status: "completed",
        latestRunId: RunId.make(`run-${id}`),
        latestRunCompletedAt: DateTime.makeUnsafe(now - 1000),
        lastVisitedAt: DateTime.makeUnsafe(lastVisitedAt),
      });
    const running = Array.from({ length: 6 }, (_, index) =>
      shell(`build-${index}`, { status: "running", activeRunId: RunId.make(`run-${index}`) }),
    );
    const threads = snapshot(...running, done("unread", now - 2000), done("read", now - 500));
    const timeline = agentActivityTimeline(build([{ environmentId, snapshot: threads }]), now);
    const first = timeline[0]!.props;
    const last = timeline.at(-1)!.props;
    expect([first.title, first.detail]).toEqual(["1 agent ready", "6 active agents"]);
    expect(first.rows.map((row) => row.thread)).toEqual([
      "unread",
      ...running.slice(0, 4).map((thread) => thread.title),
    ]);
    expect([last.title, last.detail]).toEqual(["6 active agents", ""]);
    expect(last.rows.map((row) => row.thread)).toEqual(
      running.slice(0, 5).map((thread) => thread.title),
    );
  });

  it("ranks a request from one environment above work from another", () => {
    const home = EnvironmentId.make("home");
    const work = EnvironmentId.make("work");
    const result = build([
      {
        environmentId: home,
        snapshot: snapshot(shell("build", { status: "running", activeRunId: RunId.make("run") })),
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
      ["home/build", "working"],
    ]);
    expect(result.rows[0]?.url).toBe("supaterm://threads/work/deploy");
    const [, later] = agentActivityTimeline(result, now);
    expect(later?.props.rows.map((row) => row.label)).toEqual([
      result.rows[0]?.label,
      result.stale,
    ]);
  });
});
