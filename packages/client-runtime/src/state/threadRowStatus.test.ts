import {
  EnvironmentId,
  OrchestrationV2ThreadShell,
  ProviderInstanceId,
  RunId,
} from "@supaterm/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { threadActivity } from "@supaterm/shared/mobileActivity";
import { isThreadWorking } from "./threadInbox.ts";
import { presentThreadShell } from "./models.ts";
import { v2ThreadShell } from "./orchestrationV2TestFixtures.ts";
import { resolveThreadRowShownStatus, resolveThreadRowStatus } from "./threadRowStatus.ts";

const environmentId = EnvironmentId.make("environment-1");
const decodeThreadShell = Schema.decodeUnknownSync(OrchestrationV2ThreadShell);

describe("resolveThreadRowStatus", () => {
  it("shows a waiting guest message as Request, after the agent's own requests", () => {
    const thread = presentThreadShell(
      environmentId,
      decodeThreadShell({ ...v2ThreadShell, status: "running" }),
    );
    const guest = { ...thread, pendingGuestMessageCount: 1 };

    expect(resolveThreadRowStatus(guest)).toBe("request");
    expect(resolveThreadRowStatus({ ...guest, hasPendingUserInput: true })).toBe("input");
    expect(resolveThreadRowStatus({ ...guest, hasPendingApprovals: true })).toBe("approval");
  });

  const runtime = {
    status: "running" as const,
    activeRunId: null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: "Codex",
    lastError: null,
    updatedAt: "2026-03-09T10:00:00.000Z",
  };

  const idle = { hasPendingApprovals: false, hasPendingUserInput: false, runtime: null };

  it("presents decoded thread waits as Waiting while preserving requests and older servers", () => {
    const raw = {
      ...v2ThreadShell,
      status: "running",
      activeRunId: RunId.make("run-wait"),
      latestRunId: RunId.make("run-wait"),
    };
    const present = (shell: unknown) => presentThreadShell(environmentId, decodeThreadShell(shell));

    expect(resolveThreadRowStatus(present(raw))).toBe("working");
    const blocked = present({ ...raw, blockedOnThreadWait: true });
    expect(
      resolveThreadRowStatus({
        ...blocked,
        hasPendingApprovals: true,
        hasPendingUserInput: true,
      }),
    ).toBe("approval");
    expect(resolveThreadRowStatus({ ...blocked, hasPendingUserInput: true })).toBe("input");
    expect(resolveThreadRowStatus(blocked)).toBe("waiting");
    expect(resolveThreadRowStatus(present({ ...raw, blockedOnThreadWait: false }))).toBe("working");
  });

  it.each([
    ["connecting", "connecting"],
    ["reconnecting", "reconnecting"],
    ["offline", "offline"],
    ["error", "offline"],
    ["unsupported", "offline"],
    ["available", "offline"],
    ["connected", "working"],
    [undefined, "working"],
  ] as const)(
    "presents cached running work with connection phase %s as %s",
    (connectionPhase, status) => {
      expect(resolveThreadRowStatus({ ...idle, runtime, connectionPhase })).toBe(status);
    },
  );

  it.each([
    ["connecting", "connecting"],
    ["reconnecting", "reconnecting"],
    ["offline", "offline"],
    ["error", "offline"],
    ["unsupported", "offline"],
    ["available", "offline"],
  ] as const)(
    "shows %s as %s ahead of every cached status, and the cached status once connected",
    (connectionPhase, shown) => {
      const disconnected = { ...idle, runtime, connectionPhase };
      expect(resolveThreadRowStatus({ ...disconnected, hasPendingApprovals: true })).toBe(shown);
      expect(resolveThreadRowStatus({ ...disconnected, hasPendingUserInput: true })).toBe(shown);
      for (const [status, restored] of [
        ["failed", "failed"],
        ["completed", "ready"],
        ["cancelled", "ready"],
        ["interrupted", "ready"],
        ["idle", "waiting"],
      ] as const) {
        const thread = { ...idle, runtime: { ...runtime, status } };
        expect(resolveThreadRowStatus({ ...thread, connectionPhase })).toBe(shown);
        expect(resolveThreadRowStatus({ ...thread, connectionPhase: "connected" })).toBe(restored);
      }
    },
  );

  it.each([
    ["connecting", "connecting"],
    ["reconnecting", "reconnecting"],
    ["offline", "offline"],
    ["connected", "waiting"],
  ] as const)(
    "shows a run still waiting on its awaited command with a %s environment as %s",
    (connectionPhase, status) => {
      const thread = presentThreadShell(environmentId, {
        ...v2ThreadShell,
        latestRunId: RunId.make("run-awaited-command"),
        status: "completed",
        pendingBackgroundTasks: [{ taskId: "awaited", kind: "command", awaited: true }],
      });
      expect(resolveThreadRowShownStatus({ ...thread, connectionPhase })).toBe(status);
    },
  );

  it("keeps usage-limit stops Limited until the thread recovers", () => {
    const limited = {
      ...runtime,
      status: "failed" as const,
      lastError: "Plan limit reached",
      lastErrorClass: "usage_limit" as const,
    };
    expect(resolveThreadRowStatus({ ...idle, runtime: limited })).toBe("limited");
    expect(resolveThreadRowStatus({ ...idle, runtime: { ...limited, status: "running" } })).toBe(
      "working",
    );
    expect(resolveThreadRowStatus({ ...idle, runtime: { ...limited, status: "completed" } })).toBe(
      "ready",
    );
  });

  it("reports failed only while the latest run failed", () => {
    expect(
      resolveThreadRowStatus({
        ...idle,
        runtime: { ...runtime, status: "failed" as const, lastError: "boom" },
      }),
    ).toBe("failed");
    expect(
      resolveThreadRowStatus({
        ...idle,
        runtime: { ...runtime, status: "completed" as const, lastError: "persisted" },
      }),
    ).toBe("ready");
    expect(
      resolveThreadRowStatus({
        ...idle,
        runtime: { ...runtime, status: "idle" as const, lastError: "persisted" },
      }),
    ).toBe("waiting");
  });

  it("shows a task delegated to a linked environment as Working until the thread has state", () => {
    expect(resolveThreadRowStatus({ ...idle, remoteWorking: true })).toBe("working");
    expect(
      resolveThreadRowStatus({
        ...idle,
        remoteWorking: true,
        runtime: { ...runtime, status: "idle" as const },
      }),
    ).toBe("waiting");
  });

  it("keeps monitor progress wakes live and quiet even when the sidebar is ready", () => {
    const thread = presentThreadShell(environmentId, {
      ...v2ThreadShell,
      latestRunId: RunId.make("run-progress"),
      status: "completed",
      latestRunBackgroundWake: true,
      pendingBackgroundTasks: [{ taskId: "tail", kind: "monitor" }],
    });

    expect(resolveThreadRowStatus(thread)).toBe("ready");
    expect(threadActivity(thread.source)?.kind).toBe("held");
    const done = { ...thread.source, doneOverride: "done" as const };
    expect(threadActivity(done)).toMatchObject({ kind: "result", result: { dismissed: true } });
    expect(
      threadActivity({
        ...done,
        pendingBackgroundTasks: [{ taskId: "tail", kind: "monitor", awaited: true }],
      })?.kind,
    ).toBe("held");
  });

  it.each([
    { roster: "dev server", task: { kind: "command" }, status: "ready" },
    { roster: "dev server watchdog", task: { kind: "monitor" }, status: "ready" },
    { roster: "awaited command", task: { kind: "command", awaited: true }, status: "waiting" },
    { roster: "PR checks", task: { kind: "monitor", awaited: true }, status: "waiting" },
    { roster: "subagent", task: { kind: "subagent" }, status: "waiting" },
    { roster: "background task", task: { kind: "background_task" }, status: "waiting" },
  ] as const)(
    "presents an unseen completion with a $roster roster as $status",
    ({ task, status }) => {
      const thread = presentThreadShell(environmentId, {
        ...v2ThreadShell,
        latestRunId: RunId.make("run-background-completion"),
        status: "completed",
        latestRunCompletedAt: DateTime.makeUnsafe("2026-06-20T01:00:00.000Z"),
        lastVisitedAt: DateTime.makeUnsafe("2026-06-20T00:59:00.000Z"),
        pendingBackgroundTasks: [{ taskId: "background-work", ...task }],
      });

      expect(resolveThreadRowStatus(thread)).toBe(status);
      expect(isThreadWorking(thread)).toBe(status === "waiting");
      expect(threadActivity(thread.source)?.kind).toBe(status === "waiting" ? "held" : "result");
    },
  );
});

describe("resolveThreadRowShownStatus", () => {
  it("settles a failure the user opened to ready, keeping the raw status", () => {
    const failed = presentThreadShell(environmentId, {
      ...v2ThreadShell,
      status: "failed",
      latestRunId: RunId.make("run-failed"),
      latestRunCompletedAt: DateTime.makeUnsafe("2026-06-01T23:59:00.000Z"),
      lastVisitedAt: DateTime.makeUnsafe("2026-06-02T00:00:00.000Z"),
    });

    expect(resolveThreadRowStatus(failed)).toBe("failed");
    expect(resolveThreadRowShownStatus(failed)).toBe("ready");
    expect(resolveThreadRowShownStatus({ ...failed, lastVisitedAt: null })).toBe("failed");
    // A runtime failure without a failed run has no date, so a visit cannot settle it.
    expect(resolveThreadRowShownStatus({ ...failed, latestRun: null })).toBe("failed");
  });
});
