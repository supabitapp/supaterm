import type { InboxGrouping } from "@supaterm/client-runtime/state/thread-grouping";
import { EnvironmentId, ProjectId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import { DraftId } from "../draftId";
import { expect, it } from "vite-plus/test";
import {
  buildSidebarInboxItems,
  buildSidebarListItems,
  sidebarListLayoutKey,
  previewDraggedInbox,
} from "./Sidebar.list";
import { makeThreadFixture } from "../test-fixtures";
import {
  planSidebarThreadDrop,
  resolveSidebarDropTarget,
  sidebarListItemId,
  type SidebarSection,
} from "./Sidebar.logic";

const byProject = (projects: InboxGrouping["projects"]): InboxGrouping => ({
  by: "project",
  projects,
  environmentLabels: new Map(),
  todayStartMs: 0,
});

const noThreadGroups = {
  sections: new Set<SidebarSection>(),
  collapsed: new Set<string>(),
  routeThreadKey: null,
};

it("lists what needs the user by project, with Working and Done shared", () => {
  const environmentId = EnvironmentId.make("env");
  const row = (id: string) => makeThreadFixture({ environmentId, id: ThreadId.make(id) });
  const inboxItems = buildSidebarInboxItems({
    drafts: [],
    active: [row("a")],
    working: [row("w")],
    visibleWorking: [row("w")],
    grouping: byProject([
      {
        key: "p",
        label: "Project",
        memberProjectRefs: [{ environmentId, projectId: row("a").projectId }],
      },
    ]),
    collapsedGroups: new Set(),
    routeThreadKey: null,
    threadGroupLayout: noThreadGroups,
  });
  const items = buildSidebarListItems({
    hasThreads: true,
    pinned: [row("p")],
    snoozed: [row("z")],
    snoozedCount: 1,
    done: [row("d")],
    inboxItems,
    threadGroupLayout: noThreadGroups,
  });
  expect(
    items.map((item) => (item.kind === "thread" ? item.key : sidebarListItemId(item))),
  ).toEqual([
    "sidebar-marker-pinned-header",
    "env:p",
    "sidebar-marker-active-header",
    "sidebar-marker-active-placeholder",
    "sidebar-group:project:p",
    "env:a",
    "sidebar-marker-working-header",
    "env:w",
    "sidebar-marker-snoozed-header",
    "env:z",
    "sidebar-marker-done-header",
    "sidebar-marker-done-placeholder",
    "env:d",
  ]);
  expect(resolveSidebarDropTarget(items, "env:d", sidebarListItemId(inboxItems[0]!))?.section).toBe(
    "active",
  );
  expect(sidebarListLayoutKey(items)).not.toEqual(
    sidebarListLayoutKey(
      items.map((item) => (item.kind === "group" ? { ...item, label: "Renamed" } : item)),
    ),
  );
});

it("previews an unpinned working thread in the Working shelf and preserves collapsed rows", () => {
  const now = "2026-10-21T12:00:00.000Z";
  const returning = makeThreadFixture({
    pinnedAt: now,
    runtime: {
      status: "running",
      activeRunId: null,
      providerInstanceId: ProviderInstanceId.make("provider"),
      providerName: "Provider",
      lastError: null,
      updatedAt: now,
    },
  });
  const activeKey = `${returning.environmentId}:${returning.id}`;
  const input = {
    grouping: null,
    drafts: [],
    active: [],
    working: [returning],
    visibleWorking: [],
    collapsedGroups: new Set<string>(),
    threadGroupLayout: noThreadGroups,
  };
  expect(buildSidebarInboxItems({ ...input, routeThreadKey: null })).toEqual([
    { kind: "marker", marker: "working-header" },
  ]);
  for (const workingShelfExpanded of [false, true]) {
    for (const routeThreadKey of [null, activeKey]) {
      const preview = previewDraggedInbox({
        ...input,
        working: [],
        drag: { activeKey, activeSection: "pinned", occurredAt: now },
        threadByKey: new Map([[activeKey, returning]]),
        inboxReturnAt: () => undefined,
        workingShelfExpanded,
        routeThreadKey,
      });
      expect(preview?.active).toEqual([
        { kind: "marker", marker: "working-header" },
        ...(workingShelfExpanded || routeThreadKey === activeKey
          ? [{ kind: "thread", key: activeKey, section: "working" }]
          : []),
      ]);
      expect(preview?.other).toEqual([]);
    }
  }
  const grouped = { ...returning, group: { id: "g", name: "Group" } };
  const waiting = makeThreadFixture({ id: ThreadId.make("waiting"), group: grouped.group });
  // Released outside its group, it goes to Working alone.
  for (const grouping of [null, byProject([])]) {
    const preview = previewDraggedInbox({
      ...input,
      grouping,
      active: [waiting],
      working: [],
      drag: { activeKey, activeSection: "pinned", occurredAt: now },
      threadByKey: new Map([[activeKey, grouped]]),
      inboxReturnAt: () => undefined,
      workingShelfExpanded: true,
      routeThreadKey: null,
    });
    expect(preview?.active?.at(-1)).toEqual({ kind: "thread", key: activeKey, section: "working" });
  }
});

it("collapses a group to its header and the open thread, and counts what it hides", () => {
  const environmentId = EnvironmentId.make("env");
  const row = (id: string) => makeThreadFixture({ environmentId, id: ThreadId.make(id) });
  const threads = [row("a"), row("b"), row("c")];
  const input = {
    drafts: [],
    active: threads,
    working: [],
    visibleWorking: [],
    grouping: byProject([
      {
        key: "p",
        label: "Project",
        memberProjectRefs: [{ environmentId, projectId: threads[0]!.projectId }],
      },
    ]),
    routeThreadKey: "env:b",
    threadGroupLayout: noThreadGroups,
  };
  const expanded = buildSidebarInboxItems({ ...input, collapsedGroups: new Set() });
  const collapsed = buildSidebarInboxItems({ ...input, collapsedGroups: new Set(["project:p"]) });
  expect(expanded.filter((item) => item.kind === "thread")).toHaveLength(3);
  expect(collapsed).toEqual([
    {
      kind: "group",
      key: "project:p",
      label: "Project",
      projectKey: "p",
      environmentId: null,
      count: 3,
      collapsed: true,
      attention: [],
    },
    { kind: "thread", key: "env:b", section: "active" },
  ]);
  expect(sidebarListLayoutKey(collapsed)).not.toEqual(
    sidebarListLayoutKey(
      collapsed.map((item) => (item.kind === "group" ? { ...item, count: 4 } : item)),
    ),
  );
});

it("lists a thread group under one heading per section, and folds its rows", () => {
  const environmentId = EnvironmentId.make("env");
  const launch = { id: "launch", name: "Launch" };
  const row = (id: string, group?: typeof launch) =>
    makeThreadFixture({ environmentId, id: ThreadId.make(id), ...(group ? { group } : {}) });
  const layout = (collapsed: ReadonlySet<string>, routeThreadKey: string | null) => ({
    sections: new Set<SidebarSection>(["pinned", "active"]),
    collapsed,
    routeThreadKey,
  });
  const build = (collapsed: ReadonlySet<string>, routeThreadKey: string | null = null) =>
    buildSidebarListItems({
      hasThreads: true,
      pinned: [row("p", launch)],
      snoozed: [],
      snoozedCount: 0,
      // Done lists no group headings here, so its grouped row stays a plain row.
      done: [row("d", launch)],
      inboxItems: buildSidebarInboxItems({
        grouping: null,
        drafts: [],
        // Members of a group list together under its heading, at its first member's place.
        active: [row("a1", launch), row("b"), row("a2", launch)],
        working: [],
        visibleWorking: [],
        collapsedGroups: new Set(),
        routeThreadKey: null,
        threadGroupLayout: layout(collapsed, routeThreadKey),
      }),
      threadGroupLayout: layout(collapsed, routeThreadKey),
    }).filter((item) => item.kind !== "marker");
  expect(build(new Set())).toEqual([
    {
      kind: "thread-group",
      key: "thread-group:pinned:launch",
      section: "pinned",
      threadGroup: "launch",
    },
    { kind: "thread", key: "env:p", section: "pinned", threadGroup: "launch" },
    {
      kind: "thread-group",
      key: "thread-group:active:launch",
      section: "active",
      threadGroup: "launch",
    },
    { kind: "thread", key: "env:a1", section: "active", threadGroup: "launch" },
    { kind: "thread", key: "env:a2", section: "active", threadGroup: "launch" },
    { kind: "thread", key: "env:b", section: "active" },
    { kind: "thread", key: "env:d", section: "done" },
  ]);
  const folded = build(new Set(["launch"]));
  expect(folded.filter((item) => item.kind === "thread" && item.hidden)).toHaveLength(3);
  expect(sidebarListLayoutKey(folded)).not.toEqual(sidebarListLayoutKey(build(new Set())));
  expect(
    build(new Set(["launch"]), "env:a2").flatMap((item) =>
      item.kind === "thread" && item.hidden ? [item.key] : [],
    ),
  ).toEqual(["env:p", "env:a1"]);
});

it("lists drafts with the threads that need the user, under their project when grouped", () => {
  const environmentId = EnvironmentId.make("env");
  const row = (id: string, overrides: Parameters<typeof makeThreadFixture>[0] = {}) =>
    makeThreadFixture({ environmentId, id: ThreadId.make(id), ...overrides });
  const project = (key: string, projectId: ProjectId) => ({
    key,
    label: key,
    memberProjectRefs: [{ environmentId, projectId }],
  });
  const draft = (id: string, projectId: ProjectId, open = false) => ({
    draftId: DraftId.make(id),
    environmentId,
    projectId,
    createdAt: "2026-12-22T10:00:00.000Z",
    open,
  });
  const waiting = row("a", { hasPendingApprovals: true });
  const other = ProjectId.make("other");
  const input = {
    drafts: [draft("d1", waiting.projectId), draft("d2", other, true), draft("d3", other)],
    active: [waiting],
    working: [],
    visibleWorking: [],
    grouping: byProject([project("p", waiting.projectId), project("q", other)]),
    collapsedGroups: new Set<string>(),
    routeThreadKey: null,
    threadGroupLayout: noThreadGroups,
  };
  const keys = (items: ReturnType<typeof buildSidebarInboxItems>) =>
    items.map((item) => ("key" in item ? item.key : ""));

  expect(keys(buildSidebarInboxItems({ ...input, grouping: null }))).toEqual([
    "draft:d1",
    "draft:d2",
    "draft:d3",
    "env:a",
  ]);
  expect(keys(buildSidebarInboxItems(input))).toEqual([
    "project:p",
    "draft:d1",
    "env:a",
    "project:q",
    "draft:d2",
    "draft:d3",
  ]);
  // A collapsed project says what it hides, and keeps a draft that is open in a pane.
  const collapse = (routeThreadKey: string | null) =>
    buildSidebarInboxItems({
      ...input,
      collapsedGroups: new Set(["project:p", "project:q"]),
      routeThreadKey,
    });
  expect(keys(collapse(null))).toEqual(["project:p", "project:q", "draft:d2"]);
  expect(collapse(null)[0]).toMatchObject({ count: 2, attention: ["approval"] });
  // The open thread keeps its row, which shows its status already.
  expect(collapse("env:a")[0]).toMatchObject({ count: 2, attention: [] });
});

it("keeps thread groups whole above the projects, and drops into them there", () => {
  const environmentId = EnvironmentId.make("env");
  const launch = { id: "launch", name: "Launch" };
  const row = (id: string, group?: typeof launch) =>
    makeThreadFixture({ environmentId, id: ThreadId.make(id), ...(group ? { group } : {}) });
  const threadGroupLayout = { ...noThreadGroups, sections: new Set<SidebarSection>(["active"]) };
  const inboxItems = buildSidebarInboxItems({
    drafts: [],
    active: [row("a1", launch), row("a2", launch), row("b")],
    working: [],
    visibleWorking: [],
    grouping: byProject([
      {
        key: "p",
        label: "Project",
        memberProjectRefs: [{ environmentId, projectId: row("b").projectId }],
      },
    ]),
    collapsedGroups: new Set(),
    routeThreadKey: null,
    threadGroupLayout,
  });
  expect(inboxItems.map(sidebarListItemId)).toEqual([
    "thread-group:active:launch",
    "env:a1",
    "env:a2",
    "sidebar-group:project:p",
    "env:b",
  ]);
  const items = buildSidebarListItems({
    hasThreads: true,
    pinned: [],
    snoozed: [],
    snoozedCount: 0,
    done: [],
    inboxItems,
    threadGroupLayout,
  });
  expect(resolveSidebarDropTarget(items, "env:b", "env:a2")?.threadGroup).toBe("launch");
  const leaving = resolveSidebarDropTarget(items, "env:a1", "env:b")!;
  expect(leaving.threadGroup).toBeNull();
  // The next member takes the leaving thread's key, so the group keeps its place.
  expect(
    planSidebarThreadDrop({
      activeKey: "env:a1",
      activeSection: "active",
      target: leaving,
      pinnedOrder: [],
      pinnedKeysById: new Map(),
      reorderableKeys: new Set(["env:a1", "env:a2"]),
      activeOrder: ["env:a1", "env:a2", "env:b"],
      activeKeysById: new Map([
        ["env:a1", "a"],
        ["env:a2", "b"],
      ]),
      activeTimeOrdered: true,
    }),
  ).toMatchObject({ kind: "move-active", assignments: [{ id: "env:a2", orderKey: "a" }] });
  expect(
    resolveSidebarDropTarget(items, "thread-group:active:launch", "sidebar-group:project:p"),
  ).toBeNull();
});
