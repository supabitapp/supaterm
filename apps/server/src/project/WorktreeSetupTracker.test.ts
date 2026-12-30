import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { describe, expect, it } from "@effect/vitest";
import { ThreadId } from "@supaterm/contracts/baseSchemas";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as WorktreeSetupTracker from "./WorktreeSetupTracker.ts";

const threadId = ThreadId.make("thread-1");

describe("WorktreeSetupTracker", () => {
  it.effect("reopens the finished stages after a restart and accepts a fresh attempt", () =>
    Effect.gen(function* () {
      const first = yield* WorktreeSetupTracker.make;
      const input = {
        threadId,
        branch: "feature",
        baseRef: "main",
        stages: ["checkout", "agent"],
        fiber: null,
      } as const;
      yield* first.begin(input);
      yield* first.stageStatus(threadId, "checkout", "done");
      const done = yield* first.finish(threadId, "done");
      const reopened = yield* WorktreeSetupTracker.make;
      const subscribed = yield* Deferred.make<void>();
      const events = yield* reopened.stream({ threadId }).pipe(
        Stream.tap(() => Deferred.succeed(subscribed, undefined)),
        Stream.take(2),
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* Deferred.await(subscribed);
      yield* reopened.begin(input);
      const [saved, running] = yield* Fiber.join(events);
      expect(saved).toEqual(done);
      expect(running?.phase).toBe("running");
      expect(running?.attemptId).not.toBe(done?.attemptId);
    }).pipe(Effect.provide(KeyValueStore.layerMemory)),
  );

  it.effect("keeps the summary in a live subscription when the tracker releases it", () =>
    Effect.gen(function* () {
      const tracker = yield* WorktreeSetupTracker.make;
      const input = {
        threadId,
        branch: "feature",
        baseRef: "main",
        stages: ["checkout"],
        fiber: null,
      } as const;
      yield* tracker.begin(input);
      const done = yield* tracker.finish(threadId, "done");
      const subscribed = yield* Deferred.make<void>();
      const events = yield* tracker.stream({ threadId }).pipe(
        Stream.tap(() => Deferred.succeed(subscribed, undefined)),
        Stream.take(2),
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* Deferred.await(subscribed);
      yield* TestClock.adjust("1 minute");
      expect(yield* tracker.get(threadId)).toBeNull();
      yield* tracker.begin(input);
      const [saved, next] = yield* Fiber.join(events);
      expect(saved).toEqual(done);
      expect(next?.phase).toBe("running");
    }).pipe(Effect.provide(KeyValueStore.layerMemory)),
  );

  it.effect("records stage transitions, checkout progress, and the final phase", () =>
    Effect.gen(function* () {
      const tracker = yield* WorktreeSetupTracker.make.pipe(
        Effect.provide(KeyValueStore.layerMemory),
      );
      yield* tracker.begin({
        threadId,
        branch: "feature",
        baseRef: "main",
        stages: ["checkout", "fetch", "agent"],
        fiber: null,
      });

      const initial = yield* tracker.get(threadId);
      expect(initial?.stages.map((stage) => stage.id)).toEqual(["fetch", "checkout", "agent"]);
      expect(initial?.phase).toBe("running");

      yield* tracker.stageStatus(threadId, "fetch", "running");
      yield* tracker.stageStatus(threadId, "fetch", "done", "origin/main at abc1234");
      yield* tracker.stageStatus(threadId, "checkout", "running");
      yield* tracker.stage(threadId, "checkout", { percent: 42, detail: "42 / 100 files" });
      yield* tracker.finish(threadId, "failed", "boom");

      const final = yield* tracker.get(threadId);
      expect(final?.phase).toBe("failed");
      expect(final?.error).toBe("boom");
      const [fetch, checkout, agent] = final?.stages ?? [];
      expect(fetch).toMatchObject({ status: "done", detail: "origin/main at abc1234" });
      expect(fetch?.startedAt).not.toBeNull();
      expect(fetch?.endedAt).not.toBeNull();
      expect(checkout).toMatchObject({ status: "failed", percent: 42 });
      expect(agent?.status).toBe("pending");
      expect(final?.sequence).toBeGreaterThan(initial?.sequence ?? 0);
    }),
  );

  it.effect("stream emits the current snapshot first and then only newer ones", () =>
    Effect.gen(function* () {
      const tracker = yield* WorktreeSetupTracker.make.pipe(
        Effect.provide(KeyValueStore.layerMemory),
      );
      yield* tracker.begin({
        threadId,
        branch: null,
        baseRef: null,
        stages: ["agent"],
        fiber: null,
      });

      const collected = yield* tracker.stream({ threadId }).pipe(
        Stream.takeUntil((snapshot) => snapshot?.sequence === 2),
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* Effect.yieldNow;
      yield* tracker.stageStatus(threadId, "agent", "running");
      yield* tracker.appendTail(threadId, "agent", "line 1");

      const snapshots = yield* Fiber.join(collected);
      const sequences = snapshots.map((snapshot) => snapshot?.sequence ?? -1);
      expect(sequences.at(-1)).toBe(2);
      expect(sequences).toEqual([...sequences].toSorted((a, b) => a - b));
      expect(snapshots.at(-1)?.stages[0]?.tail).toEqual(["line 1"]);
    }),
  );

  it.effect("only sends the extra project check to subscribers that understand it", () =>
    Effect.gen(function* () {
      const tracker = yield* WorktreeSetupTracker.make.pipe(
        Effect.provide(KeyValueStore.layerMemory),
      );
      yield* tracker.begin({
        threadId,
        branch: null,
        baseRef: "HEAD",
        stages: ["fetch", "checkout"],
        projectCheckStartedAt: "2026-01-01T00:00:00.000Z",
        fiber: null,
      });
      const [legacy] = yield* tracker.stream({ threadId }).pipe(Stream.take(1), Stream.runCollect);
      const [current] = yield* tracker
        .stream({ threadId, includeProjectCheck: true })
        .pipe(Stream.take(1), Stream.runCollect);
      expect(legacy?.stages.map((stage) => stage.id)).toEqual(["fetch", "checkout"]);
      expect(current?.stages[0]).toMatchObject({ id: "check-project", status: "done" });
      expect(current?.stages.slice(1)).toEqual(legacy?.stages);
    }),
  );

  it.effect("cancel interrupts the bootstrap fiber and reports whether one was running", () =>
    Effect.gen(function* () {
      const tracker = yield* WorktreeSetupTracker.make.pipe(
        Effect.provide(KeyValueStore.layerMemory),
      );
      const started = yield* Deferred.make<void>();
      const fiber = yield* Deferred.succeed(started, undefined).pipe(
        Effect.andThen(Effect.never),
        Effect.forkChild,
      );
      yield* Deferred.await(started);
      yield* tracker.begin({ threadId, branch: null, baseRef: null, stages: ["agent"], fiber });

      expect(yield* tracker.cancel(threadId)).toBe(true);
      const exit = yield* Fiber.await(fiber);
      expect(Exit.hasInterrupts(exit)).toBe(true);

      yield* tracker.finish(threadId, "cancelled");
      expect(yield* tracker.cancel(threadId)).toBe(false);
      expect(yield* tracker.cancel(ThreadId.make("unknown"))).toBe(false);
    }),
  );
});
