import { ProjectId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { WS_METHODS } from "@supaterm/contracts/rpc";
import { describe, it } from "@effect/vitest";

import * as Story from "../testkit/story/Story.ts";

const { Client, Host, Vcs } = Story;

describe("Spec: VCS Subscriptions, Cached Refs, and Stacked Actions", () => {
  it.effect(
    "shares branch subscriptions and switches streams when vcsBranchStatus flips across reconnects",
    () => {
      const box = Vcs.box("vcs-branch-capability-flips", {
        capabilities: { vcsBranchStatus: true },
      });

      return Story.make({ name: "vcs-branch-capability-flips", hosts: [box] })(
        Vcs.open(box, { branchStream: { initialRef: "main" } }),
        Vcs.subscribeBranch(box, { as: "first", cwd: "/repo" }),
        Vcs.subscribeBranch(box, { as: "second", cwd: "/repo" }),
        Vcs.expectBranchPull(box, "first", [{ refName: "main", isRepo: true }]),
        Vcs.expectBranchPull(box, "second", [{ refName: "main", isRepo: true }]),
        Vcs.expectBranchMethods(box, [WS_METHODS.subscribeVcsBranch]),

        Vcs.setBranchRef(box, "fallback"),
        Vcs.setCapabilities(box, {}),
        Client.reconnect(box, { minGeneration: 2 }),
        Vcs.expectBranchReleased(box, "main"),
        Vcs.expectBranchPull(box, "first", [{ refName: "fallback", isRepo: true }]),
        Vcs.expectBranchPull(box, "second", [{ refName: "fallback", isRepo: true }]),
        Vcs.expectBranchMethods(box, [
          WS_METHODS.subscribeVcsBranch,
          WS_METHODS.subscribeVcsStatus,
        ]),

        Vcs.setBranchRef(box, "restored"),
        Vcs.setCapabilities(box, {
          vcsBranchStatus: true,
        }),
        Client.reconnect(box, { minGeneration: 3 }),
        Vcs.expectBranchReleased(box, "fallback"),
        Vcs.expectBranchPull(box, "first", [{ refName: "restored", isRepo: true }]),
        Vcs.expectBranchPull(box, "second", [{ refName: "restored", isRepo: true }]),
        Vcs.expectBranchMethods(box, [
          WS_METHODS.subscribeVcsBranch,
          WS_METHODS.subscribeVcsStatus,
          WS_METHODS.subscribeVcsBranch,
        ]),

        Vcs.disposeRegistry(box),
        Vcs.expectBranchReleased(box, "restored"),
      );
    },
  );

  it.effect(
    "shares one status stream across modes, defaults omitWorkingTreeFiles, and invalidates refs on refsRevision",
    () => {
      const box = Vcs.box("vcs-status-modes-and-refs-revision");
      const localSlim = { cwd: "/repo", includeRemote: false, omitWorkingTreeFiles: true };
      const fullSlim = { cwd: "/repo", omitWorkingTreeFiles: true };
      const fullFiles = { cwd: "/repo", omitWorkingTreeFiles: false };
      const expectedHistory = [localSlim, fullSlim, fullFiles, fullSlim, localSlim, fullSlim];

      return Story.make({
        name: "vcs-status-modes-and-refs-revision",
        hosts: [box],
        seedStorage: (storage) => {
          Vcs.seedRefsCache(storage, box, "/repo");
        },
      })(
        Vcs.open(box, { registry: "microtask", statusStream: true }),
        Vcs.expectSameStatusAtom(
          box,
          { cwd: "/repo" },
          { cwd: "/repo", includeRemote: true, omitWorkingTreeFiles: true },
        ),

        Vcs.mountStatus(box, "local", { cwd: "/repo", includeRemote: false }),
        Vcs.pushStatus(box, "local", Vcs.snapshot("feature/row", null)),
        Vcs.expectStatus(
          box,
          "local",
          { refName: "feature/row", aheadCount: 0, workingTree: { filesOmitted: true } },
          { awaitRefName: "feature/row" },
        ),
        Vcs.expectStatusStream(box, { subscriptions: [localSlim], liveStreams: 1 }),

        Vcs.mountStatus(box, "full", { cwd: "/repo" }, { expectImmediateSuccess: true }),
        Vcs.pushStatus(
          box,
          "full",
          Vcs.snapshot("feature/full", { aheadCount: 3, behindCount: 0 }),
        ),
        Vcs.expectStatus(
          box,
          "full",
          { refName: "feature/full", aheadCount: 3, workingTree: { filesOmitted: true } },
          { awaitRefName: "feature/full" },
        ),
        Vcs.expectStatus(
          box,
          "local",
          { refName: "feature/full", aheadCount: 3 },
          { awaitRefName: "feature/full" },
        ),
        Vcs.expectRefs(box, { revision: 0, clears: 0 }),

        Vcs.pushStatus(
          box,
          "full",
          Vcs.remoteUpdated({ aheadCount: 3, behindCount: 1, refsRevision: 1 }),
        ),
        Vcs.expectStatus(box, "full", { behindCount: 1 }, { awaitBehindCount: 1 }),
        Vcs.expectRefs(box, { revision: 1, clears: 1, cacheSize: 0 }),

        Vcs.pushStatus(
          box,
          "full",
          Vcs.remoteUpdated({ aheadCount: 3, behindCount: 2, refsRevision: 1 }),
        ),
        Vcs.expectStatus(box, "full", { behindCount: 2 }, { awaitBehindCount: 2 }),
        Vcs.expectRefs(box, { revision: 1, clears: 1 }),

        Vcs.pushStatus(
          box,
          "full",
          Vcs.remoteUpdated({ aheadCount: 3, behindCount: 3, refsRevision: 2 }),
        ),
        Vcs.expectStatus(box, "full", { behindCount: 3 }, { awaitBehindCount: 3 }),
        Vcs.expectRefs(box, { revision: 2, clears: 2 }),
        Vcs.expectStatusStream(box, {
          subscriptions: [localSlim, fullSlim],
          liveStreams: 1,
          maxLiveStreams: 1,
        }),

        Vcs.mountStatus(box, "fullFiles", { cwd: "/repo", omitWorkingTreeFiles: false }),
        Vcs.pushStatus(
          box,
          "fullFiles",
          Vcs.snapshot(
            "feature/files",
            { aheadCount: 3, behindCount: 3, refsRevision: 2 },
            { omitFiles: false },
          ),
        ),
        Vcs.expectStatus(
          box,
          "fullFiles",
          {
            refName: "feature/files",
            workingTree: { files: [{ path: "a.ts", insertions: 2, deletions: 1 }] },
          },
          {
            awaitPredicate: (v) =>
              v.refName === "feature/files" && v.workingTree.filesOmitted !== true,
          },
        ),
        Vcs.expectStatusStream(box, {
          subscriptions: [localSlim, fullSlim, fullFiles],
          liveStreams: 1,
          maxLiveStreams: 1,
        }),

        Vcs.unmountStatus(box, "fullFiles"),
        Vcs.pushStatus(
          box,
          "full",
          Vcs.snapshot("feature/full-after-commit", {
            aheadCount: 3,
            behindCount: 3,
            refsRevision: 2,
          }),
        ),
        Vcs.expectStatus(
          box,
          "full",
          { refName: "feature/full-after-commit", aheadCount: 3 },
          { awaitRefName: "feature/full-after-commit" },
        ),

        Vcs.unmountStatus(box, "full"),
        Vcs.expectStatus(box, "local", {}, { immediate: true }),
        Vcs.pushStatus(box, "local", Vcs.snapshot("feature/local-only", null)),
        Vcs.expectStatus(
          box,
          "local",
          { refName: "feature/local-only", aheadCount: 0 },
          { awaitRefName: "feature/local-only" },
        ),

        Vcs.mountStatus(box, "full", { cwd: "/repo" }),
        Vcs.pushStatus(
          box,
          "full",
          Vcs.snapshot("feature/full-again", { aheadCount: 1, behindCount: 0, refsRevision: 2 }),
        ),
        Vcs.expectStatus(
          box,
          "full",
          { refName: "feature/full-again", aheadCount: 1 },
          { awaitRefName: "feature/full-again" },
        ),
        Vcs.expectStatusStream(box, { subscriptions: expectedHistory }),

        Vcs.unmountStatus(box, "full", "local"),
        Vcs.expectStatusStream(box, {
          subscriptions: expectedHistory,
          liveStreams: 1,
          maxLiveStreams: 1,
        }),
      );
    },
  );

  it.effect(
    "reports a failed status stream, asks again after a delay and at once on refresh",
    () => {
      const box = Vcs.box("vcs-status-failed-stream-recovers");
      const fullSlim = { cwd: "/repo", omitWorkingTreeFiles: true };
      const locked = "Git index is locked.";

      return Story.make({ name: "vcs-status-failed-stream-recovers", hosts: [box] })(
        Vcs.open(box, { registry: "microtask", statusStream: true }),
        Vcs.mountStatus(box, "full", { cwd: "/repo" }),
        Vcs.pushStatus(box, "full", Vcs.snapshot("main", null)),
        Vcs.expectStatus(box, "full", { refName: "main" }, { awaitRefName: "main" }),

        Vcs.failStatus(box, "full", locked),
        Vcs.expectStatusFailure(box, "full", { detail: locked, lastRefName: "main" }),
        Vcs.expectStatusStream(box, { subscriptions: [fullSlim] }),
        Story.advance("1 second"),
        Vcs.expectStatusStream(box, { subscriptions: [fullSlim, fullSlim] }),

        Vcs.failStatus(box, "full", locked),
        Story.settle(),
        Vcs.refreshStatus(box, "full"),
        Story.settle(),
        Vcs.expectStatusStream(box, { subscriptions: [fullSlim, fullSlim, fullSlim] }),
        Vcs.pushStatus(box, "full", Vcs.snapshot("unlocked", null)),
        Vcs.expectStatus(box, "full", { refName: "unlocked" }, { awaitRefName: "unlocked" }),
      );
    },
  );

  it.effect(
    "emits cached refs immediately while live fetch is gated and persists the live result",
    () => {
      const box = Vcs.box("vcs-refs-cached-first");

      return Story.make({
        name: "vcs-refs-cached-first",
        hosts: [box],
        seedStorage: (storage) => {
          Vcs.seedRefsCache(storage, box, "/repo");
        },
      })(
        Vcs.open(box, { refsServer: { gateLive: true } }),
        Vcs.followCachedRefs(box, { as: "repo-refs", cwd: "/repo" }),
        Vcs.expectCachedRefsPull(box, "repo-refs", [Vcs.CACHED_REFS]),
        Vcs.expectListRefsRequest(box, { cwd: "/repo", limit: 100 }),
        Vcs.releaseLiveRefs(box),
        Vcs.expectCachedRefsPull(box, "repo-refs", [Vcs.LIVE_REFS]),
        Vcs.expectRefs(box, { cacheEntry: { cwd: "/repo", refs: Vcs.LIVE_REFS } }),
      );
    },
  );

  it.effect(
    "marks unfiltered listRefs loads with refresh:true after invalidation until a refresh commits",
    () => {
      const box = Vcs.box("vcs-refs-invalidation-refresh");

      return Story.make({ name: "vcs-refs-invalidation-refresh", hosts: [box] })(
        Vcs.open(box, { refsServer: {} }),
        Vcs.mountListRefs(box, "repo", { cwd: "/repo", limit: 100 }),
        Vcs.expectListRefsRequest(box, { cwd: "/repo", limit: 100 }),
        Vcs.awaitListRefsSuccess(box, "repo"),

        Vcs.invalidateRefs(box),
        Vcs.expectListRefsRequest(box, { cwd: "/repo", limit: 100, refresh: true }),

        Vcs.mountListRefs(box, "other-repo", { cwd: "/other-repo", limit: 100 }),
        Vcs.expectListRefsRequest(box, { cwd: "/other-repo", limit: 100, refresh: true }),

        Vcs.awaitListRefsSuccess(box, "other-repo"),

        Vcs.mountListRefs(box, "other-repo-filtered", {
          cwd: "/other-repo",
          query: "release",
          limit: 100,
        }),
        Vcs.expectListRefsRequest(box, { cwd: "/other-repo", query: "release", limit: 100 }),
      );
    },
  );

  it.effect(
    "surfaces typed listRefs failures while retrying and recovers once a retry succeeds",
    () => {
      const box = Vcs.box("vcs-refs-failure-and-retry-recovery");
      const detail = "Failed to detect a VCS repository for this Git command.";

      return Story.make({
        name: "vcs-refs-failure-and-retry-recovery",
        hosts: [box],
        seedStorage: (storage) => {
          Vcs.seedRefsCache(storage, box, "/cached-repo");
        },
      })(
        Vcs.open(box, { refsServer: { listRefsFailure: detail } }),
        // Uncached query (e.g. refKind: "local") surfaces Failure instead of staying Initial.
        Vcs.mountListRefs(box, "local", { cwd: "/missing-repo", refKind: "local", limit: 100 }),
        Vcs.expectListRefsRequest(box, { cwd: "/missing-repo", refKind: "local", limit: 100 }),
        Vcs.awaitListRefsFailure(box, "local", { detailContains: detail, previousRefs: null }),

        // Cached query surfaces Failure while keeping previous cached refs readable.
        Vcs.mountListRefs(box, "cached", { cwd: "/cached-repo", limit: 100 }),
        Vcs.expectListRefsRequest(box, { cwd: "/cached-repo", limit: 100 }),
        Vcs.awaitListRefsFailure(box, "cached", {
          detailContains: detail,
          previousRefs: Vcs.CACHED_REFS,
        }),

        // Retrying in the background recovers both atoms once the host succeeds.
        Vcs.configureRefs(box, { listRefsFailure: null }),
        Story.advance("1 second"),
        Vcs.awaitListRefsSuccess(box, "local", Vcs.LIVE_REFS),
        Vcs.awaitListRefsSuccess(box, "cached", Vcs.LIVE_REFS),
      );
    },
  );

  it.effect(
    "interrupts an in-flight cached refs fetch on disconnect and retries cleanly after reconnect",
    () => {
      const box = Vcs.box("vcs-refs-disconnect-restart");

      return Story.make({ name: "vcs-refs-disconnect-restart", hosts: [box] })(
        Vcs.open(box, { refsServer: { restartCwd: "/restart-repo" } }),
        Vcs.startCachedRefsHead(box, { as: "restart-head", cwd: "/restart-repo" }),
        Vcs.awaitRestartFetch(box, "started"),
        Host.dropSockets(box, { code: 1012 }),
        Vcs.awaitRestartFetch(box, "interrupted", { expectedInterruptions: 1 }),
        Client.awaitPhase(box, "backoff"),
        Client.retryNow(box),
        Client.awaitConnected(box, { minGeneration: 2 }),
        Vcs.expectCachedRefsHead(box, "restart-head", Vcs.LIVE_REFS, { expectedCalls: 2 }),
      );
    },
  );

  it.effect.each([false, true])(
    "retains cached refs across remote refreshes with omitResult=%s",
    (omitResult) => {
      const box = Vcs.box("vcs-status-preserves-cache");
      const cacheEntry = { cwd: "/repo", refs: Vcs.CACHED_REFS };
      return Story.make({ name: "vcs-status-preserves-cache", hosts: [box] })(
        Vcs.open(box, { refsServer: omitResult ? { initialDigest: "refs-a" } : {} }),
        Vcs.configureRefs(box, { cache: cacheEntry }),
        Vcs.run(box, "refreshStatus", { cwd: "/repo", omitResult }),
        Vcs.expectRefs(box, { revision: 1, clears: 0, cacheEntry }),
        Vcs.configureRefs(box, { refreshFails: true }),
        Vcs.run(box, "refreshStatus", { cwd: "/repo" }, { expect: "failure" }),
        Vcs.expectRefs(box, { revision: 2, clears: 0, cacheEntry }),
        Host.dropSockets(box, { code: 1012 }),
        Client.awaitPhase(box, "backoff"),
        Vcs.run(box, "refreshStatus", { cwd: "/repo" }, { expect: "failure" }),
        Vcs.expectRefs(box, { revision: 3, clears: 0, cacheEntry }),
      );
    },
  );

  it.effect(
    "invalidates refs cache across VCS commands on pull failure, digest changes, PR prep, and worktree pull",
    () => {
      const box = Vcs.box("vcs-refs-command-invalidation");

      return Story.make({ name: "vcs-refs-command-invalidation", hosts: [box] })(
        Vcs.open(box, { refsServer: { initialDigest: "refs-a", pullFails: true } }),
        Vcs.configureRefs(box, { cache: { cwd: "/repo", refs: Vcs.CACHED_REFS } }),

        Vcs.run(box, "pull", { cwd: "/repo" }, { expect: "failure" }),
        Vcs.expectRefs(box, { revision: 1, clears: 1, cacheSize: 0 }),

        Vcs.run(box, "refreshStatus", { cwd: "/repo" }),
        Vcs.expectRefs(box, { revision: 2, clears: 1 }),
        Vcs.run(box, "refreshStatus", { cwd: "/repo" }),
        Vcs.run(box, "refreshStatus", { cwd: "/repo", omitResult: true }),
        Vcs.expectRefs(box, { revision: 2, clears: 1 }),

        Vcs.configureRefs(box, { digest: "refs-b" }),
        Vcs.run(box, "refreshStatus", { cwd: "/repo", omitResult: true }),
        Vcs.expectRefs(box, { revision: 3, clears: 1 }),

        Vcs.run(box, "refreshPicker", { cwd: "/repo" }),
        Vcs.expectRefs(box, { revision: 3, clears: 1 }),

        Vcs.configureRefs(box, { refreshFails: true }),
        Vcs.run(box, "refreshPicker", { cwd: "/repo" }, { expect: "failure" }),
        Vcs.configureRefs(box, { refreshFails: false }),
        Vcs.expectRefs(box, { revision: 3, clears: 1 }),

        Vcs.configureRefs(box, { digest: "refs-c" }),
        Vcs.run(box, "refreshPicker", { cwd: "/repo" }),
        Vcs.expectRefs(box, {
          revision: 4,
          clears: 1,
          refreshInputs: [
            { cwd: "/repo" },
            { cwd: "/repo" },
            { cwd: "/repo", omitResult: true },
            { cwd: "/repo", omitResult: true },
            { cwd: "/repo", localOnly: true, omitResult: true },
            { cwd: "/repo", localOnly: true, omitResult: true },
            { cwd: "/repo", localOnly: true, omitResult: true },
          ],
        }),

        Vcs.run(box, "preparePullRequestThread", {
          cwd: "/repo",
          reference: "42",
          mode: "local",
        }),
        Vcs.expectRefs(box, { revision: 5, clears: 2 }),

        Vcs.run(box, "refreshStatus", { cwd: "/repo" }),
        Vcs.expectRefs(box, { revision: 6, clears: 2 }),
        Vcs.run(box, "refreshStatus", { cwd: "/repo" }),
        Vcs.expectRefs(box, { revision: 6, clears: 2 }),

        Vcs.run(box, "pull", { cwd: "/repo-worktree" }, { expect: "any" }),
        Vcs.run(box, "refreshStatus", { cwd: "/repo" }),
        Vcs.expectRefs(box, { revision: 8, clears: 3 }),
      );
    },
  );

  it.effect(
    "streams runStackedAction over WS and invalidates refs on success, failure, and interruption",
    () => {
      const box = Vcs.box("vcs-stacked-action-ref-invalidation");
      const cwd = "/repo";
      const action = "commit_push" as const;
      const threadId = ThreadId.make("thread-stacked-action");
      const projectId = ProjectId.make("project-stacked-action");

      return Story.make({ name: "vcs-stacked-action-ref-invalidation", hosts: [box] })(
        Vcs.open(box, {
          stackedActions: {
            cwd,
            action,
            outcomes: {
              "invalidate-success": "success",
              "invalidate-interrupted": "interrupt",
              "invalidate-failure": {
                failPhase: "push",
                message: "push failed after creating the branch",
              },
            },
          },
        }),
        Vcs.expectRefs(box, { revision: 0 }),

        Vcs.configureRefs(box, { cache: { cwd, refs: Vcs.CACHED_REFS } }),
        Vcs.runStackedAction(box, {
          cwd,
          action,
          actionId: "invalidate-success",
          threadId,
          projectId,
          expectResult: "success",
          expectActionState: "empty",
        }),
        Vcs.expectRefs(box, { revision: 1, clears: 1, cacheSize: 0 }),
        Vcs.expectStackedActionInputs(box, [
          {
            actionId: Vcs.transportActionId(box, cwd, "invalidate-success"),
            cwd,
            action,
            threadId,
            projectId,
          },
        ]),

        Vcs.configureRefs(box, { cache: { cwd, refs: Vcs.CACHED_REFS } }),
        Vcs.runStackedAction(box, {
          cwd,
          action,
          actionId: "invalidate-failure",
          expectResult: "failure",
          expectActionState: {
            isRunning: false,
            operation: "run_change_request",
            actionId: "invalidate-failure",
            error: "Source control action 'commit_push' failed during push.",
          },
        }),
        Vcs.expectRefs(box, { revision: 2, clears: 2, cacheSize: 0 }),

        Vcs.configureRefs(box, { cache: { cwd, refs: Vcs.CACHED_REFS } }),
        Vcs.runStackedAction(box, {
          cwd,
          action,
          actionId: "invalidate-interrupted",
          expectResult: "interrupt",
          expectActionState: "empty",
        }),
        Vcs.expectRefs(box, { revision: 3, clears: 3, cacheSize: 0 }),
      );
    },
  );
});
