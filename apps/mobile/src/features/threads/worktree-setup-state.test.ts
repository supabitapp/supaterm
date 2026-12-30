import { MessageId, ScheduledTaskId, ThreadId } from "@supaterm/contracts/baseSchemas";
import {
  pendingWorktreeSetupStage,
  type WorktreeSetupSnapshot,
} from "@supaterm/contracts/worktreeSetup";
import {
  resolveVisibleWorktreeSetup,
  skippableWorktreePrompt,
  worktreeSetupSkip,
} from "@supaterm/client-runtime/worktree-setup";
import { describe, expect, it } from "vite-plus/test";
import * as DateTime from "effect/DateTime";
import {
  finishWorktreeSetupExit,
  nextWorktreeSetupPresence,
  resolveWorktreeSetupSnapshot,
  worktreeSetupCardMode,
} from "./worktree-setup-state";

const threadId = ThreadId.make("setup-thread");
const hold = (snapshot: WorktreeSetupSnapshot) => ({ snapshot, released: false });
const running: WorktreeSetupSnapshot = {
  threadId,
  sequence: 1,
  phase: "running",
  startedAt: "2026-09-17T00:00:00.000Z",
  endedAt: null,
  branch: "feature",
  baseRef: "main",
  worktreePath: null,
  setupScript: null,
  stages: [],
  error: null,
};

const run = (
  userMessageId: string,
  requestedAt: string,
  startedAt: string | null,
  status: "running" | "queued" | "completed" = "completed",
) => ({
  userMessageId: MessageId.make(userMessageId),
  status,
  requestedAt: DateTime.makeUnsafe(requestedAt),
  startedAt: startedAt === null ? null : DateTime.makeUnsafe(startedAt),
});
const firstMessage = { id: "first", createdAt: running.startedAt };
const firstRun = run("first", running.startedAt, running.startedAt);

describe("mobile worktree setup handoff", () => {
  it("keeps the finished setup as a summary after handoff and follow-ups", () => {
    const done = { ...running, phase: "done" as const, sequence: 2 };
    const held = resolveWorktreeSetupSnapshot(threadId, done, hold(running));
    expect(held?.snapshot).toBe(done);
    expect(
      resolveVisibleWorktreeSetup({
        live: done,
        recorded: null,
        runs: [],
        userMessages: [firstMessage],
      }),
    ).toBe(done);
    const finished = resolveVisibleWorktreeSetup({
      live: done,
      recorded: null,
      runs: [firstRun],
      userMessages: [firstMessage],
    });
    expect(finished).toBe(done);
    expect(worktreeSetupCardMode(done, true, false)).toBe("summary");
    const afterFirstMessageEdit = {
      live: done,
      recorded: null,
      userMessages: [firstMessage],
      runs: [firstRun, run("first", running.startedAt, null)],
    };
    expect(resolveVisibleWorktreeSetup(afterFirstMessageEdit)).toBe(done);
    expect(resolveWorktreeSetupSnapshot(threadId, undefined, held)).toBe(held);

    const card = {
      snapshot: done,
      turnStarted: false,
      onSkipWorktree: null,
      onSkipScript: null,
    };
    const shown = nextWorktreeSetupPresence({ setup: null, exiting: false, generation: 0 }, card);
    expect(nextWorktreeSetupPresence(shown, { ...card, onSkipWorktree: () => {} })).toBe(shown);
    const leaving = nextWorktreeSetupPresence(shown, null);
    expect(leaving).toEqual({ setup: card, exiting: true, generation: 0 });
    expect(nextWorktreeSetupPresence(leaving, null)).toBe(leaving);
    expect(finishWorktreeSetupExit(leaving, 0)).toEqual({
      setup: null,
      exiting: false,
      generation: 1,
    });

    const returned = { ...card, turnStarted: true, snapshot: { ...done, sequence: 3 } };
    const leavingAgain = nextWorktreeSetupPresence(
      nextWorktreeSetupPresence(leaving, returned),
      null,
    );
    expect(leavingAgain).toEqual({ setup: returned, exiting: true, generation: 1 });
    expect(finishWorktreeSetupExit(leavingAgain, 0)).toBe(leavingAgain);
  });

  it.each(["failed"] as const)("retains %s details after the stream closes", (phase) => {
    const settled = { ...running, phase, sequence: 3, endedAt: "2026-09-17T00:00:30.000Z" };
    const held = resolveWorktreeSetupSnapshot(threadId, settled, hold(running));
    expect(resolveWorktreeSetupSnapshot(threadId, null, held)?.snapshot).toBe(settled);
    expect(resolveWorktreeSetupSnapshot(threadId, running, held)).toBe(held);
    expect(
      resolveVisibleWorktreeSetup({
        live: settled,
        recorded: null,
        runs: [],
        userMessages: [firstMessage],
      }),
    ).toBe(settled);
    expect(
      resolveVisibleWorktreeSetup({
        live: settled,
        recorded: null,
        runs: [],
        userMessages: [firstMessage, { id: "follow-up", createdAt: "2026-09-17T00:01:00.000Z" }],
      }),
    ).toBeNull();
    const latest = { id: "latest", createdAt: "2026-09-18T00:00:00.000Z" };
    expect(
      resolveVisibleWorktreeSetup({
        live: settled,
        recorded: null,
        runs: [firstRun, run(latest.id, latest.createdAt, latest.createdAt)],
        userMessages: [latest],
      }),
    ).toBeNull();
    // The agent woke up by itself, so nobody has replied to the failure yet.
    expect(
      resolveVisibleWorktreeSetup({
        live: settled,
        recorded: null,
        runs: [firstRun, run("wake-up", latest.createdAt, latest.createdAt)],
        userMessages: [firstMessage],
      }),
    ).toBe(settled);
  });

  it("does not carry a previous thread's progress across navigation", () => {
    const otherId = ThreadId.make("other-thread");
    expect(resolveWorktreeSetupSnapshot(otherId, running, hold(running))).toBeNull();
    const other = { ...running, threadId: otherId };
    expect(resolveWorktreeSetupSnapshot(otherId, other, hold(running))?.snapshot).toBe(other);
  });

  it("offers to skip only a prompt that nothing else depends on", () => {
    const lineage = {
      rootThreadId: threadId,
      parentThreadId: null,
      relationshipToParent: null,
    } as const;
    const prompt = { role: "user" as const };
    const reply = { role: "assistant" as const };
    const skippable = (
      messages: Parameters<typeof skippableWorktreePrompt>[0]["messages"],
      relationshipToParent: "subagent" | null = null,
    ) =>
      skippableWorktreePrompt({
        thread: { lineage: { ...lineage, relationshipToParent } },
        messages,
      });
    expect(skippable([prompt, reply])).toBe(prompt);
    expect(skippable([prompt, { role: "user" }])).toBeNull();
    expect(skippable([prompt], "subagent")).toBeNull();
    expect(skippable([{ ...prompt, scheduledTaskId: ScheduledTaskId.make("nightly") }])).toBeNull();
  });

  it("never offers to skip the worktree once a script has held the agent", () => {
    const at = (status: "running" | "skipped") =>
      worktreeSetupSkip({
        ...running,
        setupScript: { name: "Install", command: "npm i", terminalId: "setup", skippable: true },
        stages: [{ ...pendingWorktreeSetupStage("setup-script"), status }],
      });
    expect(worktreeSetupSkip(running)).toBe("worktree");
    expect(at("running")).toBe("script");
    expect(at("skipped")).toBeNull();
  });
});
