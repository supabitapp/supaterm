import { threadRowStandsOut } from "@supaterm/client-runtime/state/thread-row-status";
import { ALL_SIDEBAR_SCOPE } from "../sidebarProjectGrouping";
import { presentThreadShell } from "@supaterm/client-runtime/state/models";
import { threadKey } from "@supaterm/client-runtime/state/entities";
import { isThreadWorking as isSidebarThreadWorking } from "@supaterm/client-runtime/state/thread-inbox";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import { mSource } from "gt-react";
import {
  filterSidebarV2VisibleThreads,
  formatWorkingDurationLabel,
  orderSidebarRows,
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
  sortInboxThreadsByReturn,
  resolveSidebarDropTarget,
  sidebarMarkerId,
  planSidebarGroupMove,
  planSidebarThreadDrop,
  applySidebarThreadDrop,
  resolveSidebarReorderableThreadKeys,
  sortPinnedThreadsForSidebar,
  shouldNavigateAfterThreadPark,
  type SidebarListItem,
  type SidebarListMarker,
  type SidebarSection,
  resolveSidebarDropVerb,
  withoutRemovedCheckout,
} from "./Sidebar.logic";
import { scopeThreadRef, scopedThreadKey } from "@supaterm/client-runtime/environment";
import {
  activeThreadSortKey,
  sortActiveThreadsByOrderKey,
  sortPinnedThreadsByOrderKey,
} from "@supaterm/client-runtime/state/thread-sort";
import {
  adjacentGroupMembers,
  placePinnedGroups,
  placeWorkingThreads,
} from "@supaterm/client-runtime/state/thread-groups";

import { EnvironmentId, ProjectId, RunId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import { DraftId } from "../draftId";

import { DEFAULT_RUNTIME_MODE, type Thread } from "../types";
import { makeThreadFixture, type ThreadFixtureOverrides } from "../test-fixtures";
import { resolveSidebarRouteReveal } from "./sidebar/routeReveal";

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
  const removed = { branch: null, worktreePath: null };

  it.each([
    { why: "a live checkout", thread: worktree, isRepo: true, project: null, to: worktree },
    { why: "a removed worktree", thread: worktree, isRepo: false, project: null, to: removed },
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
    expect(threadRowStandsOut({ status: "limited", isUnread: false, isWoke: false })).toBe(true);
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
    hasPendingApprovals: false,
    hasPendingUserInput: false,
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

  it("counts a wait from the run that ran when a queued message was cancelled after it", () => {
    expect(
      resolveSidebarV2DurationStartedAt({
        ...thread,
        latestRun: makeLatestRun({ startedAt: null, completedAt: "2026-03-09T10:30:00.000Z" }),
        source: {
          latestExecutedRunCompletedAt: DateTime.makeUnsafe("2026-03-09T10:05:00.000Z"),
        },
      }),
    ).toBe("2026-03-09T10:05:00.000Z");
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
    ).toMatchObject({ label: "Awaiting Input", kind: "input" });
  });

  it.each([
    ["connecting", "connecting", "Connecting"],
    ["reconnecting", "reconnecting", "Reconnecting"],
    ["offline", "offline", "Offline"],
    ["connected", "working", "Working"],
  ] as const)(
    "presents cached running work with connection phase %s",
    (connectionPhase, status, label) => {
      const thread = { ...baseThread, connectionPhase };
      expect(resolveSidebarThreadStatus(thread)).toBe(status);
      expect(resolveThreadStatusPill({ thread })).toMatchObject({
        label,
        kind: status,
      });
      expect(thread.runtime.status).toBe("running");
    },
  );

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
    ).toMatchObject({ label: "Completed", kind: "ready" });
  });

  it("shows failed, not completed, when the unseen run failed", () => {
    const failed = {
      ...baseThread,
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
      kind: "failed",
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
    // Opening the thread clears a failure, but a usage limit still holds, as its sidebar row says.
    const opened = { ...failed, lastVisitedAt: "2026-03-09T10:06:00.000Z" };
    expect(resolveThreadStatusPill({ thread: opened })).toBeNull();
    const limited = {
      ...opened,
      runtime: { ...failed.runtime, lastErrorClass: "usage_limit" as const },
    };
    expect(resolveSidebarThreadStatus(limited)).toBe("limited");
    expect(mSource(resolveThreadStatusPill({ thread: limited })?.label)).toBe("Limited");
  });
});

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
    ["done", { doneOverride: "done", doneAt: "2026-03-09T10:06:00.000Z" }],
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
    ["mark-done", "done", null, "other-thread", false],
    ["snooze", null, "2099-01-01T00:00:00.000Z", "thread", true],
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
    expect(threadRowStandsOut({ status, isUnread, isWoke: false })).toBe(!expected.receded);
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

  it("keeps a group in place while its threads run", () => {
    const thread = (id: string, group: string | null, running: boolean) => ({
      id,
      group: group === null ? null : { id: group, name: group },
      running,
    });
    const active = [
      thread("mixed-running", "mixed", true),
      thread("mixed-idle", "mixed", false),
      thread("busy-1", "busy", true),
      thread("busy-2", "busy", true),
      thread("alone", null, false),
      thread("running", null, true),
    ];
    const working: typeof active = [];
    placeWorkingThreads(active, working, (entry) => entry.running);
    expect(active.map((entry) => entry.id)).toEqual([
      "mixed-running",
      "mixed-idle",
      "busy-1",
      "busy-2",
      "alone",
    ]);
    expect(working.map((entry) => entry.id)).toEqual(["running"]);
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
      marker("active-header"),
      row("a1", "active"),
      row("a2", "active"),
      marker("working-header"),
      row("w1", "working"),
      marker("done-header"),
      row("s1", "done"),
    ];

    it("never drops into the Working shelf, and keeps it out of the inbox order", () => {
      expect(resolveSidebarDropTarget(items, "a1", "w1")).toBeNull();
      expect(resolveSidebarDropTarget(items, "p1", "a2")).toMatchObject({
        section: "active",
        pinnedOrder: [],
        activeOrder: ["a1", "a2", "p1"],
      });
      expect(resolveSidebarDropVerb("active", "working")).toBeNull();
    });

    it("moves only the dragged row beside captains, which list first whatever their keys", () => {
      const captain = (key: string) => ({ ...row(key, "active"), captain: true as const });
      const list = [
        marker("active-header"),
        captain("one"),
        captain("two"),
        row("offline", "active"),
        row("a", "active"),
        marker("done-header"),
      ];
      const keysById = new Map([
        ["one", "t"],
        ["two", "v"],
        ["offline", "h"],
        ["a", "m"],
      ]);
      const drop = (drag: string, over: string) => {
        const plan = planSidebarThreadDrop({
          activeKey: drag,
          activeSection: "active",
          target: resolveSidebarDropTarget(list, drag, over)!,
          pinnedOrder: [],
          activeOrder: [...keysById.keys()],
          pinnedKeysById: new Map(),
          activeKeysById: keysById,
          reorderableKeys: new Set(["one", "two", "a"]),
        });
        return plan.kind === "move-active" ? plan.assignments : [];
      };
      expect(drop("one", "two")).toEqual([{ id: "one", orderKey: expect.any(String) }]);
      expect(drop("one", "two")[0]!.orderKey > "v").toBe(true);
      expect(drop("a", "offline")).toEqual([{ id: "a", orderKey: expect.any(String) }]);
      expect(drop("a", "offline")[0]!.orderKey < "h").toBe(true);
    });

    it("keeps captains and the other Active rows on their own side", () => {
      const captain = (key: string) => ({ ...row(key, "active"), captain: true as const });
      const list = [
        marker("active-header"),
        captain("one"),
        captain("two"),
        { kind: "thread-group", key: "group", section: "active", threadGroup: "g" } as const,
        { ...row("member", "active"), threadGroup: "g" },
        row("a", "active"),
        marker("done-header"),
      ];
      const target = (drag: string, over: string) => resolveSidebarDropTarget(list, drag, over);
      expect(target("one", "two")?.activeOrder.slice(0, 2)).toEqual(["two", "one"]);
      expect(target("one", "a")).toBeNull();
      expect(target("a", "one")).toBeNull();
      expect(target("group", "two")).toBeNull();
    });

    describe("thread groups", () => {
      const member = (key: string, threadGroup: string, hidden = false): SidebarListItem => ({
        kind: "thread",
        key,
        section: "active",
        threadGroup,
        ...(hidden ? { hidden: true } : {}),
      });
      const heading = (threadGroup: string): SidebarListItem => ({
        kind: "thread-group",
        key: `heading:${threadGroup}`,
        section: "active",
        threadGroup,
      });
      // G is open. H is collapsed, so its member draws no row.
      const grouped: readonly SidebarListItem[] = [
        marker("pinned-header"),
        marker("active-header"),
        heading("G"),
        member("g1", "G"),
        member("g2", "G"),
        heading("H"),
        member("h1", "H", true),
        row("a", "active"),
        row("b", "active"),
        row("c", "active"),
        marker("done-header"),
        row("s1", "done"),
      ];
      // Groups sit at their first member, so the row order does not follow the keys.
      const keysById = new Map([
        ["a", "b"],
        ["g1", "d"],
        ["g2", "p"],
        ["b", "h"],
        ["h1", "m"],
        ["c", "t"],
      ]);
      const writable = new Set(keysById.keys());

      it.each([
        { name: "under a heading", drag: "a", over: "g1", group: "G", order: "a g1 g2" },
        { name: "between members", drag: "a", over: "g2", group: "G", order: "g1 a g2" },
        { name: "out of its group", drag: "g2", over: "b", group: null, order: "b g2 c" },
        { name: "last in its own group", drag: "g1", over: "g2", group: "G", order: "g2 g1 h1" },
        { name: "on a collapsed heading", drag: "c", over: "heading:H", group: "H", order: "c h1" },
      ])("a thread dropped $name ends in group $group", ({ drag, over, group, order }) => {
        const target = resolveSidebarDropTarget(grouped, drag, over)!;
        expect(target.threadGroup).toBe(group);
        expect(target.activeOrder.join(" ")).toContain(order);
        const plan = planSidebarThreadDrop({
          activeKey: drag,
          activeSection: "active",
          target,
          pinnedOrder: [],
          activeOrder: ["a", "g1", "g2", "b", "h1", "c"],
          pinnedKeysById: new Map(),
          activeKeysById: keysById,
          reorderableKeys: writable,
        });
        // The neighbor rows can hold keys out of order. Only the thread is written, plus the
        // member that takes over as first in the group it led.
        const assignments = plan.kind === "move-active" ? plan.assignments : [];
        expect(assignments.map(({ id }) => id)).toEqual(drag === "g1" ? ["g1", "g2"] : [drag]);
        const keys = new Map([...keysById, ...assignments.map((a) => [a.id, a.orderKey] as const)]);
        const groups = new Map([
          ["g1", "G"],
          ["g2", "G"],
          ["h1", "H"],
        ]);
        if (group === null) groups.delete(drag);
        else groups.set(drag, group);
        const sorted = [...keys.keys()].sort((x, y) => (keys.get(x)! < keys.get(y)! ? -1 : 1));
        const listed = adjacentGroupMembers(
          sorted.map((key) => {
            const id = groups.get(key);
            return { key, group: id === undefined ? null : { id, name: id } };
          }),
          true,
        );
        expect(listed.map(({ key }) => key)).toEqual(target.activeOrder);
      });

      it("drops at the visible edges of a collapsed group that shows only the open thread", () => {
        const collapsed = (open: string): readonly SidebarListItem[] => [
          marker("active-header"),
          row("above", "active"),
          heading("A"),
          ...["one", "two", "three"].map((key) => member(key, "A", key !== open)),
          row("below", "active"),
        ];
        // Below the visible row, the drop lands past the hidden rows that follow it.
        expect(resolveSidebarDropTarget(collapsed("two"), "above", "two")).toMatchObject({
          threadGroup: null,
          activeOrder: ["one", "two", "three", "above", "below"],
        });
        expect(resolveSidebarDropTarget(collapsed("three"), "below", "heading:A")).toBeNull();
      });

      it("lets a pinned thread join a pinned group whose next member is not pinned", () => {
        // A pinned member pulls its group into Pinned, so g2 shows there without a pin key.
        const pinnedGroup: readonly SidebarListItem[] = [
          marker("pinned-header"),
          row("p", "pinned"),
          { kind: "thread-group", key: "heading:G", section: "pinned", threadGroup: "G" },
          { kind: "thread", key: "g1", section: "pinned", threadGroup: "G" },
          { kind: "thread", key: "g2", section: "pinned", threadGroup: "G" },
          marker("active-header"),
          marker("done-header"),
        ];
        const target = resolveSidebarDropTarget(pinnedGroup, "p", "g1")!;
        expect(target.threadGroup).toBe("G");
        const plan = planSidebarThreadDrop({
          activeKey: "p",
          activeSection: "pinned",
          target,
          pinnedOrder: ["p", "g1", "g2"],
          activeOrder: [],
          pinnedKeysById: new Map([
            ["p", "a"],
            ["g1", "c"],
            ["g2", null],
          ]),
          activeKeysById: new Map(),
          reorderableKeys: new Set(["p", "g1", "g2"]),
        });
        expect(plan.kind).toBe("reorder-pinned");
        const assignments = plan.kind === "reorder-pinned" ? plan.assignments : [];
        expect(assignments.map(({ id }) => id)).toEqual(["p"]);
        expect(assignments[0]!.orderKey > "c").toBe(true);
      });

      it("moves a group as one block, past another group and never into it", () => {
        expect(resolveSidebarDropTarget(grouped, "heading:G", "s1")).toBeNull();
        expect(resolveSidebarDropTarget(grouped, "heading:G", "b")).toBeNull();
        expect(resolveSidebarDropTarget(grouped, "g1", "heading:G")).toBeNull();
        const open = grouped.map((item, index) =>
          index === 5 ? heading("H") : index === 6 ? member("h1", "H") : item,
        );
        expect(resolveSidebarDropTarget(open, "h1", "heading:H")).toMatchObject({
          threadGroup: null,
        });
        const target = resolveSidebarDropTarget(grouped, "heading:G", "heading:H")!;
        expect(target.activeOrder).toEqual(["h1", "g1", "g2", "a", "b", "c"]);
        const assignments = planSidebarGroupMove({
          members: ["g1", "g2"],
          target,
          keysById,
          reorderableKeys: writable,
        })!;
        const [first, second] = assignments.map(({ orderKey }) => orderKey);
        expect("m" < first! && first! < second!).toBe(true);
        expect(
          planSidebarGroupMove({
            members: ["g1", "g2"],
            target,
            keysById,
            reorderableKeys: new Set(["g1"]),
          }),
        ).toBeNull();
      });

      // regression: a pinned group also lists its unpinned members, which hold no pin key. A drop
      // beside one did nothing, and a drop of one on its own row pinned it and the members above.
      it("moves threads in a pinned group that has unpinned members", () => {
        const thread = (id: string, hour: number, pinOrderKey: string | null, group?: string) => ({
          id,
          createdAt: `2026-03-09T0${hour}:00:00.000Z`,
          pinnedAt: pinOrderKey === null ? null : "2026-03-10T00:00:00.000Z",
          pinOrderKey,
          group: group === undefined ? null : { id: group, name: group },
        });
        const threads = [
          thread("p1", 1, "f"),
          thread("g1", 2, "h", "G"),
          thread("g2", 4, "p", "G"),
          thread("u1", 0, null, "G"),
          thread("u2", 6, null, "G"),
          // Another machine gave this pin the key of g1. Equal keys order by id: g1, g1b, g2.
          thread("g1b", 7, "h"),
        ];
        const listPinned = (rows: typeof threads) => {
          const pinned = rows.filter((entry) => entry.pinnedAt !== null);
          placePinnedGroups(
            pinned,
            rows.filter((entry) => entry.pinnedAt === null),
          );
          return adjacentGroupMembers(sortPinnedThreadsByOrderKey(pinned)).map((entry) => entry.id);
        };
        const listed = listPinned(threads);
        expect(listed).toEqual(["p1", "g1", "g2", "u1", "u2", "g1b"]);
        const member = (key: string) =>
          ({ kind: "thread", key, section: "pinned", threadGroup: "G" }) as const;
        const list = [
          marker("pinned-header"),
          row("p1", "pinned"),
          { kind: "thread-group", key: "heading", section: "pinned", threadGroup: "G" } as const,
          ...listed.slice(1, -1).map(member),
          row("g1b", "pinned"),
          marker("active-header"),
        ];
        /** Drops `drag` on `over`, and checks that the sort lists the order the drop shows. */
        const drop = (drag: string, over: string) => {
          const target = resolveSidebarDropTarget(list, drag, over)!;
          const plan = planSidebarThreadDrop({
            activeKey: drag,
            activeSection: drag.startsWith("u") ? "active" : "pinned",
            target,
            pinnedOrder: listed,
            activeOrder: [],
            pinnedKeysById: new Map(threads.map((entry) => [entry.id, entry.pinOrderKey])),
            activeKeysById: new Map(),
            reorderableKeys: new Set(listed),
          });
          const keys = new Map(
            (plan.kind === "reorder-pinned"
              ? plan.assignments
              : plan.kind === "pin" && plan.orderKey !== undefined
                ? [{ id: drag, orderKey: plan.orderKey }, ...plan.extraAssignments]
                : []
            ).map(({ id, orderKey }) => [id, orderKey]),
          );
          // The sidebar pins an unpinned thread that takes a key.
          const dropped = threads.map((entry) => {
            const pinOrderKey = keys.get(entry.id);
            return pinOrderKey === undefined
              ? entry
              : { ...entry, pinnedAt: "2026-03-11T00:00:00.000Z", pinOrderKey };
          });
          expect(listPinned(dropped)).toEqual(target.pinnedOrder);
          return { order: target.pinnedOrder.join(" "), wrote: [...keys.keys()].sort() };
        };
        expect(drop("u1", "u2")).toEqual({ order: "p1 g1 g2 u2 u1 g1b", wrote: ["u1", "u2"] });
        // The first member leaves its place: the next member takes a key that holds it, above g1b.
        expect(drop("g1", "u1")).toEqual({
          order: "p1 g2 u1 g1 u2 g1b",
          wrote: ["g1", "g2", "u1"],
        });
        // A drop on its own row moves nothing, so it pins nothing.
        expect(drop("u2", "u2")).toEqual({ order: "p1 g1 g2 u1 u2 g1b", wrote: [] });
      });

      // regression: the list holds a hidden placeholder before the first Active row. A drop on it
      // lost the row below as a bound, so the keys sorted the group below every other thread.
      it("keeps the first row as a bound when a drop lands on the marker above it", () => {
        const listed = [...grouped.slice(0, 2), marker("active-placeholder"), ...grouped.slice(2)];
        const top = sidebarMarkerId("active-placeholder");
        const target = resolveSidebarDropTarget(listed, "heading:H", top)!;
        expect(target.activeOrder).toEqual(["h1", "g1", "g2", "a", "b", "c"]);
        expect(target.bounds).toEqual({ before: null, after: "g1" });
        const [first] = planSidebarGroupMove({
          members: ["h1"],
          target,
          keysById,
          reorderableKeys: writable,
        })!.map(({ orderKey }) => orderKey);
        expect(first! < keysById.get("g1")!).toBe(true);
        // An ungrouped thread stays below every group.
        expect(resolveSidebarDropTarget(listed, "c", top)).toBeNull();
      });
    });

    describe("reordering with cached offline configuration", () => {
      const onlineEnvironmentId = EnvironmentId.make("online");
      const offlineEnvironmentId = EnvironmentId.make("offline");
      const serverConfigs = new Set([onlineEnvironmentId, offlineEnvironmentId]);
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
      const writableKeys = (
        threads: ReturnType<typeof thread>[],
        connectedEnvironmentIds = [onlineEnvironmentId],
        configs: ReadonlySet<EnvironmentId> = serverConfigs,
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
          activeOrder: [],
          activeKeysById: new Map(),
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

      it("preserves a keyed offline bound", () => {
        const bound = thread("offline", offlineEnvironmentId, "m");
        const moved = thread("online", onlineEnvironmentId, "t");
        const result = planDrop({ rows: [bound, moved], moved, order: [moved, bound] });

        expect(result.plan.kind).toBe("reorder-pinned");
        expect(result.assignments.map(({ id }) => id)).toEqual([keyOf(moved)]);
        expect(result.actualOrder).toEqual(result.targetOrder);
      });

      it("splits matching pin keys without writing to the offline environment", () => {
        const offline = thread("a", offlineEnvironmentId, "m");
        const online = thread("b", onlineEnvironmentId, "m");
        const moved = thread("c", onlineEnvironmentId, "z");
        const result = planDrop({
          rows: [offline, online, moved],
          moved,
          order: [offline, moved, online],
        });
        expect(result.assignments.map(({ id }) => id)).toEqual([keyOf(moved), keyOf(online)]);
        expect(result.actualOrder).toEqual(result.targetOrder);
      });
    });

    it("only changes lifecycle when dropping into the inbox grouped by project", () => {
      const base = {
        pinnedOrder: ["p1"],
        pinnedKeysById: new Map([["p1", "m"]]),
        reorderableKeys: new Set(["a1", "a2", "p1", "s1", "z1"]),
        activeOrder: ["a1", "a2"],
        activeKeysById: new Map([
          ["a1", "f"],
          ["a2", "t"],
        ]),
        activeTimeOrdered: true,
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
        order: null,
        assignments: [],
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
      ).toEqual({
        kind: "move-active",
        order: null,
        assignments: [],
        unpin: false,
        reopen: true,
        unsnooze: false,
      });
      // A snoozed thread keeps its pin beneath the shelf; Active clears both.
      expect(
        planSidebarThreadDrop({
          ...base,
          activeKey: "z1",
          activeSection: "snoozed",
          activePinned: true,
          target: intoActive,
        }),
      ).toEqual({
        kind: "move-active",
        order: null,
        assignments: [],
        unpin: true,
        reopen: false,
        unsnooze: true,
      });
    });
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
    ).toEqual({ pendingKey: hiddenKey, hiddenThread: hidden });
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
    ).toEqual({ pendingKey: hiddenKey, hiddenThread: hidden });
  });
});

describe("orderSidebarRows", () => {
  it("follows the listed rows, and skips headings and folded group members", () => {
    expect(
      orderSidebarRows([
        { kind: "marker", marker: "pinned-header" },
        { kind: "thread", key: "pinned", section: "pinned" },
        { kind: "draft", key: "draft:1", draftId: DraftId.make("1") },
        { kind: "thread", key: "folded", section: "active", threadGroup: "g", hidden: true },
        { kind: "thread", key: "active", section: "active" },
      ]),
    ).toEqual([
      { type: "thread", key: "pinned" },
      { type: "draft", key: "draft:1", draftId: DraftId.make("1") },
      { type: "thread", key: "active" },
    ]);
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

describe("applySidebarThreadDrop", () => {
  it("marking a group origin done after it was dragged below another group keeps the group below it", () => {
    const groupA = { id: "a", name: "A" };
    const groupB = { id: "b", name: "B" };
    const lifecycle = {
      pinnedAt: null,
      pinOrderKey: null,
      activeOrderKey: null,
      snoozedAt: null,
      snoozedUntil: null,
      doneAt: null,
      doneOverride: null,
      reopenedAt: null,
    };
    const b1 = { ...lifecycle, id: "b1", createdAt: "2026-06-02T09:00:00.000Z", group: groupB };
    // Reopened after B formed, then its heading was dragged below B.
    const a1 = {
      ...lifecycle,
      id: "a1",
      createdAt: "2026-06-01T09:00:00.000Z",
      doneOverride: "active" as const,
      reopenedAt: "2026-06-03T09:00:00.000Z",
      activeOrderKey: pinOrderKeyBetween(activeThreadSortKey(b1), null)!,
      activeOrderAt: "2026-06-04T09:00:00.000Z",
      group: groupA,
    };
    const a2 = { ...lifecycle, id: "a2", createdAt: "2026-06-05T09:00:00.000Z", group: groupA };
    expect(sortActiveThreadsByOrderKey([a1, b1, a2]).map((thread) => thread.id)).toEqual([
      "b1",
      "a1",
      "a2",
    ]);

    const done = applySidebarThreadDrop(a1, "done", "2026-06-06T09:00:00.000Z");
    expect(
      sortActiveThreadsByOrderKey([b1, a2], undefined, [done, b1, a2]).map((thread) => thread.id),
    ).toEqual(["b1", "a2"]);
  });
});
