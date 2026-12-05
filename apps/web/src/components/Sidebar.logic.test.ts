import { ALL_SIDEBAR_SCOPE } from "../sidebarProjectGrouping";
import { presentThreadShell } from "@supaterm/client-runtime/state/models";
import { threadKey } from "@supaterm/client-runtime/state/entities";
import { isThreadWorking as isSidebarThreadWorking } from "@supaterm/client-runtime/state/thread-inbox";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import {
  filterSidebarV2VisibleThreads,
  formatWorkingDurationLabel,
  orderSidebarRows,
  resolveScopedNewThreadProjectRef,
  getFallbackThreadIdAfterDelete,
  hasUnseenCompletion,
  pinOrderKeyBetween,
  resolveSidebarSweepKeys,
  resolveSidebarV2DurationStartedAt,
  resolveSidebarRowStatus,
  resolveSidebarThreadStatus,
  resolveSidebarV2TopStatus,
  resolveThreadStatusPill,
  resolveThreadTotalWorkMs,
  shouldShowSidebarV2Duration,
  resolveWindowTitleThreadStatus,
  shouldRecedeSidebarThread,
  sortInboxThreadsByReturn,
  resolveSidebarDropTarget,
  planSidebarThreadDrop,
  resolveSidebarReorderableThreadKeys,
  sortPinnedThreadsForSidebar,
  sortScopedProjectsForSidebar,
  sortSidebarV2ProjectGroups,
  shouldNavigateAfterThreadPark,
  type SidebarListItem,
  type SidebarListMarker,
  type SidebarSection,
  resolveSidebarDropVerb,
  withoutRemovedCheckout,
} from "./Sidebar.logic";
import { scopeThreadRef, scopedThreadKey } from "@supaterm/client-runtime/environment";
import { sortPinnedThreadsByOrderKey } from "@supaterm/client-runtime/state/thread-sort";

import { EnvironmentId, ProjectId, ProviderInstanceId, RunId, ThreadId } from "@supaterm/contracts";
import { DraftId } from "../draftId";

import { DEFAULT_RUNTIME_MODE, type Project, type Thread } from "../types";
import { makeThreadFixture, type ThreadFixtureOverrides } from "../test-fixtures";
import {
  completeSidebarRouteReveal,
  pendingSidebarRouteReveal,
  resolveSidebarRouteReveal,
} from "./sidebar/routeReveal";

const localEnvironmentId = EnvironmentId.make("environment-local");

function makeLatestRun(overrides?: {
  completedAt?: string | null;
  startedAt?: string | null;
}): NonNullable<Thread["latestRun"]> {
  return {
    runId: "turn-1" as never,
    status: "completed",
    assistantMessageId: null,
    requestedAt: "2026-03-09T10:00:00.000Z",
    startedAt:
      overrides?.startedAt !== undefined ? overrides.startedAt : "2026-03-09T10:00:00.000Z",
    completedAt:
      overrides?.completedAt !== undefined ? overrides.completedAt : "2026-03-09T10:05:00.000Z",
  };
}

describe("withoutRemovedCheckout", () => {
  const worktree = { branch: "supaterm/task", worktreePath: "/worktrees/task" };
  const local = { branch: "main", worktreePath: null };
  const removed = { branch: null, worktreePath: null };
  const tracking = { trackedFolders: [{ path: "/work/wrapper/api" }] };

  it.each([
    {
      why: "status still loading",
      thread: worktree,
      isRepo: undefined,
      project: null,
      to: worktree,
    },
    { why: "a live checkout", thread: worktree, isRepo: true, project: null, to: worktree },
    { why: "a removed worktree", thread: worktree, isRepo: false, project: null, to: removed },
    {
      why: "a removed worktree of a project tracking nothing",
      thread: worktree,
      isRepo: false,
      project: { trackedFolders: [] },
      to: removed,
    },
    {
      why: "a plain task folder of a project with tracked folders",
      thread: worktree,
      isRepo: false,
      project: tracking,
      to: worktree,
    },
    {
      why: "a local thread whose project folder is not a repository",
      thread: local,
      isRepo: false,
      project: tracking,
      to: removed,
    },
  ])("$why", ({ thread, isRepo, project, to }) => {
    expect(withoutRemovedCheckout(thread, { isRepo }, project)).toEqual(to);
  });
});

describe("sidebar row status presentation", () => {
  it("keeps usage-limit stops Limited and visible", () => {
    expect(
      resolveSidebarV2TopStatus({
        status: "limited",
        isUnread: false,
        isWoke: false,
      }),
    ).toBe("limited");
    expect(
      shouldRecedeSidebarThread({
        status: "limited",
        isUnread: false,
        isWoke: false,
        isActive: false,
        isSelected: false,
      }),
    ).toBe(false);
  });

  it("reports worktree setup as preparing", () => {
    const thread = presentThreadShell(localEnvironmentId, {
      ...makeThreadFixture().source,
      latestRunId: RunId.make("run-worktree-setup"),
      status: "preparing",
    });

    expect(resolveSidebarThreadStatus(thread)).toBe("preparing");
  });

  it("keeps a waiting runtime visible ahead of unread and woke presentation", () => {
    expect(
      resolveSidebarV2TopStatus({
        status: "waiting",
        isUnread: true,
        isWoke: true,
      }),
    ).toBe("waiting");
  });

  it("shows elapsed duration for Waiting and Working", () => {
    expect(shouldShowSidebarV2Duration("waiting")).toBe(true);
    expect(shouldShowSidebarV2Duration("working")).toBe(true);
    expect(shouldShowSidebarV2Duration("ready")).toBe(false);
  });
});

describe("resolveSidebarRowStatus", () => {
  const failedRuntime = {
    status: "failed" as const,
    activeRunId: null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: "Codex",
    lastError: "Provider turn failed.",
    updatedAt: "2026-03-09T10:05:00.000Z",
  };
  const failed = {
    hasActionableProposedPlan: false,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    interactionMode: "default" as const,
    runtime: failedRuntime,
    latestRun: { ...makeLatestRun(), status: "failed" as const },
  };

  it("settles a failure the user opened to ready, without showing Done", () => {
    expect(resolveSidebarRowStatus({ ...failed, lastVisitedAt: undefined })).toBe("failed");

    const opened = { ...failed, lastVisitedAt: "2026-03-09T10:06:00.000Z" };
    expect(resolveSidebarRowStatus(opened)).toBe("ready");
    expect(hasUnseenCompletion(opened)).toBe(false);
    // A runtime failure without a failed run has no date, so a visit cannot settle it.
    expect(resolveSidebarRowStatus({ ...opened, latestRun: null })).toBe("failed");
  });

  it("does not show a stopped run as an unseen completion", () => {
    for (const status of ["interrupted", "cancelled"] as const) {
      const stopped = {
        ...failed,
        runtime: { ...failedRuntime, status, lastError: null },
        latestRun: { ...makeLatestRun(), status },
        lastVisitedAt: "2026-03-09T10:01:00.000Z",
      };
      expect(hasUnseenCompletion(stopped)).toBe(false);
      expect(resolveThreadStatusPill({ thread: stopped })).toBeNull();
    }
  });
});

describe("environment connection status in the sidebar", () => {
  it.each([
    ["connecting", "Connecting"],
    ["reconnecting", "Reconnecting"],
    ["offline", "Offline"],
  ] as const)(
    "reads %s on every row of a disconnected environment, on the row and its pill",
    (connectionPhase, label) => {
      const shell = (status: "completed" | "running") => ({
        ...presentThreadShell(localEnvironmentId, {
          ...makeThreadFixture().source,
          latestRunId: RunId.make("run-connection"),
          activeRunId: status === "running" ? RunId.make("run-connection") : null,
          status,
          latestRunCompletedAt:
            status === "completed" ? DateTime.makeUnsafe("2026-06-20T01:00:00.000Z") : null,
          lastVisitedAt: DateTime.makeUnsafe("2026-06-20T00:59:00.000Z"),
        }),
        connectionPhase,
      });
      const row = (thread: ReturnType<typeof shell>) =>
        resolveSidebarV2TopStatus({
          status: resolveSidebarRowStatus(thread),
          isUnread: hasUnseenCompletion(thread),
          isWoke: false,
        });
      const finished = shell("completed");
      const running = shell("running");
      const input = { ...running, hasPendingUserInput: true };

      for (const thread of [finished, running, input]) {
        expect(row(thread)).toBe(connectionPhase);
        expect(resolveThreadStatusPill({ thread })?.label).toBe(label);
      }
      const connected = { ...input, connectionPhase: "connected" as const };
      expect(resolveSidebarRowStatus(connected)).toBe("input");
      expect(resolveThreadStatusPill({ thread: connected })?.label).toBe("Awaiting Input");
    },
  );
});

describe("resolveSidebarV2DurationStartedAt", () => {
  const thread = makeThreadFixture({
    latestRun: makeLatestRun(),
    runtime: {
      status: "idle",
      activeRunId: null,
      activityStartedAt: null,
      providerInstanceId: ProviderInstanceId.make("codex"),
      providerName: null,
      lastError: null,
      updatedAt: "2026-03-09T10:05:00.000Z",
    },
  });

  it("counts a wait from when the parent run settled, not from when its work began", () => {
    expect(resolveSidebarV2DurationStartedAt(thread)).toBe("2026-03-09T10:05:00.000Z");
  });

  it("counts work from the activity start carried across background wakes", () => {
    expect(
      resolveSidebarV2DurationStartedAt({
        ...thread,
        runtime: {
          ...thread.runtime!,
          status: "running",
          activityStartedAt: "2026-03-09T09:55:00.000Z",
        },
      }),
    ).toBe("2026-03-09T09:55:00.000Z");
  });

  it("does not count a wait from the work start while the parked run is still settling", () => {
    expect(
      resolveSidebarV2DurationStartedAt({
        ...thread,
        latestRun: makeLatestRun({ completedAt: null }),
        runtime: { ...thread.runtime!, activityStartedAt: "2026-03-09T09:55:00.000Z" },
      }),
    ).toBeNull();
  });

  it("leaves a wait untimed when the latest run never started or has no valid completion", () => {
    expect(
      resolveSidebarV2DurationStartedAt({
        ...thread,
        latestRun: makeLatestRun({ startedAt: null }),
      }),
    ).toBeNull();
    expect(
      resolveSidebarV2DurationStartedAt({
        ...thread,
        latestRun: makeLatestRun({ completedAt: "invalid" }),
      }),
    ).toBeNull();
  });

  it("leaves ready threads and waits without a known run untimed", () => {
    expect(
      resolveSidebarV2DurationStartedAt({
        ...thread,
        runtime: { ...thread.runtime!, status: "completed" },
      }),
    ).toBeNull();
    expect(resolveSidebarV2DurationStartedAt({ ...thread, latestRun: null })).toBeNull();
  });
});

describe("resolveThreadTotalWorkMs", () => {
  const thread = makeThreadFixture({
    latestRun: makeLatestRun(),
    completedWorkMs: 90_000,
    runtime: {
      status: "running",
      activeRunId: null,
      activityStartedAt: "2026-03-09T10:00:00.000Z",
      providerInstanceId: ProviderInstanceId.make("codex"),
      providerName: null,
      lastError: null,
      updatedAt: "2026-03-09T10:00:00.000Z",
    },
  });
  const nowMs = Date.parse("2026-03-09T10:00:30.000Z");

  it("adds the session in progress to the ended sessions", () => {
    expect(resolveThreadTotalWorkMs(thread, nowMs)).toBe(120_000);
  });

  it("waits for execution to start before adding the session in progress", () => {
    for (const status of ["preparing", "starting"] as const) {
      expect(
        resolveThreadTotalWorkMs({ ...thread, runtime: { ...thread.runtime!, status } }, nowMs),
      ).toBe(90_000);
    }
  });

  it("uses the ended sessions alone once nothing is working", () => {
    expect(
      resolveThreadTotalWorkMs(
        { ...thread, runtime: { ...thread.runtime!, status: "idle", activityStartedAt: null } },
        nowMs,
      ),
    ).toBe(90_000);
  });

  it("is unknown when the server does not report work time", () => {
    expect(resolveThreadTotalWorkMs({ ...thread, completedWorkMs: null }, nowMs)).toBeNull();
  });
});

describe("formatWorkingDurationLabel", () => {
  it("formats seconds, minutes, and hours", () => {
    expect(formatWorkingDurationLabel(0)).toBe("0s");
    expect(formatWorkingDurationLabel(42_000)).toBe("42s");
    expect(formatWorkingDurationLabel(60_000)).toBe("1m");
    expect(formatWorkingDurationLabel(5 * 60_000)).toBe("5m");
    expect(formatWorkingDurationLabel(60 * 60_000)).toBe("1h 0m");
    expect(formatWorkingDurationLabel(90 * 60_000)).toBe("1h 30m");
  });

  it("clamps negative and non-finite elapsed values to zero", () => {
    expect(formatWorkingDurationLabel(-5_000)).toBe("0s");
    expect(formatWorkingDurationLabel(Number.NaN)).toBe("0s");
    expect(formatWorkingDurationLabel(Number.POSITIVE_INFINITY)).toBe("0s");
  });
});

describe("resolveThreadStatusPill", () => {
  const baseThread = {
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    latestRun: null,
    lastVisitedAt: undefined,
    runtime: {
      status: "running" as const,
      providerName: "Codex",
      providerInstanceId: ProviderInstanceId.make("codex"),
      activeRunId: "turn-1" as never,
      lastError: null,
      updatedAt: "2026-03-09T10:00:00.000Z",
    },
  };

  it("shows awaiting input when user answers are required", () => {
    expect(
      resolveThreadStatusPill({
        thread: {
          ...baseThread,
          hasPendingUserInput: true,
          blockedOnThreadWait: true,
        },
      }),
    ).toMatchObject({ label: "Awaiting Input", pulse: false });
  });

  it.each([
    ["connecting", "connecting", "Connecting"],
    ["reconnecting", "reconnecting", "Reconnecting"],
    ["offline", "offline", "Offline"],
    ["error", "offline", "Offline"],
    ["unsupported", "offline", "Offline"],
    ["available", "offline", "Offline"],
    ["connected", "working", "Working"],
    [undefined, "working", "Working"],
  ] as const)(
    "presents cached running work with connection phase %s",
    (connectionPhase, status, label) => {
      const thread = { ...baseThread, connectionPhase };
      expect(resolveSidebarThreadStatus(thread)).toBe(status);
      expect(resolveThreadStatusPill({ thread })).toMatchObject({
        label,
        pulse: status === "working",
      });
      expect(thread.runtime.status).toBe("running");
    },
  );

  it("shows an active thread wait without a pulse and resumes Working when it ends", () => {
    const blocked = { ...baseThread, blockedOnThreadWait: true };
    expect(resolveSidebarThreadStatus(blocked)).toBe("waiting");
    expect(resolveThreadStatusPill({ thread: blocked })).toMatchObject({
      label: "Waiting",
      pulse: false,
    });

    const resumed = { ...blocked, blockedOnThreadWait: false };
    expect(resolveSidebarThreadStatus(resumed)).toBe("working");
    expect(resolveThreadStatusPill({ thread: resumed })).toMatchObject({
      label: "Working",
      pulse: true,
    });
  });

  it("shows waiting for an idle thread with pending background tasks", () => {
    expect(
      resolveThreadStatusPill({
        thread: {
          ...baseThread,
          pendingBackgroundTasks: [
            { taskId: "bg-1", description: "Watch build", kind: "monitor", awaited: true },
          ],
          runtime: {
            ...baseThread.runtime,
            status: "idle",
            activeRunId: null,
          },
        },
      }),
    ).toMatchObject({
      label: "Waiting",
      colorClass: "text-sky-600 dark:text-sky-300/80",
      dotClass: "bg-sky-500 dark:bg-sky-300/80",
      pulse: false,
    });
  });

  it("does not manufacture completed state without a client visit marker", () => {
    expect(
      resolveThreadStatusPill({
        thread: {
          ...baseThread,
          latestRun: makeLatestRun(),
          runtime: {
            ...baseThread.runtime,
            status: "completed",
            activeRunId: null,
          },
        },
      }),
    ).toBeNull();
  });

  it("shows completed when there is an unseen completion and no active blocker", () => {
    expect(
      resolveThreadStatusPill({
        thread: {
          ...baseThread,
          latestRun: makeLatestRun(),
          lastVisitedAt: "2026-03-09T10:04:00.000Z",
          runtime: {
            ...baseThread.runtime,
            status: "completed",
            activeRunId: null,
          },
        },
      }),
    ).toMatchObject({ label: "Completed", pulse: false });
  });

  it("shows failed, not completed, when the unseen run failed", () => {
    const failed = {
      ...baseThread,
      interactionMode: "default" as const,
      hasActionableProposedPlan: false,
      latestRun: { ...makeLatestRun(), status: "failed" as const },
      lastVisitedAt: "2026-03-09T10:04:00.000Z",
      runtime: {
        ...baseThread.runtime,
        status: "failed" as const,
        activeRunId: null,
        lastError: "Provider turn failed.",
      },
    };
    expect(resolveThreadStatusPill({ thread: failed })).toMatchObject({
      label: "Failed",
      pulse: false,
    });
    // The failure sends the thread to the inbox, so its pill must not say it is still waiting.
    const watching = {
      ...failed,
      pendingBackgroundTasks: [
        {
          taskId: "pr-watch",
          description: "Watching pull request #7",
          kind: "monitor" as const,
          awaited: true as const,
        },
      ],
    };
    expect(isSidebarThreadWorking(watching)).toBe(false);
    expect(resolveThreadStatusPill({ thread: watching })).toMatchObject({ label: "Failed" });
    // A run blocked on another thread is still waiting, as its sidebar row says.
    const blocked = {
      ...watching,
      runtime: { ...failed.runtime, status: "running" as const },
      blockedOnThreadWait: true,
    };
    expect(resolveSidebarThreadStatus(blocked)).toBe("waiting");
    expect(resolveThreadStatusPill({ thread: blocked })).toMatchObject({ label: "Waiting" });
  });

  it("shows failed, not plan ready, when a plan run proposed a plan and then failed", () => {
    expect(
      resolveThreadStatusPill({
        thread: {
          ...baseThread,
          latestRun: { ...makeLatestRun(), status: "failed" },
          lastVisitedAt: "2026-03-09T10:04:00.000Z",
          runtime: { ...baseThread.runtime, status: "failed", activeRunId: null },
        },
      }),
    ).toMatchObject({ label: "Failed" });
  });

  it("drops the failed pill once the failure has been seen", () => {
    expect(
      resolveThreadStatusPill({
        thread: {
          ...baseThread,
          latestRun: { ...makeLatestRun(), status: "failed" },
          lastVisitedAt: "2026-03-09T10:06:00.000Z",
          runtime: { ...baseThread.runtime, status: "failed", activeRunId: null },
        },
      }),
    ).toBeNull();
  });
});

function makeProject(overrides: Partial<Project> = {}): Project {
  const { defaultModelSelection, ...rest } = overrides;
  return {
    id: ProjectId.make("project-1"),
    environmentId: localEnvironmentId,
    title: "Project",
    workspaceRoot: "/tmp/project",
    repositoryIdentity: null,
    defaultModelSelection: {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5.4",
      ...defaultModelSelection,
    },
    createdAt: "2026-03-09T10:00:00.000Z",
    updatedAt: "2026-03-09T10:00:00.000Z",
    scripts: [],
    ...rest,
  };
}

function makeThread(overrides: ThreadFixtureOverrides = {}): Thread {
  return makeThreadFixture({
    id: ThreadId.make("thread-1"),
    environmentId: localEnvironmentId,
    projectId: ProjectId.make("project-1"),
    title: "Thread",
    modelSelection: {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5.4",
      ...overrides?.modelSelection,
    },
    runtimeMode: DEFAULT_RUNTIME_MODE,
    runtime: null,
    messages: [],
    createdAt: "2026-03-09T10:00:00.000Z",
    archivedAt: null,
    doneOverride: null,
    doneAt: null,
    deletedAt: null,
    updatedAt: "2026-03-09T10:00:00.000Z",
    latestRun: null,
    branch: null,
    worktreePath: null,
    ...overrides,
  });
}

describe("getFallbackThreadIdAfterDelete", () => {
  it("skips other threads being deleted in the same action", () => {
    const fallbackThreadId = getFallbackThreadIdAfterDelete({
      threads: [
        makeThread({
          id: ThreadId.make("thread-active"),
          projectId: ProjectId.make("project-1"),
          createdAt: "2026-03-09T10:05:00.000Z",
          messages: [],
        }),
        makeThread({
          id: ThreadId.make("thread-newest"),
          projectId: ProjectId.make("project-1"),
          createdAt: "2026-03-09T10:10:00.000Z",
          messages: [],
        }),
        makeThread({
          id: ThreadId.make("thread-next"),
          projectId: ProjectId.make("project-1"),
          createdAt: "2026-03-09T10:07:00.000Z",
          messages: [],
        }),
      ],
      deletedThreadId: ThreadId.make("thread-active"),
      deletedThreadIds: new Set([ThreadId.make("thread-active"), ThreadId.make("thread-newest")]),
      sortOrder: "created_at",
      now: "2026-03-09T10:10:00.000Z",
      delegatedUnderParent: new Set(),
    });

    expect(fallbackThreadId).toBe(ThreadId.make("thread-next"));
  });

  it.each([
    [
      "snoozed",
      { snoozedUntil: "2099-01-01T00:00:00.000Z", snoozedAt: "2026-03-09T10:06:00.000Z" },
    ],
    ["delegated", { id: ThreadId.make("thread-delegated") }],
    ["done", { doneOverride: "done", doneAt: "2026-03-09T10:06:00.000Z" }],
    [
      "side chat",
      {
        lineage: {
          rootThreadId: ThreadId.make("thread-visible"),
          parentThreadId: ThreadId.make("thread-visible"),
          relationshipToParent: "fork",
          sideChat: true,
        },
      },
    ],
    [
      "subagent",
      {
        lineage: {
          rootThreadId: ThreadId.make("thread-visible"),
          parentThreadId: ThreadId.make("thread-visible"),
          relationshipToParent: "subagent",
        },
      },
    ],
  ] as const)("skips a %s thread the sidebar does not list", (_state, parked) => {
    const fallbackThreadId = getFallbackThreadIdAfterDelete({
      threads: [
        makeThread({
          id: ThreadId.make("thread-visible"),
          createdAt: "2026-03-09T10:01:00.000Z",
          updatedAt: "2026-03-09T10:01:00.000Z",
        }),
        makeThread({
          id: ThreadId.make("thread-parked"),
          createdAt: "2026-03-09T10:02:00.000Z",
          updatedAt: "2026-03-09T10:06:00.000Z",
          ...parked,
        }),
        makeThread({
          id: ThreadId.make("thread-active"),
          createdAt: "2026-03-09T10:03:00.000Z",
          updatedAt: "2026-03-09T10:03:00.000Z",
        }),
      ],
      deletedThreadId: ThreadId.make("thread-active"),
      sortOrder: "created_at",
      now: "2026-03-09T10:10:00.000Z",
      delegatedUnderParent: new Set([
        threadKey({
          environmentId: localEnvironmentId,
          threadId: ThreadId.make("thread-delegated"),
        }),
      ]),
    });

    expect(fallbackThreadId).toBe(ThreadId.make("thread-visible"));
  });
});

describe("sortScopedProjectsForSidebar", () => {
  it("keeps identical project ids in different environments separate", () => {
    const remoteEnvironmentId = EnvironmentId.make("environment-remote");
    const sharedProjectId = ProjectId.make("shared-project");
    const projects = [
      makeProject({
        environmentId: localEnvironmentId,
        id: sharedProjectId,
        title: "Local project",
      }),
      makeProject({
        environmentId: remoteEnvironmentId,
        id: sharedProjectId,
        title: "Remote project",
      }),
    ];
    const threads = [
      makeThread({
        environmentId: localEnvironmentId,
        projectId: sharedProjectId,
        updatedAt: "2026-03-09T10:02:00.000Z",
      }),
      makeThread({
        environmentId: remoteEnvironmentId,
        projectId: sharedProjectId,
        updatedAt: "2026-03-09T10:10:00.000Z",
      }),
    ];

    const sorted = sortScopedProjectsForSidebar(projects, threads, "updated_at");

    expect(sorted.map((project) => project.title)).toEqual(["Remote project", "Local project"]);
  });

  it("does not use archived threads as project activity", () => {
    const projects = [
      makeProject({
        id: ProjectId.make("project-visible"),
        title: "Visible project",
        updatedAt: "2026-03-09T10:01:00.000Z",
      }),
      makeProject({
        id: ProjectId.make("project-archived"),
        title: "Archived-only project",
        updatedAt: "2026-03-09T10:00:00.000Z",
      }),
    ];
    const threads = [
      makeThread({
        id: ThreadId.make("thread-visible"),
        projectId: ProjectId.make("project-visible"),
        updatedAt: "2026-03-09T10:02:00.000Z",
      }),
      makeThread({
        id: ThreadId.make("thread-archived"),
        projectId: ProjectId.make("project-archived"),
        updatedAt: "2026-03-09T10:10:00.000Z",
        archivedAt: "2026-03-09T10:11:00.000Z",
      }),
    ];

    const sorted = sortScopedProjectsForSidebar(projects, threads, "updated_at");

    expect(sorted.map((project) => project.title)).toEqual([
      "Visible project",
      "Archived-only project",
    ]);
  });
});

describe("sortSidebarV2ProjectGroups", () => {
  it("does not let a hidden subagent thread reorder projects", () => {
    const olderProjectId = ProjectId.make("project-older");
    const newerProjectId = ProjectId.make("project-newer");
    const olderRootThreadId = ThreadId.make("thread-older-root");
    const projects = [
      {
        ...makeProject({ id: olderProjectId, title: "A older project" }),
        projectKey: "logical-older",
        memberProjectRefs: [{ environmentId: localEnvironmentId, projectId: olderProjectId }],
      },
      {
        ...makeProject({ id: newerProjectId, title: "Z newer project" }),
        projectKey: "logical-newer",
        memberProjectRefs: [{ environmentId: localEnvironmentId, projectId: newerProjectId }],
      },
    ];
    const threads = [
      makeThread({
        id: olderRootThreadId,
        projectId: olderProjectId,
        updatedAt: "2026-03-09T10:01:00.000Z",
      }),
      makeThread({
        id: ThreadId.make("thread-newer-root"),
        projectId: newerProjectId,
        updatedAt: "2026-03-09T10:05:00.000Z",
      }),
      makeThread({
        id: ThreadId.make("thread-hidden-subagent"),
        projectId: olderProjectId,
        updatedAt: "2026-03-09T10:10:00.000Z",
        lineage: {
          rootThreadId: olderRootThreadId,
          parentThreadId: olderRootThreadId,
          relationshipToParent: "subagent",
        },
      }),
    ];

    expect(
      sortSidebarV2ProjectGroups(projects, threads, "updated_at", new Set()).map(
        (project) => project.projectKey,
      ),
    ).toEqual(["logical-newer", "logical-older"]);
  });
});

describe("pinOrderKeyBetween", () => {
  it("stays strictly ordered under repeated top insertion", () => {
    let head: string | null = null;
    const keys: string[] = [];
    for (let i = 0; i < 100; i += 1) {
      const key: string = pinOrderKeyBetween(null, head)!;
      expect(key).not.toBeNull();
      if (head !== null) expect(key < head).toBe(true);
      keys.push(key);
      head = key;
    }
    expect(new Set(keys).size).toBe(100);
  });

  it("stays strictly ordered under repeated middle insertion", () => {
    let low = pinOrderKeyBetween(null, null)!;
    let high = pinOrderKeyBetween(low, null)!;
    for (let i = 0; i < 100; i += 1) {
      const key: string = pinOrderKeyBetween(low, high)!;
      expect(low < key && key < high).toBe(true);
      if (i % 2 === 0) low = key;
      else high = key;
    }
  });

  it("returns null for corrupt or out-of-order bounds instead of throwing", () => {
    expect(pinOrderKeyBetween("z", "a")).toBeNull();
    expect(pinOrderKeyBetween("A!", null)).toBeNull();
    expect(pinOrderKeyBetween(null, "ma")).toBeNull();
    expect(pinOrderKeyBetween("m", "m")).toBeNull();
  });
});

describe("sortPinnedThreadsForSidebar", () => {
  const pinnable = (input: { id: string; createdAt: string; pinOrderKey?: string | null }) => ({
    id: input.id,
    createdAt: input.createdAt,
    pinOrderKey: input.pinOrderKey ?? null,
  });

  it("sorts keyed threads by key ahead of keyless threads in creation order", () => {
    const sorted = sortPinnedThreadsForSidebar([
      pinnable({ id: "keyless-old", createdAt: "2026-03-09T08:00:00.000Z" }),
      pinnable({ id: "second", createdAt: "2026-03-09T09:00:00.000Z", pinOrderKey: "t" }),
      pinnable({ id: "keyless-new", createdAt: "2026-03-09T12:00:00.000Z" }),
      pinnable({ id: "first", createdAt: "2026-03-09T07:00:00.000Z", pinOrderKey: "g" }),
    ]);

    expect(sorted.map((thread) => thread.id)).toEqual([
      "first",
      "second",
      "keyless-new",
      "keyless-old",
    ]);
  });

  it("breaks equal keys by id so raced writes render identically everywhere", () => {
    const sorted = sortPinnedThreadsForSidebar([
      pinnable({ id: "b", createdAt: "2026-03-09T10:00:00.000Z", pinOrderKey: "m" }),
      pinnable({ id: "a", createdAt: "2026-03-09T11:00:00.000Z", pinOrderKey: "m" }),
    ]);

    expect(sorted.map((thread) => thread.id)).toEqual(["a", "b"]);
  });
});

describe("resolveSidebarSweepKeys", () => {
  const ordered = ["a", "b", "c", "d", "blocked"];
  const canMarkDone = (key: string) => key !== "blocked";

  it("leaves out rows that cannot settle and rows that left the list", () => {
    expect(resolveSidebarSweepKeys(ordered, "c", "blocked", canMarkDone)).toEqual(["c", "d"]);
    expect(resolveSidebarSweepKeys(ordered, "gone", "a", canMarkDone)).toEqual([]);
  });
});

describe("navigation after parking a thread", () => {
  it.each([
    ["mark-done", "done", null, "thread", true],
    ["mark-done", "active", null, "thread", false],
    ["mark-done", "done", null, "other-thread", false],
    ["snooze", null, "2099-01-01T00:00:00.000Z", "thread", true],
    ["snooze", null, null, "thread", false],
    ["snooze", null, "2026-09-12T09:00:00.000Z", "thread", false],
    ["snooze", null, "2099-01-01T00:00:00.000Z", "thread", false, true],
    ["snooze", null, "2099-01-01T00:00:00.000Z", "other-thread", false],
  ] as const)(
    "%s with state %s / %s on %s navigates: %s",
    (
      action,
      doneOverride,
      snoozedUntil,
      currentThreadKey,
      expected,
      hasPendingApprovals: boolean = false,
    ) => {
      expect(
        shouldNavigateAfterThreadPark({
          threadKey: "thread",
          currentThreadKey,
          action,
          now: "2026-09-12T10:00:00.000Z",
          thread: {
            doneOverride,
            snoozedUntil,
            snoozedAt: null,
            session: null,
            latestTurn: null,
            hasPendingApprovals,
            hasPendingUserInput: false,
          },
        }),
      ).toBe(expected);
    },
  );
});

describe("unseen completion with background work", () => {
  it.each([
    {
      roster: "dev server",
      task: { kind: "command" },
      topStatus: "ready",
      receded: false,
      pill: "Completed",
    },
    {
      roster: "dev server watchdog",
      task: { kind: "monitor" },
      topStatus: "ready",
      receded: false,
      pill: "Completed",
    },
    {
      roster: "awaited command",
      task: { kind: "command", awaited: true },
      topStatus: "waiting",
      receded: true,
      pill: "Waiting",
    },
  ] as const)("presents a completed thread with a $roster roster", (expected) => {
    const thread = presentThreadShell(localEnvironmentId, {
      ...makeThreadFixture().source,
      latestRunId: RunId.make("run-background-completion"),
      status: "completed",
      latestRunCompletedAt: DateTime.makeUnsafe("2026-06-20T01:00:00.000Z"),
      lastVisitedAt: DateTime.makeUnsafe("2026-06-20T00:59:00.000Z"),
      pendingBackgroundTasks: [{ taskId: "background-work", ...expected.task }],
    });
    const status = resolveSidebarThreadStatus(thread);
    const isUnread = hasUnseenCompletion(thread);

    expect(isUnread).toBe(true);
    expect(resolveSidebarV2TopStatus({ status, isUnread, isWoke: false })).toBe(expected.topStatus);
    expect(
      shouldRecedeSidebarThread({
        status,
        isUnread,
        isWoke: false,
        isActive: false,
        isSelected: false,
      }),
    ).toBe(expected.receded);
    expect(isSidebarThreadWorking(thread)).toBe(expected.receded);
    expect(resolveThreadStatusPill({ thread })).toMatchObject({ label: expected.pill });
  });
});

describe("Working shelf", () => {
  const runtime = {
    status: "running" as const,
    activeRunId: null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: "Codex",
    lastError: null,
    updatedAt: "2026-03-09T10:00:00.000Z",
  };
  const backgroundTask = {
    taskId: "bg-1",
    description: "Watch build",
    kind: "monitor" as const,
    awaited: true as const,
  };
  const idle = {
    interactionMode: "default" as const,
    hasActionableProposedPlan: false,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    latestRun: makeLatestRun(),
    runtime: null,
  };
  const waiting = {
    ...idle,
    runtime: { ...runtime, status: "idle" as const },
    pendingBackgroundTasks: [backgroundTask],
  };

  it("folds away running threads and threads waiting on background work only", () => {
    expect(isSidebarThreadWorking({ ...idle, runtime })).toBe(true);
    expect(isSidebarThreadWorking(waiting)).toBe(true);
    expect(isSidebarThreadWorking(idle)).toBe(false);
    expect(isSidebarThreadWorking({ ...idle, runtime, hasPendingApprovals: true })).toBe(false);
    expect(isSidebarThreadWorking({ ...idle, runtime, hasPendingUserInput: true })).toBe(false);
    expect(
      isSidebarThreadWorking({
        ...waiting,
        runtime: { ...runtime, status: "failed" as const, lastError: "boom" },
      }),
    ).toBe(false);
  });

  it("titles the window with live work and requests only", () => {
    const cases = [
      [{ ...idle, hasPendingApprovals: true, runtime }, "Needs approval"],
      [{ ...idle, hasPendingUserInput: true }, "Needs your input"],
      [{ ...idle, runtime: { ...runtime, status: "preparing" as const } }, "Working"],
      [{ ...idle, runtime }, "Working"],
      [{ ...idle, runtime, blockedOnThreadWait: true }, "Working"],
      [{ ...idle, runtime: { ...runtime, status: "idle" as const } }, null],
      [{ ...idle, runtime: { ...runtime, status: "failed" as const } }, null],
      [{ ...idle, runtime: { ...runtime, status: "completed" as const } }, null],
      [idle, null],
    ] as const;
    for (const [thread, title] of cases) {
      expect(resolveWindowTitleThreadStatus(thread)).toBe(title);
    }
  });

  describe("sortInboxThreadsByReturn", () => {
    const thread = (
      id: string,
      input: { createdAt: string; completedAt?: string | null; reopenedAt?: string },
    ) => ({
      id: ThreadId.make(id),
      environmentId: localEnvironmentId,
      createdAt: input.createdAt,
      reopenedAt: input.reopenedAt ?? null,
      latestRun:
        input.completedAt === undefined
          ? null
          : { ...makeLatestRun({ completedAt: input.completedAt }), requestedAt: input.createdAt },
    });

    it("puts the thread that finished last on top, whatever its age", () => {
      const sorted = sortInboxThreadsByReturn([
        thread("new", { createdAt: "2026-03-09T11:00:00.000Z" }),
        thread("old-finished-now", {
          createdAt: "2026-03-01T09:00:00.000Z",
          completedAt: "2026-03-09T12:00:00.000Z",
        }),
        thread("reopened", {
          createdAt: "2026-03-02T09:00:00.000Z",
          reopenedAt: "2026-03-09T11:30:00.000Z",
        }),
      ]);
      expect(sorted.map((entry) => entry.id)).toEqual(["old-finished-now", "reopened", "new"]);
    });

    it("counts a return the server does not stamp, like an approval request", () => {
      const waiting = thread("asks-approval", {
        createdAt: "2026-03-09T09:00:00.000Z",
        completedAt: null,
      });
      const finished = thread("finished", {
        createdAt: "2026-03-09T09:30:00.000Z",
        completedAt: "2026-03-09T11:00:00.000Z",
      });
      expect(sortInboxThreadsByReturn([finished, waiting]).map((entry) => entry.id)).toEqual([
        "finished",
        "asks-approval",
      ]);
      expect(
        sortInboxThreadsByReturn([finished, waiting], (entry) =>
          entry === waiting ? Date.parse("2026-03-09T11:05:00.000Z") : undefined,
        ).map((entry) => entry.id),
      ).toEqual(["asks-approval", "finished"]);
    });
  });

  describe("dragging", () => {
    const marker = (name: SidebarListMarker): SidebarListItem => ({ kind: "marker", marker: name });
    const row = (key: string, section: SidebarSection): SidebarListItem => ({
      kind: "thread",
      key,
      section,
    });
    // Pinned p1 | Active a1 a2 | Working w1 | Done s1
    const items: readonly SidebarListItem[] = [
      marker("pinned-header"),
      row("p1", "pinned"),
      marker("pinned-divider"),
      row("a1", "active"),
      row("a2", "active"),
      marker("working-header"),
      row("w1", "working"),
      marker("done-header"),
      row("s1", "done"),
    ];

    it("never drops into the Working shelf, and keeps it out of the inbox order", () => {
      expect(resolveSidebarDropTarget(items, "a1", "w1")).toBeNull();
      expect(resolveSidebarDropTarget(items, "p1", "a2")).toEqual({
        section: "active",
        pinnedOrder: [],
        activeOrder: ["a1", "a2", "p1"],
      });
      expect(resolveSidebarDropVerb("active", "working")).toBeNull();
    });

    it.each([
      ["pinned", "p1"],
      ["active", "a2"],
      ["done", "s1"],
    ] as const)(
      "does not move a Working thread into %s when its reference drag ends in the sidebar",
      (section, overKey) => {
        const target = resolveSidebarDropTarget(items, "w1", overKey);
        expect(target?.section).toBe(section);
        expect(
          planSidebarThreadDrop({
            activeKey: "w1",
            activeSection: "working",
            target: target!,
            pinnedOrder: ["p1"],
            pinnedKeysById: new Map([["p1", "m"]]),
          }),
        ).toEqual({ kind: "none" });
      },
    );

    it("arranges the pinned rows it can write when another row's server cannot store an order", () => {
      const plan = planSidebarThreadDrop({
        activeKey: "a2",
        activeSection: "pinned",
        target: {
          section: "pinned",
          pinnedOrder: ["a2", "a1", "offline"],
          activeOrder: [],
        },
        pinnedOrder: ["a1", "a2", "offline"],
        pinnedKeysById: new Map([
          ["offline", null],
          ["a1", null],
          ["a2", null],
        ]),
        reorderableKeys: new Set(["a1", "a2"]),
      });
      expect(plan.kind).toBe("reorder-pinned");
      if (plan.kind !== "reorder-pinned") return;
      expect(plan.assignments.map(({ id }) => id)).toEqual(["a2", "a1"]);
      const [a2, a1] = plan.assignments.map(({ orderKey }) => orderKey);
      expect(a2! < a1!).toBe(true);

      const above = planSidebarThreadDrop({
        activeKey: "a2",
        activeSection: "pinned",
        target: { section: "pinned", pinnedOrder: ["a2", "offline"], activeOrder: [] },
        pinnedOrder: ["offline", "a2"],
        pinnedKeysById: new Map([
          ["offline", "m"],
          ["a2", "t"],
        ]),
        reorderableKeys: new Set(["a2"]),
      });
      expect(above.kind === "reorder-pinned" && above.assignments[0]!.orderKey < "m").toBe(true);
    });

    describe("reordering with cached offline configuration", () => {
      const onlineEnvironmentId = EnvironmentId.make("online");
      const offlineEnvironmentId = EnvironmentId.make("offline");
      const serverConfigs = new Map([
        [onlineEnvironmentId, {}],
        [offlineEnvironmentId, {}],
      ]);
      const thread = (
        id: string,
        environmentId = onlineEnvironmentId,
        key: string | null = null,
      ) => ({
        id: ThreadId.make(id),
        environmentId,
        createdAt: `2026-03-09T${id === "offline" ? "12" : id === "online" ? "11" : "10"}:00:00.000Z`,
        pinOrderKey: key,
      });
      const keyOf = (entry: ReturnType<typeof thread>) =>
        scopedThreadKey(scopeThreadRef(entry.environmentId, entry.id));
      const online = thread("online");
      const offline = thread("offline", offlineEnvironmentId);
      const writableKeys = (
        threads: ReturnType<typeof thread>[],
        connectedEnvironmentIds = [onlineEnvironmentId],
        configs: ReadonlyMap<EnvironmentId, unknown> = serverConfigs,
      ) =>
        resolveSidebarReorderableThreadKeys({
          threads,
          serverThreadKeys: new Set(threads.map(keyOf)),
          serverConfigs: configs,
          connectedEnvironmentIds,
        }).draggableThreadKeys;
      const planDrop = (input: {
        rows: ReturnType<typeof thread>[];
        moved: ReturnType<typeof thread>;
        order: ReturnType<typeof thread>[];
        from?: "active" | "pinned";
        connectedEnvironmentIds?: EnvironmentId[];
      }) => {
        const targetOrder = input.order.map(keyOf);
        const plan = planSidebarThreadDrop({
          activeKey: keyOf(input.moved),
          activeSection: input.from ?? "pinned",
          target: { section: "pinned", pinnedOrder: targetOrder, activeOrder: [] },
          pinnedOrder: sortPinnedThreadsByOrderKey(input.rows).map(keyOf),
          pinnedKeysById: new Map(input.rows.map((entry) => [keyOf(entry), entry.pinOrderKey])),
          reorderableKeys: writableKeys(input.rows, input.connectedEnvironmentIds),
        });
        const assignments =
          plan.kind === "reorder-pinned"
            ? plan.assignments
            : plan.kind === "pin"
              ? [
                  ...plan.extraAssignments,
                  ...(plan.orderKey === undefined
                    ? []
                    : [{ id: keyOf(input.moved), orderKey: plan.orderKey }]),
                ]
              : [];
        const assignedKeys = new Map(assignments.map(({ id, orderKey }) => [id, orderKey]));
        const actualOrder = sortPinnedThreadsByOrderKey(
          input.rows.map((entry) => ({
            ...entry,
            pinOrderKey: assignedKeys.get(keyOf(entry)) ?? entry.pinOrderKey,
          })),
        ).map(keyOf);
        return { plan, assignments, actualOrder, targetOrder };
      };

      it("excludes cached offline rows from the writable set", () => {
        expect([...writableKeys([online, offline])]).toEqual([keyOf(online)]);
        expect(serverConfigs.has(offlineEnvironmentId)).toBe(true);
      });

      it("updates membership through disconnect, reconnect, and missing configuration", () => {
        expect(writableKeys([online, offline], []).size).toBe(0);
        expect(
          writableKeys([online, offline], [onlineEnvironmentId, offlineEnvironmentId]).size,
        ).toBe(2);
        expect([
          ...writableKeys(
            [online, offline],
            [onlineEnvironmentId, offlineEnvironmentId],
            new Map([[onlineEnvironmentId, {}]]),
          ),
        ]).toEqual([keyOf(online)]);
      });

      it("replans a disconnected drag source", () => {
        const bound = thread("offline", offlineEnvironmentId, "m");
        const moved = thread("online", onlineEnvironmentId, "t");
        const input = { rows: [bound, moved], moved, order: [moved, bound] };
        expect(planDrop(input).plan.kind).toBe("reorder-pinned");

        const disconnected = planDrop({ ...input, connectedEnvironmentIds: [] });
        expect(disconnected.plan).toEqual({ kind: "none" });
        expect(disconnected.assignments).toEqual([]);
      });

      it("preserves a keyed offline bound", () => {
        const bound = thread("offline", offlineEnvironmentId, "m");
        const moved = thread("online", onlineEnvironmentId, "t");
        const result = planDrop({ rows: [bound, moved], moved, order: [moved, bound] });

        expect(result.plan.kind).toBe("reorder-pinned");
        expect(result.assignments.map(({ id }) => id)).toEqual([keyOf(moved)]);
        expect(result.actualOrder).toEqual(result.targetOrder);
      });

      it("rejects rebalancing a keyed offline bound", () => {
        const bound = thread("offline", offlineEnvironmentId, "m");
        const neighbor = thread("neighbor");
        const result = planDrop({
          rows: [bound, online, neighbor],
          moved: online,
          order: [bound, neighbor, online],
        });

        expect(result.plan).toEqual({ kind: "none" });
        expect(result.assignments).toEqual([]);
      });

      it("rejects crossing the frozen keyless boundary", () => {
        const bound = { ...offline, createdAt: "2026-03-09T10:00:00.000Z" };
        const result = planDrop({ rows: [bound, online], moved: online, order: [bound, online] });

        expect(result.plan).toEqual({ kind: "none" });
        expect(result.assignments).toEqual([]);
      });

      it("allows realizable moves beside a frozen keyless row", () => {
        const neighbor = thread("neighbor");
        const result = planDrop({
          rows: [offline, online, neighbor],
          moved: online,
          order: [online, neighbor, offline],
        });

        expect(result.plan.kind).toBe("reorder-pinned");
        expect(result.assignments.length).toBeGreaterThan(0);
        expect(result.assignments.every(({ id }) => id !== keyOf(offline))).toBe(true);
        expect(result.actualOrder).toEqual(result.targetOrder);
      });

      it("checks fallback assignments to other rows at the boundary", () => {
        const neighbor = thread("neighbor");
        const result = planDrop({
          rows: [offline, online, neighbor],
          moved: online,
          order: [online, offline, neighbor],
        });

        expect(result.plan).toEqual({ kind: "none" });
      });

      it("rejects an impossible pin placement across the boundary", () => {
        const result = planDrop({
          rows: [offline, online],
          moved: online,
          order: [offline, online],
          from: "active",
        });

        expect(result.plan).toEqual({ kind: "none" });
      });
    });

    it("only changes lifecycle when dropping into the time-ordered inbox", () => {
      const base = {
        pinnedOrder: ["p1"],
        pinnedKeysById: new Map([["p1", "m"]]),
      };
      expect(
        planSidebarThreadDrop({
          ...base,
          activeKey: "a1",
          activeSection: "active",
          target: { section: "active", pinnedOrder: ["p1"], activeOrder: ["a2", "a1"] },
        }),
      ).toEqual({ kind: "none" });
      expect(
        planSidebarThreadDrop({
          ...base,
          activeKey: "p1",
          activeSection: "pinned",
          target: { section: "active", pinnedOrder: [], activeOrder: ["a1", "p1", "a2"] },
        }),
      ).toEqual({
        kind: "move-active",
        unpin: true,
        reopen: false,
        unsnooze: false,
      });
      const intoActive = { section: "active", pinnedOrder: ["p1"], activeOrder: ["a1"] } as const;
      expect(
        planSidebarThreadDrop({
          ...base,
          activeKey: "s1",
          activeSection: "done",
          target: intoActive,
        }),
      ).toEqual({ kind: "move-active", unpin: false, reopen: true, unsnooze: false });
      // A snoozed thread keeps its pin beneath the shelf; Active clears both.
      expect(
        planSidebarThreadDrop({
          ...base,
          activeKey: "z1",
          activeSection: "snoozed",
          activePinned: true,
          target: intoActive,
        }),
      ).toEqual({ kind: "move-active", unpin: true, reopen: false, unsnooze: true });
    });
  });
});

describe("pendingSidebarRouteReveal", () => {
  it("keeps a revealed thread settled across a mount that reads no route params", () => {
    const reveal = { observedKey: null, pendingKey: null };
    expect(pendingSidebarRouteReveal(reveal, "env:a1")).toBe("env:a1");
    completeSidebarRouteReveal(reveal);

    // Back from Settings: location commits before the thread match does.
    expect(pendingSidebarRouteReveal(reveal, null)).toBeNull();
    expect(pendingSidebarRouteReveal(reveal, "env:a1")).toBeNull();

    expect(pendingSidebarRouteReveal(reveal, "env:b1")).toBe("env:b1");
  });

  it("keeps a pending reveal through a render without route params", () => {
    const reveal = { observedKey: null, pendingKey: null };
    pendingSidebarRouteReveal(reveal, "env:a1");
    expect(pendingSidebarRouteReveal(reveal, null)).toBeNull();
    expect(pendingSidebarRouteReveal(reveal, "env:a1")).toBe("env:a1");
  });
});

describe("resolveSidebarRouteReveal", () => {
  const scope = {
    environmentId: null,
    memberKeys: new Set(["environment-test:project-scoped"]),
  };
  const hidden = makeThreadFixture({ projectId: ProjectId.make("project-other") });
  const hiddenKey = "environment-test:thread-test";
  const findThread = (key: string) => (key === hiddenKey ? hidden : undefined);

  it("widens the scope for a newly opened thread the scope hides", () => {
    expect(
      resolveSidebarRouteReveal({
        reveal: { observedKey: "environment-test:other", pendingKey: null },
        routeKey: hiddenKey,
        routeKeyInPlace: false,
        scope,
        delegatedUnderParent: new Set(),
        findThread,
      }),
    ).toEqual({ pendingKey: hiddenKey, widensScope: true });
  });

  it("widens an environment scope for a thread from another environment", () => {
    expect(
      resolveSidebarRouteReveal({
        reveal: { observedKey: "environment-test:other", pendingKey: null },
        routeKey: hiddenKey,
        routeKeyInPlace: false,
        scope: { environmentId: EnvironmentId.make("environment-other"), memberKeys: null },
        delegatedUnderParent: new Set(),
        findThread,
      }),
    ).toEqual({ pendingKey: hiddenKey, widensScope: true });
  });

  it("never widens for a thread whose reveal already completed", () => {
    // A remount's once-per-mount scroll must keep the scope the user chose.
    expect(
      resolveSidebarRouteReveal({
        reveal: { observedKey: hiddenKey, pendingKey: null },
        routeKey: hiddenKey,
        routeKeyInPlace: false,
        scope,
        delegatedUnderParent: new Set(),
        findThread,
      }),
    ).toEqual({ pendingKey: null, widensScope: false });
  });

  it("widens again for a thread reopened before the thread between them listed its row", () => {
    // The user scoped away from the open thread, then went to a thread whose row
    // never mounted, then came back.
    const reveal = { observedKey: hiddenKey, pendingKey: null };
    const resolve = (routeKey: string) =>
      resolveSidebarRouteReveal({
        reveal,
        routeKey,
        routeKeyInPlace: false,
        scope,
        delegatedUnderParent: new Set(),
        findThread,
      });
    resolve("environment-test:unlisted");
    expect(resolve(hiddenKey)).toEqual({ pendingKey: hiddenKey, widensScope: true });
  });
});

describe("resolveScopedNewThreadProjectRef", () => {
  const local = { environmentId: "env-local", projectId: "api" };
  const remote = { environmentId: "env-remote", projectId: "api-remote" };
  const api = { environmentId: "env-local", id: "api", memberProjectRefs: [local, remote] };
  const web = {
    environmentId: "env-local",
    id: "web",
    memberProjectRefs: [{ environmentId: "env-local", projectId: "web" }],
  };
  const viewedWeb = { environmentId: "env-local", projectId: "web" };

  it("starts in the one scoped project even while another project's thread is open", () => {
    expect(
      resolveScopedNewThreadProjectRef({
        shiftKey: false,
        scopedProjectGroups: [api],
        viewed: viewedWeb,
      }),
    ).toBe(local);
    expect(
      resolveScopedNewThreadProjectRef({
        shiftKey: false,
        scopedProjectGroups: [api],
        viewed: null,
      }),
    ).toBe(local);
  });

  it("keeps the viewed thread's environment when that thread is in the scoped project", () => {
    expect(
      resolveScopedNewThreadProjectRef({
        shiftKey: false,
        scopedProjectGroups: [api],
        viewed: { environmentId: "env-remote", projectId: "api-remote" },
      }),
    ).toBe(remote);
  });

  it("leaves Shift+click, no scope and several scoped projects to the existing rule", () => {
    expect(
      resolveScopedNewThreadProjectRef({
        shiftKey: true,
        scopedProjectGroups: [api],
        viewed: viewedWeb,
      }),
    ).toBeNull();
    expect(
      resolveScopedNewThreadProjectRef({
        shiftKey: false,
        scopedProjectGroups: [],
        viewed: viewedWeb,
      }),
    ).toBeNull();
    expect(
      resolveScopedNewThreadProjectRef({
        shiftKey: false,
        scopedProjectGroups: [api, web],
        viewed: viewedWeb,
      }),
    ).toBeNull();
  });
});

describe("orderSidebarRows", () => {
  it("places draft rows after the pinned threads, as the sidebar lists them", () => {
    const sectionByThreadKey = new Map([
      ["pinned-a", "pinned"],
      ["active-a", "active"],
      ["done-a", "done"],
    ]);
    const thread = (key: string) => ({ type: "thread", key });
    const draft = (id: string) => ({
      type: "draft",
      key: `draft:${id}`,
      draftId: DraftId.make(id),
    });
    expect(
      orderSidebarRows({
        orderedThreadKeys: ["pinned-a", "active-a", "done-a"],
        sectionByThreadKey,
        draftIds: [DraftId.make("1"), DraftId.make("2")],
      }),
    ).toEqual([thread("pinned-a"), draft("1"), draft("2"), thread("active-a"), thread("done-a")]);
    expect(
      orderSidebarRows({
        orderedThreadKeys: ["pinned-a"],
        sectionByThreadKey,
        draftIds: [DraftId.make("1")],
      }),
    ).toEqual([thread("pinned-a"), draft("1")]);
    expect(
      orderSidebarRows({
        orderedThreadKeys: ["active-a"],
        sectionByThreadKey,
        draftIds: [DraftId.make("1")],
      }),
    ).toEqual([draft("1"), thread("active-a")]);
  });
});

describe("filterSidebarV2VisibleThreads", () => {
  it("lists a moved thread once, where it continues", () => {
    const here = EnvironmentId.make("environment-here");
    const there = EnvironmentId.make("environment-there");
    const thread = (environmentId: EnvironmentId, id: string) => ({
      environmentId,
      id: ThreadId.make(id),
      projectId: "project",
      archivedAt: null,
      lineage: {
        rootThreadId: ThreadId.make(id),
        parentThreadId: null,
        relationshipToParent: null,
      },
    });
    const visible = filterSidebarV2VisibleThreads(
      [
        {
          ...thread(here, "thread-left-behind"),
          handoff: {
            state: "departed" as const,
            environmentId: there,
            handoffId: "handoff-1",
            label: "There",
            threadId: ThreadId.make("thread-continues"),
          },
        },
        thread(there, "thread-continues"),
      ],
      ALL_SIDEBAR_SCOPE,
      new Set(),
    );
    expect(visible.map((entry) => entry.id)).toEqual(["thread-continues"]);

    const left = {
      ...thread(here, "thread-left"),
      handoff: {
        state: "departed" as const,
        environmentId: there,
        handoffId: "handoff-2",
        label: "There",
        threadId: ThreadId.make("thread-archived-there"),
      },
    };
    const archived = { ...thread(there, "thread-archived-there"), archivedAt: "2026-01-01" };
    expect(
      filterSidebarV2VisibleThreads([left, archived], ALL_SIDEBAR_SCOPE, new Set()).map(
        (entry) => entry.id,
      ),
    ).toEqual(["thread-left"]);
  });
});
