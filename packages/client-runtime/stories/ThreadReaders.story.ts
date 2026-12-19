import {
  EventId,
  MessageId,
  ORCHESTRATION_V2_WS_METHODS,
  OrchestrationV2GetThreadProjectionError,
  OrchestrationV2ThreadStreamItem,
} from "@supaterm/contracts";
import { afterEach, expect, it, vi } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";
import { AsyncResult, Atom } from "effect/reactivity";

import { createEnvironmentThreadDetailAtoms } from "../src/state/threadDetail.ts";
import { THREAD_SNAPSHOT_IDLE_TTL_MS } from "../src/state/threadRetention.ts";
import { createEnvironmentThreadStateAtoms } from "../src/state/threads.ts";
import * as Story from "../testkit/story/Story.ts";
import {
  atomRegistry,
  awaitAtom,
  makeAtomRuntime,
  recordRpcStream,
  type ClientStoryState,
} from "../testkit/story/Runner.ts";

const { Thread } = Story;
const box = Thread.box("thread-readers", {
  serverConfig: { threadResumeCompletionMarker: true, threadSnapshotPagination: true },
});
const ref = { environmentId: box.environmentId, threadId: Thread.THREAD_ID };
const encodeItem = Schema.encodeSync(Schema.toCodecJson(OrchestrationV2ThreadStreamItem));
const projection = Thread.projection({ title: "Cached thread" });
const newRegistry = () => atomRegistry({ defaultIdleTTL: 60_000, timeoutResolution: 1 });

const makeReaders = Effect.fn("ThreadReaders.make")(function* (
  state: ClientStoryState,
  pending: boolean,
) {
  const host = state.host(box);
  const subscriptions = yield* recordRpcStream<OrchestrationV2ThreadStreamItem>(
    host,
    ORCHESTRATION_V2_WS_METHODS.subscribeThread,
    { encode: encodeItem },
  );
  const canLoad = Atom.make(!pending);
  const raw = createEnvironmentThreadStateAtoms(yield* makeAtomRuntime(state), () => canLoad);
  const details = createEnvironmentThreadDetailAtoms(raw.stateAtom);
  const atom = details.stateAtom(ref);
  const registry = yield* newRegistry();
  const sync = Effect.gen(function* () {
    const sub = yield* subscriptions.take();
    sub.send(Thread.snapshot(8, projection), Thread.synced());
    yield* awaitAtom(registry, atom, (value) => value.status === "live");
    return sub;
  });
  return {
    raw: raw.stateAtom(ref.environmentId, ref.threadId),
    details,
    registry,
    atom,
    canLoad,
    subscriptions,
    sync,
    host,
    counters: state.storage.counters,
  };
});

const withReaders = (
  name: string,
  run: (
    readers: Effect.Success<ReturnType<typeof makeReaders>>,
  ) => Effect.Effect<void, never, Scope.Scope>,
  pending = false,
) =>
  Story.make({ name, hosts: [box] })(
    Story.Client.registerBearer(box),
    Story.Client.awaitConnected(box),
    Story.do(name, (state) => makeReaders(state, pending).pipe(Effect.flatMap(run))),
  );

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it.effect("holds all detail readers until a pending creation can load", () =>
  withReaders(
    "pending-creation",
    ({ details, registry, atom, canLoad, subscriptions, raw, counters, sync }) =>
      Effect.gen(function* () {
        registry.mount(details.threadAtom(ref));
        registry.mount(details.queuedCountAtom(ref));
        registry.mount(details.subagentsSourceAtom(ref));
        yield* awaitAtom(
          registry,
          raw,
          (result) => AsyncResult.isSuccess(result) && !result.waiting,
        );
        expect(registry.get(atom).status).toBe("empty");
        expect(subscriptions.all).toHaveLength(0);
        expect(counters.threadLoads).toBe(0);
        registry.set(canLoad, true);
        yield* sync;
        expect(Option.getOrThrow(registry.get(atom).data)).toEqual(projection);
        expect(subscriptions.activeCount()).toBe(1);
        expect(counters.threadLoads).toBe(1);
      }),
    true,
  ),
);

it.effect("recovers when pending creation is discovered after a missing snapshot", () =>
  withReaders(
    "missing-then-created",
    ({ registry, atom, canLoad, subscriptions, host, sync, counters }) =>
      Effect.gen(function* () {
        host.setHttpPatternHandler(
          "missing",
          (path) => path.endsWith("/bounded"),
          () =>
            Effect.succeed(
              Response.json(
                {
                  _tag: "EnvironmentResourceNotFoundError",
                  code: "not_found",
                  reason: "thread_not_found",
                  traceId: "missing-thread",
                },
                { status: 404 },
              ),
            ),
        );
        registry.mount(atom);
        const first = yield* subscriptions.take();
        first.socket.sendExitFail(
          first.request.id,
          new OrchestrationV2GetThreadProjectionError({
            threadId: ref.threadId,
            message: "Thread not found",
          }),
        );
        yield* TestClock.adjust("250 millis");
        yield* awaitAtom(registry, atom, (value) => value.status === "deleted");
        const boundedRequests = () =>
          host.httpRequests.filter((request) => request.pathname.endsWith("/bounded"));
        expect(boundedRequests()).toHaveLength(1);
        registry.set(canLoad, false);
        yield* awaitAtom(registry, atom, (value) => value.status === "empty");
        registry.set(canLoad, true);
        yield* sync;
        expect(boundedRequests()).toHaveLength(1);
        expect(counters.threadLoads).toBe(2);
        expect(subscriptions.all).toHaveLength(2);
        expect(Option.getOrThrow(registry.get(atom).data)).toEqual(projection);
      }),
  ),
);

it.effect("shares a stream until the last detail reader unmounts", () =>
  withReaders("shared-detail", ({ details, registry, subscriptions, sync }) =>
    Effect.gen(function* () {
      const unmountMessages = registry.mount(details.visibleTurnItemsAtom(ref));
      const first = yield* sync;
      const unmountStatus = registry.mount(details.statusAtom(ref));
      unmountMessages();
      expect(subscriptions.all).toHaveLength(1);
      expect(subscriptions.activeCount()).toBe(1);
      unmountStatus();
      yield* Deferred.await(first.closed);
      expect(subscriptions.activeCount()).toBe(0);
    }),
  ),
);

it.effect("resumes cached thread data after the raw atom is collected", () =>
  withReaders("thread-weak-cache", ({ registry, atom, subscriptions, raw, sync, counters }) =>
    Effect.gen(function* () {
      const unmount = registry.mount(atom);
      const first = yield* sync;
      const latest = Option.getOrThrow(registry.get(atom).data);
      unmount();
      yield* Deferred.await(first.closed);
      const deref = WeakRef.prototype.deref;
      vi.spyOn(WeakRef.prototype, "deref").mockImplementation(function (this: WeakRef<object>) {
        const value = deref.call(this);
        return value === raw ? undefined : value;
      });
      const remount = registry.mount(atom);
      expect(Option.getOrThrow(registry.get(atom).data)).toBe(latest);
      const next = yield* subscriptions.take();
      expect(next.input.afterSequence).toBe(8);
      expect(counters.threadLoads).toBe(1);
      remount();
      yield* Deferred.await(next.closed);
    }),
  ),
);

it.effect.each(["another registry", "five idle minutes"] as const)(
  "reads from disk again after %s",
  (reason) =>
    withReaders("thread-cache-lifetime", ({ registry, atom, subscriptions, sync, counters }) =>
      Effect.gen(function* () {
        if (reason === "five idle minutes")
          vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
        const unmount = registry.mount(atom);
        const first = yield* sync;
        unmount();
        yield* Deferred.await(first.closed);
        yield* Effect.yieldNow;
        if (reason === "five idle minutes")
          yield* Effect.promise(() => vi.advanceTimersByTimeAsync(THREAD_SNAPSHOT_IDLE_TTL_MS + 1));
        const nextRegistry = reason === "another registry" ? yield* newRegistry() : registry;
        const remount = nextRegistry.mount(atom);
        const next = yield* subscriptions.take();
        expect(counters.threadLoads).toBe(2);
        remount();
        yield* Deferred.await(next.closed);
      }),
    ),
);

const rpcStreamBufferSize = 16;
it.effect.each([1, rpcStreamBufferSize, 500])(
  "publishes once per RPC batch for frames of %i messages",
  (batchSize) =>
    withReaders("thread-message-batches", ({ registry, atom, subscriptions }) =>
      Effect.gen(function* () {
        const unmount = registry.mount(atom);
        const first = yield* subscriptions.take();
        first.send(Thread.snapshot(7, projection), Thread.synced());
        yield* awaitAtom(registry, atom, (value) => value.status === "live");
        const messages = Atom.map(atom, (value) => Option.getOrNull(value.data)?.messages);
        let updates = 0;
        const unsubscribe = registry.subscribe(messages, () => updates++);
        const awaitText = (text: string) =>
          awaitAtom(registry, messages, (value) => value?.[0]?.text === text);
        const messageEvent = (
          sequence: number,
          id: string,
          text: string,
        ): OrchestrationV2ThreadStreamItem => ({
          kind: "event",
          sequence,
          event: {
            id: EventId.make(id),
            type: "message.updated",
            threadId: Thread.THREAD_ID,
            occurredAt: projection.thread.createdAt,
            payload: {
              id: MessageId.make("replayed-message"),
              threadId: Thread.THREAD_ID,
              runId: null,
              nodeId: null,
              role: "assistant",
              text,
              streaming: true,
              attachments: [],
              createdBy: "agent",
              creationSource: "provider",
              createdAt: projection.thread.createdAt,
              updatedAt: projection.thread.createdAt,
            },
          },
        });
        const events = Array.from({ length: 500 }, (_, index) =>
          messageEvent(8 + index, `replay-${index}`, `${index},`),
        );
        for (let offset = 0; offset < events.length; offset += batchSize) {
          first.send(...events.slice(offset, offset + batchSize));
          yield* awaitText(`${Math.min(offset + batchSize, events.length) - 1},`);
        }
        first.send(events[499]!, events[0]!, messageEvent(508, "replay-tail", "tail,"));
        yield* awaitText("tail,");
        expect(updates).toBe(
          Math.ceil(events.length / Math.min(batchSize, rpcStreamBufferSize)) + 1,
        );
        unsubscribe();
        unmount();
        yield* Deferred.await(first.closed);
        const remount = registry.mount(atom);
        const next = yield* subscriptions.take();
        expect(next.input.afterSequence).toBe(508);
        remount();
        yield* Deferred.await(next.closed);
      }),
    ),
);
