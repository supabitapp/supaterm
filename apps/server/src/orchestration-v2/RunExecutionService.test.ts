import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  ProjectId,
  ProviderThreadId,
  ThreadId,
} from "@supaterm/contracts/baseSchemas";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import * as ProviderAdapter from "@supaterm/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Fiber from "effect/Fiber";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vite-plus/test";
import * as EffectWorker from "./EffectWorker.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import {
  type CapturedTurn,
  makeCapturingCodexAdapter,
} from "../../testkit/CapturingCodexAdapter.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";

const threadId = ThreadId.make("thread:run-execution");
const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "test" };

const startRun = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
  yield* orchestrator.dispatch({
    type: "thread.create",
    commandId: CommandId.make("create"),
    threadId,
    projectId: ProjectId.make("project:run-execution"),
    title: "Run execution",
    modelSelection,
    runtimeMode: "full-access",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
  });
  yield* orchestrator.dispatch({
    type: "message.dispatch",
    commandId: CommandId.make("send"),
    threadId,
    messageId: MessageId.make("message:run-execution"),
    text: "Run the suite",
    attachments: [],
    dispatchMode: { type: "start_immediately" },
    createdBy: "user",
    creationSource: "web",
  });
  yield* worker.drain();
});

it.effect.each(["recovered", "superseded", "shutdown"] as const)(
  "retries a failed turn's terminal write until %s",
  (outcome) =>
    Effect.gen(function* () {
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const adapter = makeCapturingCodexAdapter(turns, { modelSelection, response: "Done" });
      const brokenStream: ProviderAdapter.ProviderAdapter["Service"] = {
        ...adapter,
        openSession: (input) =>
          adapter.openSession(input).pipe(
            Effect.map((session) => ({
              ...session,
              events: session.events.pipe(
                Stream.mapEffect((event) =>
                  event.type === "turn.terminal"
                    ? Effect.fail(
                        new ProviderAdapter.ProviderAdapterEventStreamError({
                          driver: adapter.driver,
                          providerSessionId: session.providerSessionId,
                        }),
                      )
                    : Effect.succeed(event),
                ),
              ),
            })),
          ),
      };
      const layer = ProviderReplayHarness.layerWithRegistry(
        { name: "terminal-write" },
        ProviderAdapterRegistry.layerFromAdapters([brokenStream]),
        { runEffectWorker: false },
      );
      using spies = new DisposableStack();
      let writes = 0;
      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const sink = yield* EventSink.EventSinkV2;
        const firstFailure = yield* Deferred.make<void>();
        const write = sink.writeIfRunCurrent;
        spies.use(vi.spyOn(sink, "writeIfRunCurrent")).mockImplementation((request) => {
          if (
            !request.events.some(
              (event) => event.type === "run.updated" && event.payload.status === "failed",
            )
          ) {
            return write(request);
          }
          return Effect.gen(function* () {
            writes++;
            if (writes === 1) {
              yield* Deferred.succeed(firstFailure, undefined);
              return yield* new EventSink.EventSinkWriteError({
                eventCount: request.events.length,
              });
            }
            if (outcome === "superseded") return { committed: false, storedEvents: [] };
            if (writes < 7) return yield* Effect.die("transient write defect");
            return yield* write(request);
          });
        });
        yield* startRun;
        yield* Deferred.await(firstFailure);
        if (outcome === "shutdown") return;
        yield* TestClock.adjust("999 millis");
        assert.equal(writes, 1);
        yield* TestClock.adjust("1 millis");
        assert.equal(writes, 2);
        yield* TestClock.adjust("59 seconds");
        assert.equal(writes, outcome === "recovered" ? 6 : 2);
        yield* TestClock.adjust("1 second");
        const projection = yield* orchestrator.getThreadProjection(threadId);
        assert.equal(projection.runs[0]?.status, outcome === "recovered" ? "failed" : "running");
        assert.lengthOf(
          projection.turnItems.filter((item) => item.type === "error"),
          outcome === "recovered" ? 1 : 0,
        );
      }).pipe(Effect.provide(layer));
      yield* TestClock.adjust("1 minute");
      assert.equal(writes, outcome === "recovered" ? 7 : outcome === "superseded" ? 2 : 1);
    }),
);

it.effect.each([false, true])(
  "an unconfirmed Stop preserves unrelated tasks and any newer roster (newer: %s)",
  (newer) =>
    Effect.gen(function* () {
      const interrupted = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const adapter = makeCapturingCodexAdapter(turns, {
        modelSelection,
        response: "Done",
        holdTurn: Deferred.await(release),
      });
      const layer = ProviderReplayHarness.layerWithRegistry(
        { name: "stop-roster" },
        ProviderAdapterRegistry.layerFromAdapters([
          {
            ...adapter,
            openSession: (input) =>
              adapter.openSession(input).pipe(
                Effect.map((session) => ({
                  ...session,
                  interruptTurn: () => Deferred.succeed(interrupted, undefined).pipe(Effect.asVoid),
                })),
              ),
          },
        ]),
        { runEffectWorker: false },
      );
      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const sink = yield* EventSink.EventSinkV2;
        const running = yield* orchestrator.streamDomainEvents.pipe(
          Stream.filter(
            (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
          ),
          Stream.runHead,
          Effect.forkChild({ startImmediately: true }),
        );
        yield* startRun;
        yield* Fiber.join(running);
        const before = yield* orchestrator.getThreadProjection(threadId);
        const current = before.providerThreads[0]!;
        const otherId = ProviderThreadId.make("provider-thread:unrelated");
        const at = yield* DateTime.now;
        yield* sink.write({
          events: [current.id, otherId].map((id) => ({
            type: "provider-thread.updated" as const,
            threadId,
            driver: current.driver,
            providerInstanceId: current.providerInstanceId,
            id: EventId.make(`event:${id}:roster`),
            occurredAt: at,
            payload: {
              ...current,
              id,
              lastRunOrdinal: before.runs[0]!.ordinal + (newer ? 1 : 0),
              pendingBackgroundTasks: [{ taskId: String(id), kind: "command" as const }],
            },
          })),
        });
        yield* orchestrator.dispatch({
          type: "thread.stop",
          commandId: CommandId.make("stop"),
          threadId,
        });
        const drained = yield* Effect.forkChild(worker.drain());
        yield* Deferred.await(interrupted);
        yield* TestClock.adjust("2 seconds");
        yield* Fiber.join(drained);
        const after = yield* orchestrator.getThreadProjection(threadId);
        assert.equal(after.runs[0]?.status, "interrupted");
        const tasks = (id: ProviderThreadId) =>
          after.providerThreads
            .find((thread) => thread.id === id)
            ?.pendingBackgroundTasks?.map((task) => task.taskId);
        assert.deepEqual(tasks(current.id), newer ? [current.id] : []);
        assert.deepEqual(tasks(otherId), [otherId]);
      }).pipe(Effect.provide(layer), Effect.ensuring(Deferred.succeed(release, undefined)));
    }),
);

it.effect("checks inherited background tasks with the live adapter when a run completes", () =>
  Effect.gen(function* () {
    const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
    const adapter = makeCapturingCodexAdapter(turns, { modelSelection, response: "Done" });
    const checked = yield* Deferred.make<ReadonlyArray<string>>();
    const layer = ProviderReplayHarness.layerWithRegistry(
      { name: "inherited-roster" },
      ProviderAdapterRegistry.layerFromAdapters([
        {
          ...adapter,
          openSession: (input) =>
            adapter.openSession(input).pipe(
              Effect.map((session) => ({
                ...session,
                ensureThread: (request) =>
                  session.ensureThread(request).pipe(
                    Effect.map((thread) => ({
                      ...thread,
                      pendingBackgroundTasks: [{ taskId: "old", kind: "command" as const }],
                    })),
                  ),
                hasPendingBackgroundWorkForThread: (thread) =>
                  Deferred.succeed(
                    checked,
                    thread.pendingBackgroundTasks?.map((task) => task.taskId) ?? [],
                  ).pipe(Effect.as(false)),
              })),
            ),
        },
      ]),
      { runEffectWorker: false },
    );
    yield* Effect.gen(function* () {
      yield* startRun;
      assert.deepEqual(yield* Deferred.await(checked), ["old"]);
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projection = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(projection.runs[0]?.status, "completed");
    }).pipe(Effect.provide(layer));
  }),
);
