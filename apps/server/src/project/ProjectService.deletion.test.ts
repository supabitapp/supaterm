import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  NodeId,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
} from "@supaterm/contracts/baseSchemas";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerConfig from "../config.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as EventStore from "../orchestration-v2/EventStore.ts";
import * as IdAllocator from "@supaterm/provider-core/server/IdAllocator";
import { makeThread, threadCreatedEvent } from "../../testkit/PersistenceFixtures.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ThreadCommandExecutor from "../orchestration-v2/ThreadCommandExecutor.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectSettingsOverrideSweep from "../provider/ProjectSettingsOverrideSweep.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as ProjectEnrichmentService from "./ProjectEnrichmentService.ts";
import * as ProjectFaviconResolver from "./ProjectFaviconResolver.ts";
import * as ProjectService from "./ProjectService.ts";
import * as RepositoryIdentityResolver from "./RepositoryIdentityResolver.ts";

const layerEventPersistence = EventSink.layer.pipe(
  Layer.provideMerge(
    Layer.merge(
      EventStore.layer,
      ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest)),
    ),
  ),
);
const layerServices = Layer.mergeAll(
  layerEventPersistence,
  ProjectStore.layer,
  IdAllocator.layer,
  ThreadCommandExecutor.layer,
  Layer.succeed(WorkspacePaths.WorkspacePaths, {
    normalizeWorkspaceRoot: (workspaceRoot) => Effect.succeed(workspaceRoot),
    resolveRelativePathWithinRoot: ({ workspaceRoot, relativePath }) =>
      Effect.succeed({ absolutePath: `${workspaceRoot}/${relativePath}`, relativePath }),
  }),
).pipe(
  Layer.provideMerge(
    ProjectEnrichmentService.layer.pipe(
      Layer.provide(
        Layer.merge(
          Layer.succeed(RepositoryIdentityResolver.RepositoryIdentityResolver, {
            resolve: () => Effect.succeed(null),
          }),
          Layer.succeed(ProjectFaviconResolver.ProjectFaviconResolver, {
            invalidate: () => Effect.void,
            resolveIcon: () => Effect.succeed(null),
          }),
        ),
      ),
    ),
  ),
  Layer.provideMerge(NodeCrypto.layerSecureRandom),
);
const layerServicesTest = Layer.merge(layerServices, ServerSettings.layerTest());
const layerDatabase = SqlitePersistence.layerMemory.pipe(
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "project-deletion-test-" })),
  Layer.provideMerge(NodeServices.layer),
);

const seedProject = Effect.fn("ProjectDeletionTest.seedProject")(function* (projectId: ProjectId) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO projection_projects (
      project_id, title, workspace_root, default_model_selection_json,
      scripts_json, created_at, updated_at, deleted_at
    ) VALUES (
      ${projectId}, 'Deletion test', ${`/work/${projectId}`}, NULL,
      '[]', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', NULL
    )
  `;
});

function nativeThreadCreated(projectId: ProjectId, threadId: ThreadId) {
  return threadCreatedEvent(
    `created:${threadId}`,
    makeThread(threadId, DateTime.makeUnsafe("2026-01-01T00:00:00.000Z"), {
      projectId,
      title: threadId,
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
    }),
  );
}

it.effect("retries a partial project deletion without repeating child events or cleanup", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const projectId = ProjectId.make("project:partial-deletion");
    const threadIds = [ThreadId.make("thread:delete-a"), ThreadId.make("thread:delete-b")] as const;
    const commandId = CommandId.make("command:partial-project-delete");
    yield* seedProject(projectId);
    yield* TestClock.setTime(Date.parse("2026-09-04T12:00:00.000Z"));

    yield* Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      yield* eventSink.write({
        events: threadIds.map((threadId) => nativeThreadCreated(projectId, threadId)),
      });
      const attempts: ThreadId[] = [];
      const failingEventSink = EventSink.EventSinkV2.of({
        ...eventSink,
        commitCommand: Effect.fn("ProjectDeletionTest.failSecondChild")(function* (
          input: Parameters<EventSink.EventSinkV2Shape["commitCommand"]>[0],
        ) {
          attempts.push(input.threadId);
          if (attempts.length === 2) {
            return yield* new EventSink.EventSinkWriteError({
              commandId: input.commandId,
              eventCount: input.events.length,
              cause: new Error("Injected failure for the second child"),
            });
          }
          return yield* eventSink.commitCommand(input);
        }),
      });
      const service = yield* ProjectService.make.pipe(
        Effect.provideService(EventSink.EventSinkV2, failingEventSink),
      );
      const input = { commandId, projectId, force: true };
      const failure = yield* service.delete(input).pipe(Effect.flip);
      assert.instanceOf(failure, ProjectService.ProjectOperationError);
      if (failure._tag !== "ProjectOperationError") return assert.fail("Expected a child failure");
      assert.equal(failure.operation, "delete-thread");
      assert.lengthOf(attempts, 2);
      const firstThreadId = attempts[0] ?? assert.fail("The first child was not attempted");
      const failedThreadId = attempts[1] ?? assert.fail("The second child was not attempted");
      assert.notEqual(firstThreadId, failedThreadId);
      assert.isTrue(Option.isSome(yield* service.getById(projectId)));
      assert.isNotNull((yield* projections.getThreadProjection(firstThreadId)).thread.deletedAt);
      assert.isNull((yield* projections.getThreadProjection(failedThreadId)).thread.deletedAt);

      const readDeletions = sql<{
        readonly sequence: number;
        readonly stream_id: string;
        readonly command_id: string;
        readonly event_type: string;
      }>`
        SELECT sequence, stream_id, command_id, event_type
        FROM orchestration_events
        WHERE event_type IN ('thread.deleted', 'project.deleted')
          AND stream_id IN (${threadIds[0]}, ${threadIds[1]}, ${projectId})
        ORDER BY sequence ASC
      `;
      const readCleanup = sql<{
        readonly effect_id: string;
        readonly thread_id: string;
        readonly command_id: string;
        readonly effect_type: string;
      }>`
        SELECT effect_id, thread_id, command_id, effect_type
        FROM orchestration_v2_effect_outbox
        WHERE thread_id IN (${threadIds[0]}, ${threadIds[1]})
        ORDER BY effect_id ASC
      `;
      const partialEvents = yield* readDeletions;
      const partialCleanup = yield* readCleanup;
      assert.lengthOf(partialEvents, 1);
      assert.equal(partialEvents[0]?.stream_id, firstThreadId);
      assert.equal(partialEvents[0]?.event_type, "thread.deleted");
      assert.deepEqual(
        partialCleanup.map((effect) => [effect.thread_id, effect.effect_type]),
        [
          [firstThreadId, "preview.cleanup"],
          [firstThreadId, "scheduled-tasks.cleanup"],
          [firstThreadId, "terminal.cleanup"],
          [firstThreadId, "thread-content.purge"],
        ],
      );

      const deletedProject = yield* service.delete(input);
      assert.isNotNull(deletedProject.deletedAt);
      assert.isTrue(Option.isNone(yield* service.getById(projectId)));
      assert.deepEqual(attempts, [firstThreadId, failedThreadId, failedThreadId]);
      for (const threadId of threadIds) {
        assert.isNotNull((yield* projections.getThreadProjection(threadId)).thread.deletedAt);
      }
      const finalEvents = yield* readDeletions;
      assert.deepEqual(
        finalEvents.map((event) => [event.stream_id, event.event_type]),
        [
          [firstThreadId, "thread.deleted"],
          [failedThreadId, "thread.deleted"],
          [projectId, "project.deleted"],
        ],
      );
      assert.deepEqual(finalEvents[0], partialEvents[0]);
      assert.equal(finalEvents[2]?.command_id, commandId);
      const finalCleanup = yield* readCleanup;
      assert.lengthOf(finalCleanup, 8);
      assert.deepEqual(
        finalCleanup.filter((effect) => effect.thread_id === firstThreadId),
        partialCleanup,
      );
      for (const threadId of threadIds) {
        const expectedCommandId = `${commandId}:delete-thread:${threadId}`;
        assert.deepEqual(
          finalCleanup.filter((effect) => effect.thread_id === threadId),
          [
            {
              effect_id: `effect:${expectedCommandId}:preview.cleanup`,
              thread_id: threadId,
              command_id: expectedCommandId,
              effect_type: "preview.cleanup",
            },
            {
              effect_id: `effect:${expectedCommandId}:scheduled-tasks.cleanup`,
              thread_id: threadId,
              command_id: expectedCommandId,
              effect_type: "scheduled-tasks.cleanup",
            },
            {
              effect_id: `effect:${expectedCommandId}:terminal.cleanup`,
              thread_id: threadId,
              command_id: expectedCommandId,
              effect_type: "terminal.cleanup",
            },
            {
              effect_id: `effect:${expectedCommandId}:thread-content.purge`,
              thread_id: threadId,
              command_id: expectedCommandId,
              effect_type: "thread-content.purge",
            },
          ],
        );
      }
    }).pipe(Effect.provide(layerServicesTest));
  }).pipe(Effect.provide(layerDatabase)),
);

it.effect.each([
  { policy: "no", worktreeCleanup: undefined },
  { policy: "its off", worktreeCleanup: { mode: "off" } as const },
])(
  "clears a deleted project's settings overrides, keeping $policy worktree cleanup policy, so a machine-disabled instance cannot stay alive",
  ({ worktreeCleanup }) =>
    Effect.gen(function* () {
      const projectId = ProjectId.make("project:overrides-cleanup");
      const instanceId = ProviderInstanceId.make("codex_work");
      yield* seedProject(projectId);

      yield* Effect.gen(function* () {
        const service = yield* ProjectService.make;
        const serverSettings = yield* ServerSettings.ServerSettingsService;
        const fileSystem = yield* FileSystem.FileSystem;
        const { secretsDir } = yield* ServerConfig.ServerConfig;
        const projectSecrets = fileSystem
          .readDirectory(secretsDir)
          .pipe(Effect.map((names) => names.filter((name) => name.startsWith("mcp-project-"))));
        const tools = {
          disabledSkills: { review: true },
          mcpServers: {
            tracker: {
              enabled: true,
              transport: {
                type: "stdio" as const,
                command: "tracker",
                args: [],
                env: [{ name: "TOKEN", value: "test-value", sensitive: true }],
              },
            },
          },
        };
        yield* serverSettings.updateSettings({
          projectSettingsOverrides: {
            [projectId]: {
              providerInstances: { [instanceId]: { enabled: true } },
              defaultAutoPull: true,
              ...tools,
              ...(worktreeCleanup === undefined ? {} : { worktreeCleanup }),
            },
          },
        });

        assert.lengthOf(yield* projectSecrets, 1);
        yield* service.delete({
          commandId: CommandId.make("command:overrides-cleanup:project-delete"),
          projectId,
        });

        assert.deepEqual(yield* projectSecrets, []);
        const entry = (yield* serverSettings.getSettings).projectSettingsOverrides[projectId];
        if (worktreeCleanup === undefined) {
          assert.isUndefined(entry);
        } else {
          assert.deepStrictEqual(entry, { worktreeCleanup, providerInstances: {} });
        }

        const liveProjectId = ProjectId.make("project:still-live");
        const missingProjectId = ProjectId.make("project:missing");
        yield* seedProject(liveProjectId);
        // Older deletions or interrupted best-effort cleanup can leave the original overrides on restart.
        yield* serverSettings.updateSettings({
          projectSettingsOverrides: {
            [projectId]: {
              providerInstances: { [instanceId]: { enabled: true } },
              defaultAutoPull: true,
              ...tools,
              ...(worktreeCleanup === undefined ? {} : { worktreeCleanup }),
            },
            [liveProjectId]: { defaultAutoPull: true },
            [missingProjectId]: { worktreeCleanup: { mode: "off" } },
          },
        });
        assert.lengthOf(yield* projectSecrets, 1);
        yield* ProjectSettingsOverrideSweep.sweep;
        assert.deepEqual(yield* projectSecrets, []);
        assert.deepStrictEqual((yield* serverSettings.getSettings).projectSettingsOverrides, {
          [liveProjectId]: { defaultAutoPull: true },
          ...(worktreeCleanup === undefined
            ? {}
            : { [projectId]: { worktreeCleanup, providerInstances: {} } }),
        });
      }).pipe(
        Effect.provide(
          Layer.merge(
            layerServices,
            ServerSettings.layer.pipe(
              Layer.provide(Layer.merge(ServerSecretStore.layer, ManagedPolicy.layerTest())),
              Layer.provide(NodeCrypto.layer),
            ),
          ),
        ),
      );
    }).pipe(Effect.provide(layerDatabase)),
);

it.effect("force-deletes a project without reading its threads' finished-run history", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const projectId = ProjectId.make("project:bounded-force-delete");
    const threadId = ThreadId.make("thread:bounded-force-delete");
    const requestId = RuntimeRequestId.make("request:bounded-force-delete:pending");
    const createdAt = DateTime.makeUnsafe("2026-01-01T00:00:00.000Z");
    yield* seedProject(projectId);

    yield* Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const service = yield* ProjectService.make;
      yield* eventSink.write({
        events: [
          nativeThreadCreated(projectId, threadId),
          {
            id: EventId.make("event:bounded-force-delete:pending-request"),
            type: "runtime-request.updated",
            threadId,
            nodeId: NodeId.make("old-node"),
            occurredAt: createdAt,
            payload: {
              id: requestId,
              nodeId: NodeId.make("old-node"),
              providerTurnId: null,
              nativeRequestRef: null,
              kind: "user_input",
              status: "pending",
              responseCapability: { type: "message" },
              createdAt,
              resolvedAt: null,
            },
          },
        ],
      });
      // Rows of a long-finished run and a resolved request; reading them fails, so a bounded delete never does.
      yield* sql`INSERT INTO orchestration_v2_projection_run_attempts
        (attempt_id, thread_id, run_id, attempt_ordinal, root_node_id, provider,
          provider_thread_id, status, payload_json)
        VALUES ('obsolete-attempt', ${threadId}, 'old-run', 1, 'old-node', 'codex',
          'old-provider-thread', 'completed', '{"obsolete":true}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_nodes
        (node_id, thread_id, run_id, root_node_id, kind, status, payload_json)
        VALUES ('obsolete-tool-call', ${threadId}, 'old-run', 'old-node', 'tool_call',
          'completed', '{"obsolete":true}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_runtime_requests
        (runtime_request_id, thread_id, node_id, kind, status, created_at, resolved_at,
          payload_json)
        VALUES ('obsolete-resolved-request', ${threadId}, 'old-node', 'user_input', 'resolved',
          '2026-01-01T00:01:00.000Z', '2026-01-01T00:02:00.000Z', '{"obsolete":true}')`;

      yield* service.delete({
        commandId: CommandId.make("command:bounded-force-delete"),
        projectId,
        force: true,
      });
      assert.isTrue(Option.isNone(yield* service.getById(projectId)));
      assert.isNotNull((yield* projections.getThread(threadId)).deletedAt);
      const { runtimeRequests } = yield* projections.getThreadRecords(
        threadId,
        ["runtimeRequests"],
        { runtimeRequestStatuses: ["cancelled"] },
      );
      assert.deepEqual(
        runtimeRequests.map((request) => request.id),
        [requestId],
      );
    }).pipe(Effect.provide(layerServicesTest));
  }).pipe(Effect.provide(layerDatabase)),
);

it.effect("counts the threads that go with a project's captains before it deletes them", () =>
  Effect.gen(function* () {
    const projectId = ProjectId.make("project:captains");
    const elsewhere = ProjectId.make("project:elsewhere");
    yield* seedProject(projectId);
    yield* seedProject(elsewhere);
    yield* TestClock.setTime(Date.parse("2026-09-04T12:00:00.000Z"));

    yield* Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const service = yield* ProjectService.make;
      const at = DateTime.makeUnsafe("2026-01-02T00:00:00.000Z");
      const captain = ThreadId.make("thread:captain");
      const thread = (
        id: string,
        fields: Partial<ReturnType<typeof nativeThreadCreated>["payload"]>,
      ) => {
        const event = nativeThreadCreated(elsewhere, ThreadId.make(id));
        return { ...event, payload: { ...event.payload, ...fields } };
      };
      const under = (parentThreadId: ThreadId, sideChat?: true) => ({
        lineage: {
          rootThreadId: captain,
          parentThreadId,
          relationshipToParent: sideChat ? ("fork" as const) : ("subagent" as const),
          ...(sideChat ? { sideChat } : {}),
        },
      });
      yield* eventSink.write({
        events: [
          thread(captain, {
            projectId,
            archivedAt: at,
            captain: { promotedAt: DateTime.formatIso(at) },
          }),
          thread("thread:taken-over", {
            ...under(captain),
            takenOver: {
              at: DateTime.formatIso(at),
              lineage: {
                rootThreadId: ThreadId.make("thread:taken-over"),
                parentThreadId: null,
                relationshipToParent: null,
              },
            },
          }),
          thread("thread:archived-worker", { ...under(captain), projectId, archivedAt: at }),
          thread("thread:helper", under(ThreadId.make("thread:taken-over"))),
          thread("thread:native", { ...under(captain), creationSource: "provider" }),
          thread("thread:side-chat", under(captain, true)),
          thread("thread:taken-side-chat", under(ThreadId.make("thread:taken-over"), true)),
          thread("thread:ordinary", {}),
        ],
      });
      const counted = yield* projections.getCaptainDeletion({
        threadIds: [],
        projectIds: [projectId],
      });
      assert.deepEqual(counted, { threads: 3 });
      // Deleted alone it also takes its threads' side chats, less what the question names itself.
      assert.deepEqual(
        yield* projections.getCaptainDeletion({
          threadIds: [captain, ThreadId.make("thread:helper")],
          projectIds: [],
        }),
        { threads: 3 },
      );
      assert.deepEqual(
        yield* projections.getCaptainDeletion({ threadIds: [], projectIds: [elsewhere] }),
        { threads: 2 },
        "the threads here that a captain in another project runs",
      );

      yield* service.delete({
        commandId: CommandId.make("command:captains-project"),
        projectId,
        force: true,
      });
      const deleted = (id: string) =>
        projections.getThread(ThreadId.make(id)).pipe(Effect.map((row) => row.deletedAt !== null));
      for (const id of [
        captain,
        "thread:taken-over",
        "thread:archived-worker",
        "thread:helper",
        "thread:native",
      ]) {
        assert.isTrue(yield* deleted(id), id);
      }
      assert.isFalse(yield* deleted("thread:ordinary"));
      assert.isFalse(yield* deleted("thread:side-chat"));
      assert.isFalse(yield* deleted("thread:taken-side-chat"));
    }).pipe(Effect.provide(layerServicesTest));
  }).pipe(Effect.provide(layerDatabase)),
);

it.effect("force-delete refuses threads that changed after the confirm's snapshot", () =>
  Effect.gen(function* () {
    const projectId = ProjectId.make("project:expected-threads");
    const shown = ThreadId.make("thread:expected-shown");
    const older = ThreadId.make("thread:expected-older-done");
    const added = ThreadId.make("thread:expected-added-backdated");
    yield* seedProject(projectId);
    yield* TestClock.setTime(Date.parse("2026-09-04T12:00:00.000Z"));

    yield* Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const service = yield* ProjectService.make;
      const done = (threadId: ThreadId, doneAt: string) => {
        const event = nativeThreadCreated(projectId, threadId);
        return {
          ...event,
          payload: {
            ...event.payload,
            doneOverride: "done" as const,
            doneAt: DateTime.makeUnsafe(doneAt),
          },
        };
      };
      yield* eventSink.write({
        events: [nativeThreadCreated(projectId, shown), done(older, "2026-01-02T00:00:00.000Z")],
      });
      const confirmedAt = yield* eventSink.latestSequence();
      yield* eventSink.write({ events: [done(added, "2026-01-03T00:00:00.000Z")] });

      const refused = yield* service
        .delete({
          commandId: CommandId.make("command:expected-threads:stale"),
          projectId,
          force: true,
          expectedThreadIds: [shown],
          snapshotSequence: confirmedAt,
        })
        .pipe(Effect.flip);
      assert.equal(refused._tag, "ProjectInvalidError");
      assert.isTrue(Option.isSome(yield* service.getById(projectId)));
      for (const threadId of [shown, older, added]) {
        assert.isNull((yield* projections.getThread(threadId)).deletedAt);
      }

      yield* service.delete({
        commandId: CommandId.make("command:expected-threads:current"),
        projectId,
        force: true,
        expectedThreadIds: [shown],
        snapshotSequence: yield* eventSink.latestSequence(),
      });
      assert.isTrue(Option.isNone(yield* service.getById(projectId)));
      for (const threadId of [shown, older, added]) {
        assert.isNotNull((yield* projections.getThread(threadId)).deletedAt);
      }
    }).pipe(Effect.provide(layerServicesTest));
  }).pipe(Effect.provide(layerDatabase)),
);
