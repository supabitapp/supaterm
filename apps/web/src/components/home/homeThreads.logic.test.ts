import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/models";
import {
  EnvironmentId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type ThreadPullRequestLink,
} from "@supaterm/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture, type ThreadFixtureOverrides } from "../../test-fixtures";
import { groupHomeThreads } from "./homeThreads.logic";

const NOW = "2026-03-10T12:00:00.000Z";
const EARLIER = "2026-03-10T11:00:00.000Z";
const LATER = "2026-03-10T13:00:00.000Z";
const offline = EnvironmentId.make("environment-offline");

function thread(id: string, overrides: ThreadFixtureOverrides = {}): EnvironmentThreadShell {
  return makeThreadFixture({ id: ThreadId.make(id), title: id, ...overrides });
}

function run(status: "running" | "completed" | "failed", completedAt: string | null = EARLIER) {
  return {
    runtime: {
      status,
      activeRunId: null,
      providerInstanceId: ProviderInstanceId.make("codex"),
      providerName: "Codex",
      lastError: null,
      updatedAt: EARLIER,
    },
    latestRun: {
      runId: RunId.make(`run-${status}`),
      status,
      assistantMessageId: null,
      requestedAt: EARLIER,
      startedAt: EARLIER,
      completedAt: status === "running" ? null : completedAt,
    },
  };
}

function pullRequest(
  number: number,
  state: "open" | "merged" | "closed",
  overrides: Partial<ThreadPullRequestLink> = {},
): ThreadPullRequestLink {
  return {
    host: "github.com",
    repository: "acme/app",
    number,
    url: `https://github.com/acme/app/pull/${number}`,
    source: "created",
    linkedAt: EARLIER,
    snapshot: {
      state,
      title: `PR ${number}`,
      headBranch: `branch-${number}`,
      baseBranch: "main",
      isDraft: false,
      updatedAt: EARLIER,
      syncedAt: EARLIER,
    },
    stack: null,
    ...overrides,
  } as ThreadPullRequestLink;
}

const group = (
  threads: ReadonlyArray<EnvironmentThreadShell>,
  isWorking?: (thread: EnvironmentThreadShell) => boolean,
) =>
  groupHomeThreads({
    threads,
    delegatedUnderParent: new Set(),
    hiddenEnvironmentIds: new Set([offline]),
    now: NOW,
    ...(isWorking ? { isWorking } : {}),
  });

const ids = (threads: ReadonlyArray<EnvironmentThreadShell>) => threads.map((entry) => entry.id);

describe("groupHomeThreads", () => {
  it("puts each inbox thread in one group and leaves the rest out", () => {
    const groups = group([
      thread("approval", { ...run("running"), hasPendingApprovals: true }),
      thread("question", { ...run("running"), hasPendingUserInput: true }),
      thread("approval-while-reconnecting", {
        ...run("running"),
        hasPendingApprovals: true,
        connectionPhase: "reconnecting",
      }),
      thread("failed-unseen", { ...run("failed"), lastVisitedAt: "2026-03-10T10:00:00.000Z" }),
      thread("failed-seen", { ...run("failed"), lastVisitedAt: LATER }),
      thread("failed-seen-undated", { ...run("failed", null), lastVisitedAt: LATER }),
      thread("plan-ready", {
        ...run("completed"),
        interactionMode: "plan",
        hasActionableProposedPlan: true,
      }),
      thread("plan-still-running", {
        ...run("running"),
        interactionMode: "plan",
        hasActionableProposedPlan: true,
      }),
      thread("running", run("running")),
      thread("completed", run("completed")),
      thread("never-ran"),
      thread("done", { ...run("completed"), doneOverride: "done" }),
      thread("snoozed", { ...run("running"), snoozedAt: EARLIER, snoozedUntil: LATER }),
      thread("archived", { ...run("running"), archivedAt: EARLIER }),
      thread("hidden-offline", { ...run("running"), environmentId: offline }),
    ]);

    expect(ids(groups.needsYou).toSorted()).toEqual([
      "approval",
      "approval-while-reconnecting",
      "failed-unseen",
      "plan-ready",
      "question",
    ]);
    expect(ids(groups.working).toSorted()).toEqual(["plan-still-running", "running"]);
    expect(ids(groups.finished).toSorted()).toEqual([
      "completed",
      "failed-seen",
      "failed-seen-undated",
    ]);
  });

  it("orders finished threads by when their run ended, not by a later reopen", () => {
    const groups = group([
      thread("older", { ...run("completed", "2026-03-10T09:00:00.000Z"), reopenedAt: NOW }),
      thread("newer", run("completed", "2026-03-10T11:30:00.000Z")),
    ]);
    expect(ids(groups.finished)).toEqual(["newer", "older"]);
  });

  it("keeps a thread in Working while the caller's grace holds it", () => {
    const groups = group([thread("between-runs", run("completed"))], () => true);
    expect(ids(groups.working)).toEqual(["between-runs"]);
    expect(groups.finished).toEqual([]);
  });

  it("lists each open pull request of the inbox once, from its newest snapshot", () => {
    const synced = (
      link: ThreadPullRequestLink,
      syncedAt: string,
      checksState: "passing" | "failing",
    ) => ({ ...link, snapshot: { ...link.snapshot!, syncedAt, checksState } });
    const groups = group([
      thread("stale", {
        ...run("completed"),
        pullRequests: [
          synced(pullRequest(1, "open"), EARLIER, "failing"),
          pullRequest(2, "merged"),
          pullRequest(3, "open", { snapshot: null }),
          pullRequest(4, "open", { source: "stack-dismissed" }),
          pullRequest(7, "open"),
          pullRequest(9, "open", {
            linkedAt: LATER,
            snapshot: { ...pullRequest(9, "open").snapshot!, updatedAt: null },
          }),
          synced(pullRequest(10, "open"), LATER, "failing"),
        ],
      }),
      thread("fresh", {
        ...run("completed"),
        pullRequests: [
          synced(pullRequest(1, "open", { repository: "Acme/App" }), LATER, "passing"),
          synced(pullRequest(9, "closed"), LATER, "passing"),
          pullRequest(10, "closed", {
            snapshot: { ...pullRequest(10, "closed").snapshot!, updatedAt: NOW },
          }),
        ],
      }),
      thread("done", {
        doneOverride: "done",
        pullRequests: [pullRequest(5, "open"), pullRequest(7, "merged")],
      }),
    ]);

    expect(
      groups.pullRequests.map(({ link, thread: owner }) => [
        link.number,
        owner.id,
        link.snapshot.checksState,
      ]),
    ).toEqual([[1, "fresh", "passing"]]);
  });
});
