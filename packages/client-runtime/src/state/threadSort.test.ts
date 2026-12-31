import { EnvironmentId, ProjectId, RunId } from "@supaterm/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import {
  activeSortKeys,
  activeThreadSortKey,
  generateSpreadPinOrderKeys,
  lastActiveTime,
  pinOrderKeyBetween,
  planPinnedReorder,
  projectLastActiveTimes,
  resolveDoneThreadTimestamp,
  sortActiveThreadsByOrderKey,
  sortByLastActive,
  sortDoneThreads,
  sortThreads,
  type DoneThreadTimestampInput,
  type ThreadSortInput,
} from "./threadSort.ts";

type TestThread = { readonly id: string } & ThreadSortInput;

function makeThread(overrides: Partial<TestThread> = {}): TestThread {
  return {
    id: "thread-1",
    createdAt: "2026-03-09T10:00:00.000Z",
    updatedAt: "2026-03-09T10:00:00.000Z",
    messages: [],
    latestUserMessageAt: null,
    ...overrides,
  };
}

describe("resolveDoneThreadTimestamp", () => {
  it("prefers the persisted completion stamp over later activity", () => {
    expect(
      resolveDoneThreadTimestamp({
        doneAt: "2026-03-09T10:00:00.000Z",
        latestUserMessageAt: "2026-03-09T11:00:00.000Z",
        latestRun: null,
        updatedAt: "2026-03-09T12:00:00.000Z",
      }),
    ).toBe("2026-03-09T10:00:00.000Z");
  });
});

describe("sortDoneThreads", () => {
  const done = (input: {
    id: string;
    doneAt?: string | null;
    latestUserMessageAt?: string | null;
    latestRun?: DoneThreadTimestampInput["latestRun"];
    updatedAt?: string;
  }) => ({
    id: input.id,
    doneAt: input.doneAt ?? null,
    latestUserMessageAt: input.latestUserMessageAt ?? null,
    latestRun: input.latestRun ?? null,
    updatedAt: input.updatedAt ?? "2026-03-09T09:00:00.000Z",
  });

  it("orders by mark done time, most recently done first", () => {
    const sorted = sortDoneThreads([
      done({
        id: "done-first",
        doneAt: "2026-03-09T10:00:00.000Z",
        // Created/active later than the other thread: mark done time must win.
        latestUserMessageAt: "2026-03-09T09:59:00.000Z",
      }),
      done({
        id: "done-last",
        doneAt: "2026-03-09T12:00:00.000Z",
        latestUserMessageAt: "2026-03-09T08:00:00.000Z",
      }),
    ]);

    expect(sorted.map((thread) => thread.id)).toEqual(["done-last", "done-first"]);
  });

  it("counts a turn completion as activity for auto-done threads", () => {
    const sorted = sortDoneThreads([
      done({ id: "message-only", latestUserMessageAt: "2026-03-09T10:04:00.000Z" }),
      done({
        id: "completed-later",
        latestUserMessageAt: "2026-03-09T10:00:00.000Z",
        latestRun: {
          runId: RunId.make("run-1"),
          status: "completed",
          assistantMessageId: null,
          requestedAt: "2026-03-09T10:00:00.000Z",
          startedAt: "2026-03-09T10:00:00.000Z",
          completedAt: "2026-03-09T10:30:00.000Z",
        },
      }),
    ]);

    expect(sorted.map((thread) => thread.id)).toEqual(["completed-later", "message-only"]);
  });
});

describe("sortThreads", () => {
  it.each(["updated_at"] as const)(
    "preserves references, input order and descending id ties for %s",
    (sortOrder) => {
      const threads = Object.freeze([
        makeThread({ id: "a" }),
        makeThread({ id: "z" }),
        makeThread({ id: "invalid-a", createdAt: "invalid", updatedAt: "invalid" }),
        makeThread({ id: "invalid-z", createdAt: "invalid", updatedAt: "invalid" }),
      ]);
      const sorted = sortThreads(threads, sortOrder);
      expect(sorted).toEqual([threads[1], threads[0], threads[3], threads[2]]);
      expect(sorted[0]).toBe(threads[1]);
      expect(threads[0]?.id).toBe("a");
    },
  );

  it("orders last user message by what the user wrote, not agent messages in the user role", () => {
    const sorted = sortThreads(
      [
        makeThread({
          id: "agent-posted",
          latestUserAuthoredMessageAt: "2026-03-09T10:00:00.000Z",
          latestUserMessageAt: "2026-03-09T10:30:00.000Z",
        }),
        makeThread({
          id: "user-wrote",
          latestUserAuthoredMessageAt: "2026-03-09T10:10:00.000Z",
          latestUserMessageAt: "2026-03-09T10:10:00.000Z",
        }),
      ],
      "updated_at",
    );

    expect(sorted.map((thread) => thread.id)).toEqual(["user-wrote", "agent-posted"]);
  });
});

describe("planPinnedReorder with hidden rows", () => {
  it("materializes keyless rows without overwriting hidden slots", () => {
    const reserved = generateSpreadPinOrderKeys(6);
    const keysById = new Map<string, string | null>([
      ["a", null],
      ["b", null],
      ["c", null],
      ...reserved.map((key, i) => [`hidden-${i}`, key] as const),
    ]);
    const assignments = planPinnedReorder({ orderedIds: ["c", "a", "b"], keysById, movedId: "c" });
    expect(assignments.map(({ id }) => id)).toEqual(["c", "a", "b"]);
    const keys = assignments.map(({ orderKey }) => orderKey);
    expect(keys).toEqual([...keys].sort());
    expect(new Set(keys).size).toBe(3);
    expect(keys.every((key) => !reserved.includes(key))).toBe(true);
  });
});

describe("generateSpreadPinOrderKeys", () => {
  it.each([1, 676])("leaves unique, insertable keys for %i threads", (count) => {
    const keys = generateSpreadPinOrderKeys(count);
    expect(keys).toHaveLength(count);
    expect(new Set(keys).size).toBe(count);
    expect([...keys].sort()).toEqual(keys);
    for (let index = 0; index < keys.length; index += 1) {
      const before = keys[index - 1] ?? null;
      const after = keys[index]!;
      expect(after).toMatch(/^[a-z]*[b-z]$/);
      const between = pinOrderKeyBetween(before, after);
      expect(between).not.toBeNull();
      expect(between! < after).toBe(true);
      if (before !== null) expect(between! > before).toBe(true);
    }
  });
});

describe("sortActiveThreadsByOrderKey", () => {
  it("keeps new and reopened threads ahead of the saved order", () => {
    const sorted = sortActiveThreadsByOrderKey([
      {
        id: "arranged-first",
        createdAt: "2026-03-09T09:00:00.000Z",
        activeOrderKey: "f",
      },
      {
        id: "new",
        createdAt: "2026-03-09T11:00:00.000Z",
        activeOrderKey: null,
      },
      {
        id: "arranged-last",
        createdAt: "2026-03-09T12:00:00.000Z",
        reopenedAt: "2026-03-09T13:00:00.000Z",
        activeOrderKey: "t",
      },
      {
        id: "reopened",
        createdAt: "2026-03-01T09:00:00.000Z",
        reopenedAt: "2026-03-09T12:00:00.000Z",
      },
    ]);
    expect(sorted.map((thread) => thread.id)).toEqual([
      "reopened",
      "new",
      "arranged-first",
      "arranged-last",
    ]);
  });

  it("places an arranged thread between unarranged ones without arranging them", () => {
    const newer = { id: "newer", createdAt: "2026-03-09T12:00:00.000Z" };
    const older = { id: "older", createdAt: "2026-03-09T10:00:00.000Z", reopenedAt: null };
    const arranged = {
      id: "arranged",
      createdAt: "2026-03-01T09:00:00.000Z",
      activeOrderKey: pinOrderKeyBetween(activeThreadSortKey(newer), activeThreadSortKey(older)),
    };
    const brandNew = { id: "brand-new", createdAt: "2026-03-10T09:00:00.000Z" };
    const saved = { id: "saved", createdAt: "2026-03-11T09:00:00.000Z", activeOrderKey: "b" };
    expect(
      sortActiveThreadsByOrderKey([saved, older, arranged, newer, brandNew]).map(
        (thread) => thread.id,
      ),
    ).toEqual(["brand-new", "newer", "arranged", "older", "saved"]);
  });

  it("keeps moves inside a group when the group's first member settles", () => {
    const group = { id: "g", name: "G" };
    const at = (day: number) => `2026-06-0${day}T09:00:00.000Z`;
    const a = { id: "a", createdAt: at(1), group };
    const b = { id: "b", createdAt: at(2), group };
    const c = { id: "c", createdAt: at(3), group };
    const d = { id: "d", createdAt: at(4), group };
    const listed = activeSortKeys([a, b, c, d]);
    const movedB = {
      ...b,
      activeOrderKey: pinOrderKeyBetween(null, listed.get(a)!)!,
      activeOrderAt: at(8),
    };
    const movedD = {
      ...d,
      activeOrderKey: pinOrderKeyBetween(movedB.activeOrderKey, listed.get(a)!)!,
      activeOrderAt: at(8),
    };
    expect(sortActiveThreadsByOrderKey([a, movedB, c, movedD]).map((thread) => thread.id)).toEqual([
      "b",
      "d",
      "a",
      "c",
    ]);

    const settledA = { ...a, doneOverride: "done" as const };
    expect(
      sortActiveThreadsByOrderKey([movedB, c, movedD], undefined, [
        settledA,
        movedB,
        c,
        movedD,
      ]).map((thread) => thread.id),
    ).toEqual(["b", "d", "c"]);
  });
});

describe("project activity", () => {
  it("takes the newest unarchived thread and keeps projects without one last", () => {
    const environmentId = EnvironmentId.make("mac");
    const thread = (project: string, latestUserMessageAt: string, archivedAt: string | null) => ({
      ...makeThread({ latestUserMessageAt }),
      environmentId,
      projectId: ProjectId.make(project),
      archivedAt,
    });
    const times = projectLastActiveTimes([
      thread("old", "2026-01-01T00:00:00.000Z", null),
      thread("busy", "2026-02-01T00:00:00.000Z", null),
      thread("busy", "2026-03-01T00:00:00.000Z", null),
      thread("archived", "2026-04-01T00:00:00.000Z", "2026-04-02T00:00:00.000Z"),
    ]);
    const rows = ["archived", "old", "busy"].map((project) => ({
      project,
      lastActive: lastActiveTime(times, [{ environmentId, projectId: ProjectId.make(project) }]),
    }));
    const order = (direction: "ascending" | "descending") =>
      sortByLastActive(rows, direction).map((row) => row.project);
    expect(rows[2]?.lastActive).toBe(Date.parse("2026-03-01T00:00:00.000Z"));
    expect(order("descending")).toEqual(["busy", "old", "archived"]);
    expect(order("ascending")).toEqual(["old", "busy", "archived"]);
  });
});
