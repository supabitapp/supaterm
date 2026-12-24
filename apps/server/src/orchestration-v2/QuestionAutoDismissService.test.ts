import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import {
  CommandId,
  EventId,
  NodeId,
  ProjectId,
  ProviderSessionId,
  RuntimeRequestId,
  ThreadId,
} from "@supaterm/contracts/baseSchemas";
import type { OrchestrationV2RuntimeRequest } from "@supaterm/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import { CLAUDE_PROVIDER } from "./Adapters/ClaudeAdapter.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as QuestionAutoDismissService from "./QuestionAutoDismissService.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";

const layerDatabase = SqlitePersistence.layerMemory;
const layerTest = Layer.mergeAll(
  layerDatabase,
  ProjectionStore.layer.pipe(Layer.provide(Layer.mergeAll(layerDatabase, NodeCrypto.layer))),
  ProviderReplayHarness.layerWithRegistry(
    { name: "question-auto-dismiss" },
    ProviderAdapterRegistry.layerFromAdapters([]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
);

const seedRequest = Effect.fnUntraced(function* (
  name: string,
  overrides: Partial<OrchestrationV2RuntimeRequest> = {},
  archived = false,
) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const now = yield* DateTime.now;
  const threadId = ThreadId.make(`thread:${name}`);
  const requestId = RuntimeRequestId.make(`request:${name}`);
  const sessionId = ProviderSessionId.make(`session:${name}`);
  const instanceId = ProviderInstanceId.make("codex");
  yield* orchestrator.dispatch({
    type: "thread.create",
    commandId: CommandId.make(`create:${name}`),
    threadId,
    projectId: ProjectId.make("project:questions"),
    title: name,
    modelSelection: { instanceId, model: "gpt-5.4" },
    runtimeMode: "full-access",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
  });
  yield* projections.apply({
    id: EventId.make(`session:${name}`),
    type: "provider-session.attached",
    threadId,
    occurredAt: now,
    payload: {
      id: sessionId,
      driver: ProviderDriverKind.make("codex"),
      providerInstanceId: instanceId,
      status: "ready",
      cwd: "/repo",
      model: "gpt-5.4",
      capabilities: CodexProviderCapabilities,
      createdAt: now,
      updatedAt: now,
      lastError: null,
    },
  });
  yield* projections.apply({
    id: EventId.make(`request:${name}`),
    type: "runtime-request.updated",
    threadId,
    occurredAt: now,
    payload: {
      id: requestId,
      nodeId: NodeId.make(`node:${name}`),
      providerTurnId: null,
      nativeRequestRef: {
        driver: ProviderDriverKind.make("codex"),
        nativeId: name,
        strength: "strong",
      },
      kind: "user_input",
      status: "pending",
      responseCapability: { type: "live", providerSessionId: sessionId },
      createdAt: DateTime.subtract(now, { minutes: 2 }),
      resolvedAt: null,
      questionExpiry: { atMs: DateTime.toEpochMillis(now) },
      ...overrides,
    },
  });
  if (archived) {
    yield* orchestrator.dispatch({
      type: "thread.archive",
      commandId: CommandId.make(`archive:${name}`),
      threadId,
    });
  }
  return { threadId, requestId };
});

it.effect("expires only timed live questions and lets users skip untimed questions", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const now = yield* DateTime.now;
    const codex = yield* seedRequest("codex");
    const claude = yield* seedRequest("claude", {
      nativeRequestRef: {
        driver: CLAUDE_PROVIDER,
        nativeId: "claude",
        strength: "strong",
      },
    });
    const blocking = yield* seedRequest("blocking", { questionExpiry: "never" });
    yield* orchestrator.dispatch({
      type: "thread.user-input.auto-dismiss.pause",
      commandId: CommandId.make("legacy-client-pause"),
      ...blocking,
    });
    assert.isUndefined(
      (yield* projections.getRuntimeRequest(blocking.threadId, blocking.requestId))
        ?.autoDismissPaused,
    );
    const asyncQuestion = yield* seedRequest("async", {
      questionExpiry: "turnEnd",
      responseCapability: { type: "message" },
    });
    const waiting = [
      blocking,
      asyncQuestion,
      yield* seedRequest("new", { questionExpiry: { atMs: DateTime.toEpochMillis(now) + 1000 } }),
      yield* seedRequest("approval", { kind: "command" }),
      yield* seedRequest("resolved", { status: "resolved", resolvedAt: now }),
      yield* seedRequest("offline", {
        responseCapability: { type: "not_resumable", reason: "Offline" },
      }),
      yield* seedRequest("other-provider", {
        questionExpiry: "never",
        nativeRequestRef: {
          driver: ProviderDriverKind.make("opencode"),
          nativeId: "other",
          strength: "strong",
        },
      }),
      yield* seedRequest("archived", {}, true),
    ];

    yield* Effect.gen(function* () {
      const questions = yield* QuestionAutoDismissService.QuestionAutoDismissService;
      yield* questions.sweep;
      yield* questions.sweep;
    }).pipe(
      Effect.provide(
        QuestionAutoDismissService.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              NodeCrypto.layer,
              Layer.mock(ThreadManagement.ThreadManagementService)({
                dispatch: orchestrator.dispatch,
              }),
            ),
          ),
        ),
      ),
    );

    for (const target of [codex, claude]) {
      const request = yield* projections.getRuntimeRequest(target.threadId, target.requestId);
      assert.equal(request?.status, "resolved");
      assert.equal(request?.decision, "cancel");
      assert.deepEqual(request?.answers, {});
      assert.lengthOf((yield* orchestrator.getThreadProjection(target.threadId)).messages, 0);
    }
    for (const target of waiting) {
      const request = yield* projections.getRuntimeRequest(target.threadId, target.requestId);
      assert.isUndefined(request?.decision);
    }
    yield* orchestrator.dispatch({
      type: "thread.user-input.dismiss",
      commandId: CommandId.make("skip-blocking"),
      ...blocking,
    });
    const skipped = yield* projections.getRuntimeRequest(blocking.threadId, blocking.requestId);
    assert.equal(skipped?.decision, "cancel");
    assert.deepEqual(skipped?.answers, {});
  }).pipe(Effect.provide(layerTest)),
);

it.effect("pauses a question on interaction and ignores stale expiry", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const target = yield* seedRequest("timer-interaction");
    const now = yield* DateTime.now;
    const stale = (yield* projections.getQuestionAutoDismissCandidates(now))[0]!;
    yield* orchestrator.dispatch({
      type: "thread.user-input.auto-dismiss.pause",
      commandId: CommandId.make("pause-timer"),
      ...target,
    });
    assert.isTrue(
      (yield* projections.getRuntimeRequest(target.threadId, target.requestId))?.autoDismissPaused,
    );
    assert.lengthOf(yield* projections.getQuestionAutoDismissCandidates(now), 0);
    yield* orchestrator.dispatch({
      type: "thread.user-input.auto-dismiss",
      commandId: CommandId.make("stale-expiry-after-pause"),
      ...target,
      deadline: stale.deadline,
    });
    assert.equal(
      (yield* projections.getRuntimeRequest(target.threadId, target.requestId))?.status,
      "pending",
    );
    yield* TestClock.adjust(120_000);
    yield* orchestrator.dispatch({
      type: "thread.user-input.auto-dismiss",
      commandId: CommandId.make("later-expiry-after-pause"),
      ...target,
      deadline: stale.deadline,
    });
    assert.equal(
      (yield* projections.getRuntimeRequest(target.threadId, target.requestId))?.status,
      "pending",
    );
  }).pipe(Effect.provide(layerTest)),
);

it.effect("leaves the cancellation of an archived thread's question to archive, not expiry", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const target = yield* seedRequest("archive-race");
    const now = yield* DateTime.now;
    const candidate = (yield* projections.getQuestionAutoDismissCandidates(now))[0]!;
    yield* orchestrator.dispatch({
      type: "thread.archive",
      commandId: CommandId.make("archive-before-expiry"),
      threadId: target.threadId,
    });
    const archived = yield* projections.getRuntimeRequest(target.threadId, target.requestId);
    assert.equal(archived?.status, "cancelled");
    yield* orchestrator.dispatch({
      type: "thread.user-input.auto-dismiss",
      commandId: CommandId.make("expiry-after-archive"),
      ...target,
      deadline: candidate.deadline,
    });
    assert.deepEqual(
      yield* projections.getRuntimeRequest(target.threadId, target.requestId),
      archived,
    );
  }).pipe(Effect.provide(layerTest)),
);
