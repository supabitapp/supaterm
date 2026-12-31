import { describe, expect, it } from "vite-plus/test";
import { ThreadId } from "@supaterm/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";

import {
  deriveThreadRelationshipGraph,
  immediateThreadRelationships,
  orderWebThreadLineageRows,
  selectLatestSubagentsByChildThread,
  subagentChildTitles,
  threadRelationshipRowStatus,
} from "./threadRelationships.ts";

describe("thread relationships", () => {
  it.each([["running", "completed"]])(
    "keeps parent %s independent of child %s",
    (parentStatus, childStatus) => {
      const parent = ThreadId.make("parent");
      const child = ThreadId.make("child");
      const graph = deriveThreadRelationshipGraph({
        threads: [
          {
            id: parent,
            activityRunStatus: parentStatus,
            status: "cancelled",
            lineage: { parentThreadId: null },
          },
          {
            id: child,
            activityRunStatus: childStatus,
            lineage: { parentThreadId: parent, relationshipToParent: "fork" },
          },
        ] as never,
        projection: null,
      });
      expect(
        threadRelationshipRowStatus(graph, immediateThreadRelationships(graph, child)[0]!),
      ).toBe(parentStatus);
      expect(
        threadRelationshipRowStatus(graph, immediateThreadRelationships(graph, parent)[0]!),
      ).toBe(childStatus);
    },
  );

  it.each(["fork", "subagent"] as const)(
    "keeps the parent edge of an opened %s omitted from the shell",
    (relationshipToParent) => {
      const parent = ThreadId.make("parent");
      const child = ThreadId.make("omitted-child");
      const projection = {
        thread: {
          id: child,
          forkedFrom:
            relationshipToParent === "fork"
              ? { type: "run", threadId: parent, runId: "source-run" }
              : null,
          lineage: { rootThreadId: parent, parentThreadId: parent, relationshipToParent },
        },
        subagents: [],
        contextTransfers: [],
      } as never;
      const graph = deriveThreadRelationshipGraph({ threads: [], projection });
      expect(immediateThreadRelationships(graph, child)).toEqual([
        expect.objectContaining({
          threadId: parent,
          edge: expect.objectContaining({
            sourceThreadId: parent,
            targetThreadId: child,
            kind: relationshipToParent,
          }),
        }),
      ]);
    },
  );

  it("combines subagent and transfer edges with archived shell state", () => {
    const parent = ThreadId.make("thread-parent");
    const child = ThreadId.make("thread-child");
    const transferTarget = ThreadId.make("thread-transfer");
    const graph = deriveThreadRelationshipGraph({
      threads: [
        {
          id: parent,
          title: "Parent",
          status: "completed",
          archivedAt: null,
          forkedFrom: null,
          lineage: { rootThreadId: parent, parentThreadId: null, relationshipToParent: null },
        },
        {
          id: child,
          title: "Subagent",
          status: "completed",
          archivedAt: "2026-06-24T00:00:00.000Z",
          forkedFrom: null,
          lineage: {
            rootThreadId: parent,
            parentThreadId: parent,
            relationshipToParent: "subagent",
          },
        },
      ] as never,
      projection: {
        thread: { id: parent },
        subagents: [{ childThreadId: child, status: "completed" }],
        contextTransfers: [
          {
            sourceThreadId: child,
            targetThreadId: transferTarget,
            status: "completed",
          },
        ],
      } as never,
    });

    expect(graph.nodes.get(child)?.thread?.archivedAt).not.toBeNull();
    expect(graph.nodes.get(transferTarget)?.missing).toBe(true);
    expect(graph.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sourceThreadId: parent,
          targetThreadId: child,
          kind: "subagent",
        }),
        expect.objectContaining({
          sourceThreadId: child,
          targetThreadId: transferTarget,
          kind: "transfer",
        }),
      ]),
    );
  });
});

const current = ThreadId.make("thread-current");

describe("subagentChildTitles", () => {
  it("names delegated and workflow children, untitled ones as empty", () => {
    const titles = subagentChildTitles([
      { childThreadId: ThreadId.make("review"), title: "Correctness review", workflow: undefined },
      { childThreadId: ThreadId.make("untitled"), title: null, workflow: undefined },
      { childThreadId: null, title: "Never started", workflow: undefined },
      {
        childThreadId: null,
        title: "Fan out",
        workflow: {
          agents: [
            { label: "Audit server", childThreadId: ThreadId.make("audit") },
            { label: "Queued", childThreadId: undefined },
          ],
        } as never,
      },
    ]);
    expect([...titles]).toEqual([
      ["review", "Correctness review"],
      ["untitled", ""],
      ["audit", "Audit server"],
    ]);
  });
});

describe("web thread lineage ordering", () => {
  it("keeps new and returning agents in place as their thread shells arrive", () => {
    const first = ThreadId.make("a");
    const newest = ThreadId.make("b");
    const earlier = DateTime.makeUnsafe("2026-06-01T10:00:00Z");
    const later = DateTime.makeUnsafe("2026-06-01T10:01:00Z");
    const followup = DateTime.makeUnsafe("2026-06-01T10:02:00Z");
    const subagents = [
      { childThreadId: first, status: "running", startedAt: followup },
      { childThreadId: newest, status: "running", startedAt: later },
      { childThreadId: first, status: "completed", startedAt: earlier },
    ];
    const lineage = { parentThreadId: current, relationshipToParent: "subagent" };
    const a = { id: first, createdAt: earlier, lineage };
    const b = { id: newest, createdAt: later, lineage };
    for (const threads of [[], [a], [b], [a, b]]) {
      const graph = deriveThreadRelationshipGraph({
        threads: threads as never,
        projection: {
          thread: { id: current, lineage: { parentThreadId: null } },
          subagents,
          contextTransfers: [],
        } as never,
      });
      const rows = orderWebThreadLineageRows({
        graph,
        currentThreadId: current,
        rows: immediateThreadRelationships(graph, current),
        subagents,
      });
      expect(rows.map((row) => row.threadId)).toEqual([newest, first]);
    }
  });

  it("prefers a newer pending follow-up over a completed task, but keeps a running task over a queued follow-up stamped later", () => {
    const childA = ThreadId.make("thread-child-followup");
    const childB = ThreadId.make("thread-child-running");
    const earlier = DateTime.makeUnsafe("2026-06-01T10:00:00.000Z");
    const later = DateTime.makeUnsafe("2026-06-01T10:05:00.000Z");

    const selected = selectLatestSubagentsByChildThread([
      {
        id: "pending-after-completed",
        childThreadId: childA,
        status: "pending",
        startedAt: null,
        updatedAt: later,
      },
      {
        id: "completed-older",
        childThreadId: childA,
        status: "completed",
        startedAt: earlier,
        updatedAt: earlier,
      },
      {
        id: "queued-behind-running",
        childThreadId: childB,
        status: "pending",
        startedAt: later,
        updatedAt: later,
      },
      {
        id: "still-running",
        childThreadId: childB,
        status: "running",
        startedAt: earlier,
        updatedAt: earlier,
      },
    ]);

    expect(selected.get(childA)?.id).toBe("pending-after-completed");
    expect(selected.get(childB)?.id).toBe("still-running");

    const graph = deriveThreadRelationshipGraph({
      threads: [],
      projection: {
        thread: {
          id: current,
          forkedFrom: null,
          lineage: { rootThreadId: current, parentThreadId: null, relationshipToParent: null },
        },
        subagents: [
          {
            childThreadId: childA,
            status: "pending",
            startedAt: null,
            updatedAt: later,
          },
          {
            childThreadId: childA,
            status: "completed",
            startedAt: earlier,
            updatedAt: earlier,
          },
          {
            childThreadId: childB,
            status: "pending",
            startedAt: later,
            updatedAt: later,
          },
          {
            childThreadId: childB,
            status: "running",
            startedAt: earlier,
            updatedAt: earlier,
          },
        ],
        contextTransfers: [],
      } as never,
    });
    expect(graph.edges).toEqual([
      {
        sourceThreadId: current,
        targetThreadId: childA,
        kind: "subagent",
        status: "pending",
      },
      {
        sourceThreadId: current,
        targetThreadId: childB,
        kind: "subagent",
        status: "running",
      },
    ]);
  });
});
