import { EnvironmentId, ProviderInstanceId, ThreadId } from "@supaterm/contracts";
import { expect, it } from "vite-plus/test";
import {
  buildSidebarInboxItems,
  buildSidebarListItems,
  sidebarListLayoutKey,
  previewDraggedInbox,
} from "./Sidebar.list";
import { makeThreadFixture } from "../test-fixtures";
import { resolveSidebarDropTarget, sidebarListItemId, type SidebarSection } from "./Sidebar.logic";

const noThreadGroups = {
  sections: new Set<SidebarSection>(),
  collapsed: new Set<string>(),
  routeThreadKey: null,
};

it("keeps state on grouped rows and one shared Done shelf", () => {
  const environmentId = EnvironmentId.make("env");
  const row = (id: string) => makeThreadFixture({ environmentId, id: ThreadId.make(id) });
  const inboxItems = buildSidebarInboxItems({
    mode: "project",
    active: [row("a")],
    working: [row("w")],
    visibleWorking: [],
    projects: [
      {
        key: "p",
        label: "Project",
        memberProjectRefs: [{ environmentId, projectId: row("a").projectId }],
      },
    ],
    collapsedGroups: new Set(),
    routeThreadKey: null,
    threadGroupLayout: noThreadGroups,
  });
  const items = buildSidebarListItems({
    hasThreads: true,
    pinned: [row("p")],
    snoozed: [],
    done: [row("d")],
    showSnoozed: false,
    inboxItems,
    threadGroupLayout: noThreadGroups,
  });
  expect(
    items.filter((item) => item.kind === "marker" && item.marker === "done-header"),
  ).toHaveLength(1);
  expect(items.filter((item) => item.kind === "thread")).toEqual([
    { kind: "thread", key: "env:p", section: "pinned" },
    { kind: "thread", key: "env:a", section: "active" },
    { kind: "thread", key: "env:w", section: "working" },
    { kind: "thread", key: "env:d", section: "done" },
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
    mode: "status" as const,
    active: [],
    working: [returning],
    visibleWorking: [],
    projects: [],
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
        drag: { activeKey, occurredAt: now },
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
});

it("collapses a group to its header and the open thread, and counts what it hides", () => {
  const environmentId = EnvironmentId.make("env");
  const row = (id: string) => makeThreadFixture({ environmentId, id: ThreadId.make(id) });
  const threads = [row("a"), row("b"), row("c")];
  const input = {
    mode: "project" as const,
    active: threads,
    working: [],
    visibleWorking: [],
    projects: [
      {
        key: "p",
        label: "Project",
        memberProjectRefs: [{ environmentId, projectId: threads[0]!.projectId }],
      },
    ],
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
      count: 3,
      collapsed: true,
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
      // Done lists no group headings here, so its grouped row stays a plain row.
      done: [row("d", launch)],
      showSnoozed: false,
      inboxItems: buildSidebarInboxItems({
        mode: "status",
        // Members of a group list together under its heading, at its first member's place.
        active: [row("a1", launch), row("b"), row("a2", launch)],
        working: [],
        visibleWorking: [],
        projects: [],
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
