import { assert, it } from "@effect/vitest";
import {
  CommandId,
  ContextTransferId,
  EnvironmentId,
  GitRefName,
  MessageId,
  ProjectId,
  ProviderThreadId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@supaterm/contracts/baseSchemas";
import type { ModelSelection } from "@supaterm/contracts/modelSelection";
import {
  isForkableSourceRunStatus,
  type OrchestrationV2AppThread,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
} from "@supaterm/contracts/orchestrationV2";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import * as ThreadForkService from "./ThreadForkService.ts";

const sourceThreadId = ThreadId.make("thread:fork-snoozed-source");
const targetThreadId = ThreadId.make("thread:fork-awake-target");
const sourceRunId = RunId.make("run:fork-snoozed-source");
const providerInstanceId = ProviderInstanceId.make("codex");
const modelSelection = {
  instanceId: providerInstanceId,
  model: "gpt-5.4",
} satisfies ModelSelection;
const sourceCreatedAt = DateTime.makeUnsafe("2026-07-24T09:00:00.000Z");
const snoozedAt = DateTime.makeUnsafe("2026-07-24T09:05:00.000Z");
const snoozedUntil = DateTime.makeUnsafe("2026-07-25T09:00:00.000Z");
const forkCreatedAt = DateTime.makeUnsafe("2026-07-24T09:10:00.000Z");

function makeSourceThread(): OrchestrationV2AppThread {
  return {
    createdBy: "user",
    creationSource: "web",
    id: sourceThreadId,
    projectId: ProjectId.make("project:fork-snooze"),
    title: "Snoozed source",
    providerInstanceId,
    modelSelection,
    runtimeMode: "full-access",
    branch: "feature/source",
    worktreePath: "/tmp/source-worktree",
    activeProviderThreadId: ProviderThreadId.make("provider-thread:fork-snoozed-source"),
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: sourceThreadId,
    },
    forkedFrom: null,
    createdAt: sourceCreatedAt,
    updatedAt: snoozedAt,
    archivedAt: null,
    doneOverride: null,
    doneAt: null,
    lastVisitedAt: null,
    snoozedUntil,
    snoozedAt,
    deletedAt: null,
  };
}

function makeSourceRun(status: OrchestrationV2Run["status"]): OrchestrationV2Run {
  return {
    id: sourceRunId,
    threadId: sourceThreadId,
    ordinal: 1,
    providerInstanceId,
    modelSelection,
    providerThreadId: ProviderThreadId.make("provider-thread:fork-snoozed-source"),
    userMessageId: MessageId.make("message:fork-snoozed-source"),
    rootNodeId: null,
    activeAttemptId: null,
    status,
    queuePosition: null,
    requestedAt: sourceCreatedAt,
    startedAt: sourceCreatedAt,
    completedAt: snoozedAt,
    checkpointId: null,
    contextHandoffId: null,
  };
}

function makeSourceProjection(
  sourceRun: OrchestrationV2Run,
  thread: OrchestrationV2AppThread,
): OrchestrationV2ThreadProjection {
  return {
    thread,
    runs: [sourceRun],
    attempts: [],
    nodes: [],
    subagents: [],
    providerSessions: [],
    providerThreads: [],
    providerTurns: [],
    runtimeRequests: [],
    messages: [],
    plans: [],
    turnItems: [],
    checkpointScopes: [],
    checkpoints: [],
    contextHandoffs: [],
    contextTransfers: [],
    visibleTurnItems: [],
    updatedAt: snoozedAt,
  };
}

const planFork = (
  sourceRun: OrchestrationV2Run,
  sourceThread = makeSourceThread(),
  options: { readonly sideChat?: boolean } = {},
) =>
  Effect.gen(function* () {
    const service = yield* ThreadForkService.ThreadForkServiceV2;
    return yield* service.plan({
      sourceProjection: makeSourceProjection(sourceRun, sourceThread),
      sourceRun,
      sourceProviderThread: undefined,
      canonicalSourcePoint: {
        threadId: sourceThreadId,
        runId: sourceRunId,
      },
      transferId: ContextTransferId.make("context-transfer:fork-snoozed-source"),
      targetThreadId,
      title: "Awake fork",
      ...options,
      createdBy: "user",
      creationSource: "mobile",
      createdAt: forkCreatedAt,
    });
  }).pipe(Effect.provide(ThreadForkService.layer));

it("treats usage-limited and other provider-finished runs as forkable", () => {
  assert.isTrue(isForkableSourceRunStatus("completed"));
  assert.isTrue(isForkableSourceRunStatus("waiting"));
  assert.isTrue(isForkableSourceRunStatus("failed"));
  assert.isTrue(isForkableSourceRunStatus("interrupted"));
  assert.isTrue(isForkableSourceRunStatus("cancelled"));
  assert.isFalse(isForkableSourceRunStatus("running"));
  assert.isFalse(isForkableSourceRunStatus("starting"));
  assert.isFalse(isForkableSourceRunStatus("queued"));
  assert.isFalse(isForkableSourceRunStatus("preparing"));
  assert.isFalse(isForkableSourceRunStatus("rolled_back"));
});

it.effect("resets a fork's pin, snooze, done and delegation state but keeps its origin", () =>
  Effect.gen(function* () {
    const linkOrigin = { sessionId: "mcp-session:fork-source", label: "Linked laptop" };
    const watch = {
      startedAt: "2026-06-10T12:00:00.000Z",
      headSha: "abc123",
      failedChecks: [],
      passed: false,
      passedChecks: [],
      remarksThrough: "2026-06-10T12:00:00.000Z",
      remarkIds: [],
      conflicting: false,
      wakes: 0,
    };
    const sourceThread: OrchestrationV2AppThread = {
      ...makeSourceThread(),
      lastSnoozeWakeAt: snoozedAt,
      pinnedAt: snoozedAt,
      pinOrderKey: "a0",
      activeOrderKey: "a1",
      autoMarkDoneDisabledAt: snoozedAt,
      delegatedFrom: {
        environmentId: EnvironmentId.make("linked-environment"),
        threadId: ThreadId.make("linked-parent"),
        title: "Linked parent",
      },
      launchedFrom: { threadId: ThreadId.make("launching-thread") },
      handoff: {
        state: "departed",
        handoffId: "handoff:fork-source",
        environmentId: EnvironmentId.make("linked-environment"),
        label: "Linked laptop",
        threadId: ThreadId.make("linked-moved-source"),
      },
      movedFrom: {
        environmentId: EnvironmentId.make("linked-environment"),
        threadId: ThreadId.make("linked-original"),
      },
      pullRequests: [
        {
          host: "github.com",
          repository: "acme/app",
          number: 42,
          url: "https://github.com/acme/app/pull/42",
          source: "agent",
          reviewTarget: true,
          linkedAt: "2026-06-10T12:00:00.000Z",
          snapshot: null,
          stack: null,
          watch,
          endedWatch: watch,
        },
      ],
      historyOrigin: "v1_import",
      linkOrigin,
      tags: ["private"],
    };
    const sourceRun = makeSourceRun("completed");
    const result = yield* planFork(sourceRun, sourceThread);

    assert.isNull(result.targetThread.snoozedUntil);
    assert.isNull(result.targetThread.snoozedAt);
    assert.isNull(result.targetThread.lastSnoozeWakeAt);
    assert.isNull(result.targetThread.pinnedAt);
    assert.isNull(result.targetThread.pinOrderKey);
    assert.isNull(result.targetThread.activeOrderKey);
    assert.isNull(result.targetThread.autoMarkDoneDisabledAt);
    assert.equal(result.targetThread.pullRequests?.[0]?.number, 42);
    assert.isUndefined(result.targetThread.pullRequests?.[0]?.reviewTarget);
    assert.isUndefined(result.targetThread.pullRequests?.[0]?.watch);
    assert.isUndefined(result.targetThread.pullRequests?.[0]?.endedWatch);
    assert.isUndefined(result.targetThread.delegatedFrom);
    assert.isUndefined(result.targetThread.launchedFrom);
    assert.isUndefined(result.targetThread.handoff);
    assert.isUndefined(result.targetThread.movedFrom);
    assert.equal(result.targetThread.historyOrigin, "v1_import");
    assert.deepEqual(result.targetThread.linkOrigin, linkOrigin);
    assert.deepEqual(result.targetThread.tags, ["private"]);
    assert.equal(result.targetThread.projectId, sourceThread.projectId);
    assert.equal(result.targetThread.providerInstanceId, sourceThread.providerInstanceId);
    assert.deepEqual(result.targetThread.modelSelection, sourceThread.modelSelection);
    assert.equal(result.targetThread.runtimeMode, sourceThread.runtimeMode);
    assert.equal(result.targetThread.branch, sourceThread.branch);
    assert.equal(result.targetThread.worktreePath, sourceThread.worktreePath);
    assert.isNull(result.targetThread.activeProviderThreadId);
    assert.deepEqual(result.targetThread.lineage, {
      parentThreadId: sourceThreadId,
      relationshipToParent: "fork",
      rootThreadId: sourceThreadId,
    });
    assert.deepEqual(result.targetThread.forkedFrom, {
      type: "run",
      threadId: sourceThreadId,
      runId: sourceRunId,
    });
  }),
);

it.effect("keeps the source's PR links without its watches or merge choices", () =>
  Effect.gen(function* () {
    const startedAt = "2026-07-24T09:05:00.000Z";
    const result = yield* planFork(makeSourceRun("completed"), {
      ...makeSourceThread(),
      markDoneOnMerge: { "github.com/supabitapp/supacode-next#7": false },
      pullRequests: [
        {
          host: "github.com",
          repository: "supabitapp/supacode-next",
          number: 7,
          url: "https://github.com/supabitapp/supacode-next/pull/7",
          source: "agent",
          linkedAt: startedAt,
          snapshot: null,
          stack: null,
          watch: {
            startedAt,
            headSha: null,
            failedChecks: [],
            passed: false,
            passedChecks: [],
            remarksThrough: startedAt,
            remarkIds: [],
            conflicting: false,
            wakes: 0,
          },
        },
      ],
    });
    assert.equal(result.targetThread.pullRequests?.[0]?.number, 7);
    assert.isUndefined(result.targetThread.pullRequests?.[0]?.watch);
    assert.isUndefined(result.targetThread.markDoneOnMerge);
  }),
);

it.effect("does not carry the source's rollback, limit recovery, move or title job state", () =>
  Effect.gen(function* () {
    const sourceRun = makeSourceRun("completed");
    const sourceThread: OrchestrationV2AppThread = {
      ...makeSourceThread(),
      rollbackRequestId: CommandId.make("command:source-rollback"),
      rollbackFailure: {
        requestId: CommandId.make("command:source-rollback-failed"),
        message: "Rollback failed",
      },
      rollbackUnrestored: {
        requestId: CommandId.make("command:source-rollback-unrestored"),
        repositories: ["repo-a"],
      },
      limitRecovery: {
        runId: sourceRunId,
        resetAt: "2026-07-25T09:00:00.000Z",
        autoResume: true,
      },
      movedSubagentBranches: [GitRefName.make("subagent/source-branch")],
      reopenedAt: sourceCreatedAt,
      lastTitleRegeneration: {
        requestId: CommandId.make("command:source-title"),
        completedAt: snoozedAt,
        status: "renamed",
      },
    };
    const result = yield* planFork(sourceRun, sourceThread);

    const sourceOnlyFields = [
      "rollbackRequestId",
      "rollbackFailure",
      "rollbackUnrestored",
      "limitRecovery",
      "movedSubagentBranches",
      "reopenedAt",
      "lastTitleRegeneration",
    ] as const;
    assert.deepEqual(
      sourceOnlyFields.filter((field) => result.targetThread[field] != null),
      [],
    );
  }),
);

it.effect("rejects in-progress and rolled-back fork sources", () =>
  Effect.gen(function* () {
    for (const status of ["running", "rolled_back"] as const) {
      const sourceRun = makeSourceRun(status);
      const error = yield* planFork(sourceRun).pipe(Effect.flip);
      assert.equal(error._tag, "ThreadForkPlanError");
      assert.equal(error.sourceThreadId, sourceThreadId);
      assert.equal(error.targetThreadId, targetThreadId);
      assert.equal(error.cause, ThreadForkService.forkableSourceRunStatusError(sourceRun));
    }
  }),
);

it.effect("marks only requested forks as side chats, which keep the parent's model and modes", () =>
  Effect.gen(function* () {
    const sourceRun = makeSourceRun("completed");
    const source: OrchestrationV2AppThread = {
      ...makeSourceThread(),
      pinnedAt: snoozedAt,
      pinnedMessages: [
        {
          itemId: TurnItemId.make("turn-item:fork-snoozed-source:pinned"),
          messageId: MessageId.make("message:fork-snoozed-source"),
          sourceThreadId,
          role: "user",
          preview: "Pinned in the parent",
          sentAt: "2026-07-24T09:00:00.000Z",
        },
      ],
    };
    const sideChat = yield* planFork(sourceRun, source, { sideChat: true });
    assert.isTrue(sideChat.targetThread.lineage.sideChat);
    assert.deepEqual(sideChat.targetThread.modelSelection, source.modelSelection);
    assert.equal(sideChat.targetThread.runtimeMode, source.runtimeMode);
    assert.isNull(sideChat.targetThread.pinnedAt);
    assert.deepEqual(sideChat.targetThread.pinnedMessages, []);

    const sideChatSource = { ...source, lineage: { ...source.lineage, sideChat: true } };
    const contextThreadId = ThreadId.make("thread:context-source");
    const forkOfSideChat = yield* planFork(sourceRun, {
      ...sideChatSource,
      lineage: {
        rootThreadId: ThreadId.make("thread:family-root"),
        parentThreadId: contextThreadId,
        relationshipToParent: "fork",
        sideChat: true,
      },
    });
    assert.isUndefined(forkOfSideChat.targetThread.lineage.sideChat);
    assert.equal(forkOfSideChat.targetThread.lineage.sideChatContextThreadId, contextThreadId);
    assert.equal(forkOfSideChat.targetThread.lineage.parentThreadId, sourceThreadId);
    assert.equal(forkOfSideChat.targetThread.runtimeMode, source.runtimeMode);
    const plainFork = yield* planFork(sourceRun, source);
    assert.isUndefined(plainFork.targetThread.lineage.sideChat);

    const nested = yield* planFork(sourceRun, sideChatSource, { sideChat: true }).pipe(Effect.flip);
    assert.equal(nested.cause, "A side chat cannot start another side chat.");

    const fromSubagent = yield* planFork(
      sourceRun,
      { ...source, lineage: { ...source.lineage, relationshipToParent: "subagent" } },
      { sideChat: true },
    ).pipe(Effect.flip);
    assert.equal(fromSubagent.cause, "A subagent cannot start a side chat.");
  }),
);
