import { assert, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { OrchestrationProjectShell } from "@supaterm/contracts/orchestrationProject";
import type {
  OrchestrationV2ShellStreamItem,
  OrchestrationV2ThreadShell,
} from "@supaterm/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { OrchestratorProjectionError } from "./orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "./orchestration-v2/ProjectStore.ts";
import * as ThreadManagement from "./orchestration-v2/ThreadManagementService.ts";
import * as OrchestrationEventStore from "./persistence/OrchestrationEventStore.ts";
import * as SqlitePersistence from "./persistence/Sqlite.ts";
import * as ProjectEnrichment from "./project/ProjectEnrichmentService.ts";
import * as ProjectService from "./project/ProjectService.ts";
import { liveThreadShell } from "./mcp/McpToolAccess.testkit.ts";
import { insertOrchestrationEventRow } from "./persistence/orchestrationEventRows.testkit.ts";
import { subscribeOrchestrationV2Shell } from "./ws.ts";

const ReplayTestLayer = OrchestrationEventStore.layer.pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
);

const resumeShellFixture = (
  id: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell => ({ ...liveThreadShell(ThreadId.make(id)), ...overrides });

const resumeProjectFixture = (id: string): OrchestrationProjectShell => ({
  id: ProjectId.make(id),
  title: id,
  workspaceRoot: `/tmp/${id}`,
  defaultModelSelection: null,
  scripts: [],
  createdAt: "2026-01-05T00:00:00.000Z",
  updatedAt: "2026-01-05T00:00:00.000Z",
});

const insertResumeEvent = (aggregateKind: "project" | "thread", streamId: string) =>
  insertOrchestrationEventRow({ aggregateKind, streamId });

// Collect a resume through the real handler and event store; shells and projects are fixtures.
const collectShellResume = Effect.fnUntraced(function* (input: {
  readonly afterSequence?: number;
  readonly requestCompletionMarker?: boolean;
  readonly shells?: ReadonlyMap<string, OrchestrationV2ThreadShell | null>;
  readonly projects?: ReadonlyMap<string, OrchestrationProjectShell>;
  readonly snapshotThreads?: ReadonlyArray<OrchestrationV2ThreadShell>;
  readonly take?: number;
  readonly shellReads?: Array<string>;
  readonly batchFails?: boolean;
  readonly acceptShellDeltas?: boolean;
  readonly afterSynchronized?: Effect.Effect<void, never, SqlClient.SqlClient>;
}) {
  const updates = yield* PubSub.unbounded<never>();
  const afterSynchronized = input.afterSynchronized;
  const items = yield* subscribeOrchestrationV2Shell({
    ...(input.afterSequence === undefined ? {} : { afterSequence: input.afterSequence }),
    ...(input.requestCompletionMarker === false ? {} : { requestCompletionMarker: true }),
    ...(input.acceptShellDeltas === true ? { acceptShellDeltas: true } : {}),
  }).pipe(
    Effect.flatMap((stream) =>
      (afterSynchronized === undefined
        ? stream
        : stream.pipe(
            Stream.tap((item) => (item.kind === "synchronized" ? afterSynchronized : Effect.void)),
          )
      ).pipe(
        input.take === undefined
          ? Stream.takeUntil((item) => item.kind === "synchronized")
          : Stream.take(input.take),
        Stream.runCollect,
      ),
    ),
    Effect.provide(
      Layer.mergeAll(
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadShell: (threadId) =>
            Effect.sync(() => {
              input.shellReads?.push(threadId);
              return input.shells?.get(threadId) ?? null;
            }),
          getShellSnapshot: (options) =>
            Effect.suspend(() => {
              const threadIds = options?.threadIds ?? [];
              input.shellReads?.push(threadIds.join(","));
              if (input.batchFails === true) {
                return Effect.fail(
                  new OrchestratorProjectionError({ threadId: ThreadId.make("thread:shell") }),
                );
              }
              const shells = threadIds.flatMap((threadId) => input.shells?.get(threadId) ?? []);
              return Effect.succeed({
                schemaVersion: 1,
                snapshotSequence: 0,
                threads: shells.filter((shell) => shell.archivedAt === null),
                archivedThreads: shells.filter((shell) => shell.archivedAt !== null),
              });
            }),
          listActiveSubagentThreadIds: () => Effect.succeed([]),
          readShellSnapshot: () =>
            Effect.succeed(
              Effect.succeed({
                schemaVersion: 1,
                snapshotSequence: 0,
                threads: input.snapshotThreads ?? [],
                archivedThreads: [],
              }),
            ),
        }),
        Layer.mock(ProjectStore.ProjectStoreV2)({}),
        Layer.mock(ProjectService.ProjectService)({
          listShells: () => Effect.succeed(Array.from(input.projects?.values() ?? [])),
          getShell: (projectId) =>
            Effect.succeed(Option.fromUndefinedOr(input.projects?.get(projectId))),
        }),
        Layer.mock(ProjectEnrichment.ProjectEnrichmentService)({
          subscribeChanges: PubSub.subscribe(updates),
          getAvailable: () =>
            Effect.succeed({
              repositoryIdentity: null,
              faviconPath: null,
              repositoryIdentityResolved: false,
            }),
        }),
      ),
    ),
    Effect.scoped,
  );
  return Array.from(items);
});

const describeResumeItem = (item: OrchestrationV2ShellStreamItem) => {
  switch (item.kind) {
    case "thread.updated":
      return `${item.kind} ${item.thread.id} @${item.sequence}`;
    case "thread.removed":
    case "thread.patched":
      return `${item.kind} ${item.threadId} @${item.sequence}`;
    case "project.updated":
      return `${item.kind} ${item.project.id} @${item.sequence}`;
    case "project.removed":
      return `${item.kind} ${item.projectId} @${item.sequence}`;
    case "snapshot":
      return `snapshot ${item.snapshot.threads.length} threads @${item.snapshot.snapshotSequence}`;
    default:
      return item.kind;
  }
};

it.live("shell resume past a thousand events sends each changed thread once", () =>
  Effect.gen(function* () {
    const cursor = yield* insertResumeEvent("thread", "thread:quiet");
    const latest = new Map<string, number>();
    for (let index = 0; index < 1_500; index++) {
      const threadId = `thread:busy-${index % 3}`;
      latest.set(threadId, yield* insertResumeEvent("thread", threadId));
    }
    latest.set("project:edited", yield* insertResumeEvent("project", "project:edited"));
    const shells = new Map(
      ["thread:busy-0", "thread:busy-1", "thread:busy-2", "thread:quiet"].map(
        (id) => [id, resumeShellFixture(id)] as const,
      ),
    );
    const projects = new Map([["project:edited", resumeProjectFixture("project:edited")]]);

    const items = yield* collectShellResume({ afterSequence: cursor, shells, projects });

    assert.deepEqual(items.map(describeResumeItem), [
      `thread.updated thread:busy-0 @${latest.get("thread:busy-0")}`,
      `thread.updated thread:busy-1 @${latest.get("thread:busy-1")}`,
      `thread.updated thread:busy-2 @${latest.get("thread:busy-2")}`,
      `project.updated project:edited @${latest.get("project:edited")}`,
      "synchronized",
    ]);
  }).pipe(Effect.provide(Layer.fresh(ReplayTestLayer))),
);

it.live("shell resume removes deleted and archived threads and deleted projects", () =>
  Effect.gen(function* () {
    const cursor = yield* insertResumeEvent("thread", "thread:kept");
    const kept = yield* insertResumeEvent("thread", "thread:kept");
    const deleted = yield* insertResumeEvent("thread", "thread:deleted");
    const archived = yield* insertResumeEvent("thread", "thread:archived");
    const project = yield* insertResumeEvent("project", "project:deleted");
    const shells = new Map<string, OrchestrationV2ThreadShell | null>([
      ["thread:kept", resumeShellFixture("thread:kept")],
      ["thread:deleted", null],
      [
        "thread:archived",
        resumeShellFixture("thread:archived", {
          archivedAt: DateTime.makeUnsafe("2026-01-05T00:00:00.000Z"),
        }),
      ],
    ]);

    const expected = [
      `thread.updated thread:kept @${kept}`,
      `thread.removed thread:deleted @${deleted}`,
      `thread.removed thread:archived @${archived}`,
      `project.removed project:deleted @${project}`,
      "synchronized",
    ];

    const batchedReads: Array<string> = [];
    const batched = yield* collectShellResume({
      afterSequence: cursor,
      shells,
      shellReads: batchedReads,
    });
    assert.deepEqual(batched.map(describeResumeItem), expected);
    assert.deepEqual(batchedReads, ["thread:kept,thread:deleted,thread:archived"]);

    const fallbackReads: Array<string> = [];
    const fallback = yield* collectShellResume({
      afterSequence: cursor,
      shells,
      shellReads: fallbackReads,
      batchFails: true,
    });
    assert.deepEqual(fallback.map(describeResumeItem), expected);
    assert.deepEqual(fallbackReads, [
      "thread:kept,thread:deleted,thread:archived",
      "thread:kept",
      "thread:deleted",
      "thread:archived",
    ]);
  }).pipe(Effect.provide(Layer.fresh(ReplayTestLayer))),
);

it.live("shell resume refetches projects whose events this build does not know", () =>
  Effect.gen(function* () {
    const cursor = yield* insertResumeEvent("thread", "thread:only");
    const future = yield* insertOrchestrationEventRow({
      aggregateKind: "project",
      streamId: "project:future",
      eventType: "project.from-a-newer-build",
      payload: '{"unreadable":true}',
    });
    const projects = new Map([["project:future", resumeProjectFixture("project:future")]]);

    const items = yield* collectShellResume({ afterSequence: cursor, projects });

    assert.deepEqual(items.map(describeResumeItem), [
      `project.updated project:future @${future}`,
      "synchronized",
    ]);
  }).pipe(Effect.provide(Layer.fresh(ReplayTestLayer))),
);

it.live("shell resume past a million sequences sends a snapshot without scanning them", () =>
  Effect.gen(function* () {
    const cursor = yield* insertResumeEvent("thread", "thread:only");
    const head = yield* insertOrchestrationEventRow({
      aggregateKind: "thread",
      streamId: "thread:only",
      sequence: cursor + 1_000_001,
    });

    const items = yield* collectShellResume({
      afterSequence: cursor,
      snapshotThreads: [resumeShellFixture("thread:only")],
    });

    assert.deepEqual(items.map(describeResumeItem), [
      `snapshot 1 threads @${head}`,
      "synchronized",
    ]);
  }).pipe(Effect.provide(Layer.fresh(ReplayTestLayer))),
);

it.live("shell resume sends a snapshot once more than 500 threads changed", () =>
  Effect.gen(function* () {
    const cursor = yield* insertResumeEvent("thread", "thread:before");
    for (let index = 0; index < 501; index++) {
      yield* insertResumeEvent("thread", `thread:many-${index}`);
    }
    const head = yield* insertResumeEvent("thread", "thread:many-0");
    const snapshotThreads = [resumeShellFixture("thread:many-0")];

    const overCap = yield* collectShellResume({ afterSequence: cursor, snapshotThreads });
    assert.deepEqual(overCap.map(describeResumeItem), [
      `snapshot 1 threads @${head}`,
      "synchronized",
    ]);

    const shells = new Map([["thread:many-0", resumeShellFixture("thread:many-0")]]);
    const underCap = yield* collectShellResume({ afterSequence: head - 1, shells });
    assert.deepEqual(underCap.map(describeResumeItem), [
      `thread.updated thread:many-0 @${head}`,
      "synchronized",
    ]);
  }).pipe(Effect.provide(Layer.fresh(ReplayTestLayer))),
);

it.live("shell resume from a cursor ahead of this database sends a snapshot", () =>
  Effect.gen(function* () {
    const head = yield* insertResumeEvent("thread", "thread:only");
    const items = yield* collectShellResume({
      afterSequence: head + 10,
      snapshotThreads: [resumeShellFixture("thread:only")],
    });
    assert.deepEqual(items.map(describeResumeItem), [
      `snapshot 1 threads @${head}`,
      "synchronized",
    ]);
  }).pipe(Effect.provide(Layer.fresh(ReplayTestLayer))),
);

it.live("shell resume at the head only confirms synchronization", () =>
  Effect.gen(function* () {
    const head = yield* insertResumeEvent("thread", "thread:only");
    const items = yield* collectShellResume({ afterSequence: head });
    assert.deepEqual(items.map(describeResumeItem), ["synchronized"]);
  }).pipe(Effect.provide(Layer.fresh(ReplayTestLayer))),
);

it.live("shell resume without a completion marker sends the same changes to older clients", () =>
  Effect.gen(function* () {
    const cursor = yield* insertResumeEvent("thread", "thread:a");
    for (let index = 0; index < 1_200; index++) {
      yield* insertResumeEvent("thread", index % 2 === 0 ? "thread:a" : "thread:b");
    }
    const shells = new Map(
      ["thread:a", "thread:b"].map((id) => [id, resumeShellFixture(id)] as const),
    );
    const items = yield* collectShellResume({
      afterSequence: cursor,
      requestCompletionMarker: false,
      shells,
      take: 2,
    });
    assert.deepEqual(
      items.map((item) => item.kind),
      ["thread.updated", "thread.updated"],
    );
  }).pipe(Effect.provide(Layer.fresh(ReplayTestLayer))),
);

it.live.each(["replayed rows", "a resume snapshot"] as const)(
  "shell resume with shell deltas sends %s in full, then patches",
  (resume) =>
    Effect.gen(function* () {
      const store = yield* OrchestrationEventStore.OrchestrationEventStore;
      const threadId = ThreadId.make("thread:delta");
      const cursor = yield* insertResumeEvent("thread", threadId);
      const head = yield* insertResumeEvent("thread", threadId);
      const before = resumeShellFixture(threadId, { title: "Before" });
      const shells = new Map([[String(threadId), before]]);
      let live = 0;
      const items = yield* collectShellResume({
        afterSequence: resume === "replayed rows" ? cursor : head + 10,
        acceptShellDeltas: true,
        shells,
        snapshotThreads: [before],
        take: 3,
        afterSynchronized: Effect.gen(function* () {
          shells.set(threadId, resumeShellFixture(threadId, { title: "After" }));
          live = yield* insertResumeEvent("thread", threadId);
          yield* store.publishCommitted(
            yield* store
              .readApplicationEvents({ afterSequence: head, throughSequence: live })
              .pipe(Stream.runCollect),
          );
        }).pipe(Effect.orDie),
      });

      assert.deepEqual(items.map(describeResumeItem), [
        resume === "replayed rows"
          ? `thread.updated ${threadId} @${head}`
          : `snapshot 1 threads @${head}`,
        "synchronized",
        `thread.patched ${threadId} @${live}`,
      ]);
      assert.deepEqual(items[2], {
        kind: "thread.patched",
        sequence: live,
        location: "active",
        threadId,
        patch: { title: "After" },
      });
    }).pipe(Effect.provide(Layer.fresh(ReplayTestLayer))),
);
