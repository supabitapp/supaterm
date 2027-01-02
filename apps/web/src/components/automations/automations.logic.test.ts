import {
  EnvironmentId,
  ProjectId,
  ScheduledTaskId,
  ThreadId,
} from "@supaterm/contracts/baseSchemas";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { ScheduledTask, ScheduledTaskSchedule } from "@supaterm/contracts/scheduledTask";
import { webhookAddress } from "@supaterm/client-runtime/webhook-address";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type {
  SidebarProjectGroupMember,
  SidebarProjectSnapshot,
} from "../../sidebarProjectGrouping";

import { resolveSettingsScope, type SettingsScopeSearch } from "../settings/settingsScope";
import {
  changeDraftProject,
  defaultAutomationProjectId,
  lastRunLabel,
  matchesAutomationScope,
  nextRunLabel,
  rebaseTaskDraft,
  relativeLabel,
  scheduleFromDraft,
  scheduleLabel,
  scheduleSummary,
  taskToDraft,
  unbindDraftFromThread,
  validateAutomationsSearch,
} from "./automations.logic";

const laptopId = EnvironmentId.make("laptop");
const serverId = EnvironmentId.make("server");
const environments = [
  { environmentId: laptopId, label: "Laptop" },
  { environmentId: serverId, label: "Server" },
];

function member(id: string, environmentId: EnvironmentId): SidebarProjectGroupMember {
  return {
    id: ProjectId.make(id),
    environmentId,
    title: "supaterm",
    workspaceRoot: `/repos/${id}`,
    physicalProjectKey: `${environmentId}:/repos/${id}`,
    environmentLabel:
      environments.find((environment) => environment.environmentId === environmentId)?.label ??
      null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-09-07T00:00:00.000Z",
    updatedAt: "2026-09-07T00:00:00.000Z",
  };
}

const first = member("first", laptopId);
const second = member("second", laptopId);
const third = member("third", serverId);
const other = member("other", serverId);

function group(
  projectKey: string,
  members: readonly SidebarProjectGroupMember[],
): SidebarProjectSnapshot {
  return {
    ...members[0]!,
    projectKey,
    displayName: projectKey,
    memberProjects: members,
    memberProjectRefs: members.map((project) => ({
      environmentId: project.environmentId,
      projectId: project.id,
    })),
    groupedProjectCount: members.length,
    environmentPresence: "mixed",
    allRemoteMembersAreDesktopLocal: false,
    allRemoteMembersAreWsl: false,
    remoteEnvironmentLabels: [],
    pinned: false,
    archived: false,
    offline: false,
  };
}

const sameIdElsewhere = member("first", serverId);
const groups = [
  group("supaterm", [first, second, third]),
  group("other", [other, sameIdElsewhere]),
];
const tasks = [first, second, third, other, sameIdElsewhere].map((project, index) => ({
  id: `task-${index}`,
  environmentId: project.environmentId,
  projectId: project.id,
}));

function matchingTaskIds(search: SettingsScopeSearch) {
  const scope = resolveSettingsScope(search, groups, environments);
  return tasks.flatMap((task) =>
    matchesAutomationScope(scope, task.environmentId, task.projectId) ? [task.id] : [],
  );
}

describe("automations scope", () => {
  it("matches every checkout of a grouped project across environments", () => {
    expect(matchingTaskIds({ project: "supaterm" })).toEqual(["task-0", "task-1", "task-2"]);
  });

  it("does not match an unrelated environment's project that shares an ID", () => {
    const scope = resolveSettingsScope({ project: "supaterm" }, groups, environments);
    expect(matchesAutomationScope(scope, laptopId, first.id)).toBe(true);
    expect(matchesAutomationScope(scope, serverId, sameIdElsewhere.id)).toBe(false);
  });

  it("narrows to one environment, alone or within a project", () => {
    expect(matchingTaskIds({ machine: serverId })).toEqual(["task-2", "task-3", "task-4"]);
    expect(matchingTaskIds({ project: "supaterm", machine: serverId })).toEqual(["task-2"]);
  });

  it("matches a stale duplicate record at a checkout's path, on that environment only", () => {
    const stale = member("stale-first", laptopId);
    const withStale = {
      ...groups[0]!,
      memberProjectRefs: [
        ...groups[0]!.memberProjectRefs,
        { environmentId: laptopId, projectId: stale.id },
      ],
    };
    const scope = resolveSettingsScope({ project: "supaterm" }, [withStale], environments);
    expect(matchesAutomationScope(scope, laptopId, stale.id)).toBe(true);
    const serverScope = resolveSettingsScope(
      { project: "supaterm", machine: serverId },
      [withStale],
      environments,
    );
    expect(matchesAutomationScope(serverScope, laptopId, stale.id)).toBe(false);
  });

  it("defaults a new automation to a pinned open project, and to an archived one only when scoped to it", () => {
    const at = "2026-01-01T00:00:00.000Z";
    const project = (id: string, pinnedAt: string | null, archivedAt: string | null) => ({
      id: ProjectId.make(id),
      pinnedAt,
      archivedAt,
    });
    const all = resolveSettingsScope({}, groups, environments);
    const scoped = resolveSettingsScope({ project: "supaterm" }, groups, environments);
    expect(
      defaultAutomationProjectId([project("a", null, null), project("b", at, null)], all),
    ).toBe("b");
    expect(defaultAutomationProjectId([project("x", null, at)], all)).toBe("");
    expect(defaultAutomationProjectId([project("x", null, at)], scoped)).toBe("x");
  });

  it("keeps tasks of removed projects when no project is selected", () => {
    const scope = resolveSettingsScope({}, groups, environments);
    expect(matchesAutomationScope(scope, laptopId, ProjectId.make("removed"))).toBe(true);
  });

  it("matches nothing when the selection is gone", () => {
    expect(matchingTaskIds({ project: "removed" })).toEqual([]);
    expect(matchingTaskIds({ machine: "removed" })).toEqual([]);
  });
});

const legacyTask: ScheduledTask = {
  id: ScheduledTaskId.make("legacy-task"),
  title: "Review issues",
  prompt: "Review open issues",
  enabled: true,
  schedule: { type: "interval", everyMs: 60_000 },
  projectId: ProjectId.make("project"),
  threadId: null,
  sendMode: "queue",
  workspaceStrategy: { type: "worktree", baseRef: "release" },
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  runtimeMode: "full-access",
  createdBy: "user",
  creationSource: "web",
  createdAt: "2026-09-17T00:00:00.000Z",
  updatedAt: "2026-09-17T00:00:00.000Z",
  nextRunAt: null,
  lastRunAt: null,
  lastRunStatus: "never",
  lastRunError: null,
  runCount: 0,
};

describe("editing scheduled task branch settings", () => {
  it("keeps an omitted origin flag on the local base branch", () => {
    const draft = taskToDraft(legacyTask);
    expect(draft.baseRef).toBe("release");
    expect(draft.startFromOrigin).toBe(false);
  });

  it.each([true, false])("preserves an explicit origin flag of %s", (startFromOrigin) => {
    const draft = taskToDraft({
      ...legacyTask,
      workspaceStrategy: { type: "worktree", baseRef: "release", startFromOrigin },
    });
    expect(draft.startFromOrigin).toBe(startFromOrigin);
  });

  it("leaves the base automatic when a task without a worktree switches to one", () => {
    const draft = taskToDraft({ ...legacyTask, workspaceStrategy: { type: "root" } });
    expect(draft.baseRef).toBe("");
  });

  it("keeps the saved repositories through an edit, and drops them for another project", () => {
    const workspaceStrategy = {
      type: "worktree",
      baseRef: "release",
      startFromOrigin: true,
      repositories: [{ path: "/work/api" }],
    } as const;
    const task = { ...legacyTask, workspaceStrategy };
    const draft = taskToDraft(task);
    expect(draft.repositories).toEqual(["/work/api"]);
    const moved = changeDraftProject(draft, "other-project", task);
    expect(moved.repositories).toBeUndefined();
    expect(changeDraftProject(moved, task.projectId, task)).toMatchObject({
      baseRef: "release",
      startFromOrigin: true,
      repositories: ["/work/api"],
    });
  });

  it("clears the old project's base branch and checkout when the project changes", () => {
    const worktree = taskToDraft(legacyTask);
    expect(changeDraftProject(worktree, legacyTask.projectId)).toBe(worktree);
    expect(changeDraftProject(worktree, "other")).toMatchObject({
      projectId: "other",
      workspaceMode: "worktree",
      baseRef: "",
    });
    const task: ScheduledTask = {
      ...legacyTask,
      threadId: ThreadId.make("thread:bound"),
      threadMode: "continue",
      workspaceStrategy: { type: "existing_worktree", worktreePath: "/work/project" },
    };
    const moved = changeDraftProject(taskToDraft(task), "other", task);
    expect(moved).toMatchObject({ threadId: "", existingWorktreePath: "" });
    expect(changeDraftProject(moved, task.projectId, task)).toMatchObject({
      threadId: task.threadId,
      existingWorktreePath: "/work/project",
    });
    expect(
      changeDraftProject({ ...moved, threadMode: "new_thread" }, task.projectId, task),
    ).toMatchObject({ threadId: "", existingWorktreePath: "/work/project" });
  });
});

it("keeps a value put back to what the form opened with once it was changed elsewhere", () => {
  const opened = taskToDraft(legacyTask);
  const elsewhere: ScheduledTask = {
    ...legacyTask,
    title: "Morning report",
    threadMode: "fresh_session",
    workspaceStrategy: { type: "worktree", baseRef: "main" },
  };
  const edited = rebaseTaskDraft(
    {
      base: opened,
      draft: { ...opened, title: "Team summary", threadMode: "continue", baseRef: "develop" },
    },
    elsewhere,
  );
  const restored = {
    ...edited,
    draft: {
      ...edited.draft,
      title: opened.title,
      threadMode: opened.threadMode,
      baseRef: opened.baseRef,
    },
  };
  // Any task's run sends the list again.
  expect(rebaseTaskDraft(restored, { ...elsewhere }).draft).toMatchObject({
    title: opened.title,
    threadMode: opened.threadMode,
    baseRef: "release",
  });
  // A field put back before anyone else changed it is untouched and still follows.
  const untouched = rebaseTaskDraft(
    { base: opened, draft: { ...opened, title: "Team summary" } },
    { ...legacyTask },
  );
  expect(rebaseTaskDraft({ ...untouched, draft: opened }, elsewhere).draft.title).toBe(
    "Morning report",
  );
});

it("follows a field changed elsewhere when only its neighbour was edited here", () => {
  const opened = taskToDraft(legacyTask);
  const branch = (baseRef: string, projectId = legacyTask.projectId): ScheduledTask => ({
    ...legacyTask,
    projectId,
    workspaceStrategy: { type: "worktree", baseRef },
  });
  // Same group: the toggle was edited here and put back, the branch changed elsewhere.
  const toggled = rebaseTaskDraft(
    { base: opened, draft: { ...opened, startFromOrigin: !opened.startFromOrigin } },
    branch("dev"),
  );
  expect(toggled.draft.baseRef).toBe("release");
  const restored = {
    ...toggled,
    draft: { ...toggled.draft, startFromOrigin: opened.startFromOrigin },
  };
  expect(rebaseTaskDraft(restored, branch("dev")).draft.baseRef).toBe("dev");
  // The checkout joins the destination only while the projects differ.
  const moved = rebaseTaskDraft(
    { base: opened, draft: { ...opened, threadMode: "continue" } },
    branch("release", ProjectId.make("other")),
  );
  expect(rebaseTaskDraft(moved, branch("dev")).draft).toMatchObject({
    threadMode: "continue",
    baseRef: "dev",
  });
  // Picking another project clears the branch: that is no edit of the opening project's branch.
  const away = rebaseTaskDraft(
    { base: opened, draft: changeDraftProject(opened, "project:other", legacyTask) },
    branch("dev"),
  );
  const back = rebaseTaskDraft(away, branch("release"));
  const returned = {
    ...back,
    draft: changeDraftProject(back.draft, legacyTask.projectId, branch("release")),
  };
  expect(rebaseTaskDraft(returned, branch("hotfix")).draft.baseRef).toBe("hotfix");
});

it("keeps an edited schedule put back after its type was changed elsewhere", () => {
  const opened = taskToDraft(legacyTask);
  const elsewhere: ScheduledTask = {
    ...legacyTask,
    schedule: { type: "fixed_time", timeOfDay: "09:00" },
  };
  const edited = rebaseTaskDraft(
    { base: opened, draft: { ...opened, intervalMinutes: "30" } },
    elsewhere,
  );
  const restored = {
    ...edited,
    draft: { ...edited.draft, intervalMinutes: opened.intervalMinutes },
  };
  expect(scheduleFromDraft(rebaseTaskDraft(restored, { ...elsewhere }).draft)).toEqual(
    legacyTask.schedule,
  );
});

describe("fixed-time scheduled tasks", () => {
  it("pads a stored single-digit hour so the time input shows it", () => {
    const draft = taskToDraft({
      ...legacyTask,
      schedule: { type: "fixed_time", timeOfDay: "9:05" },
    });
    expect(draft.timeOfDay).toBe("09:05");
  });

  it("keeps a fixed run time and rejects a cleared one", () => {
    const draft = taskToDraft({
      ...legacyTask,
      schedule: { type: "fixed_time", timeOfDay: "14:30" },
    });
    expect(scheduleFromDraft(draft)).toEqual({ type: "fixed_time", timeOfDay: "14:30" });
    // A native time input reports "" when it is cleared or only partly filled.
    expect(scheduleFromDraft({ ...draft, timeOfDay: "" })).toBeNull();
  });

  it("saves the time changed elsewhere while the user was looking at another schedule type", () => {
    const daily = (timeOfDay: string): ScheduledTask => ({
      ...legacyTask,
      schedule: { type: "fixed_time", timeOfDay },
    });
    const base = taskToDraft(daily("09:00"));
    const updated = daily("14:00");
    const { draft } = rebaseTaskDraft(
      { base, draft: { ...base, scheduleMode: "interval" } },
      updated,
    );
    expect(draft.scheduleMode).toBe("interval");
    expect(scheduleFromDraft({ ...draft, scheduleMode: "fixed", title: "Renamed" })).toEqual(
      updated.schedule,
    );
  });
});

describe("scheduled task destination", () => {
  it("unbinding leaves the shared checkout for a new worktree from the remote", () => {
    const rootBound = taskToDraft({
      ...legacyTask,
      threadId: ThreadId.make("thread:bound"),
      workspaceStrategy: { type: "root" },
    });
    expect(unbindDraftFromThread(rootBound)).toMatchObject({
      threadId: "",
      workspaceMode: "worktree",
      startFromOrigin: true,
    });
  });
});

describe("one-time scheduled tasks", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("keeps the offset of an edited run time when the time was also changed elsewhere", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    const once = (runAt: string): ScheduledTask => ({
      ...legacyTask,
      schedule: { type: "once", runAt },
    });
    // The second 01:30 of the night the clocks go back.
    const base = taskToDraft(once("2027-11-07T09:30:00.000Z"));
    const { draft } = rebaseTaskDraft(
      { base, draft: { ...base, runAt: "2027-11-07T01:35" } },
      once("2027-11-06T19:00:00.000Z"),
    );
    expect(scheduleFromDraft(draft)).toEqual({ type: "once", runAt: "2027-11-07T09:35:00.000Z" });
  });

  it("round-trips the run time through the local date-time input", () => {
    const runAt = "2026-11-03T17:00:42.000Z";
    const draft = taskToDraft({ ...legacyTask, schedule: { type: "once", runAt } });
    expect(draft.scheduleMode).toBe("once");
    expect(scheduleFromDraft(draft)).toEqual({ type: "once", runAt });
    const moved = scheduleFromDraft({ ...draft, runAt: "2026-11-04T09:30" });
    expect(moved).toEqual({ type: "once", runAt: new Date("2026-11-04T09:30").toISOString() });
    expect(scheduleFromDraft({ ...draft, runAt: "" })).toBeNull();
  });

  it("rejects a time skipped by daylight saving", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    const draft = taskToDraft({
      ...legacyTask,
      schedule: { type: "once", runAt: "2027-03-14T18:00:00.000Z" },
    });
    expect(scheduleFromDraft({ ...draft, runAt: "2027-03-14T02:30" })).toBeNull();
  });

  it("keeps the saved offset when an edit stays in an hour that repeats", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    // 01:30 PST, the second 01:30 on 2026-11-01.
    const draft = taskToDraft({
      ...legacyTask,
      schedule: { type: "once", runAt: "2026-11-01T09:30:00.000Z" },
    });
    expect(scheduleFromDraft({ ...draft, runAt: "2026-11-01T01:35" })).toEqual({
      type: "once",
      runAt: "2026-11-01T09:35:00.000Z",
    });
  });
});

describe("automation labels", () => {
  const now = Date.parse("2026-10-04T12:00:00.000Z");
  const at = (offsetMs: number) => new Date(now + offsetMs).toISOString();

  it("marks fixed times as environment time and leaves intervals unqualified", () => {
    const label = (schedule: ScheduledTaskSchedule) => scheduleLabel(schedule, "24-hour");
    expect(label({ type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 2, 3, 4, 5] })).toBe(
      `Weekdays at ${clock(false, 9, 0)} (environment time)`,
    );
    expect(label({ type: "fixed_time", timeOfDay: "18:30" })).toBe(
      `Daily at ${clock(false, 18, 30)} (environment time)`,
    );
    expect(label({ type: "interval", everyMs: 15 * 60_000 })).toBe("Every 15 min");
    expect(label({ type: "interval", everyMs: 90 * 60_000 })).toBe("Every 90 min");
    expect(label({ type: "interval", everyMs: 60 * 60_000 })).toBe("Every hour");
    expect(label({ type: "interval", everyMs: 6 * 60 * 60_000 })).toBe("Every 6 hours");
    expect(label({ type: "interval", everyMs: 24 * 60 * 60_000 })).toBe("Every day");
    expect(label({ type: "interval", everyMs: 7 * 24 * 60 * 60_000 })).toBe("Every 7 days");
  });

  it.each([
    [at(30_000), "in under a minute"],
    [at(5 * 60_000), "in 5m"],
    [at(3 * 3_600_000), "in 3h"],
    [at(-30_000), "just now"],
    [at(-5 * 60_000), "5m ago"],
    [at(-2 * 86_400_000), "2d ago"],
  ])("labels %s relative to now as %s", (value, expected) => {
    expect(relativeLabel(value, now)).toBe(expected);
  });

  it("says when the next run is, or why there is none", () => {
    expect(nextRunLabel({ enabled: true, nextRunAt: at(5 * 60_000) }, now)).toBe("Next run in 5m");
    expect(nextRunLabel({ enabled: true, nextRunAt: null }, now)).toBe("Not scheduled");
    expect(nextRunLabel({ enabled: false, nextRunAt: null }, now)).toBe("Paused");
  });

  it("describes delivery, not agent completion", () => {
    expect(lastRunLabel({ lastRunStatus: "never", lastRunAt: null }, now)).toBeNull();
    expect(lastRunLabel({ lastRunStatus: "running", lastRunAt: at(0) }, now)).toBe("Sending…");
    expect(lastRunLabel({ lastRunStatus: "succeeded", lastRunAt: at(-5 * 60_000) }, now)).toBe(
      "Sent 5m ago",
    );
    expect(
      lastRunLabel({ lastRunStatus: "succeeded", lastRunQueued: true, lastRunAt: at(0) }, now),
    ).toBe("Queued");
    expect(lastRunLabel({ lastRunStatus: "failed", lastRunAt: at(-60_000) }, now)).toBe(
      "Couldn't send",
    );
    // A run that lands between clock ticks has a timestamp after `now`.
    expect(lastRunLabel({ lastRunStatus: "succeeded", lastRunAt: at(20_000) }, now)).toBe(
      "Sent just now",
    );
  });
});

describe("automations search", () => {
  it("keeps the scope separate from the one-shot task link", () => {
    expect(
      validateAutomationsSearch({
        project: "supaterm",
        machine: "server",
        checkout: "ignored",
        environmentId: "laptop",
        taskId: "task-1",
      }),
    ).toEqual({
      project: "supaterm",
      machine: "server",
      environmentId: laptopId,
      taskId: "task-1",
    });
    expect(validateAutomationsSearch({ project: " ", machine: "", taskId: 4 })).toEqual({});
  });

  it.each([
    [{ taskId: 123 }, { taskId: undefined }],
    [{ taskId: " " }, { taskId: undefined }],
    [
      { environmentId: 123, taskId: true },
      { environmentId: undefined, taskId: undefined },
    ],
    [
      { environmentId: " ", taskId: "task-1" },
      { environmentId: undefined, taskId: "task-1" },
    ],
    [{ machine: "server" }, { machine: "server" }],
  ])(
    "clears an invalid or blank link param instead of leaving the raw value: %j",
    (raw, expected) => {
      expect(validateAutomationsSearch(raw)).toStrictEqual(expected);
    },
  );
});

// The host locale's clock for a wall time, so these pass in any locale (digits, day period, zero padding).
function clock(hour12: boolean, hour: number, minute: number) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
    hour12,
    timeZone: "UTC",
  }).format(Date.UTC(2000, 0, 1, hour, minute));
}

it("names the server zone on fixed-time labels when the server sends one", () => {
  expect(scheduleLabel({ type: "fixed_time", timeOfDay: "16:31" }, "24-hour", "Etc/UTC")).toBe(
    `Daily at ${clock(false, 16, 31)} UTC`,
  );
  expect(scheduleLabel({ type: "interval", everyMs: 60_000 }, "24-hour", "Etc/UTC")).toBe(
    "Every 1 min",
  );
});

it("labels the weekdays a schedule runs on, whatever order or repeats it stores", () => {
  const label = (weekdays: Array<number>) =>
    scheduleSummary({ type: "fixed_time", timeOfDay: "09:00", weekdays }, "24-hour");
  const at = clock(false, 9, 0);
  expect(label([1, 1, 2, 3, 4])).toBe(`Mon, Tue, Wed, Thu at ${at}`);
  expect(label([0, 1, 2, 3, 4, 5, 6])).toBe(`Daily at ${at}`);
  expect(label([5, 1, 3])).toBe(`Mon, Wed, Fri at ${at}`);
});

it("shows schedule times in the Time format setting", () => {
  const daily = { type: "fixed_time", timeOfDay: "17:30" } as const;
  expect(scheduleSummary(daily, "24-hour")).toBe(`Daily at ${clock(false, 17, 30)}`);
  expect(scheduleSummary(daily, "12-hour")).toBe(`Daily at ${clock(true, 17, 30)}`);
  const midnight = scheduleSummary({ type: "fixed_time", timeOfDay: "0:05" }, "24-hour");
  expect(midnight).toBe(`Daily at ${clock(false, 0, 5)}`);
  // An h24 clock would print midnight as 24:05 in both the label and the helper.
  expect(midnight).not.toContain("24");

  // A local wall time, so the label reads 17:30 in any host zone.
  const runAt = new Date(2026, 10, 20, 17, 30);
  const once = { type: "once", runAt: runAt.toISOString() } as const;
  for (const hour12 of [false, true]) {
    const dateTime = new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
      hour12,
    }).format(runAt);
    expect(scheduleLabel(once, hour12 ? "12-hour" : "24-hour")).toBe(`Once, ${dateTime}`);
  }
});

describe("webhook scheduled tasks", () => {
  it("does not offer a temporary tunnel port as the environment's webhook URL", () => {
    const endpoint = { path: "/api/hooks/task/token", url: null, hasSecret: false };
    const httpBaseUrl = "http://127.0.0.1:4500/";
    for (const connectionMethod of ["relay", "ssh", "direct-tunnel"] as const) {
      expect(webhookAddress(endpoint, { httpBaseUrl, connectionMethod })).toMatchObject({
        address: endpoint.path,
        copyable: false,
      });
    }
    expect(webhookAddress(endpoint, { httpBaseUrl, connectionMethod: "direct" })).toMatchObject({
      address: "http://127.0.0.1:4500/api/hooks/task/token",
      copyable: true,
    });
  });

  const signature = { header: "x-signature", encoding: "base64", prefix: "" } as const;
  const webhookTask: ScheduledTask = {
    ...legacyTask,
    schedule: { type: "webhook", signature },
    webhook: { path: "/api/hooks/legacy-task/token", url: null, hasSecret: true },
  };

  it("keeps a stored secret when the secret field is left blank", () => {
    const draft = taskToDraft(webhookTask);
    expect(draft.scheduleMode).toBe("webhook");
    expect(draft.signatureSecret).toBe("");
    expect(scheduleFromDraft(draft)).toEqual({
      type: "webhook",
      signature,
      maxDeliveryAgeMinutes: null,
    });
    expect(scheduleFromDraft({ ...draft, signatureSecret: " new " })).toEqual({
      type: "webhook",
      signature: { ...signature, secret: "new" },
      maxDeliveryAgeMinutes: null,
    });
  });

  it("omits untouched dedupe settings when renaming a webhook", () => {
    const dedupe = {
      replayKey: "{{headers.delivery-id}}",
      coalesceKey: "{{body.id}}",
      coalesceWindowSeconds: 120,
    };
    const draft = taskToDraft({
      ...webhookTask,
      schedule: { type: "webhook", signature, dedupe },
    });
    expect(scheduleFromDraft({ ...draft, title: "Renamed" })).toStrictEqual({
      type: "webhook",
      signature,
      maxDeliveryAgeMinutes: null,
    });
    expect(scheduleFromDraft({ ...draft, coalesceWindowSeconds: "240" })).toMatchObject({
      dedupe: { ...dedupe, coalesceWindowSeconds: 240 },
    });
    expect(
      scheduleFromDraft({ ...draft, replayKey: "", coalesceKey: "", coalesceWindowSeconds: "" }),
    ).toStrictEqual({ type: "webhook", signature, maxDeliveryAgeMinutes: null, dedupe: {} });
  });

  it("sends filters only when the form changed them", () => {
    const filters = [
      { path: "headers.x-github-event", op: "equals", value: "pull_request" },
      { path: "body.action", op: "in", value: ["opened", "reopened"] },
    ] as const;
    const draft = taskToDraft({
      ...webhookTask,
      schedule: { type: "webhook", signature, filters },
    });
    expect(draft.filters.map((filter) => filter.op)).toEqual(["equals", "in"]);
    expect(scheduleFromDraft({ ...draft, title: "Renamed" })).not.toHaveProperty("filters");
    expect(scheduleFromDraft({ ...draft, filters: draft.filters.slice(0, 1) })).toMatchObject({
      filters: filters.slice(0, 1),
    });
    expect(scheduleFromDraft({ ...draft, filters: [] })).toMatchObject({ filters: [] });
    expect(
      scheduleFromDraft({
        ...draft,
        filters: [{ id: "f1", path: "body.action", op: "in", value: " , " }],
      }),
    ).toBeNull();
  });

  it("keeps untouched legacy filter paths when editing other fields, but rejects submitting them", () => {
    const draft = taskToDraft({
      ...webhookTask,
      schedule: {
        type: "webhook",
        signature,
        filters: [{ path: "body.action.", op: "exists" }],
      },
    });
    expect(scheduleFromDraft({ ...draft, title: "Renamed" })).not.toHaveProperty("filters");
    expect(scheduleFromDraft({ ...draft, title: "Renamed" }, undefined, true)).toBeNull();
    expect(
      scheduleFromDraft({
        ...draft,
        filters: [...draft.filters, { id: "f2", path: "body.repo", op: "exists", value: "" }],
      }),
    ).toBeNull();
    expect(scheduleFromDraft({ ...draft, filters: [] })).toMatchObject({ filters: [] });
  });
});
