import { EnvironmentId, RunId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  backgroundPageSavedAtom,
  startIdleThreadPageSaver,
  threadsThatWentIdle,
} from "./idleThreadPages.ts";

const environmentId = EnvironmentId.make("environment-1");
const now = "2026-06-01T01:00:00.000Z";

function thread(
  id: string,
  state: "working" | "pendingApproval" | "idle",
  options: {
    readonly run?: string;
    readonly done?: boolean;
    readonly snoozedUntil?: string;
  } = {},
) {
  const working = state !== "idle";
  const runId = RunId.make(options.run ?? "run-1");
  return {
    id: ThreadId.make(id),
    environmentId,
    connectionPhase: "connected" as const,
    hasPendingApprovals: state === "pendingApproval",
    hasPendingUserInput: false,
    doneOverride: options.done ? ("done" as const) : null,
    snoozedUntil: options.snoozedUntil ?? null,
    latestRun: {
      runId,
      status: working ? ("running" as const) : ("completed" as const),
      requestedAt: null,
      startedAt: null,
      completedAt: working ? null : "2026-06-01T00:30:00.000Z",
      assistantMessageId: null,
    },
    runtime: {
      status: working ? ("running" as const) : ("completed" as const),
      activeRunId: working ? runId : null,
      providerInstanceId: ProviderInstanceId.make("codex"),
      providerName: "Codex",
      lastError: null,
      updatedAt: "2026-06-01T00:00:00.000Z",
    },
  };
}

const ids = (result: ReturnType<typeof threadsThatWentIdle>) =>
  result.idle.map((ref) => ref.threadId);

describe("threadsThatWentIdle", () => {
  it("returns a thread that stopped working or appeared since its environment was first listed", () => {
    const first = threadsThatWentIdle(
      new Map(),
      [thread("a", "working"), thread("b", "idle")],
      now,
    );
    expect(ids(first)).toEqual([]);

    const second = threadsThatWentIdle(
      first.seen,
      [thread("a", "idle"), thread("b", "idle"), thread("new", "idle")],
      now,
    );
    expect(ids(second)).toEqual(["a", "new"]);

    expect(ids(threadsThatWentIdle(second.seen, [thread("a", "idle")], now))).toEqual([]);
  });

  it("returns a thread that finished while it was off the list, and only then", () => {
    const rows = [thread("a", "working"), thread("b", "idle")];
    const first = threadsThatWentIdle(new Map(), rows, now);
    const away = threadsThatWentIdle(first.seen, [], now);
    const back = [thread("a", "idle"), thread("b", "idle")];
    expect(ids(threadsThatWentIdle(away.seen, back, now))).toEqual(["a"]);
  });

  it("returns an idle thread whose run changed between updates", () => {
    const first = threadsThatWentIdle(new Map(), [thread("a", "idle", { run: "run-1" })], now);
    expect(
      ids(threadsThatWentIdle(first.seen, [thread("a", "idle", { run: "run-2" })], now)),
    ).toEqual(["a"]);
  });

  it("returns a thread when the run that waited for approval finishes", () => {
    const running = threadsThatWentIdle(new Map(), [thread("a", "working")], now);
    const pending = threadsThatWentIdle(running.seen, [thread("a", "pendingApproval")], now);
    const finished = threadsThatWentIdle(pending.seen, [thread("a", "idle")], now);

    expect(ids(pending)).toEqual([]);
    expect(ids(finished)).toEqual(["a"]);
    expect(ids(threadsThatWentIdle(finished.seen, [thread("a", "idle")], now))).toEqual([]);
  });

  it("skips done and snoozed threads", () => {
    const first = threadsThatWentIdle(
      new Map(),
      [thread("done", "working"), thread("snoozed", "working"), thread("listed", "working")],
      now,
    );
    const second = threadsThatWentIdle(
      first.seen,
      [
        thread("done", "idle", { done: true }),
        thread("snoozed", "idle", { snoozedUntil: "2026-06-02T00:00:00.000Z" }),
        thread("listed", "idle"),
      ],
      now,
    );
    expect(ids(second)).toEqual(["listed"]);
  });

  it("waits for the socket when an early shell reports a completion and rechecks eligibility", () => {
    const registry = AtomRegistry.make();
    const rows = (state: "working" | "idle", connectionPhase: "connecting" | "connected") =>
      ["a", "b", "c"].map((id) => ({
        ...thread(id, state, {
          done: id === "a" && state === "idle" && connectionPhase === "connected",
        }),
        connectionPhase,
      }));
    const threadsAtom = Atom.make(rows("working", "connected"));
    const saved: string[] = [];
    const stop = startIdleThreadPageSaver({
      registry,
      threadsAtom,
      save: ({ threadId }) => {
        saved.push(threadId);
        return Promise.resolve(AsyncResult.success("saved" as const));
      },
    });
    registry.set(threadsAtom, rows("idle", "connecting"));
    expect(saved).toEqual([]);
    registry.set(threadsAtom, rows("idle", "connected"));
    expect(saved).toEqual(["b"]);
    stop();
    registry.dispose();
  });

  it("waits for foreground even on a connected socket and skips only the saved run", () => {
    const registry = AtomRegistry.make();
    const active = Atom.make(false);
    const threadsAtom = Atom.make([thread("a", "working"), thread("b", "working")]);
    const save = vi.fn(async () => AsyncResult.success("saved" as const));
    const stop = startIdleThreadPageSaver({
      registry,
      threadsAtom,
      save,
      activity: {
        isActive: () => registry.get(active),
        onActive: (resume) => registry.subscribe(active, resume),
      },
    });
    registry.set(threadsAtom, [thread("a", "idle"), thread("b", "idle")]);
    expect(save).not.toHaveBeenCalled();
    registry.set(backgroundPageSavedAtom, {
      ref: { environmentId, threadId: ThreadId.make("a") },
      runId: RunId.make("run-1"),
    });
    registry.set(backgroundPageSavedAtom, {
      ref: { environmentId, threadId: ThreadId.make("b") },
      runId: RunId.make("older"),
    });
    registry.set(active, true);
    expect(save).toHaveBeenCalledExactlyOnceWith({ environmentId, threadId: "b" });
    stop();
    registry.dispose();
  });

  it("cancels a waiting save when its row leaves the list", () => {
    const registry = AtomRegistry.make();
    const rows = (state: "working" | "idle", connectionPhase: "connecting" | "connected") =>
      ["a", "b"].map((id) => ({ ...thread(id, state), connectionPhase }));
    const threadsAtom = Atom.make(rows("working", "connected"));
    const saved: string[] = [];
    const stop = startIdleThreadPageSaver({
      registry,
      threadsAtom,
      save: ({ threadId }) => {
        saved.push(threadId);
        return Promise.resolve(AsyncResult.success("saved" as const));
      },
    });
    registry.set(threadsAtom, rows("idle", "connecting"));
    registry.set(threadsAtom, rows("idle", "connecting").slice(1));
    registry.set(threadsAtom, rows("idle", "connected"));
    expect(saved).toEqual(["b"]);
    stop();
    registry.dispose();
  });

  it("retries a failed page once after reconnect and drops superseded work", async () => {
    vi.useFakeTimers();
    const registry = AtomRegistry.make();
    const rows = (state: "working" | "idle", connectionPhase: "connected" | "connecting") =>
      ["a", "b"].map((id) => ({ ...thread(id, state), connectionPhase }));
    const threadsAtom = Atom.make(rows("working", "connected"));
    const saved: string[] = [];
    const stop = startIdleThreadPageSaver({
      registry,
      threadsAtom,
      save: ({ threadId }) => {
        saved.push(threadId);
        return Promise.resolve(AsyncResult.success("retry" as const));
      },
    });
    try {
      registry.set(threadsAtom, rows("idle", "connected"));
      await vi.advanceTimersByTimeAsync(0);
      expect(saved).toEqual(["a", "b"]);
      registry.set(threadsAtom, rows("idle", "connecting"));
      await vi.runAllTimersAsync();
      expect(saved).toEqual(["a", "b"]);
      registry.set(threadsAtom, [thread("a", "idle"), thread("b", "working")]);
      await vi.runAllTimersAsync();
      expect(saved).toEqual(["a", "b", "a"]);
    } finally {
      stop();
      registry.dispose();
      vi.useRealTimers();
    }
  });

  it("drains simultaneous completions across environments without dropping the overflow", async () => {
    const registry = AtomRegistry.make();
    const rows = (state: "working" | "idle") =>
      Array.from({ length: 10 }, (_, i) => ({
        ...thread(String(i), state),
        environmentId: EnvironmentId.make("host-" + i),
      }));
    const threadsAtom = Atom.make(rows("working"));
    const saved: string[] = [];
    const first = Promise.withResolvers<void>();
    const drained = Promise.withResolvers<void>();
    const stop = startIdleThreadPageSaver({
      registry,
      threadsAtom,
      save: ({ threadId }) => {
        saved.push(threadId);
        if (saved.length === 10) drained.resolve();
        return first.promise.then(() => AsyncResult.success("saved" as const));
      },
    });
    registry.set(threadsAtom, rows("idle"));
    expect(saved).toHaveLength(8);
    first.resolve();
    await drained.promise;
    expect(new Set(saved).size).toBe(10);
    stop();
    registry.dispose();
  });
});
