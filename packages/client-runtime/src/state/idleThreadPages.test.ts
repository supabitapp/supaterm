import { EnvironmentId, RunId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it, vi } from "vite-plus/test";

import { startIdleThreadPageSaver, threadsThatWentIdle } from "./idleThreadPages.ts";
import type { EnvironmentThreadShell } from "./models.ts";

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

describe("startIdleThreadPageSaver", () => {
  it("saves each finished thread once while rows keep their object, move and leave the list", async () => {
    const row = (...args: Parameters<typeof thread>) =>
      thread(...args) as unknown as EnvironmentThreadShell;
    const registry = AtomRegistry.make();
    const [a, b, c] = [row("a", "working"), row("b", "working"), row("c", "idle")];
    const threadsAtom = Atom.make<ReadonlyArray<EnvironmentThreadShell>>([a, b, c]);
    const saved: string[] = [];
    const drained = Promise.withResolvers<void>();
    const stop = startIdleThreadPageSaver({
      registry,
      threadsAtom,
      save: (ref) => {
        saved.push(ref.threadId);
        if (saved.length === 2) drained.resolve();
        return Promise.resolve(AsyncResult.success("saved" as const));
      },
    });

    const finishedB = row("b", "idle");
    registry.set(threadsAtom, [a, finishedB, c]);
    expect(saved).toEqual(["b"]);

    registry.set(threadsAtom, [finishedB, c]);
    registry.set(threadsAtom, [c, finishedB]);
    expect(saved).toEqual(["b"]);

    registry.set(threadsAtom, [c, finishedB, row("a", "idle")]);
    await drained.promise;
    expect(saved).toEqual(["b", "a"]);
    stop();
    registry.dispose();
  });
});
