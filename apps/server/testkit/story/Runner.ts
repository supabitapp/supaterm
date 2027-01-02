import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { CommandId, MessageId, ProjectId, type ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ModelSelection } from "@supaterm/contracts/modelSelection";
import type { OrchestrationV2DomainEvent } from "@supaterm/contracts/orchestrationV2";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import * as Quiescence from "@supaterm/shared/Quiescence";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Scheduler from "effect/Scheduler";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as SqlitePersistence from "../../src/persistence/Sqlite.ts";
import * as PreviewAgentActivity from "../../src/preview/PreviewAgentActivity.ts";
import * as EffectWorker from "../../src/orchestration-v2/EffectWorker.ts";
import * as CaptainReplyReactor from "../../src/orchestration-v2/CaptainReplyReactor.ts";
import * as EventSink from "../../src/orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../../src/orchestration-v2/ProjectionStore.ts";
import * as Orchestrator from "../../src/orchestration-v2/Orchestrator.ts";
import * as ProviderAdapterRegistry from "../../src/orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderSessionManager from "../../src/orchestration-v2/ProviderSessionManager.ts";
import * as ProviderRuntimeRecoveryService from "../../src/orchestration-v2/ProviderRuntimeRecoveryService.ts";
import * as ProviderReplayHarness from "../ProviderReplayHarness.ts";
import * as Calls from "./Calls.ts";
import { makeProviderOps, type ProviderOps } from "./ProviderOps.ts";
import { describeStep, renderReport, StepFailed, type StepReport, StoryFailure } from "./Report.ts";
import type { BuiltProviderEvents, ProviderEventBuilder } from "./ProviderEvents.ts";
import type { Step, Steps } from "./Step.ts";
import * as StubAdapter from "./StubAdapter.ts";
import { type CommandContext, projectionOf } from "./ThreadCommands.ts";

export interface StoryOptions extends Pick<
  ProviderReplayHarness.ProviderReplayLayerOptions,
  | "threadGroupsEnabled"
  | "continueThreadsAfterServerUpdate"
  | "responseStreamingMode"
  | "worktreeSetup"
  | "wrapProjectionStore"
> {
  readonly name?: string;
  readonly seedEvents?: ReadonlyArray<OrchestrationV2DomainEvent>;
  readonly defaultModel?: ModelSelection;
  readonly settings?: {
    readonly backgroundCompactionEnabled?: boolean;
    readonly captainsEnabled?: boolean;
  };
  /** Effect types the story makes fail on purpose; any other failed effect fails the story. */
  readonly expectedFailedEffects?: ReadonlyArray<string>;
  /** Starts the reactor that wakes a captain, as server.ts does. */
  readonly captainReactor?: boolean;
}

export interface StoryRunner<Key extends string> {
  (...steps: ReadonlyArray<Steps>): Effect.Effect<void, StoryFailure>;
  readonly providers: { readonly [K in Key]: ProviderOps };
}

type StepOutcome =
  | { readonly _tag: "Accepted" }
  | { readonly _tag: "Rejected"; readonly error: Orchestrator.OrchestratorV2Error };

const rejectionText = (error: Orchestrator.OrchestratorV2Error) =>
  "cause" in error && error.cause !== undefined
    ? `${error.message} (${String(error.cause)})`
    : error.message;

const run = Effect.fn("Story.runSteps")(function* (
  {
    name,
    seedEvents,
    defaultModel,
    expectedFailedEffects = [],
    captainReactor = false,
    providers,
    settings,
    ...harnessOptions
  }: StoryOptions & {
    readonly providers: ReadonlyArray<readonly [string, StubAdapter.StoryProviderConfig]>;
  },
  input: ReadonlyArray<Steps>,
  quiescence: Quiescence.QuiescenceController,
) {
  const storyName = name ?? "story";
  const steps: ReadonlyArray<Step> = input.flat();
  const calls = Calls.make(quiescence.tracker);
  const turns = new Map<ThreadId, StubAdapter.StubTurn>();
  const adapters = providers.map(([key, config]) =>
    StubAdapter.make({ key, config, calls, turns }),
  );
  const continuationKeys = providers.some(([, config]) => config.continuationKey !== undefined)
    ? Object.fromEntries(
        providers.flatMap(([key, config]) =>
          config.continuationKey === undefined ? [] : [[key, config.continuationKey]],
        ),
      )
    : undefined;

  const layerDatabase = SqlitePersistence.layerMemory;
  const runtime = yield* Layer.build(
    Layer.merge(
      layerDatabase,
      ProviderReplayHarness.layerWithRegistry(
        { name: storyName },
        ProviderAdapterRegistry.layerFromAdapters(
          adapters,
          continuationKeys === undefined ? undefined : { continuationKeys },
        ),
        {
          ...harnessOptions,
          databaseLayer: layerDatabase,
          runEffectWorker: false,
          settings: {
            ...settings,
            providerInstances: Object.fromEntries(
              adapters.map(({ instanceId, driver }, index) => [
                instanceId,
                { driver, enabled: providers[index]?.[1].enabled ?? true },
              ]),
            ),
          },
        },
      ),
    ).pipe(Layer.provide(Layer.succeed(Quiescence.Quiescence, quiescence.tracker))),
  ).pipe(Effect.orDie);
  const orchestrator = Context.get(runtime, Orchestrator.OrchestratorV2);
  const eventSink = Context.get(runtime, EventSink.EventSinkV2);
  const worker = Context.get(runtime, EffectWorker.OrchestrationEffectWorkerV2);
  const recovery = Context.get(
    runtime,
    ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService,
  );
  const sessions = Context.get(runtime, ProviderSessionManager.ProviderSessionManagerV2);
  const sql = Context.get(runtime, SqlClient.SqlClient);
  const previewActivity = Context.get(runtime, PreviewAgentActivity.PreviewAgentActivity);

  if (captainReactor) {
    const reactor = yield* Layer.build(
      CaptainReplyReactor.layer.pipe(
        Layer.provide(ProjectionStore.layer),
        Layer.provide(Layer.merge(Layer.succeedContext(runtime), NodeCrypto.layer)),
      ),
    ).pipe(Effect.orDie);
    yield* Context.get(reactor, CaptainReplyReactor.CaptainReplyReactor).start();
  }

  if (seedEvents !== undefined) yield* eventSink.write({ events: seedEvents }).pipe(Effect.orDie);

  const recordedEvents = Effect.fn("Story.recordedEvents")(function* (
    filter: { readonly afterSequence?: number; readonly threadId?: ThreadId } = {},
  ) {
    return yield* eventSink
      .stream({ ...filter, throughSequence: Number.MAX_SAFE_INTEGER })
      .pipe(Stream.runCollect, Effect.orDie);
  });
  const awaitRecorded = Effect.fn("Story.awaitRecorded")(function* (
    afterSequence: number,
    matches: (event: OrchestrationV2DomainEvent) => boolean,
  ) {
    yield* eventSink.stream({ afterSequence }).pipe(
      Stream.filter(({ event }) => matches(event)),
      Stream.take(1),
      Stream.runDrain,
      Effect.orDie,
    );
  });

  const aliases = new Map<string, ThreadId>();
  const resolve = (threadId: ThreadId) => aliases.get(threadId) ?? threadId;
  const touched = new Set<ThreadId>();
  let commandSeq = 0;
  let messageSeq = 0;
  const commandContext: CommandContext = {
    orchestrator,
    defaultModel: defaultModel ?? {
      instanceId: ProviderInstanceId.make(providers[0]?.[0] ?? "codex"),
      model: "test-model",
    },
    defaultProjectId: ProjectId.make(`project:${storyName}`),
    nextCommandId: (prefix) => CommandId.make(`${storyName}:${prefix}:${++commandSeq}`),
    nextMessageId: (prefix) => MessageId.make(`${storyName}:${prefix}:${++messageSeq}`),
  };

  const workers = yield* FiberSet.make<void, never>();
  let workerFailure: string | undefined;
  const startWorker = Effect.suspend(() => {
    const handoff = quiescence.tracker.enqueue();
    return FiberSet.run(
      workers,
      Effect.sync(handoff).pipe(
        Effect.andThen(worker.runOnce()),
        Effect.provideService(Quiescence.Quiescence, quiescence.tracker),
        Effect.asVoid,
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            if (!Cause.hasInterruptsOnly(cause)) workerFailure ??= String(Cause.squash(cause));
          }),
        ),
        quiescence.tracker.busy,
        Effect.ensuring(Effect.sync(handoff)),
      ),
    );
  });

  const claimable = Effect.gen(function* () {
    const next = yield* worker.nextClaimableAt().pipe(Effect.orDie);
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    return Option.isSome(next) && DateTime.toEpochMillis(next.value) <= now;
  });
  const settle = Effect.gen(function* () {
    for (;;) {
      yield* quiescence.awaitIdle;
      if (workerFailure !== undefined) {
        return yield* new StepFailed({ message: `an outbox effect failed: ${workerFailure}` });
      }
      if (!(yield* claimable)) return;
      yield* startWorker;
    }
  });

  let lastOutcome: StepOutcome | undefined;
  let unasserted: { readonly step: number; readonly error: string } | undefined;

  const emitEvent = Effect.fn("Story.emitEvent")(function* (event: ProviderEventBuilder) {
    const threadId = resolve(event.threadId);
    touched.add(threadId);
    const turn = turns.get(threadId);
    if (turn === undefined) {
      return yield* new StepFailed({ message: `no turn has started on ${threadId}` });
    }
    const built = yield* event.build(turn, {
      orchestrator,
      nextMessageId: commandContext.nextMessageId,
    });
    const afterSequence = yield* eventSink.latestSequence().pipe(Effect.orDie);
    yield* Queue.offerAll(turn.session, built.events);
    if (built.end === "eof") yield* Queue.end(turn.session);
    else if (built.end !== undefined) yield* Queue.fail(turn.session, built.end);
    if (built.ingested !== undefined) yield* awaitRecorded(afterSequence, built.ingested);
  });

  const execute = Effect.fn("Story.execute")(function* (step: Step, index: number) {
    if (unasserted !== undefined && step._tag !== "Rejected") {
      return yield* new StepFailed({
        message: `step ${unasserted.step} was rejected with ${unasserted.error}, which no step asserts`,
      });
    }
    switch (step._tag) {
      case "When": {
        for (const builder of step.commands) {
          const threadId = resolve(builder.threadId);
          touched.add(threadId);
          const command =
            builder.peerId === undefined
              ? yield* builder.build(commandContext, threadId)
              : yield* builder.build(commandContext, threadId, resolve(builder.peerId));
          const result = yield* orchestrator.dispatch(command).pipe(Effect.result);
          if (result._tag === "Success") {
            lastOutcome = { _tag: "Accepted" };
            const bound = builder.bindAlias?.(result.success.storedEvents);
            if (bound !== undefined) {
              aliases.set(bound.alias, bound.threadId);
              touched.add(bound.threadId);
            }
          } else {
            lastOutcome = { _tag: "Rejected", error: result.failure };
            unasserted = { step: index, error: rejectionText(result.failure) };
            break;
          }
        }
        if (step.beforeEffects !== undefined) {
          yield* emitEvent(step.beforeEffects);
          yield* quiescence.awaitIdle;
        }
        return yield* settle;
      }
      case "Rejected": {
        if (lastOutcome?._tag !== "Rejected") {
          return yield* new StepFailed({
            message: "expected the last command to be rejected",
            expected: step.errorTag,
            actual: lastOutcome === undefined ? "no command sent" : "accepted",
          });
        }
        const { error } = lastOutcome;
        const text = rejectionText(error);
        if (
          error._tag !== step.errorTag ||
          (step.message !== undefined && !step.message.test(text))
        ) {
          return yield* new StepFailed({
            message: `unexpected rejection: ${text}`,
            expected: describeStep(step),
            actual: `${error._tag} ${text}`,
          });
        }
        unasserted = undefined;
        return;
      }
      case "Call": {
        const args =
          Predicate.isObject(step.args) && typeof step.args.threadId === "string"
            ? { ...step.args, threadId: aliases.get(step.args.threadId) ?? step.args.threadId }
            : step.args;
        return yield* calls.check(step.op, args);
      }
      case "Answer": {
        yield* step.answer(calls);
        return yield* settle;
      }
      case "Emit": {
        yield* emitEvent(step.event);
        return yield* settle;
      }
      case "Projection": {
        const threadId = resolve(step.threadId);
        touched.add(threadId);
        const projection = yield* projectionOf(orchestrator, threadId);
        return yield* Effect.try({
          try: () => step.check(projection),
          catch: (cause) =>
            new StepFailed({
              message: cause instanceof Error ? cause.message : String(cause),
              label: threadId,
            }),
        });
      }
      case "Shell": {
        const threadId = resolve(step.threadId);
        touched.add(threadId);
        const shell = yield* orchestrator
          .getThreadShell(threadId)
          .pipe(
            Effect.mapError((cause) => new StepFailed({ message: cause.message, label: threadId })),
          );
        if (shell === null) {
          return yield* new StepFailed({ message: `no shell for ${threadId}`, label: threadId });
        }
        const index = yield* orchestrator
          .listActiveShellIndex()
          .pipe(
            Effect.mapError((cause) => new StepFailed({ message: cause.message, label: threadId })),
          );
        const entry = index.find((candidate) => candidate.id === threadId);
        return yield* Effect.try({
          try: () => step.check(shell, entry ?? null),
          catch: (cause) =>
            new StepFailed({
              message: cause instanceof Error ? cause.message : String(cause),
              label: threadId,
            }),
        });
      }
      case "Events": {
        const threadId = resolve(step.threadId);
        touched.add(threadId);
        const stored = yield* recordedEvents({ threadId });
        const events = stored.map(({ event }) => event);
        return yield* Effect.try({
          try: () => step.check(events),
          catch: (cause) =>
            new StepFailed({
              message: cause instanceof Error ? cause.message : String(cause),
              label: threadId,
            }),
        });
      }
      case "Runs": {
        const threadId = resolve(step.threadId);
        touched.add(threadId);
        const projection = yield* projectionOf(orchestrator, threadId);
        const actual = projection.runs.map((run) =>
          run.queueHeld === true ? `${run.status}:held` : run.status,
        );
        if (
          actual.length !== step.expected.length ||
          actual.some((status, i) => status !== step.expected[i])
        ) {
          return yield* new StepFailed({
            message: `${threadId} runs mismatch`,
            label: threadId,
            expected: `[${step.expected.join(", ")}]`,
            actual: `[${actual.join(", ")}]`,
          });
        }
        return;
      }
      case "Absent": {
        const threadId = resolve(step.threadId);
        const result = yield* orchestrator.getThreadProjection(threadId).pipe(Effect.result);
        if (result._tag === "Success") {
          return yield* new StepFailed({
            message: `${threadId} exists but was expected to be absent`,
            label: threadId,
          });
        }
        if (
          result.failure._tag !== "OrchestratorProjectionError" ||
          !/ThreadNotFound/.test(String(result.failure.cause))
        ) {
          return yield* new StepFailed({
            message: `unexpected projection error for ${threadId}: ${result.failure.message}`,
            label: threadId,
          });
        }
        return;
      }
      case "BrowserFocus": {
        const threadId = resolve(step.threadId);
        const active = yield* previewActivity.active(threadId);
        if (active !== step.expected) {
          return yield* new StepFailed({
            message: `${threadId} browser focus mismatch`,
            label: threadId,
            expected: String(step.expected),
            actual: String(active),
          });
        }
        return;
      }
      case "ResumeQueuedRuns": {
        yield* orchestrator.resumeQueuedRuns.pipe(
          Effect.mapError((cause) => new StepFailed({ message: cause.message })),
        );
        return yield* settle;
      }
      case "CloseSession": {
        const turn = turns.get(resolve(step.threadId));
        if (turn === undefined) {
          return yield* new StepFailed({ message: `no turn has started on ${step.threadId}` });
        }
        yield* sessions
          .close(turn.providerSessionId)
          .pipe(Effect.mapError((cause) => new StepFailed({ message: cause.message })));
        return yield* settle;
      }
      case "FailWrites": {
        if (step.failing === "refused") {
          yield* sql`CREATE TRIGGER story_fail_writes BEFORE INSERT ON orchestration_events
            BEGIN SELECT RAISE(ABORT, 'refused'); END`.pipe(Effect.orDie);
        } else if (step.failing) {
          // The page cap is clamped to the current size, so the trigger's blob cannot fit.
          yield* sql`CREATE TABLE story_disk (bytes BLOB)`.pipe(Effect.orDie);
          yield* sql`CREATE TRIGGER story_fail_writes BEFORE INSERT ON orchestration_events
            BEGIN INSERT INTO story_disk VALUES (zeroblob(16777216)); END`.pipe(Effect.orDie);
          yield* sql`PRAGMA max_page_count = 1`.pipe(Effect.orDie);
        } else {
          yield* sql`PRAGMA max_page_count = 1073741823`.pipe(Effect.orDie);
          yield* sql`DROP TRIGGER story_fail_writes`.pipe(Effect.orDie);
          yield* sql`DROP TABLE IF EXISTS story_disk`.pipe(Effect.orDie);
        }
        return;
      }
      case "Advance": {
        yield* TestClock.adjust(step.by);
        return yield* settle;
      }
      case "Reconcile": {
        if (step.abortInFlightCalls) {
          const unchecked = calls.pending().filter((pending) => !pending.checked);
          if (unchecked.length > 0) {
            return yield* new StepFailed({
              message: `check in-flight calls before aborting them: ${unchecked.map(Calls.describeCall).join(", ")}`,
            });
          }
          yield* FiberSet.clear(workers);
        }
        yield* recovery
          .reconcile(step.trigger)
          .pipe(Effect.mapError((cause) => new StepFailed({ message: cause.message })));
        if (step.trigger === "startup") yield* orchestrator.recoverDelegatedTasks;
        return yield* settle;
      }
      case "RestartWhileLocked": {
        const queued: Array<readonly [StubAdapter.StubTurn, BuiltProviderEvents]> = [];
        for (const event of step.events) {
          const turn = turns.get(resolve(event.threadId));
          if (turn === undefined) {
            return yield* new StepFailed({ message: `no turn has started on ${event.threadId}` });
          }
          touched.add(resolve(event.threadId));
          queued.push([
            turn,
            yield* event.build(turn, { orchestrator, nextMessageId: commandContext.nextMessageId }),
          ]);
        }
        const locked = yield* Deferred.make<void>();
        const unlock = yield* Deferred.make<void>();
        const lock = yield* sql
          .withTransaction(
            Deferred.succeed(locked, undefined).pipe(Effect.andThen(Deferred.await(unlock))),
          )
          .pipe(Effect.orDie, Effect.forkScoped);
        yield* Deferred.await(locked);
        const passTurns = Effect.repeat(Effect.yieldNow, { times: 1_000 });
        for (const [turn, { events }] of queued) yield* Queue.offerAll(turn.session, events);
        yield* passTurns;
        const shutdown = yield* sessions.shutdown.pipe(Effect.forkScoped);
        yield* passTurns;
        yield* Deferred.succeed(unlock, undefined);
        yield* Fiber.join(lock);
        yield* Fiber.join(shutdown);
        for (const trigger of ["shutdown", "startup"] as const) {
          yield* recovery
            .reconcile(trigger)
            .pipe(Effect.mapError((cause) => new StepFailed({ message: cause.message })));
        }
        return yield* settle;
      }
    }
  });

  const endOfStoryProblems = Effect.gen(function* () {
    const problems: Array<string> = [];
    if (unasserted !== undefined) {
      problems.push(
        `step ${unasserted.step} was rejected with ${unasserted.error}, which no step asserts`,
      );
    }
    const pending = calls.pending();
    if (pending.length > 0) {
      problems.push(`unanswered provider calls: ${pending.map(Calls.describeCall).join(", ")}`);
    }
    const failedEffects = yield* sql<{
      readonly effect_type: string;
      readonly status: string;
      readonly attempt_count: number;
      readonly last_error: string | null;
    }>`
      SELECT effect_type, status, attempt_count, last_error
      FROM orchestration_v2_effect_outbox
      WHERE status = 'failed'
         OR (status != 'cancelled' AND attempt_count > 0 AND last_error IS NOT NULL)
    `.pipe(Effect.orDie);
    const failed = failedEffects.filter((row) => !expectedFailedEffects.includes(row.effect_type));
    if (failed.length > 0) {
      problems.push(
        `failed outbox effects: ${failed
          .map(
            (row) =>
              `${row.effect_type} [${row.status}, attempts=${row.attempt_count}] (${row.last_error ?? "unknown"})`,
          )
          .join(", ")}`,
      );
    }
    return problems;
  });

  let current: number | undefined;
  const report = Effect.fn("Story.report")(function* (failure: StepFailed) {
    const failedStep = current;
    const reports: Array<StepReport> = steps.map((step, i) => ({
      step: i + 1,
      kind: step._tag,
      status:
        failedStep === undefined || i + 1 < failedStep
          ? "passed"
          : i + 1 === failedStep
            ? "failed"
            : "not-run",
      summary: describeStep(step),
    }));
    const recorded = yield* recordedEvents();
    const events: Record<string, Array<string>> = {};
    for (const threadId of touched) {
      events[threadId] = recorded.flatMap(({ event }) =>
        event.threadId === threadId ? [event.type] : [],
      );
    }
    const reason =
      failedStep === undefined ? failure.message : `step ${failedStep}: ${failure.message}`;
    const rendered = renderReport({
      failure,
      failedStep,
      steps: reports,
      events,
      pendingCalls: calls.pending().map(Calls.describeCall),
      quiescence: quiescence.snapshot(),
    });
    return yield* new StoryFailure({
      step: failedStep ?? steps.length,
      reason,
      message: `${reason}\n${rendered}`,
      steps: reports,
      events,
    });
  });

  return yield* Effect.gen(function* () {
    for (const [index, step] of steps.entries()) {
      current = index + 1;
      yield* execute(step, current).pipe(
        Effect.catchDefect((defect) =>
          Effect.fail(new StepFailed({ message: `defect: ${String(defect)}` })),
        ),
      );
    }
    current = undefined;
    const problems = yield* endOfStoryProblems;
    if (problems.length > 0) {
      return yield* new StepFailed({ message: problems.join("\n") });
    }
  }).pipe(Effect.catchTags({ StepFailed: report }));
});

const defaultProviders = { codex: { driver: "codex" } } as const;

export function make<
  const Providers extends Readonly<Record<string, StubAdapter.StoryProviderConfig>>,
>(
  options: StoryOptions & { readonly providers: Providers },
): StoryRunner<Extract<keyof Providers, string>>;
export function make(options?: StoryOptions): StoryRunner<"codex">;
export function make(
  options: StoryOptions & {
    readonly providers?: Readonly<Record<string, StubAdapter.StoryProviderConfig>>;
  } = {},
): StoryRunner<string> {
  const providers = Object.entries(options.providers ?? defaultProviders);
  const story = Effect.fn("Story.run")(function* (...steps: ReadonlyArray<Steps>) {
    const quiescence = Quiescence.makeController();
    const parent = yield* Scheduler.Scheduler;
    const scheduler: Scheduler.Scheduler = {
      executionMode: parent.executionMode,
      shouldYield: (fiber) => parent.shouldYield(fiber),
      makeDispatcher() {
        const dispatcher = parent.makeDispatcher();
        return {
          scheduleTask(task, priority) {
            const release = quiescence.tracker.enqueue();
            dispatcher.scheduleTask(() => {
              try {
                task();
              } finally {
                release();
              }
            }, priority);
          },
          flush: () => dispatcher.flush(),
        };
      },
    };
    return yield* Effect.scoped(run({ ...options, providers }, steps, quiescence)).pipe(
      Effect.provideService(Scheduler.Scheduler, scheduler),
    );
  });
  return Object.assign(story, {
    providers: Object.fromEntries(
      providers.map(([key]) => [key, makeProviderOps(ProviderInstanceId.make(key))]),
    ),
  });
}
