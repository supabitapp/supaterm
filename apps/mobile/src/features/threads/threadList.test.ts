import type { InboxGrouping } from "@supaterm/client-runtime/state/thread-grouping";
import {
  areAllVisibleThreadsSelected,
  beginThreadSelectionDelete,
  enterThreadSelection,
  exitThreadSelection,
  finishThreadSelectionDelete,
  IDLE_THREAD_SELECTION,
  pruneThreadSelection,
  resolveBulkThreadActions,
  threadSelectionKey,
  toggleSelectAllThreads,
  toggleThreadSelection,
} from "@supaterm/client-runtime/state/thread-selection";
import { hasUnseenCompletion } from "@supaterm/client-runtime/state/thread-row-status";
import { presentThreadShell } from "@supaterm/client-runtime/state/models";
import * as DateTime from "effect/DateTime";
import { planPinnedReorder } from "@supaterm/client-runtime/state/thread-sort";
import {
  createPendingThreadOrder,
  createThreadMovePlanner,
  threadOrderAfterMove,
  threadDropLifecycle,
  reconcilePendingThreadOrder,
  type PendingThreadOrder,
} from "./threadOrder";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import { threadSearchMatchKey } from "@supaterm/client-runtime/state/thread-search";
import { resolveSnoozePresets } from "@supaterm/client-runtime/state/thread-snooze";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
} from "@supaterm/contracts/baseSchemas";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { MenuAction } from "@react-native-menu/menu";
import { mSource } from "gt-react-native";
import { describe, expect, it, vi } from "vite-plus/test";
import type { MessageResolver } from "../../i18n/messages";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import { makeRawThreadShell, makeThreadShellFixture } from "../../test-fixtures";
import { changeThreadSwipe, DEFAULT_THREAD_SWIPES } from "../../lib/threadSwipePreferences";
import { threadJumpTarget } from "../keyboard/threadKeyboardShortcuts";
import {
  buildThreadListItems,
  buildThreadListRowItems,
  getThreadListOrderedSection,
  layoutThreadListRowMenuActions,
  resolveThreadListSnoozeMenuSelection,
  resolveThreadListWokeAt,
  resolveThreadListSwipeActions,
  resolveThreadSwipeButtons,
  resolveThreadGroupHeadingAction,
  threadListRowsAreEqual,
  type ThreadGroupHeadingAction,
  type ThreadListRowItem,
} from "./threadList";

import { threadTitleActions } from "./threadTitleActions";

const environmentId = EnvironmentId.make("environment-1");

function makeThread(
  input: Partial<EnvironmentThreadShell> & Pick<EnvironmentThreadShell, "id" | "title">,
): EnvironmentThreadShell {
  return makeThreadShellFixture({
    environmentId,
    ...input,
  });
}

const NOW = "2026-06-02T00:00:00.000Z";

function buildShelfLayout(input: Parameters<typeof buildThreadListItems>[0]) {
  const layout = buildThreadListItems(input);
  if (layout.kind !== "shelves") throw new Error(`Expected a shelf layout, got ${layout.kind}`);
  return layout;
}

const linkedPullRequest = {
  projectId: ProjectId.make("project-1"),
  repository: "supabitapp/supaterm",
  number: 42,
  url: "https://github.com/supabitapp/supaterm/pull/42",
};

it("offers the matching pin action in the title menu only for eligible threads", () => {
  const thread = makeThread({ id: ThreadId.make("pin"), title: "Pin" });
  expect(threadTitleActions(thread, NOW)?.pin).toBe("pinThread");
  expect(threadTitleActions({ ...thread, pinnedAt: NOW }, NOW)?.pin).toBe("unpinThread");
  expect(threadTitleActions({ ...thread, archivedAt: NOW }, NOW)).toBeNull();
});

describe("resolveThreadListSnoozeMenuSelection", () => {
  it("resolves a duration from the environment's own snooze options", () => {
    const presets = [{ kind: "after", minutes: 45 }] as const;
    const shownAt = new Date(2026, 4, 8, 10);
    const selectedAt = new Date(2026, 4, 8, 10, 5);
    const selection = resolveThreadListSnoozeMenuSelection({
      event: "snooze:after:45",
      displayedPresets: resolveSnoozePresets(shownAt, { presets }),
      now: selectedAt,
      presets,
    });

    expect(selection).toEqual({
      _tag: "selected",
      preset: expect.objectContaining({
        snoozedUntil: new Date(selectedAt.getTime() + 45 * 60 * 1_000).toISOString(),
      }),
    });
  });
});
describe("layoutThreadListRowMenuActions", () => {
  const actions = (...ids: string[]): MenuAction[] => ids.map((id) => ({ id, title: id }));
  const leafIds = (items: readonly MenuAction[]): string[] =>
    items.flatMap((item) => (item.subactions ? leafIds(item.subactions) : [item.id!]));

  it("keeps primary actions and Delete at root while grouping secondary actions inside More", () => {
    const primary = {
      direct: actions("mark-done", "snooze", "unpin", "select", "rename"),
      destructive: actions("delete"),
    };
    const full = {
      ...primary,
      secondary: actions("mark-unread", "regenerate-title"),
      organize: actions("move-workspace", "new-thread-on-branch", "arrange"),
      trailing: actions(
        "continue-elsewhere",
        "share-guest",
        "copy-thread",
        "copy-thread-id",
        "auto-mark-done",
        "archive",
      ),
    };
    const menu = layoutThreadListRowMenuActions(full);
    expect(menu.map((action) => action.id)).toEqual([
      "mark-done",
      "snooze",
      "unpin",
      "select",
      "rename",
      "more",
      "delete",
    ]);
    const more = menu.find((action) => action.id === "more")?.subactions;
    expect(more?.find((action) => action.id === "organize-menu")?.subactions).toEqual(
      full.organize,
    );
    expect(leafIds(menu)).toEqual(
      [
        ...full.direct,
        ...full.secondary,
        ...full.organize,
        ...full.trailing,
        ...full.destructive,
      ].map((action) => action.id),
    );
    const single = layoutThreadListRowMenuActions({
      ...primary,
      organize: actions("arrange"),
      trailing: actions("copy-thread"),
    });
    expect(single.find((action) => action.id === "more")?.subactions).toEqual(
      actions("arrange", "copy-thread"),
    );
    expect(layoutThreadListRowMenuActions({ ...primary, organize: actions("arrange") })).toEqual([
      ...primary.direct,
      ...actions("arrange"),
      ...primary.destructive,
    ]);
    expect(layoutThreadListRowMenuActions(primary)).toEqual([
      ...primary.direct,
      ...primary.destructive,
    ]);
  });
});

describe("hasUnseenCompletion", () => {
  it.each([
    { visit: "before", lastVisitedAt: "2026-06-01T23:59:00.000Z", unseen: true },
    { visit: "after", lastVisitedAt: "2026-06-02T00:01:00.000Z", unseen: false },
  ])("is $unseen when the last visit was $visit the run completed", ({ lastVisitedAt, unseen }) => {
    const thread = presentThreadShell(
      environmentId,
      makeRawThreadShell({
        latestRunId: RunId.make("run-completed"),
        status: "completed",
        latestRunCompletedAt: DateTime.makeUnsafe(NOW),
        lastVisitedAt: DateTime.makeUnsafe(lastVisitedAt),
      }),
    );

    expect(hasUnseenCompletion(thread)).toBe(unseen);
  });

  it.each(["interrupted", "cancelled"] as const)(
    "does not present a %s run as an unseen completion",
    (status) => {
      const thread = presentThreadShell(
        environmentId,
        makeRawThreadShell({
          latestRunId: RunId.make("run-stopped"),
          status,
          latestRunCompletedAt: DateTime.makeUnsafe(NOW),
          lastVisitedAt: DateTime.makeUnsafe("2026-06-01T23:59:00.000Z"),
        }),
      );

      expect(hasUnseenCompletion(thread)).toBe(false);
    },
  );
});

describe("resolveThreadListSwipeActions", () => {
  it("offers reopen and snooze for done history", () => {
    expect(
      resolveThreadListSwipeActions({
        variant: "slim",
        markDoneSupported: true,
        snoozeSupported: true,
        snoozable: true,
      }),
    ).toEqual({ primary: "reopen", secondary: "snooze" });
  });

  it("offers wake and settle, but no snooze, on a snoozed row", () => {
    expect(
      resolveThreadListSwipeActions({
        variant: "slim",
        markDoneSupported: true,
        snoozeSupported: true,
        snoozable: true,
        snoozed: true,
      }),
    ).toEqual({ primary: "unsnooze", secondary: "mark-done" });
    expect(
      resolveThreadListSwipeActions({
        variant: "slim",
        markDoneSupported: false,
        snoozeSupported: true,
        snoozable: true,
        snoozed: true,
      }),
    ).toEqual({ primary: "unsnooze", secondary: null });
  });

  it("swaps Snooze into full swipe without promoting the second button when snooze is gated", () => {
    const thread = makeThread({ id: ThreadId.make("swipes"), title: "Swipes" });
    const swipes = changeThreadSwipe(DEFAULT_THREAD_SWIPES, "full", "snooze");
    expect(swipes).toEqual({ full: "snooze", secondary: "mark-done" });
    const defaults = { primary: "mark-done", secondary: "snooze" } as const;
    expect(resolveThreadSwipeButtons(defaults, swipes, thread, true, true)).toEqual({
      primary: "snooze",
      secondary: "mark-done",
    });
    const copy = changeThreadSwipe(swipes, "secondary", "copy-thread");
    const gated = { primary: "mark-done", secondary: null } as const;
    expect(resolveThreadSwipeButtons(gated, copy, thread, true, true)).toEqual({
      primary: null,
      secondary: "copy-thread",
    });
    expect(resolveThreadSwipeButtons(gated, copy, thread, false, true)).toEqual({
      primary: null,
      secondary: null,
    });
    const wake = { primary: "unsnooze", secondary: "mark-done" } as const;
    expect(resolveThreadSwipeButtons(wake, swipes, thread, true, true)).toEqual(wake);
  });
});

describe("search lists ranked matches", () => {
  const matchKey = (id: string) =>
    threadSearchMatchKey({ environmentId, threadId: ThreadId.make(id) });

  it("lists matches by rank across shelves, then threads listed for their messages", () => {
    const layout = buildThreadListItems({
      threads: [
        makeThread({ id: ThreadId.make("notes"), title: "Deploy notes" }),
        makeThread({ id: ThreadId.make("mentioned"), title: "Weekly notes" }),
        makeThread({ id: ThreadId.make("exact"), title: "Deploy", doneOverride: "done" }),
      ],
      environmentId: null,
      searchQuery: "deploy",
      messageMatches: new Map([
        [matchKey("mentioned"), {}],
        [matchKey("notes"), {}],
      ]),
      doneShelfExpanded: false,
      now: NOW,
    });
    expect(layout.kind).toBe("search");
    // The exact title leads even from a collapsed Done shelf, and keeps its look.
    expect(layout.items.map((item) => [item.thread.id, item.variant])).toEqual([
      ["exact", "slim"],
      ["notes", "card"],
      ["mentioned", "card"],
    ]);
    expect([...layout.contentOnlyThreadKeys]).toEqual([matchKey("mentioned")]);
  });

  it("orders snippets by message time alongside title matches in newest first", () => {
    const { items } = buildThreadListItems({
      threads: [
        makeThread({ id: ThreadId.make("title"), title: "Deploy", latestUserMessageAt: NOW }),
        makeThread({ id: ThreadId.make("old"), title: "Notes", latestUserMessageAt: NOW }),
        makeThread({ id: ThreadId.make("recent"), title: "Review" }),
      ],
      environmentId: null,
      searchQuery: "deploy",
      newestFirst: true,
      messageMatches: new Map([
        [matchKey("old"), { messageCreatedAt: "2026-06-01T10:00:00.000Z" }],
        [matchKey("recent"), { messageCreatedAt: "2026-06-02T01:00:00.000Z" }],
      ]),
      now: "2026-06-02T02:00:00.000Z",
    });
    expect(items.map((item) => item.thread.id)).toEqual(["recent", "title", "old"]);
  });

  it("lists the leading message match above threads matched only by project name", () => {
    const { items } = buildThreadListItems({
      threads: [
        makeThread({
          id: ThreadId.make("same-project"),
          title: "Fix login",
          projectId: ProjectId.make("project-1"),
        }),
        makeThread({
          id: ThreadId.make("mentioned"),
          title: "Weekly notes",
          projectId: ProjectId.make("project-2"),
        }),
      ],
      environmentId: null,
      searchQuery: "atlas",
      projectTitleByKey: new Map([[`${environmentId}:project-1`, "Atlas"]]),
      messageMatches: new Map([[matchKey("mentioned"), { leads: true }]]),
      now: NOW,
    });
    expect(items.map((item) => item.thread.id)).toEqual(["mentioned", "same-project"]);
  });

  it("shows matches from pinned and collapsed shelves as one list", () => {
    const layout = buildThreadListItems({
      threads: [
        makeThread({ id: ThreadId.make("active"), title: "Deploy notes" }),
        makeThread({ id: ThreadId.make("pinned"), title: "Deploy", pinnedAt: NOW }),
      ],
      environmentId: null,
      searchQuery: "deploy",
      activeShelfExpanded: false,
      now: NOW,
    });
    const list = buildThreadListRowItems({
      ...layout,
      pendingTasks: [makeDraftTask("draft"), makePendingTask("queued")],
      activeShelfExpanded: false,
    });
    expect(
      list.map((entry) =>
        entry.type === "list-thread"
          ? entry.item.thread.id
          : entry.type === "list-pending"
            ? entry.pendingTask.title
            : entry.type,
      ),
    ).toEqual(["draft", "queued", "pinned", "active"]);
  });
});

describe("getThreadListOrderedSection", () => {
  it("uses each saved order and excludes done, snoozed, and archived rows", () => {
    const threads = [
      makeThread({ id: ThreadId.make("active-later"), title: "Later", activeOrderKey: "t" }),
      makeThread({ id: ThreadId.make("active-first"), title: "First", activeOrderKey: "f" }),
      makeThread({ id: ThreadId.make("active-new"), title: "New" }),
      makeThread({
        id: ThreadId.make("pinned-later"),
        title: "Pinned later",
        pinnedAt: NOW,
        pinOrderKey: "t",
        activeOrderKey: "f",
      }),
      makeThread({
        id: ThreadId.make("pinned-first"),
        title: "Pinned first",
        pinnedAt: NOW,
        pinOrderKey: "f",
        activeOrderKey: "t",
        group: { id: "g", name: "Group" },
      }),
      // Listed under Pinned with its group, so neither section can move it.
      makeThread({
        id: ThreadId.make("pinned-group-member"),
        title: "Pinned group member",
        group: { id: "g", name: "Group" },
      }),
      makeThread({ id: ThreadId.make("done"), title: "Done", doneOverride: "done" }),
      makeThread({ id: ThreadId.make("archived"), title: "Archived", archivedAt: NOW }),
      makeThread({
        id: ThreadId.make("snoozed"),
        title: "Snoozed",
        snoozedUntil: "2026-06-03T10:00:00.000Z",
        snoozedAt: NOW,
      }),
      makeThread({
        id: ThreadId.make("pinned-snoozed"),
        title: "Pinned snoozed",
        pinnedAt: NOW,
        snoozedUntil: "2026-06-03T10:00:00.000Z",
        snoozedAt: NOW,
      }),
    ];
    expect(
      getThreadListOrderedSection({ threads, section: "active", now: NOW }).map(
        (thread) => thread.id,
      ),
    ).toEqual(["active-new", "active-first", "active-later"]);
    expect(
      getThreadListOrderedSection({ threads, section: "pinned", now: NOW }).map(
        (thread) => thread.id,
      ),
    ).toEqual(["pinned-first", "pinned-later"]);
  });
});

describe("buildThreadListItems", () => {
  it("collapses Needs you while keeping its count, queued tasks, and selected thread reachable", () => {
    const threads = ["active-one", "active-two"].map((id) =>
      makeThread({ id: ThreadId.make(id), title: id }),
    );
    const input = { threads, environmentId: null, searchQuery: "", now: NOW };
    const collapsed = buildThreadListItems({ ...input, activeShelfExpanded: false });
    const list = buildThreadListRowItems({
      ...collapsed,
      pendingTasks: [makePendingTask("queued"), makeDraftTask("draft")],
      activeShelfExpanded: false,
    });
    expect(collapsed.items).toEqual([]);
    expect(list).toEqual([
      {
        type: "list-active-header",
        key: "list-active-header",
        count: 4,
        expanded: false,
        disabled: false,
      },
      expect.objectContaining({ type: "list-pending", key: "list-pending-task:queued" }),
    ]);
    expect(threadJumpTarget(list, "thread.jump.1")).toMatchObject({
      type: "list-pending",
      pendingTask: { key: "pending-task:queued" },
    });
    expect(threadJumpTarget(list, "thread.jump.2")).toBeNull();
    const selected = buildShelfLayout({
      ...input,
      activeShelfExpanded: false,
      selectedThreadKey: `${environmentId}:active-two`,
    });
    const selectedList = buildThreadListRowItems({
      ...selected,
      pendingTasks: [],
      activeShelfExpanded: false,
    });
    expect(selected.activeCount).toBe(2);
    expect(threadJumpTarget(selectedList, "thread.jump.1")).toMatchObject({
      item: { thread: { id: "active-two" } },
    });
    expect(threadJumpTarget(selectedList, "thread.jump.2")).toBeNull();
    expect(buildThreadListItems({ ...input, activeShelfExpanded: true }).items).toHaveLength(2);
  });

  it("places a persisted done thread in the done shelf", () => {
    const thread = makeThread({
      id: ThreadId.make("linked-merged"),
      title: "Linked merged pull request",
      linkedPullRequest,
      doneOverride: "done",
      doneAt: NOW,
    });
    const layout = buildShelfLayout({
      threads: [thread],
      environmentId: null,
      searchQuery: "",
      now: NOW,
    });

    expect(layout.doneCount).toBe(1);
    expect(layout.items[0]?.variant).toBe("slim");
  });

  it("hides snoozed threads and counts them — visibility parity with web", () => {
    const layout = buildShelfLayout({
      threads: [
        makeThread({ id: ThreadId.make("active"), title: "Active" }),
        makeThread({
          id: ThreadId.make("snoozed"),
          title: "Snoozed",
          snoozedUntil: "2026-06-03T09:00:00.000Z",
          snoozedAt: "2026-06-01T12:00:00.000Z",
        }),
        makeThread({
          id: ThreadId.make("woken"),
          title: "Woken",
          snoozedUntil: "2026-06-01T18:00:00.000Z",
          snoozedAt: "2026-06-01T12:00:00.000Z",
        }),
      ],
      environmentId: null,
      searchQuery: "",
      now: NOW,
      doneShelfExpanded: false,
    });

    expect(layout.items.map((item) => item.thread.id)).toEqual(["active", "woken"]);
    expect([layout.snoozedCount, layout.doneCount]).toEqual([1, 0]);
  });

  it("places done pinned threads in the done shelf", () => {
    const layout = buildShelfLayout({
      threads: [
        makeThread({ id: ThreadId.make("active"), title: "Active" }),
        makeThread({
          id: ThreadId.make("pinned-done"),
          title: "Pinned while done",
          pinnedAt: "2026-06-01T12:00:00.000Z",
          doneOverride: "done",
          doneAt: "2026-06-01T12:00:00.000Z",
        }),
      ],
      environmentId: null,
      searchQuery: "",
      now: NOW,
    });

    expect(layout.items.map((item) => item.thread.id)).toEqual(["active", "pinned-done"]);
    expect(layout.items.map((item) => item.pinned)).toEqual([false, false]);
    expect(layout.doneCount).toBe(1);
  });

  it("collapses pins without losing the selected thread or their saved order", () => {
    const threads = [
      makeThread({
        id: ThreadId.make("later"),
        title: "Later pin",
        pinnedAt: NOW,
        pinOrderKey: "b",
      }),
      makeThread({ id: ThreadId.make("active"), title: "Active" }),
      makeThread({
        id: ThreadId.make("first"),
        title: "First pin",
        pinnedAt: NOW,
        pinOrderKey: "a",
      }),
    ];
    const input = { threads, environmentId: null, searchQuery: "", now: NOW };
    const expanded = buildShelfLayout(input);
    expect(expanded.pinnedCount).toBe(2);
    expect(expanded.items.map((item) => item.thread.id)).toEqual(["first", "later", "active"]);
    const collapsed = buildThreadListItems({ ...input, pinnedShelfExpanded: false });
    expect(collapsed.items.map((item) => item.thread.id)).toEqual(["active"]);
    const collapsedList = buildThreadListRowItems({
      ...collapsed,
      pendingTasks: [],
      pinnedShelfExpanded: false,
    });
    expect(collapsedList.map((item) => item.type)).toEqual([
      "list-pinned-shelf",
      "list-active-header",
      "list-thread",
    ]);
    expect(collapsedList[0]).toMatchObject({ count: 2, expanded: false });
    const selected = buildThreadListItems({
      ...input,
      pinnedShelfExpanded: false,
      selectedThreadKey: `${environmentId}:later`,
    });
    expect(selected.items.map((item) => item.thread.id)).toEqual(["later", "active"]);
    expect(
      getThreadListOrderedSection({ threads, section: "pinned", now: NOW }).map(
        (thread) => thread.id,
      ),
    ).toEqual(["first", "later"]);
    expect(buildThreadListItems({ ...input, pinnedShelfExpanded: true }).items).toEqual(
      expanded.items,
    );
    const filtered = buildThreadListItems({
      ...input,
      searchQuery: "First",
      pinnedShelfExpanded: false,
    });
    const filteredList = buildThreadListRowItems({
      ...filtered,
      pendingTasks: [],
      pinnedShelfExpanded: false,
    });
    // Search lists its matches without shelves, so a collapsed pin still shows.
    expect(
      filteredList.map((entry) =>
        entry.type === "list-thread" ? entry.item.thread.id : entry.type,
      ),
    ).toEqual(["first"]);
    const header = collapsedList[0]!;
    expect(threadListRowsAreEqual(header, { ...header })).toBe(true);
    if (header.type !== "list-pinned-shelf") throw new Error("Expected Pinned header");
    expect(threadListRowsAreEqual(header, { ...header, expanded: true })).toBe(false);
    expect(threadListRowsAreEqual(header, { ...header, disabled: true })).toBe(false);
  });

  it("keeps active pinned threads in the pinned block", () => {
    const pinned = makeThread({
      id: ThreadId.make("pinned"),
      title: "Pinned thread",
      pinnedAt: "2026-06-01T12:00:00.000Z",
    });
    const layout = buildShelfLayout({
      threads: [pinned],
      environmentId: null,
      searchQuery: "",
      now: NOW,
    });

    expect(layout.items[0]).toMatchObject({
      thread: { id: "pinned" },
      variant: "card",
      pinned: true,
    });
    expect(layout.doneCount).toBe(0);
  });

  it("classifies snooze with the second-precise clock and reports the next wake", () => {
    const layout = buildShelfLayout({
      threads: [
        makeThread({
          id: ThreadId.make("just-woke"),
          title: "Just woke",
          snoozedUntil: "2026-06-02T00:00:30.000Z",
          snoozedAt: "2026-06-01T12:00:00.000Z",
        }),
        makeThread({
          id: ThreadId.make("still-snoozed"),
          title: "Still snoozed",
          snoozedUntil: "2026-06-02T09:00:00.000Z",
          snoozedAt: "2026-06-01T12:00:00.000Z",
        }),
      ],
      environmentId: null,
      searchQuery: "",
      now: "2026-06-02T00:01:07.500Z",
      snoozedShelfExpanded: true,
    });

    expect(layout.items.map((item) => [item.thread.id, item.snoozed])).toEqual([
      ["just-woke", false],
      ["still-snoozed", true],
    ]);
    expect(layout.nextSnoozeWakeAt).toBe("2026-06-02T09:00:00.000Z");
  });

  it("lists snoozed threads above Done, next to wake first", () => {
    const layout = buildShelfLayout({
      threads: [
        makeThread({ id: ThreadId.make("active"), title: "Active" }),
        makeThread({
          id: ThreadId.make("done"),
          title: "Done",
          doneOverride: "done",
          doneAt: NOW,
        }),
        makeThread({
          id: ThreadId.make("grouped"),
          title: "Grouped",
          group: { id: "g", name: "Group" },
          modelSelection: makeRawThreadShell({}).modelSelection,
          snoozedUntil: "2026-06-04T09:00:00.000Z",
          snoozedAt: "2026-06-01T12:00:00.000Z",
        }),
        makeThread({
          id: ThreadId.make("later"),
          title: "Wakes later",
          snoozedUntil: "2026-06-03T09:00:00.000Z",
          snoozedAt: "2026-06-01T12:00:00.000Z",
        }),
        makeThread({
          id: ThreadId.make("sooner"),
          title: "Wakes sooner",
          snoozedUntil: "2026-06-02T09:00:00.000Z",
          snoozedAt: "2026-06-01T12:00:00.000Z",
        }),
      ],
      environmentId: null,
      searchQuery: "",
      now: NOW,
      snoozedShelfExpanded: true,
      toggledGroupKeys: new Set(["snoozed:g"]),
    });

    expect(layout.groupHeadings[0]?.heading).toMatchObject({
      section: "snoozed",
      collapsed: false,
      sharedWakeAt: "2026-06-04T09:00:00.000Z",
    });
    expect(layout.items.map((item) => item.thread.id)).toEqual([
      "active",
      "grouped",
      "sooner",
      "later",
      "done",
    ]);
    expect(layout.nextSnoozeWakeAt).toBe("2026-06-02T09:00:00.000Z");
    expect(layout.items.map((item) => item.snoozed)).toEqual([false, true, true, true, false]);
    expect([layout.snoozedShelfHeaderIndex, layout.doneShelfHeaderIndex]).toEqual([1, 4]);
    expect([layout.snoozedCount, layout.doneCount]).toEqual([3, 1]);
  });

  it("partitions done threads into a slim shelf", () => {
    const layout = buildShelfLayout({
      threads: [
        makeThread({ id: ThreadId.make("active"), title: "Active" }),
        makeThread({
          id: ThreadId.make("done"),
          title: "Done",
          doneOverride: "done",
          doneAt: NOW,
        }),
        makeThread({
          id: ThreadId.make("done-2"),
          title: "Done 2",
          doneOverride: "done",
          doneAt: NOW,
        }),
      ],
      environmentId: null,
      searchQuery: "",
      now: NOW,
    });

    expect(layout.items.map((item) => [item.thread.id, item.variant])).toEqual([
      ["active", "card"],
      ["done", "slim"],
      ["done-2", "slim"],
    ]);
    expect(layout.items.map((item) => item.isLast)).toEqual([false, false, true]);
    expect(layout.doneCount).toBe(2);
    expect(layout.doneShelfHeaderIndex).toBe(1);
  });

  it("collapses done threads to a counted shelf header", () => {
    const layout = buildShelfLayout({
      threads: [
        makeThread({ id: ThreadId.make("active"), title: "Active" }),
        makeThread({
          id: ThreadId.make("done"),
          title: "Done",
          doneOverride: "done",
          doneAt: NOW,
        }),
      ],
      environmentId: null,
      searchQuery: "",
      now: NOW,
      doneShelfExpanded: false,
    });

    expect(layout.items.map((item) => item.thread.id)).toEqual(["active"]);
    expect(layout.doneCount).toBe(1);
    expect(layout.doneShelfHeaderIndex).toBe(1);
  });

  it("keeps the selected done thread visible when its shelf is collapsed", () => {
    const layout = buildShelfLayout({
      threads: [
        makeThread({
          id: ThreadId.make("selected"),
          title: "Selected",
          doneOverride: "done",
          doneAt: NOW,
        }),
        makeThread({
          id: ThreadId.make("other"),
          title: "Other",
          doneOverride: "done",
          doneAt: NOW,
        }),
      ],
      environmentId: null,
      searchQuery: "",
      now: NOW,
      doneShelfExpanded: false,
      selectedThreadKey: `${environmentId}:selected`,
    });

    expect(layout.items.map((item) => item.thread.id)).toEqual(["selected"]);
    expect(layout.doneCount).toBe(2);
    expect(layout.doneShelfHeaderIndex).toBe(0);
  });

  it("keeps cards in creation order while done sorts by recency", () => {
    const { items } = buildThreadListItems({
      threads: [
        makeThread({
          id: ThreadId.make("older-created"),
          title: "Older",
          createdAt: "2026-06-01T08:00:00.000Z",
          updatedAt: NOW,
        }),
        makeThread({
          id: ThreadId.make("newer-created"),
          title: "Newer",
          createdAt: "2026-06-01T12:00:00.000Z",
        }),
      ],
      environmentId: null,
      searchQuery: "",
      now: NOW,
    });

    expect(items.map((item) => item.thread.id)).toEqual(["newer-created", "older-created"]);
  });

  it("sorts done threads by their persisted settlement timestamp", () => {
    const { items } = buildThreadListItems({
      threads: [
        makeThread({
          id: ThreadId.make("done-newer"),
          title: "Done newer",
          doneOverride: "done",
          doneAt: "2026-06-01T12:00:00.000Z",
          latestUserMessageAt: "2026-06-01T08:00:00.000Z",
        }),
        makeThread({
          id: ThreadId.make("done-older"),
          title: "Done older",
          doneOverride: "done",
          doneAt: "2026-06-01T10:00:00.000Z",
          latestUserMessageAt: "2026-06-01T09:00:00.000Z",
        }),
      ],
      environmentId: null,
      searchQuery: "",
      now: NOW,
    });

    expect(items.map((item) => item.thread.id)).toEqual(["done-newer", "done-older"]);
  });

  it("keeps done threads in the tail and filters by search query", () => {
    const { items } = buildThreadListItems({
      threads: [
        makeThread({ id: ThreadId.make("match"), title: "Fix login bug" }),
        makeThread({ id: ThreadId.make("miss"), title: "Greeting" }),
        makeThread({
          id: ThreadId.make("done"),
          title: "Fix login again",
          doneOverride: "done",
          doneAt: NOW,
        }),
      ],
      environmentId: null,
      searchQuery: "login",
      now: NOW,
    });

    expect(items.map((item) => [item.thread.id, item.variant])).toEqual([
      ["match", "card"],
      ["done", "slim"],
    ]);
  });

  it("includes a thread matched by message content", () => {
    const thread = makeThread({
      id: ThreadId.make("content-match"),
      title: "Unrelated title",
    });
    const { items } = buildThreadListItems({
      threads: [thread],
      environmentId: null,
      searchQuery: "relay reconnect",
      messageMatches: new Map([[threadSearchMatchKey({ environmentId, threadId: thread.id }), {}]]),
      now: NOW,
    });

    expect(items.map((item) => item.thread.id)).toEqual(["content-match"]);
  });

  it("scopes the flat list to one project", () => {
    const projectId = ProjectId.make("project-1");
    const otherProjectId = ProjectId.make("project-2");
    const { items } = buildThreadListItems({
      threads: [
        makeThread({ id: ThreadId.make("included"), projectId, title: "Included" }),
        makeThread({
          id: ThreadId.make("excluded"),
          projectId: otherProjectId,
          title: "Excluded",
        }),
      ],
      environmentId: null,
      projectRefs: [{ environmentId, projectId }],
      searchQuery: "",
      now: NOW,
    });

    expect(items.map((item) => item.thread.id)).toEqual(["included"]);
  });

  it("scopes the flat list to every environment member of a logical project", () => {
    const remoteEnvironmentId = EnvironmentId.make("environment-remote");
    const projectId = ProjectId.make("project-1");
    const { items } = buildThreadListItems({
      threads: [
        makeThread({ id: ThreadId.make("local"), projectId, title: "Local" }),
        makeThread({
          environmentId: remoteEnvironmentId,
          id: ThreadId.make("remote"),
          projectId,
          title: "Remote",
        }),
      ],
      environmentId: null,
      projectRefs: [
        { environmentId, projectId },
        { environmentId: remoteEnvironmentId, projectId },
      ],
      searchQuery: "",
      now: NOW,
    });

    expect(items.map((item) => item.thread.id)).toEqual(["local", "remote"]);
  });
});

describe("buildThreadListItems done paging", () => {
  it("caps the done tail at doneLimit and reports the hidden count", () => {
    const threads = [
      makeThread({ id: ThreadId.make("active"), title: "Active" }),
      ...Array.from({ length: 4 }, (_, index) =>
        makeThread({
          id: ThreadId.make(`done-${index}`),
          title: `Done ${index}`,
          doneOverride: "done",
          doneAt: `2026-06-01T0${index}:10:00.000Z`,
          latestUserMessageAt: `2026-06-01T0${index}:00:00.000Z`,
          latestRun: {
            runId: RunId.make(`run-${index}`),
            status: "completed",
            requestedAt: `2026-06-01T0${index}:00:00.000Z`,
            startedAt: `2026-06-01T0${index}:00:00.000Z`,
            completedAt: `2026-06-01T0${index}:10:00.000Z`,
            assistantMessageId: null,
          },
        }),
      ),
    ];

    const layout = buildShelfLayout({
      threads,
      environmentId: null,
      searchQuery: "",
      doneLimit: 2,
      now: NOW,
    });

    expect(layout.hiddenDoneCount).toBe(2);
    expect(layout.items.filter((item) => item.variant === "slim")).toHaveLength(2);
    expect(layout.items.map((item) => item.thread.id)).toEqual(["active", "done-3", "done-2"]);
  });

  it("keeps the selected done thread visible past doneLimit", () => {
    const threads = Array.from({ length: 4 }, (_, index) =>
      makeThread({
        id: ThreadId.make(`done-${index}`),
        title: `Done ${index}`,
        doneOverride: "done",
        doneAt: `2026-06-01T0${index}:10:00.000Z`,
      }),
    );

    const layout = buildShelfLayout({
      threads,
      environmentId: null,
      searchQuery: "",
      doneLimit: 2,
      now: NOW,
      selectedThreadKey: `${environmentId}:done-0`,
    });

    expect(layout.items.map((item) => item.thread.id)).toEqual(["done-3", "done-2", "done-0"]);
    expect(layout.hiddenDoneCount).toBe(1);
  });

  it("pages a large group by thread and keeps the rows it showed when older members load", () => {
    const group = { id: "g", name: "Group" };
    const modelSelection = makeRawThreadShell({}).modelSelection;
    const done = (id: string, minute: number, grouped = false) =>
      makeThread({
        id: ThreadId.make(id),
        title: id,
        modelSelection,
        doneOverride: "done",
        doneAt: new Date(Date.UTC(2026, 4, 1, 0, minute)).toISOString(),
        ...(grouped ? { group } : {}),
      });
    const shown = [done("g-new", 99, true), done("a", 98), done("b", 97)];
    const older = Array.from({ length: 40 }, (_, index) => done(`g-${index}`, index, true));
    const page = (doneLimit: number, selected?: string) => {
      const layout = buildShelfLayout({
        threads: [...shown, ...older],
        toggledGroupKeys: new Set(["done:g"]),
        environmentId: null,
        searchQuery: "",
        doneLimit,
        now: NOW,
        ...(selected ? { selectedThreadKey: `${environmentId}:${selected}` } : {}),
      });
      return { layout, ids: layout.items.map((item) => item.thread.id) };
    };

    // The group's 40 older members do not join the page or push "a" and "b" off it.
    const first = page(3);
    expect(first.ids).toEqual(["g-new", "a", "b"]);
    expect(first.layout.hiddenDoneCount).toBe(40);
    expect(first.layout.groupHeadings[0]?.heading).toMatchObject({ count: 1, partial: true });
    // Show more adds threads in done order; members gather under the one heading.
    expect(page(5).ids).toEqual(["g-new", "g-39", "g-38", "a", "b"]);
    // The open thread stays listed with its group when it is below the page.
    expect(page(3, "g-0").ids).toEqual(["g-new", "g-0", "a", "b"]);
  });

  it("lists only loaded done rows and counts the threads the shell left out", () => {
    const settled = (index: number) =>
      makeThread({
        id: ThreadId.make(`settled-${index}`),
        title: `Settled ${index}`,
        doneOverride: "done",
        doneAt: `2026-06-0${index}T00:00:00.000Z`,
      });
    const threads = [settled(1), settled(2), settled(3)];
    const layout = buildShelfLayout({
      threads,
      environmentId: null,
      searchQuery: "",
      doneLimit: 10,
      now: NOW,
      // settled-1 came back mid-session, below the loaded range; the route keeps it visible.
      isListedDone: (thread) => thread.id !== "settled-1",
      unloadedDoneCount: 40,
      selectedThreadKey: `${threads[0]!.environmentId}:settled-1`,
    });
    expect(layout.items.map((item) => item.thread.id)).toEqual([
      "settled-3",
      "settled-2",
      "settled-1",
    ]);
    expect(layout.doneCount).toBe(43);
    expect(layout.hiddenDoneCount).toBe(40);

    // A scope whose done threads are all older still shows its Done header.
    const unloadedOnly = buildShelfLayout({
      threads: [],
      environmentId: null,
      searchQuery: "",
      doneLimit: 10,
      now: NOW,
      unloadedDoneCount: 5,
    });
    expect(unloadedOnly.doneCount).toBe(5);
    expect(unloadedOnly.doneShelfHeaderIndex).toBe(0);
  });
});

describe("buildThreadListItems done sort reuse", () => {
  function makeDone(
    id: string,
    doneAt: string,
    overrides: Partial<EnvironmentThreadShell> = {},
  ): EnvironmentThreadShell {
    return makeThread({
      id: ThreadId.make(id),
      title: id,
      doneOverride: "done",
      doneAt,
      ...overrides,
    });
  }

  function doneOrder(
    threads: ReadonlyArray<EnvironmentThreadShell>,
    scope: EnvironmentId | null = null,
  ) {
    return buildThreadListItems({
      threads,
      environmentId: scope,
      searchQuery: "",
      now: NOW,
    })
      .items.filter((item) => item.variant === "slim")
      .map((item) => `${item.thread.environmentId}:${item.thread.id}`);
  }

  const older = makeDone("older", "2026-06-01T01:00:00.000Z");
  const newer = makeDone("newer", "2026-06-01T03:00:00.000Z");
  const middle = makeDone("middle", "2026-06-01T02:00:00.000Z");

  it("re-sorts when a done row is replaced, added, or removed", () => {
    expect(doneOrder([older, newer])).toEqual([`${environmentId}:newer`, `${environmentId}:older`]);
    const markedDoneAgainOlder = makeDone("older", "2026-06-01T04:00:00.000Z");
    expect(doneOrder([markedDoneAgainOlder, newer])).toEqual([
      `${environmentId}:older`,
      `${environmentId}:newer`,
    ]);
    expect(doneOrder([markedDoneAgainOlder, newer, middle])).toEqual([
      `${environmentId}:older`,
      `${environmentId}:newer`,
      `${environmentId}:middle`,
    ]);
    expect(doneOrder([newer, middle])).toEqual([
      `${environmentId}:newer`,
      `${environmentId}:middle`,
    ]);
  });
});

function makePendingTask(id: string): PendingNewTask {
  const creation = {
    projectId: ProjectId.make("project-1"),
    workspaceMode: "worktree" as const,
    branch: null,
    worktreePath: null,
  };
  return {
    kind: "pending",
    key: `pending-task:${id}`,
    environmentId,
    projectId: creation.projectId,
    projectTitle: undefined,
    projectCwd: undefined,
    branch: null,
    title: id,
    createdAt: NOW,
    message: {
      environmentId,
      threadId: ThreadId.make(`thread-${id}`),
      messageId: MessageId.make(id),
      commandId: CommandId.make(`command-${id}`),
      text: id,
      attachments: [],
      createdAt: NOW,
      creation,
    },
    creation,
  };
}

function makeDraftTask(id: string): PendingNewTask {
  return {
    kind: "draft",
    key: `draft-task:new-task:${id}`,
    environmentId,
    projectId: ProjectId.make("project-1"),
    projectTitle: undefined,
    projectCwd: undefined,
    title: id,
    createdAt: NOW,
    draftKey: `new-task:${id}`,
    draft: {
      text: id,
      attachments: [],
      project: { environmentId, projectId: ProjectId.make("project-1"), createdAt: NOW },
    },
  };
}

describe("buildThreadListRowItems", () => {
  it("orders all sections and keeps paging inside Done", () => {
    const threads = [
      makeThread({ id: ThreadId.make("active"), title: "active" }),
      makeThread({ id: ThreadId.make("pinned"), title: "pinned", pinnedAt: NOW }),
      makeThread({
        id: ThreadId.make("working"),
        title: "working",
        runtime: {
          status: "running",
          activeRunId: null,
          providerInstanceId: ProviderInstanceId.make("codex"),
          providerName: "Codex",
          lastError: null,
          lastErrorClass: null,
          updatedAt: NOW,
        },
      }),
      makeThread({
        id: ThreadId.make("snoozed"),
        title: "snoozed",
        snoozedAt: NOW,
        snoozedUntil: "2026-06-03T09:00:00.000Z",
      }),
      ...["done-one", "done-two"].map((id) =>
        makeThread({
          id: ThreadId.make(id),
          title: id,
          doneOverride: "done",
          doneAt: NOW,
        }),
      ),
    ];
    const layout = buildThreadListItems({
      threads,
      environmentId: null,
      searchQuery: "",
      now: NOW,
      workingShelfExpanded: true,
      doneLimit: 1,
    });
    const input = {
      ...layout,
      pendingTasks: [],
      workingShelfExpanded: true,
    };
    const items = buildThreadListRowItems(input);
    expect(items.map((item) => item.type)).toEqual([
      "list-pinned-shelf",
      "list-thread",
      "list-active-header",
      "list-thread",
      "list-working-shelf",
      "list-thread",
      "list-snoozed-shelf",
      "list-done-shelf",
      "list-thread",
      "list-show-more",
    ]);
    expect(items.at(-1)).toEqual({ type: "list-show-more", key: "list-show-more", hiddenCount: 1 });
    expect(
      buildThreadListRowItems({ ...input, doneShelfExpanded: false }).some(
        (item) => item.type === "list-show-more",
      ),
    ).toBe(false);
  });

  const layout = buildThreadListItems({
    threads: [
      makeThread({ id: ThreadId.make("active"), title: "active" }),
      makeThread({
        id: ThreadId.make("done"),
        title: "done",
        doneOverride: "done",
        doneAt: NOW,
      }),
    ],
    environmentId: null,
    searchQuery: "",
    now: NOW,
  });

  it("leads Needs you with unsent drafts, then queued tasks", () => {
    const items = buildThreadListRowItems({
      ...layout,
      pendingTasks: [
        {
          kind: "draft",
          key: "draft-task:new-task:unsent",
          environmentId,
          projectId: ProjectId.make("project-1"),
          projectTitle: undefined,
          projectCwd: undefined,
          title: "unsent",
          createdAt: NOW,
          draftKey: "new-task:unsent",
          draft: {
            text: "unsent",
            attachments: [],
            project: { environmentId, projectId: ProjectId.make("project-1"), createdAt: NOW },
          },
        },
        makePendingTask("queued-1"),
        makePendingTask("queued-2"),
      ],
    });

    expect(
      items.map((item) =>
        item.type === "list-pending"
          ? item.pendingTask.title
          : item.type === "list-thread"
            ? item.item.thread.id
            : item.type,
      ),
    ).toEqual([
      "list-active-header",
      "unsent",
      "queued-1",
      "queued-2",
      "active",
      "list-done-shelf",
      "done",
    ]);
    expect(threadJumpTarget(items, "thread.jump.1")).toMatchObject({
      pendingTask: { draftKey: "new-task:unsent" },
    });
  });

  it("places Done below Active when nothing is queued", () => {
    const items = buildThreadListRowItems({
      ...layout,
      pendingTasks: [],
    });

    expect(items.map((item) => item.key)).toEqual([
      "list-active-header",
      `list-thread:${environmentId}:active`,
      "list-done-shelf",
      `list-thread:${environmentId}:done`,
    ]);
  });
});

describe("buildThreadListRowItems empty Active block", () => {
  const working = makeThread({
    id: ThreadId.make("working"),
    title: "working",
    runtime: {
      status: "running",
      activeRunId: null,
      providerInstanceId: ProviderInstanceId.make("codex"),
      providerName: "Codex",
      lastError: null,
      updatedAt: NOW,
    },
  });
  const snoozed = makeThread({
    id: ThreadId.make("snoozed"),
    title: "snoozed",
    snoozedUntil: "2026-06-03T09:00:00.000Z",
    snoozedAt: "2026-06-01T12:00:00.000Z",
  });
  const done = makeThread({
    id: ThreadId.make("done"),
    title: "done",
    doneOverride: "done",
    doneAt: NOW,
  });
  const pinned = makeThread({ id: ThreadId.make("pinned"), title: "pinned", pinnedAt: NOW });
  const listTypes = (
    threads: ReadonlyArray<EnvironmentThreadShell>,
    input: {
      readonly pendingTasks?: ReadonlyArray<PendingNewTask>;
      readonly pinnedShelfExpanded?: boolean;
    } = {},
  ) => {
    const layout = buildThreadListItems({
      threads,
      environmentId: null,
      searchQuery: "",
      now: NOW,
      pinnedShelfExpanded: input.pinnedShelfExpanded,
      doneShelfExpanded: false,
    });
    return buildThreadListRowItems({
      ...layout,
      pendingTasks: input.pendingTasks ?? [],
      pinnedShelfExpanded: input.pinnedShelfExpanded,
      doneShelfExpanded: false,
    }).map((item) => item.type);
  };

  it("renders only the shelves when no threads need attention", () => {
    expect(listTypes([working, snoozed, done])).toEqual([
      "list-working-shelf",
      "list-snoozed-shelf",
      "list-done-shelf",
    ]);
    expect(listTypes([snoozed])).toEqual(["list-snoozed-shelf"]);
  });

  it("keeps active rows, pins, queued tasks, and drafts alongside the shelves", () => {
    const active = makeThread({ id: ThreadId.make("active"), title: "active" });

    expect(listTypes([active, done])).toEqual([
      "list-active-header",
      "list-thread",
      "list-done-shelf",
    ]);
    expect(listTypes([pinned, done])).toEqual([
      "list-pinned-shelf",
      "list-thread",
      "list-done-shelf",
    ]);
    expect(listTypes([pinned, done], { pinnedShelfExpanded: false })).toEqual([
      "list-pinned-shelf",
      "list-done-shelf",
    ]);
    expect(listTypes([done], { pendingTasks: [makePendingTask("queued")] })).toEqual([
      "list-active-header",
      "list-pending",
      "list-done-shelf",
    ]);
    expect(listTypes([done], { pendingTasks: [makeDraftTask("draft")] })).toEqual([
      "list-active-header",
      "list-pending",
      "list-done-shelf",
    ]);
  });

  it("leaves an empty list to the list's own empty state", () => {
    expect(listTypes([])).toEqual([]);
  });

  it("translates each elapsed time once per build and parses unchanged rows once", () => {
    vi.useFakeTimers({ now: Date.parse(NOW) });
    try {
      const items = Array.from({ length: 30 }, (_, index) => ({
        thread: makeThread({
          id: ThreadId.make(`done-${index}`),
          title: `done ${index}`,
          doneOverride: "done",
          doneAt: "2026-06-01T21:00:00.000Z",
          updatedAt: "2026-06-01T21:00:00.000Z",
        }),
        shelf: "done" as const,
        variant: "slim" as const,
        snoozed: false,
        pinned: false,
        wokeAt: null,
        isLast: false,
      }));
      let resolutions = 0;
      const resolve: MessageResolver = (message) => {
        resolutions += 1;
        return mSource(message);
      };
      const build = () =>
        buildThreadListRowItems({
          kind: "search",
          items,
          pendingTasks: [],
          resolve,
        }).flatMap((row) => (row.type === "list-thread" ? [row.timeLabel] : []));

      expect(build()).toEqual(Array(30).fill("3h"));
      const anHourLater = Date.parse(NOW) + 3_600_000;
      const parse = vi.spyOn(Date, "parse");
      vi.setSystemTime(anHourLater);
      expect(build()).toEqual(Array(30).fill("4h"));
      expect(
        resolutions,
        "redundant elapsed time translations: one per distinct label per build",
      ).toBe(2);
      expect(parse, "unchanged rows reparsed their timestamps").not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });
});

describe("pending mobile thread moves", () => {
  function fixture(section: "active" | "pinned" = "active") {
    const rows = ["a", "b", "c"].map((id, index) =>
      makeThread({
        id: ThreadId.make(id),
        title: id === "a" ? "hidden" : "match",
        createdAt: `2026-06-01T0${3 - index}:00:00.000Z`,
        pinnedAt: section === "pinned" ? `2026-06-01T0${3 - index}:00:00.000Z` : null,
      }),
    );
    const ordered = getThreadListOrderedSection({ threads: rows, section, now: NOW });
    const orderedIds = ordered.map((row) => `${row.environmentId}:${row.id}`);
    const movedId = orderedIds[2]!;
    const assignments = planPinnedReorder({
      orderedIds: orderedIds.toSpliced(2, 1).toSpliced(1, 0, movedId),
      keysById: new Map(orderedIds.map((id) => [id, null])),
      movedId,
    })!;
    const pending = createPendingThreadOrder({
      section,
      ordered,
      movedId,
      direction: "up",
      assignments,
    });
    const update = (current: EnvironmentThreadShell[], assignment: (typeof assignments)[number]) =>
      current.map((row) =>
        `${row.environmentId}:${row.id}` === assignment.id
          ? {
              ...row,
              [section === "pinned" ? "pinOrderKey" : "activeOrderKey"]: assignment.orderKey,
            }
          : row,
      );
    return { rows, assignments, pending, update };
  }

  function layout(rows: EnvironmentThreadShell[], pendingOrder: PendingThreadOrder | null) {
    return buildThreadListItems({
      threads: rows,
      pendingOrder,
      environmentId: null,
      searchQuery: "",
      now: NOW,
    }).items.map((item) => item.thread.id);
  }

  // The inbox is time-ordered, so only pinned holds reach the built layout.
  it("holds pinned order through every intermediate key upsert", () => {
    const { rows, assignments, pending, update } = fixture("pinned");
    let current = rows;
    let hold: PendingThreadOrder | null = pending;
    const desired = pending.orderedIds.map((id) => id.split(":")[1]);
    expect(layout(current, hold)).toEqual(desired);
    for (const assignment of assignments) {
      current = update(current, assignment);
      hold = reconcilePendingThreadOrder(
        hold!,
        getThreadListOrderedSection({ threads: current, section: "pinned", now: NOW }),
      );
      expect(hold).not.toBeNull();
      expect(layout(current, hold)).toEqual(desired);
    }
    expect(reconcilePendingThreadOrder({ ...hold!, commandsComplete: true }, current)).toBeNull();
    expect(layout(current, null)).toEqual(desired);
  });

  it("releases for real section membership and foreign key changes", () => {
    const { rows, pending } = fixture();
    expect(reconcilePendingThreadOrder(pending, rows.slice(1))).toBeNull();
    const newRow = makeThread({ id: ThreadId.make("new"), title: "new" });
    expect(reconcilePendingThreadOrder(pending, [...rows, newRow])).toBeNull();
    expect(
      reconcilePendingThreadOrder(
        pending,
        rows.map((row, index) => (index === 0 ? { ...row, activeOrderKey: "zz" } : row)),
      ),
    ).toBeNull();
    const done = rows.map((row, index) =>
      index === 0 ? { ...row, doneOverride: "done" as const } : row,
    );
    expect(layout(done, pending)).toEqual(layout(done, null));
  });

  it("moves a pinned group member up past the visible row above it", () => {
    const group = { id: "g", name: "Group" };
    const modelSelection = makeRawThreadShell({}).modelSelection;
    const pinned = { modelSelection, pinnedAt: NOW };
    const rows = [
      makeThread({ ...pinned, id: ThreadId.make("A"), title: "A", group, pinOrderKey: "a" }),
      makeThread({ ...pinned, id: ThreadId.make("C"), title: "C", pinOrderKey: "b" }),
      makeThread({ ...pinned, id: ThreadId.make("B"), title: "B", group, pinOrderKey: "c" }),
    ];
    const ordered = getThreadListOrderedSection({ threads: rows, section: "pinned", now: NOW });
    const movedId = `${environmentId}:B`;
    const assignments = createThreadMovePlanner({
      ordered,
      allThreads: rows,
      section: "pinned",
      reorderableEnvironmentIds: new Set([environmentId]),
    })(movedId, "up")!;
    const pending = createPendingThreadOrder({
      section: "pinned",
      ordered,
      movedId,
      direction: "up",
      assignments,
    });
    const saved = rows.map((row) => ({
      ...row,
      pinOrderKey:
        assignments.find((a) => a.id === `${row.environmentId}:${row.id}`)?.orderKey ??
        row.pinOrderKey,
    }));
    expect(layout(rows, pending)).toEqual(["B", "A", "C"]);
    expect(layout(saved, null)).toEqual(["B", "A", "C"]);
  });

  it("moves an active group member down past a later member, then lists new members below", () => {
    const group = { id: "g", name: "Group" };
    const modelSelection = makeRawThreadShell({}).modelSelection;
    const member = (id: string, minute: number) =>
      makeThread({
        id: ThreadId.make(id),
        title: id,
        group,
        modelSelection,
        createdAt: `2026-06-01T09:0${minute}:00.000Z`,
      });
    const rows = [member("A", 1), member("B", 2), member("C", 3)];
    const ordered = getThreadListOrderedSection({ threads: rows, section: "active", now: NOW });
    const assignments = createThreadMovePlanner({
      ordered,
      allThreads: rows,
      section: "active",
      reorderableEnvironmentIds: new Set([environmentId]),
    })(`${environmentId}:B`, "down")!;
    // The server dates each move, so the move does not drag members created before it.
    const saved = rows.map((row) => {
      const moved = assignments.find((a) => a.id === `${row.environmentId}:${row.id}`);
      return moved ? { ...row, activeOrderKey: moved.orderKey, activeOrderAt: NOW } : row;
    });
    expect(layout(saved, null)).toEqual(["A", "C", "B"]);
    const later = { ...member("D", 4), createdAt: "2026-06-02T01:00:00.000Z" };
    expect(layout([...saved, later], null)).toEqual(["A", "C", "B", "D"]);
  });
});

describe("thread drag destinations", () => {
  it("moves across multiple rows while keeping hidden anchors in place", () => {
    expect(
      threadOrderAfterMove(["a", "hidden", "b", "c"], "c", {
        targetId: "a",
        placement: "before",
      }),
    ).toEqual(["c", "a", "hidden", "b"]);
    expect(
      threadOrderAfterMove(["a", "hidden", "b", "c"], "a", {
        targetId: "b",
        placement: "after",
      }),
    ).toEqual(["hidden", "b", "a", "c"]);
  });

  it.each(["pinned"] as const)(
    "persists a dropped %s row and holds its order until confirmed",
    (section) => {
      const ordered = ["a", "b", "c", "d"].map((id) =>
        makeThread({
          id: ThreadId.make(id),
          title: id,
          pinnedAt: section === "pinned" ? NOW : null,
        }),
      );
      const ids = ordered.map((row) => `${row.environmentId}:${row.id}`);
      const direction = { targetId: ids[0]!, placement: "before" as const };
      const assignments = createThreadMovePlanner({
        ordered,
        section,
        reorderableEnvironmentIds: new Set([environmentId]),
      })(ids[3]!, direction)!;
      const pending = createPendingThreadOrder({
        section,
        ordered,
        movedId: ids[3]!,
        direction,
        assignments,
      });
      expect(pending.orderedIds).toEqual([ids[3], ids[0], ids[1], ids[2]]);
      const field = section === "pinned" ? "pinOrderKey" : "activeOrderKey";
      const confirmed = ordered.map((row) => ({
        ...row,
        [field]:
          assignments.find((a) => a.id === `${row.environmentId}:${row.id}`)?.orderKey ??
          row[field],
      }));
      expect(
        getThreadListOrderedSection({ threads: confirmed, section, now: NOW }).map(
          (row) => `${row.environmentId}:${row.id}`,
        ),
      ).toEqual(pending.orderedIds);
      expect(
        reconcilePendingThreadOrder({ ...pending, commandsComplete: true }, confirmed),
      ).toBeNull();
    },
  );
});

describe("cross-section thread drops", () => {
  it.each(["pinned"] as const)("inserts into an empty %s section", (section) => {
    const thread = makeThread({ id: ThreadId.make("source"), title: "source" });
    const id = `${thread.environmentId}:${thread.id}`;
    const destination = { section, targetId: null, placement: "before" as const };
    expect(threadOrderAfterMove([], id, destination)).toEqual([id]);
    const plan = createThreadMovePlanner({
      ordered: [],
      allThreads: [thread],
      section,
      reorderableEnvironmentIds: new Set([environmentId]),
    })(id, destination);
    expect(plan).toHaveLength(1);
    expect(plan![0]!.id).toBe(id);
  });
  it("places an incoming row between existing anchors without rewriting them", () => {
    const a = makeThread({ id: ThreadId.make("a"), title: "a", pinOrderKey: "h" });
    const b = makeThread({ id: ThreadId.make("b"), title: "b", pinOrderKey: "z" });
    const source = makeThread({ id: ThreadId.make("source"), title: "source" });
    const id = `${environmentId}:source`;
    const destination = {
      section: "pinned" as const,
      targetId: `${environmentId}:b`,
      placement: "before" as const,
    };
    const plan = createThreadMovePlanner({
      ordered: [a, b],
      allThreads: [a, b, source],
      section: "pinned",
      reorderableEnvironmentIds: new Set([environmentId]),
    })(id, destination);
    expect(plan).toHaveLength(1);
    expect(plan![0]!.orderKey > "h" && plan![0]!.orderKey < "z").toBe(true);
    expect(
      threadOrderAfterMove([`${environmentId}:a`, `${environmentId}:b`], id, destination),
    ).toEqual([`${environmentId}:a`, id, `${environmentId}:b`]);
  });
  it("clears pinning, settlement and snooze when returning a parked thread to Active", () => {
    const thread = makeThread({
      id: ThreadId.make("parked"),
      title: "parked",
      pinnedAt: NOW,
      doneOverride: "done",
      snoozedAt: NOW,
      snoozedUntil: "2099-01-01T00:00:00.000Z",
    });
    expect(threadDropLifecycle(thread, "active", NOW)).toEqual({
      pin: false,
      unpin: true,
      reopen: true,
      unsnooze: true,
    });
    expect(threadDropLifecycle(thread, "pinned", NOW)).toEqual({
      pin: true,
      unpin: false,
      reopen: false,
      unsnooze: false,
    });
  });
});

it("excludes subagents from navigation, search and ordering while retaining user forks", () => {
  const root = makeThread({ id: ThreadId.make("root"), title: "Root" });
  const child = makeThread({
    id: ThreadId.make("child"),
    title: "Child",
    lineage: { parentThreadId: root.id, rootThreadId: root.id, relationshipToParent: "subagent" },
  });
  const fork = makeThread({
    id: ThreadId.make("fork"),
    title: "Fork",
    lineage: { parentThreadId: root.id, rootThreadId: root.id, relationshipToParent: "fork" },
  });
  const threads = [root, child, fork];
  expect(
    buildThreadListItems({ threads, environmentId: null, searchQuery: "", now: NOW }).items.map(
      (item) => item.thread.id,
    ),
  ).toEqual([fork.id, root.id]);
  expect(
    buildThreadListItems({ threads, environmentId: null, searchQuery: "Child", now: NOW }).items,
  ).toEqual([]);
  expect(
    getThreadListOrderedSection({ threads, section: "active", now: NOW }).map(
      (thread) => thread.id,
    ),
  ).toEqual([fork.id, root.id]);
});

it("sorts pinned threads once per shell update for move order and layout", () => {
  // Only the pinned sort reads pin order keys here, so key reads count sort passes.
  let keyReads = 0;
  const threads = Array.from({ length: 8 }, (_, index) =>
    Object.defineProperty(
      makeThread({
        id: ThreadId.make(`sorted-${index}`),
        title: `sorted ${index}`,
        pinnedAt: index < 4 ? NOW : null,
      }),
      "pinOrderKey",
      { get: () => (keyReads++, null) },
    ),
  );
  const pinned = getThreadListOrderedSection({ threads, section: "pinned", now: NOW });
  expect(keyReads).toBeGreaterThan(0);
  keyReads = 0;
  const layout = buildThreadListItems({ threads, environmentId: null, searchQuery: "", now: NOW });
  expect(keyReads).toBe(0);
  expect(layout.items.slice(0, 4).map((item) => item.thread)).toEqual(pinned);
});

const BASE_MS = Date.parse(NOW);
const isoAt = (ms: number) => new Date(ms).toISOString();
const MINUTE_MS = 60_000;

function runningRuntime() {
  return {
    status: "running" as const,
    providerName: "Codex",
    providerInstanceId: ProviderInstanceId.make("codex"),
    runtimeMode: "full-access" as const,
    activeRunId: null,
    lastError: null,
    updatedAt: NOW,
  };
}

function buildTickThreads() {
  return {
    ready: makeThread({
      id: ThreadId.make("tick-ready"),
      title: "tick ready",
      latestUserMessageAt: isoAt(BASE_MS - 5 * MINUTE_MS),
    }),
    approval: makeThread({
      id: ThreadId.make("tick-approval"),
      title: "tick approval",
      hasPendingApprovals: true,
      latestUserMessageAt: isoAt(BASE_MS - 5 * MINUTE_MS),
    }),
    done: makeThread({
      id: ThreadId.make("tick-done"),
      title: "tick done",
      doneOverride: "done",
      doneAt: isoAt(BASE_MS - 3 * 24 * 60 * MINUTE_MS),
    }),
    snoozed: makeThread({
      id: ThreadId.make("tick-snoozed"),
      title: "tick snoozed",
      snoozedAt: isoAt(BASE_MS - MINUTE_MS),
      snoozedUntil: isoAt(BASE_MS + 2 * 60 * MINUTE_MS),
    }),
  };
}

function buildTickList(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  clockMs: number,
  pendingTasks: ReadonlyArray<PendingNewTask>,
  options?: {
    readonly queuedThreadKeys?: ReadonlySet<string>;
    readonly shelfPreferencesLoading?: boolean;
  },
): ThreadListRowItem[] {
  const now = isoAt(clockMs);
  const layout = buildThreadListItems({
    threads,
    environmentId: null,
    searchQuery: "",
    now,
    workingShelfExpanded: true,
    snoozedShelfExpanded: true,
  });
  return buildThreadListRowItems({
    ...layout,
    pendingTasks,
    workingShelfExpanded: true,
    snoozedShelfExpanded: true,
    snoozeLabelNow: now,
    ...(options?.queuedThreadKeys ? { queuedThreadKeys: options.queuedThreadKeys } : {}),
    ...(options?.shelfPreferencesLoading !== undefined
      ? { shelfPreferencesLoading: options.shelfPreferencesLoading }
      : {}),
  });
}

function itemsByThreadKey(items: ReadonlyArray<ThreadListRowItem>) {
  const byKey = new Map<string, ThreadListRowItem>();
  for (const item of items) byKey.set(item.key, item);
  return byKey;
}

describe("threadListRowsAreEqual", () => {
  const thread = makeThread({
    id: ThreadId.make("eq"),
    title: "eq",
    latestUserMessageAt: isoAt(BASE_MS - 5 * MINUTE_MS),
  });
  const layout = buildThreadListItems({
    threads: [thread],
    environmentId: null,
    searchQuery: "",
    now: NOW,
  });
  const queued = makePendingTask("eq-queued");
  const build = () =>
    buildThreadListRowItems({
      ...layout,
      pendingTasks: [queued],
      snoozeLabelNow: NOW,
    });

  it("treats rebuilt wrappers over identical rows as equal", () => {
    const first = build();
    const second = build();
    expect(first.length).toBe(second.length);
    for (let index = 0; index < first.length; index += 1) {
      expect(first[index]).not.toBe(second[index]);
      expect(threadListRowsAreEqual(first[index]!, second[index]!)).toBe(true);
    }
  });

  it("notices a replaced thread shell", () => {
    const replacement = makeThread({ id: ThreadId.make("eq"), title: "renamed" });
    const rebuilt = buildThreadListItems({
      threads: [replacement],
      environmentId: null,
      searchQuery: "",
      now: NOW,
    });
    const next = buildThreadListRowItems({
      ...rebuilt,
      pendingTasks: [],
      snoozeLabelNow: NOW,
    });
    const previousThread = build().find((item) => item.type === "list-thread")!;
    const nextThread = next.find((item) => item.type === "list-thread")!;
    expect(threadListRowsAreEqual(previousThread, nextThread)).toBe(false);
  });

  it.each([
    { type: "list-done-shelf", key: "list-done-shelf" },
    { type: "list-active-header", key: "list-active-header" },
  ] as const)("notices $type count, expansion, and loading-disabled changes", (identity) => {
    const shelf = {
      ...identity,
      count: 2,
      expanded: true,
      disabled: false,
    } as const;
    expect(threadListRowsAreEqual(shelf, { ...shelf })).toBe(true);
    expect(threadListRowsAreEqual(shelf, { ...shelf, count: 3 })).toBe(false);
    expect(threadListRowsAreEqual(shelf, { ...shelf, expanded: false })).toBe(false);
    expect(threadListRowsAreEqual(shelf, { ...shelf, disabled: true })).toBe(false);
  });

  it("treats different item kinds as unequal", () => {
    const built = build();
    const threadItem = built.find((item) => item.type === "list-thread")!;
    const pendingItem = built.find((item) => item.type === "list-pending")!;
    expect(threadListRowsAreEqual(threadItem, pendingItem)).toBe(false);
  });
});

describe("buildThreadListRowItems clock scoping", () => {
  const tickQueued = () => [makePendingTask("tick-queued")];

  it("blanks the precomputed time for rows that render a label instead", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(BASE_MS);
      const working = makeThread({
        id: ThreadId.make("tick-working"),
        title: "tick working",
        latestUserMessageAt: isoAt(BASE_MS - 5 * MINUTE_MS),
        runtime: runningRuntime(),
      });
      const threads = buildTickThreads();
      const items = buildTickList(
        [threads.ready, working, threads.done, threads.snoozed],
        BASE_MS,
        tickQueued(),
      );
      const byKey = itemsByThreadKey(items);
      const label = (key: string) => {
        const item = byKey.get(key)!;
        return item.type === "list-thread" ? item.timeLabel : "<shelf>";
      };
      // Ready cards and done/snoozed slim rows draw a time; the wake
      // countdown outranks the time on snoozed rows; cards with a status
      // label never draw one.
      expect(label(`list-thread:${environmentId}:tick-ready`)).toBe("5m");
      expect(label(`list-thread:${environmentId}:tick-working`)).toBe("");
      expect(label(`list-thread:${environmentId}:tick-done`)).toBe("3d");
      expect(label(`list-thread:${environmentId}:tick-snoozed`)).toBe("");
      const snoozed = byKey.get(`list-thread:${environmentId}:tick-snoozed`)!;
      expect(snoozed.type === "list-thread" && snoozed.snoozeWakeLabelText).toBe("2h");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("thread list v2 minute tick invalidation", () => {
  it("only invalidates rows whose clock-driven content moved", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(BASE_MS);
      const threads = buildTickThreads();
      const shellOrder = [threads.ready, threads.approval, threads.done, threads.snoozed];
      const pendingTasks = [makePendingTask("tick-queued")];
      const atStart = buildTickList(shellOrder, BASE_MS, pendingTasks);
      vi.setSystemTime(BASE_MS + MINUTE_MS);
      const atNextMinute = buildTickList(shellOrder, BASE_MS + MINUTE_MS, pendingTasks);

      expect(atStart.length).toBe(atNextMinute.length);
      const invalidated: string[] = [];
      for (let index = 0; index < atStart.length; index += 1) {
        if (!threadListRowsAreEqual(atStart[index]!, atNextMinute[index]!)) {
          invalidated.push(atStart[index]!.key);
        }
      }
      // Only the ready row shows minute-granular text; every other row survives the tick untouched.
      expect(invalidated).toEqual([`list-thread:${environmentId}:tick-ready`]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps unread completion labels stable across a minute tick", () => {
    const unread = makeThread({
      id: ThreadId.make("tick-unread"),
      title: "Unread completion",
      lastVisitedAt: isoAt(BASE_MS - 10 * MINUTE_MS),
      latestRun: {
        runId: RunId.make("tick-unread-run"),
        status: "completed",
        requestedAt: isoAt(BASE_MS - 6 * MINUTE_MS),
        startedAt: isoAt(BASE_MS - 6 * MINUTE_MS),
        completedAt: isoAt(BASE_MS - 5 * MINUTE_MS),
        assistantMessageId: null,
      },
    });
    const first = buildTickList([unread], BASE_MS, []).find((item) => item.type === "list-thread")!;
    const next = buildTickList([unread], BASE_MS + MINUTE_MS, []).find(
      (item) => item.type === "list-thread",
    )!;
    expect(first.type === "list-thread" && first.timeLabel).toBe("");
    expect(threadListRowsAreEqual(first, next)).toBe(true);
  });

  it("keeps hour-granularity rows stable across a minute tick", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(BASE_MS);
      const staleReady = makeThread({
        id: ThreadId.make("tick-stale"),
        title: "tick stale",
        latestUserMessageAt: isoAt(BASE_MS - 3 * 60 * MINUTE_MS),
      });
      const atStart = buildTickList([staleReady], BASE_MS, []);
      vi.setSystemTime(BASE_MS + MINUTE_MS);
      const atNextMinute = buildTickList([staleReady], BASE_MS + MINUTE_MS, []);
      expect(threadListRowsAreEqual(atStart[0]!, atNextMinute[0]!)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("re-renders the snoozed countdown row when the wake label advances", () => {
    vi.useFakeTimers();
    try {
      const wakeAt = BASE_MS + 120 * MINUTE_MS;
      const snoozed = makeThread({
        id: ThreadId.make("tick-wake"),
        title: "tick wake",
        snoozedAt: isoAt(BASE_MS - MINUTE_MS),
        snoozedUntil: isoAt(wakeAt),
      });
      const wakeKey = `list-thread:${environmentId}:tick-wake`;
      const wakeRow = (items: ThreadListRowItem[]) => itemsByThreadKey(items).get(wakeKey)!;
      vi.setSystemTime(BASE_MS);
      const atStart = buildTickList([snoozed], BASE_MS, []);
      vi.setSystemTime(BASE_MS + MINUTE_MS);
      const stillTwoHours = buildTickList([snoozed], BASE_MS + MINUTE_MS, []);
      expect(threadListRowsAreEqual(wakeRow(atStart), wakeRow(stillTwoHours))).toBe(true);
      vi.setSystemTime(BASE_MS + 61 * MINUTE_MS);
      const oneHour = buildTickList([snoozed], BASE_MS + 61 * MINUTE_MS, []);
      const oneHourRow = wakeRow(oneHour);
      expect(oneHourRow.type).toBe("list-thread");
      expect(oneHourRow.type === "list-thread" && oneHourRow.snoozeWakeLabelText).toBe("59m");
      expect(threadListRowsAreEqual(wakeRow(stillTwoHours), wakeRow(oneHour))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("buildThreadListRowItems row-state stamps", () => {
  const doneThread = makeThread({
    id: ThreadId.make("stamp-done"),
    title: "stamp done",
    doneOverride: "done",
    doneAt: isoAt(BASE_MS - 3 * 24 * 60 * MINUTE_MS),
  });

  it("keeps the done slim row equal across a tick, its snooze times refresh in the row", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(BASE_MS);
      const atStart = buildTickList([doneThread], BASE_MS, []);
      vi.setSystemTime(BASE_MS + MINUTE_MS);
      const atNextMinute = buildTickList([doneThread], BASE_MS + MINUTE_MS, []);
      const rowAtStart = atStart.find((item) => item.type === "list-thread")!;
      const rowAtNext = atNextMinute.find((item) => item.type === "list-thread")!;
      expect(rowAtStart.type === "list-thread" && rowAtStart.item.variant).toBe("slim");
      expect(threadListRowsAreEqual(rowAtStart, rowAtNext)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stamps the shelf loading-disabled state so recycled headers refresh", () => {
    const loading = buildTickList([doneThread], BASE_MS, [], {
      shelfPreferencesLoading: true,
    });
    const loaded = buildTickList([doneThread], BASE_MS, [], {
      shelfPreferencesLoading: false,
    });
    const shelfLoading = loading.find((item) => item.type === "list-done-shelf")!;
    const shelfLoaded = loaded.find((item) => item.type === "list-done-shelf")!;
    expect(shelfLoading.type === "list-done-shelf" && shelfLoading.disabled).toBe(true);
    expect(shelfLoaded.type === "list-done-shelf" && shelfLoaded.disabled).toBe(false);
    expect(threadListRowsAreEqual(shelfLoading, shelfLoaded)).toBe(false);
  });
});

describe("Working section", () => {
  const running = {
    status: "running" as const,
    activeRunId: null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: "Codex",
    lastError: null,
    updatedAt: NOW,
  };
  const finishedAt = (id: string, completedAt: string) =>
    makeThread({
      id: ThreadId.make(id),
      title: id,
      createdAt: "2026-06-01T00:00:00.000Z",
      latestRun: {
        runId: RunId.make(`run-${id}`),
        status: "completed",
        requestedAt: "2026-06-01T00:00:00.000Z",
        startedAt: "2026-06-01T00:00:00.000Z",
        completedAt,
        assistantMessageId: null,
      },
    });
  const threads = [
    finishedAt("finished-early", "2026-06-01T01:00:00.000Z"),
    finishedAt("finished-late", "2026-06-01T03:00:00.000Z"),
    makeThread({ id: ThreadId.make("working"), title: "working", runtime: running }),
    makeThread({
      id: ThreadId.make("asks-approval"),
      title: "asks-approval",
      createdAt: "2026-06-01T02:00:00.000Z",
      runtime: running,
      hasPendingApprovals: true,
    }),
    makeThread({
      id: ThreadId.make("pinned-working"),
      title: "pinned-working",
      runtime: running,
      pinnedAt: "2026-06-01T00:00:00.000Z",
    }),
  ];
  const build = (input: Partial<Parameters<typeof buildThreadListItems>[0]> = {}) =>
    buildShelfLayout({
      threads,
      environmentId: null,
      searchQuery: "",
      now: NOW,
      ...input,
    });
  const ids = (layout: ReturnType<typeof buildThreadListItems>) =>
    layout.items.map((item) => item.thread.id);

  it("keeps captains first in Needs you while they work, with their group", () => {
    const captain = (id: string, input: Partial<EnvironmentThreadShell> = {}) =>
      makeThread({
        id: ThreadId.make(id),
        title: id,
        createdAt: "2026-05-01T00:00:00.000Z",
        runtime: running,
        captain: { promotedAt: "2026-05-01T00:00:00.000Z" },
        ...input,
      });
    const late = finishedAt("finished-late", "2026-06-01T03:00:00.000Z");
    const group = { id: "g", name: "Group" };
    const layout = build({ threads: [late, captain("captain")] });
    expect(ids(layout)).toEqual(["captain", "finished-late"]);
    expect([layout.activeCount, layout.workingCount]).toEqual([1, 0]);
    // The number counts a captain once one of its threads wants the user.
    const idle = captain("idle", { runtime: null });
    const asking = captain("asking", { hasPendingApprovals: true });
    expect(build({ threads: [late, idle] }).activeCount).toBe(1);
    expect(build({ threads: [late, idle, asking] }).activeCount).toBe(2);
    const grouped = build({
      threads: [late, captain("captain", { group }), { ...threads[0]!, group }],
    });
    expect(ids(grouped).at(-1)).toBe("finished-late");
    expect(grouped.items.map((item) => item.grouped === true)).toEqual([true, true, false]);
    // Snoozed and Done captains leave the top.
    const done = captain("captain", { runtime: null, doneOverride: "done" });
    expect(ids(build({ threads: [late, done] }))).toEqual(["finished-late", "captain"]);
  });

  it("keeps a group in Needs you while its members work", () => {
    const group = { id: "g", name: "Group" };
    const modelSelection = makeRawThreadShell({}).modelSelection;
    const member = (id: string, createdAt: string, input: Partial<EnvironmentThreadShell> = {}) =>
      makeThread({ id: ThreadId.make(id), title: id, group, modelSelection, createdAt, ...input });
    const origin = member("origin", "2026-06-01T09:00:00.000Z");
    const child = member("child", "2026-06-01T10:00:00.000Z");
    const remote = member("remote", "2026-06-01T11:00:00.000Z", {
      environmentId: EnvironmentId.make("remote"),
    });
    const newer = makeThread({
      id: ThreadId.make("newer"),
      title: "newer",
      createdAt: "2026-06-01T09:30:00.000Z",
    });
    const older = makeThread({
      id: ThreadId.make("older"),
      title: "older",
      createdAt: "2026-06-01T08:00:00.000Z",
    });
    const run = (status: "running" | "completed") => ({
      runId: RunId.make("run-child"),
      status,
      requestedAt: NOW,
      startedAt: NOW,
      completedAt: status === "completed" ? NOW : null,
      assistantMessageId: null,
    });
    const phases = [
      { runtime: running, latestRun: run("running") },
      { runtime: running, latestRun: run("running"), hasPendingApprovals: true },
      { runtime: running, latestRun: run("running") },
      { runtime: null, latestRun: run("completed") },
    ];
    for (const phase of phases) {
      const layout = build({ threads: [older, { ...child, ...phase }, newer, remote, origin] });
      expect(layout.workingCount).toBe(0);
      expect(ids(layout)).toEqual(["origin", "child", "remote", "newer", "older"]);
    }
    const busy = [child, remote, origin].map((thread) => ({
      ...thread,
      runtime: running,
      latestRun: run("running"),
    }));
    const allWorking = build({ threads: busy });
    expect(ids(allWorking)).toEqual(["origin", "child", "remote"]);
    const rows = buildThreadListRowItems({ ...allWorking, pendingTasks: [] });
    expect(rows[0]).toMatchObject({ type: "list-active-header", count: 0 });
    expect(rows.slice(1).map((item) => item.type)).toEqual([
      "list-group",
      "list-thread",
      "list-thread",
      "list-thread",
    ]);
    const oneWorking = build({ threads: [busy[0]!, remote, origin] });
    expect([oneWorking.activeCount, oneWorking.workingCount]).toEqual([2, 0]);
    const listed = build({
      threads: [older, child, newer, remote, origin, member("latest", NOW)],
    });
    expect(ids(listed)).toEqual(["origin", "child", "remote", "latest", "newer", "older"]);
    expect(listed.items.map((item) => item.grouped === true)).toEqual([
      true,
      true,
      true,
      true,
      false,
      false,
    ]);
    // A done origin still holds the group's place.
    const done = build({
      threads: [older, child, newer, remote, { ...origin, doneOverride: "done" }],
    });
    expect(ids(done).slice(0, 4)).toEqual(["child", "remote", "newer", "older"]);
    // A pin keeps the whole group in Pinned.
    const pinnedGroup = build({ threads: [older, child, newer, { ...origin, pinnedAt: NOW }] });
    expect(pinnedGroup.items.map((item) => [item.thread.id, item.pinned])).toEqual([
      ["origin", true],
      ["child", false],
      ["newer", false],
      ["older", false],
    ]);
    const listedRows = buildThreadListRowItems({ ...pinnedGroup, pendingTasks: [] });
    const header = listedRows.find((item) => item.type === "list-group")!;
    const updated = { ...header.heading.group, icon: { kind: "emoji", emoji: "🚀" } } as const;
    expect(
      threadListRowsAreEqual(header, { ...header, heading: { ...header.heading, group: updated } }),
    ).toBe(false);
    expect(
      listedRows.map((row) => (row.type === "list-thread" ? row.item.thread.id : row.type)),
    ).toEqual([
      "list-pinned-shelf",
      "list-group",
      "origin",
      "child",
      "list-active-header",
      "newer",
      "older",
    ]);
    const collapsed = build({
      threads: [older, child, newer, { ...origin, pinnedAt: NOW, hasPendingApprovals: true }],
      selectedThreadKey: `${environmentId}:child`,
      toggledGroupKeys: new Set(["g"]),
    });
    expect(ids(collapsed)).toEqual(["child", "newer", "older"]);
    expect(collapsed.groupHeadings[0]?.heading).toMatchObject({
      status: "approval",
      active: true,
      collapsed: true,
      count: 2,
    });
  });

  it("runs a group heading's actions on the group's current threads", () => {
    const group = { id: "g", name: "Group" };
    const modelSelection = makeRawThreadShell({}).modelSelection;
    const member = (id: string, input: Partial<EnvironmentThreadShell> = {}) =>
      makeThread({
        id: ThreadId.make(id),
        title: id,
        group,
        modelSelection,
        createdAt: NOW,
        ...input,
      });
    const pinned = member("pinned", { pinnedAt: NOW });
    const active = member("active");
    // Pinned on a machine the list filters out: it would keep the group in Pinned.
    const hidden = member("hidden", {
      environmentId: EnvironmentId.make("hidden"),
      pinnedAt: NOW,
      doneOverride: "done",
    });
    const act = (
      action: ThreadGroupHeadingAction,
      listed: readonly EnvironmentThreadShell[],
      loaded = listed,
      operable: readonly EnvironmentId[] = [environmentId, hidden.environmentId],
    ) => {
      const { heading } = build({ threads: listed, environmentId }).groupHeadings[0]!;
      const permissions = new Map(operable.map((id) => [id, { canOperateThread: true }]));
      const plan = resolveThreadGroupHeadingAction({
        heading,
        action,
        threads: loaded,
        permissions,
        now: NOW,
      });
      if (plan.kind === "cannot-unpin") return [plan.kind];
      return "threads" in plan
        ? [plan.kind, plan.threads.map((thread) => thread.id)]
        : [plan.kind, plan.thread.id, plan.reason];
    };

    expect(act("pin", [pinned, active, hidden])).toEqual(["unpin", ["pinned", "hidden"]]);
    // Unpinning only the visible members would leave the group in Pinned.
    expect(act("pin", [pinned, active, hidden], undefined, [environmentId])).toEqual([
      "cannot-unpin",
    ]);
    const other = member("other");
    expect(act("pin", [other, active])).toEqual(["pin", ["active", "other"]]);
    // A thread that left the group since the heading rendered is not changed.
    expect(act("mark-done", [other, active], [other, { ...active, group: null }])).toEqual([
      "mark-done",
      ["other"],
    ]);
    expect(act("mark-done", [{ ...other, doneOverride: "done" }])).toEqual(["reopen", ["other"]]);
    expect(act("snooze", [other, active])).toEqual(["snooze", ["active", "other"]]);
    expect(act("snooze", [other, { ...active, hasPendingApprovals: true }])).toEqual([
      "cannot-snooze",
      "active",
      "This thread is waiting on you. Respond to the pending request before snoozing it.",
    ]);
  });

  it("folds unpinned working threads into a collapsed shelf", () => {
    const layout = build();
    expect(ids(layout)).toEqual([
      "pinned-working",
      "finished-late",
      "asks-approval",
      "finished-early",
    ]);
    expect(layout.workingCount).toBe(1);
    expect(layout.workingShelfHeaderIndex).toBe(4);
  });
});

describe("grouped inbox", () => {
  const byProject = (projects: InboxGrouping["projects"]): InboxGrouping => ({
    by: "project",
    projects,
    environmentLabels: new Map(),
    todayStartMs: 0,
  });

  it("lists only what needs the user under a project, with its unsent tasks first", () => {
    const active = makeThread({ id: ThreadId.make("active"), title: "Active", createdAt: NOW });
    const working = makeThread({
      id: ThreadId.make("working"),
      title: "Working",
      createdAt: NOW,
      runtime: {
        status: "running",
        activeRunId: null,
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "Codex",
        lastError: null,
        updatedAt: NOW,
      },
    });
    const done = makeThread({ id: ThreadId.make("done"), title: "Done", doneOverride: "done" });
    const pinned = makeThread({ id: ThreadId.make("pinned"), title: "Pinned", pinnedAt: NOW });
    const input = {
      grouping: byProject([
        {
          key: "project",
          label: "Project",
          memberProjectRefs: [{ environmentId, projectId: active.projectId }],
        },
      ]),
      threads: [active, working, done, pinned],
      environmentId: null,
      searchQuery: "",
      now: NOW,
    };
    const pendingTasks = [makePendingTask("queued"), makeDraftTask("draft")].map((task) => ({
      ...task,
      projectId: active.projectId,
    }));
    const rows = (overrides: Partial<Parameters<typeof buildThreadListItems>[0]> = {}) => {
      const layout = buildThreadListItems({
        ...input,
        pendingTasks,
        workingShelfExpanded: true,
        ...overrides,
      });
      return buildThreadListRowItems({ ...layout, pendingTasks, workingShelfExpanded: true });
    };
    const names = (list: ReadonlyArray<ThreadListRowItem>) =>
      list.map((row) =>
        row.type === "list-thread"
          ? row.item.thread.id
          : row.type === "list-pending"
            ? row.pendingTask.title
            : row.type,
      );
    expect(names(rows())).toEqual([
      "list-pinned-shelf",
      "pinned",
      "list-divider",
      "list-group-header",
      "draft",
      "queued",
      "active",
      "list-working-shelf",
      "working",
      "list-done-shelf",
      "done",
    ]);
    const waiting = { ...active, hasPendingApprovals: true };
    const folded = rows({ threads: [waiting], collapsedGroups: ["project:project"] });
    expect(names(folded)).toEqual(["list-group-header", "queued"]);
    expect(folded[0]).toMatchObject({ count: 3, expanded: false, attention: ["approval"] });
    // A folded Needs you section does not hide the projects that replace it.
    expect(names(rows({ activeShelfExpanded: false }))).toContain("active");
    expect(
      buildThreadListItems({ ...input, searchQuery: "Working" }).items.map((row) => row.thread.id),
    ).toEqual([working.id]);
  });

  it("collapses a group to its header and the selected thread, counting the hidden rows", () => {
    const threads = ["a", "b", "c"].map((id) =>
      makeThread({ id: ThreadId.make(id), title: id, createdAt: NOW }),
    );
    const input = {
      grouping: byProject([
        {
          key: "project",
          label: "Project",
          memberProjectRefs: [{ environmentId, projectId: threads[0]!.projectId }],
        },
      ]),
      threads,
      environmentId: null,
      searchQuery: "",
      now: NOW,
      selectedThreadKey: `${environmentId}:b`,
    };
    const headers = (collapsedGroups: readonly string[]) => {
      const layout = buildThreadListItems({ ...input, collapsedGroups });
      return buildThreadListRowItems({ ...layout, pendingTasks: [] }).flatMap((row) =>
        row.type === "list-group-header"
          ? [[row.label, row.count, row.expanded]]
          : row.type === "list-thread"
            ? [row.item.thread.id]
            : [],
      );
    };
    expect(headers([])).toEqual([["Project", 3, true], "a", "b", "c"]);
    expect(headers(["project:project"])).toEqual([["Project", 3, false], "b"]);
    expect(
      buildThreadListRowItems({
        ...buildThreadListItems({
          ...input,
          selectedThreadKey: null,
          collapsedGroups: ["project:project"],
        }),
        pendingTasks: [],
      }).filter((row) => row.type === "list-group-header" || row.type === "list-thread"),
    ).toEqual([expect.objectContaining({ type: "list-group-header", count: 3, expanded: false })]);
  });

  it("keeps a thread group whole above the projects while its threads run", () => {
    const group = { id: "g", name: "Group" };
    const running = {
      status: "running" as const,
      activeRunId: null,
      providerInstanceId: ProviderInstanceId.make("codex"),
      providerName: "Codex",
      lastError: null,
      updatedAt: NOW,
    };
    const idle = makeThread({ id: ThreadId.make("idle"), title: "idle", group });
    const busy = makeThread({ id: ThreadId.make("busy"), title: "busy", group, runtime: running });
    const alone = makeThread({ id: ThreadId.make("alone"), title: "alone" });
    const pinned = makeThread({ id: ThreadId.make("pinned"), title: "pinned", pinnedAt: NOW });
    const rows = (toggledGroupKeys: ReadonlySet<string>) =>
      buildThreadListRowItems({
        ...buildThreadListItems({
          grouping: byProject([
            {
              key: "project",
              label: "Project",
              memberProjectRefs: [{ environmentId, projectId: alone.projectId }],
            },
          ]),
          threads: [idle, busy, alone, pinned],
          environmentId: null,
          searchQuery: "",
          now: NOW,
          toggledGroupKeys,
        }),
        pendingTasks: [],
      });
    const names = (list: ReadonlyArray<ThreadListRowItem>) =>
      list.map((row) => (row.type === "list-thread" ? row.item.thread.id : row.type));
    const open = rows(new Set());
    expect(names(open).toSorted()).toEqual([
      "alone",
      "busy",
      "idle",
      "list-divider",
      "list-group",
      "list-group-header",
      "list-pinned-shelf",
      "pinned",
    ]);
    expect(names(open).slice(0, 4)).toEqual([
      "list-pinned-shelf",
      "pinned",
      "list-divider",
      "list-group",
    ]);
    expect(names(open).slice(6)).toEqual(["list-group-header", "alone"]);
    expect(open[3]).toMatchObject({ heading: { count: 2 } });
    expect(names(rows(new Set(["g"])))).toEqual([
      "list-pinned-shelf",
      "pinned",
      "list-divider",
      "list-group",
      "list-group-header",
      "alone",
    ]);
  });

  it("moves the project icon from rows to their project header", () => {
    const grouped = makeThread({ id: ThreadId.make("grouped"), title: "grouped", createdAt: NOW });
    const other = makeThread({
      id: ThreadId.make("other"),
      title: "other",
      createdAt: NOW,
      projectId: ProjectId.make("project-elsewhere"),
    });
    const pinned = makeThread({ id: ThreadId.make("pinned"), title: "pinned", pinnedAt: NOW });
    const done = makeThread({ id: ThreadId.make("done"), title: "done", doneOverride: "done" });
    const grouping = byProject([
      {
        key: "project",
        label: "Project",
        memberProjectRefs: [{ environmentId, projectId: grouped.projectId }],
      },
    ]);
    const rows = (grouping: InboxGrouping | null) =>
      buildThreadListRowItems({
        ...buildThreadListItems({
          grouping,
          threads: [grouped, other, pinned, done],
          environmentId: null,
          searchQuery: "",
          now: NOW,
        }),
        pendingTasks: [],
      }).flatMap((row): Array<readonly [string, string | boolean | null]> =>
        row.type === "list-group-header"
          ? [[row.label, row.projectKey]]
          : row.type === "list-thread"
            ? [[row.item.thread.id, row.showProjectIcon]]
            : [],
      );
    expect(rows(grouping)).toEqual([
      ["pinned", true],
      ["Project", "project"],
      ["grouped", false],
      ["Other projects", null],
      ["other", true],
      ["done", true],
    ]);
    expect(rows(null).every((row) => row[1] === true)).toBe(true);
  });
});

describe("thread list Woke marker", () => {
  const wokeAt = isoAt(BASE_MS - MINUTE_MS);
  const thread = makeThread({
    id: ThreadId.make("woke"),
    title: "Woke",
    latestUserMessageAt: isoAt(BASE_MS - 90 * MINUTE_MS),
    snoozedAt: isoAt(BASE_MS - 60 * MINUTE_MS),
    snoozedUntil: wokeAt,
    lastVisitedAt: null,
  });

  it("keeps a timer wake through a plain visit until acknowledgement reaches its timestamp", () => {
    expect(resolveThreadListWokeAt(thread, { now: NOW })).toBe(wokeAt);
    expect(
      resolveThreadListWokeAt(
        { ...thread, lastVisitedAt: isoAt(BASE_MS - 30 * MINUTE_MS) },
        { now: NOW },
      ),
    ).toBe(wokeAt);
    expect(resolveThreadListWokeAt({ ...thread, lastVisitedAt: wokeAt }, { now: NOW })).toBeNull();
    expect(resolveThreadListWokeAt({ ...thread, lastVisitedAt: "invalid" }, { now: NOW })).toBe(
      wokeAt,
    );
  });
});

describe("thread list search filtering and multi-environment metadata", () => {
  it("excludes remote delegates and departed copies when searching and matches project/environment labels", () => {
    const envBee = EnvironmentId.make("env-bee");
    const listed = makeThread({
      environmentId: envBee,
      id: ThreadId.make("listed"),
      title: "Fix compaction",
    });
    const remoteDelegate = makeThread({
      environmentId: envBee,
      id: ThreadId.make("delegate"),
      title: "Fix compaction",
      delegatedFrom: {
        environmentId,
        threadId: ThreadId.make("parent"),
        title: "Fix compaction",
      },
    });
    const departed = makeThread({
      environmentId: envBee,
      id: ThreadId.make("departed"),
      title: "Fix compaction",
      handoff: {
        handoffId: "h-1",
        state: "departed",
        environmentId,
        label: "Local",
        threadId: ThreadId.make("moved"),
      },
    });

    const layout = buildThreadListItems({
      threads: [listed, remoteDelegate, departed],
      environmentId: null,
      searchQuery: "beebox compaction",
      now: NOW,
      projectTitleByKey: new Map([[`${envBee}:${listed.projectId}`, "supaterm"]]),
      environmentLabelById: new Map([
        [environmentId, "MacBook"],
        [envBee, "BeeBox"],
      ]),
    });

    expect(layout.items.map((item) => item.thread.id)).toEqual(["listed"]);
  });
});

describe("thread multi-select state and bulk action planning", () => {
  it("tracks enter, toggle, select-all, prune, remove, and exit transitions", () => {
    expect(IDLE_THREAD_SELECTION).toEqual({ active: false });
    expect(toggleThreadSelection(IDLE_THREAD_SELECTION, "env:a")).toBe(IDLE_THREAD_SELECTION);
    expect(toggleSelectAllThreads(IDLE_THREAD_SELECTION, ["env:a"])).toBe(IDLE_THREAD_SELECTION);

    const entered = enterThreadSelection("env:a");
    expect(entered.active).toBe(true);
    expect(entered.active ? [...entered.selectedKeys] : []).toEqual(["env:a"]);

    const added = toggleThreadSelection(entered, "env:b");
    expect(added.active ? [...added.selectedKeys].toSorted() : []).toEqual(["env:a", "env:b"]);
    expect(areAllVisibleThreadsSelected(added, ["env:a", "env:b"])).toBe(true);

    const deselected = toggleSelectAllThreads(added, ["env:a", "env:b"]);
    expect(deselected.active).toBe(true);
    expect(deselected.active ? deselected.selectedKeys.size : -1).toBe(0);

    const selectedAll = toggleSelectAllThreads(deselected, ["env:a", "env:b", "env:c"]);
    expect(selectedAll.active ? [...selectedAll.selectedKeys].toSorted() : []).toEqual([
      "env:a",
      "env:b",
      "env:c",
    ]);

    const pruned = pruneThreadSelection(selectedAll, new Set(["env:a", "env:c"]));
    expect(pruned.active ? [...pruned.selectedKeys].toSorted() : []).toEqual(["env:a", "env:c"]);

    const deleting = beginThreadSelectionDelete(pruned);
    expect(deleting).toMatchObject({ active: true, phase: "deleting" });
    expect(toggleThreadSelection(deleting, "env:a")).toBe(deleting);
    expect(toggleSelectAllThreads(deleting, ["env:a", "env:c"])).toBe(deleting);

    const cancelled = finishThreadSelectionDelete(deleting, new Set(), new Set(["env:a", "env:c"]));
    expect(cancelled).toMatchObject({ active: true, phase: "selecting" });

    const partial = finishThreadSelectionDelete(
      beginThreadSelectionDelete(pruned),
      new Set(["env:a"]),
      new Set(["env:a", "env:c"]),
    );
    expect(
      partial.active && partial.phase === "selecting" ? [...partial.selectedKeys] : [],
    ).toEqual(["env:c"]);

    const finished = finishThreadSelectionDelete(
      beginThreadSelectionDelete(selectedAll),
      new Set(["env:a", "env:c"]),
      new Set(["env:a", "env:c"]),
    );
    expect(finished).toEqual({ active: false });

    expect(exitThreadSelection()).toEqual({ active: false });
  });

  it("resolves eligible bulk targets and primary/secondary actions across mixed thread states", () => {
    const legacyEnv = EnvironmentId.make("legacy");
    const triageOnlyEnv = EnvironmentId.make("triage-only");
    const readOnlyEnv = EnvironmentId.make("read-only");
    const completedRun = {
      runId: RunId.make("run-done"),
      status: "completed" as const,
      requestedAt: "2026-06-01T23:50:00.000Z",
      startedAt: "2026-06-01T23:50:00.000Z",
      completedAt: "2026-06-01T23:55:00.000Z",
      assistantMessageId: null,
    };

    const active = makeThread({
      id: ThreadId.make("active"),
      title: "Active",
      latestRun: completedRun,
    });
    const done = makeThread({
      id: ThreadId.make("done"),
      title: "Done",
      doneOverride: "done",
      doneAt: "2026-06-01T23:59:00.000Z",
      latestRun: completedRun,
    });
    const snoozed = makeThread({
      id: ThreadId.make("snoozed"),
      title: "Snoozed",
      snoozedUntil: "2026-06-03T00:00:00.000Z",
    });
    const pinnedWorking = makeThread({
      id: ThreadId.make("pinned-working"),
      title: "Pinned working",
      pinnedAt: "2026-06-01T20:00:00.000Z",
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-active"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "Codex",
        lastError: null,
        updatedAt: NOW,
      },
    });
    const queued = makeThread({
      id: ThreadId.make("queued"),
      title: "Queued",
      doneOverride: "done",
      doneAt: "2026-06-01T23:59:00.000Z",
    });
    const triageOnly = makeThread({
      id: ThreadId.make("triage-only"),
      environmentId: triageOnlyEnv,
      title: "Triage only",
      latestRun: completedRun,
    });
    const readOnly = makeThread({
      id: ThreadId.make("read-only"),
      environmentId: readOnlyEnv,
      title: "Read only",
    });
    const legacy = makeThread({
      id: ThreadId.make("legacy"),
      environmentId: legacyEnv,
      title: "Legacy",
    });

    const supported = new Set([environmentId, triageOnlyEnv, readOnlyEnv]);
    const plan = (threads: ReadonlyArray<EnvironmentThreadShell>) =>
      resolveBulkThreadActions({
        threads,
        now: NOW,
        markDoneEnvironmentIds: supported,
        snoozeEnvironmentIds: supported,
        pinningEnvironmentIds: supported,
        titleRegenerationEnvironmentIds: supported,
        canOperateEnvironment: (id) => id === environmentId || id === legacyEnv,
        isTriageAllowed: (id) => id !== readOnlyEnv,
        queuedThreadKeys: new Set([threadSelectionKey(queued)]),
      });

    const allDone = plan([done]);
    expect(allDone.primaryAction).toBe("reopen");
    expect(allDone.secondaryAction).toBe("snooze");

    const allSnoozed = plan([snoozed]);
    expect(allSnoozed.primaryAction).toBe("mark-done");
    expect(allSnoozed.secondaryAction).toBe("unsnooze");

    const allLegacy = plan([legacy]);
    expect(allLegacy.primaryAction).toBe("archive");
    expect(allLegacy.markDone).toEqual([]);
    expect(allLegacy.archive.map((thread) => thread.id)).toEqual(["legacy"]);

    const queuedOnly = plan([queued]);
    expect(queuedOnly.markDone).toEqual([]);
    expect(queuedOnly.reopen).toEqual([]);
    expect(queuedOnly.primaryAction).toBeNull();

    const mixed = plan([
      active,
      done,
      snoozed,
      pinnedWorking,
      queued,
      triageOnly,
      readOnly,
      legacy,
    ]);
    expect(mixed.primaryAction).toBe("mark-done");
    expect(mixed.secondaryAction).toBe("snooze");
    expect(mixed.markDone.map((thread) => thread.id)).toEqual([
      "active",
      "snoozed",
      "pinned-working",
      "triage-only",
    ]);
    expect(mixed.reopen.map((thread) => thread.id)).toEqual(["done"]);
    expect(mixed.snooze.map((thread) => thread.id)).toEqual([
      "active",
      "done",
      "snoozed",
      "pinned-working",
      "queued",
      "triage-only",
    ]);
    expect(mixed.unsnooze.map((thread) => thread.id)).toEqual(["snoozed"]);
    expect(mixed.pin.map((thread) => thread.id)).toEqual(["active", "done", "snoozed", "queued"]);
    expect(mixed.unpin.map((thread) => thread.id)).toEqual(["pinned-working"]);
    expect(mixed.archive.map((thread) => thread.id)).toEqual([
      "active",
      "done",
      "snoozed",
      "queued",
      "legacy",
    ]);
    expect(mixed.markUnread.map((thread) => thread.id)).toEqual(["active", "done"]);
    expect(mixed.delete.map((thread) => thread.id)).toEqual([
      "active",
      "done",
      "snoozed",
      "pinned-working",
      "queued",
      "legacy",
    ]);
  });
});
