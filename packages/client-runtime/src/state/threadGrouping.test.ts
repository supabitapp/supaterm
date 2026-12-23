import { EnvironmentId, ProjectId, RunId, ThreadId } from "@supaterm/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  collapseThreadGroups,
  groupInboxThreads,
  localDayStartMs,
  resolveThreadActivityAt,
  toggleCollapsedThreadGroup,
} from "./threadGrouping.ts";

const environmentId = EnvironmentId.make("environment-1");
const projectId = ProjectId.make("project-1");
const at = (day: number) => `2026-03-${String(day).padStart(2, "0")}T12:00:00.000Z`;
const now = at(10);
const projects = [{ key: "one", label: "One", memberProjectRefs: [{ environmentId, projectId }] }];
const byProject = {
  grouping: "project",
  environmentLabels: new Map<EnvironmentId, string>(),
  todayStartMs: 0,
} as const;
function thread(id: string, activityAt = now) {
  return {
    id: ThreadId.make(id),
    environmentId,
    projectId,
    createdAt: activityAt,
    reopenedAt: null,
    latestUserAuthoredMessageAt: null,
    latestUserMessageAt: null,
    latestRun: null,
  };
}

describe("thread grouping", () => {
  it("groups scoped project identities in the supplied order without losing unavailable projects", () => {
    const remote = EnvironmentId.make("environment-2");
    const projects = [
      {
        key: "second",
        label: "Second",
        memberProjectRefs: [{ environmentId, projectId: ProjectId.make("project-2") }],
      },
      {
        key: "shared",
        label: "Shared",
        memberProjectRefs: [
          { environmentId, projectId },
          { environmentId: remote, projectId: ProjectId.make("remote") },
        ],
      },
    ];
    const threads = [
      thread("local"),
      { ...thread("remote"), environmentId: remote, projectId: ProjectId.make("remote") },
      { ...thread("second"), projectId: ProjectId.make("project-2") },
      { ...thread("missing"), environmentId: remote },
    ];
    const groups = groupInboxThreads({ ...byProject, projects, threads });
    expect(
      groups.map((group) => [group.label, group.projectKey, group.threads.map((row) => row.id)]),
    ).toEqual([
      ["Second", "second", ["second"]],
      ["Shared", "shared", ["local", "remote"]],
      ["Other projects", null, ["missing"]],
    ]);
  });

  it("groups by the local day of the last activity", () => {
    // The clocks went forward on March 8, 2026 in the US, so that day has 23 hours there.
    // Timestamps without a zone read as local time.
    const groups = groupInboxThreads({
      ...byProject,
      grouping: "date",
      projects,
      todayStartMs: localDayStartMs(Date.parse("2026-03-09T15:00:00")),
      threads: [
        thread("before-yesterday", "2026-03-07T23:59:00"),
        thread("yesterday", "2026-03-08T00:00:00"),
        thread("today", "2026-03-09T00:00:00"),
        { ...thread("reopened-today", "2026-03-01T12:00:00"), reopenedAt: "2026-03-09T01:00:00" },
      ],
    });
    expect(groups.map((group) => [group.label, group.threads.map((row) => row.id)])).toEqual([
      ["Today", ["reopened-today", "today"]],
      ["Yesterday", ["yesterday"]],
      ["Older", ["before-yesterday"]],
    ]);
  });

  it("groups by environment in name order, keeping same-named environments apart", () => {
    const [work, home, other] = ["work", "home", "other"].map((id) => EnvironmentId.make(id));
    const groups = groupInboxThreads({
      ...byProject,
      grouping: "environment",
      projects,
      environmentLabels: new Map([
        [work!, "Work"],
        [home!, "Home"],
        [other!, "Work"],
      ]),
      threads: [work, home, other].map((id) => ({ ...thread("t"), environmentId: id! })),
    });
    expect(groups.map((group) => [group.label, group.environmentId])).toEqual([
      ["Home", home],
      ["Work", other],
      ["Work", work],
    ]);
  });

  it("orders by durable activity and ignores streaming metadata", () => {
    const older = { ...thread("older", at(3)), updatedAt: now };
    const newer = thread("newer", at(9));
    expect(
      groupInboxThreads({ ...byProject, projects, threads: [older, newer] })[0]?.threads.map(
        (row) => row.id,
      ),
    ).toEqual(["newer", "older"]);
    expect(resolveThreadActivityAt({ ...older, reopenedAt: now })).toBe(Date.parse(now));
    expect(resolveThreadActivityAt({ ...older, latestUserMessageAt: now })).toBe(
      Date.parse(older.createdAt),
    );
    const { latestUserAuthoredMessageAt: _authoredAt, ...legacy } = older;
    expect(resolveThreadActivityAt({ ...legacy, latestUserMessageAt: now })).toBe(Date.parse(now));
    expect(
      resolveThreadActivityAt({
        ...older,
        latestUserAuthoredMessageAt: at(9),
        latestUserMessageAt: now,
      }),
    ).toBe(Date.parse(at(9)));
    expect(
      resolveThreadActivityAt({
        ...older,
        latestRun: {
          runId: RunId.make("run"),
          status: "completed",
          requestedAt: at(9),
          startedAt: now,
          completedAt: null,
          assistantMessageId: null,
        },
      }),
    ).toBe(Date.parse(at(9)));
    expect(
      resolveThreadActivityAt({
        ...older,
        latestRun: {
          runId: RunId.make("run"),
          status: "completed",
          requestedAt: at(9),
          startedAt: at(9),
          completedAt: now,
          assistantMessageId: null,
        },
      }),
    ).toBe(Date.parse(now));
  });

  it("omits empty groups and deterministically orders ties", () => {
    expect(groupInboxThreads({ ...byProject, projects, threads: [] })).toEqual([]);
    const groups = groupInboxThreads({
      ...byProject,
      projects,
      threads: [thread("z"), thread("a")],
    });
    expect(groups[0]?.threads.map((row) => row.id)).toEqual(["a", "z"]);
  });

  it("collapses groups to the threads that must stay visible and keeps their full count", () => {
    const groups = groupInboxThreads({
      ...byProject,
      projects,
      threads: [
        thread("open"),
        thread("other"),
        { ...thread("elsewhere"), projectId: ProjectId.make("missing") },
      ],
    });
    const collapsed = collapseThreadGroups(
      groups,
      new Set(["project:one", "project:unavailable"]),
      (row) => row.id === "open",
    );
    expect(
      collapsed.map((group) => [
        group.label,
        group.collapsed,
        group.count,
        group.threads.map((row) => row.id),
      ]),
    ).toEqual([
      ["One", true, 2, ["open"]],
      ["Other projects", true, 1, []],
    ]);
  });

  it("toggles a group's collapsed key without touching the others", () => {
    expect(toggleCollapsedThreadGroup(["project:b"], "project:a")).toEqual([
      "project:b",
      "project:a",
    ]);
    expect(toggleCollapsedThreadGroup(["project:b", "project:a"], "project:b")).toEqual([
      "project:a",
    ]);
  });
});
