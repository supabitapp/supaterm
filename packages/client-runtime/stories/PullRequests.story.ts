import * as NodeV8 from "node:v8";
import * as NodeVM from "node:vm";

import { ProjectId } from "@supaterm/contracts/baseSchemas";
import { IssueTrackerKind } from "@supaterm/contracts/issue";
import { PullRequestOperationError, type PullRequestRef } from "@supaterm/contracts/pullRequest";
import { describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import * as Story from "../testkit/story/Story.ts";

const { PullRequests } = Story;

const {
  ACTION_REFERENCE,
  ACTION_REPLY,
  ORIGIN_HOST,
  makeDetail,
  makeListEntry,
  makePreview,
  makeStack,
  makeSummary,
  turnSignal,
} = PullRequests;

const connectOrigin = (options: Parameters<typeof PullRequests.setupHost>[1] = {}) => [
  PullRequests.setupHost(ORIGIN_HOST, options),
  Story.Client.registerBearer(ORIGIN_HOST),
  Story.Client.awaitConnected(ORIGIN_HOST),
];

describe("Spec: Pull Requests Mutations, Optimistic State, Persistence, and Scoped Refreshes", () => {
  describe("review head pinning", () => {
    it.effect.each([
      { pins: true, head: "reviewed-head", outcome: "sent" },
      { pins: "omitted", head: "reviewed-head", outcome: "blocked" },
      { pins: false, head: "reviewed-head", outcome: "blocked" },
      { pins: false, head: undefined, outcome: "sent" },
    ])(
      "a review for $head is $outcome when the host's pinning is $pins",
      ({ pins, head, outcome }) => {
        const host = Story.Host.define(ORIGIN_HOST.environmentId, {
          ...ORIGIN_HOST.options,
          capabilities: typeof pins === "boolean" ? { pullRequestReviewHeadPin: pins } : {},
        });
        return Story.make({ name: "pr-review-pins", hosts: [host] })(
          ...connectOrigin(),
          PullRequests.openClient(),
          PullRequests.submitReview(
            host,
            {
              projectId: ProjectId.make("project-1"),
              host: "github.com",
              repository: "acme/web",
              number: 7,
              verdict: "approve",
              body: "",
              comments: [],
              ...(head === undefined ? {} : { expectedHeadSha: head }),
            },
            outcome === "blocked" ? { expect: "blocked" } : undefined,
          ),
          PullRequests.expectReviews(host, outcome === "sent" ? [head] : []),
        );
      },
    );
  });

  describe("quick merge safety, head pinning, action replies, and optimistic rollback", () => {
    it.effect("rejects unsafe quick merges without blocking subsequent actions on the lane", () => {
      const ref: PullRequestRef = {
        projectId: ProjectId.make("project-1"),
        repository: "acme/web",
        number: 1,
      };
      const baseCapabilities = makeDetail().capabilities;
      const baseViewerPermissions = makeDetail().viewerPermissions;

      return Story.make({
        name: "pr-quick-merge-unsafe-guards",
        hosts: [ORIGIN_HOST],
      })(
        ...connectOrigin(),
        PullRequests.openClient(),

        ...(["closed", "draft", "permission", "stack", "method"] as const).flatMap((reason) => [
          PullRequests.resetTraces(),
          PullRequests.configureHost(ORIGIN_HOST, {
            detail: makeDetail({
              state: reason === "closed" ? "closed" : "open",
              isDraft: reason === "draft",
              capabilities: { ...baseCapabilities, actions: ["merge"], stackActions: true },
              viewerPermissions: {
                ...baseViewerPermissions,
                actions: reason === "permission" ? [] : ["merge"],
              },
            }),
            stack: reason === "stack" ? makeStack() : null,
          }),
          PullRequests.mutate(
            ORIGIN_HOST,
            "runAction",
            {
              ...ref,
              action: "merge",
              resolveMergeMethod: () => {
                if (reason === "method") throw new Error("No merge method is available.");
                return "squash";
              },
            },
            { fork: "merge", startImmediately: true },
          ),
          PullRequests.mutate(
            ORIGIN_HOST,
            "runAction",
            { ...ref, action: "close" },
            { fork: "close", startImmediately: true },
          ),
          PullRequests.joinFork(["merge", "close"]),
          PullRequests.expectLastResult({ forkOutcomes: ["Failure", "Success"] }),
          PullRequests.expectTrace({ actionNames: ["close"] }),
        ]),
      );
    });

    it.effect("pins judged headSha on safe quick merges unless caller supplies one", () => {
      const ref: PullRequestRef = {
        projectId: ProjectId.make("project-1"),
        repository: "acme/web",
        number: 1,
      };
      const baseCapabilities = makeDetail().capabilities;
      const baseViewerPermissions = makeDetail().viewerPermissions;

      return Story.make({
        name: "pr-quick-merge-head-pinning",
        hosts: [ORIGIN_HOST],
      })(
        ...connectOrigin({
          detail: makeDetail({
            state: "open",
            isDraft: false,
            headSha: "checked-head",
            capabilities: { ...baseCapabilities, actions: ["merge"], stackActions: false },
            viewerPermissions: { ...baseViewerPermissions, actions: ["merge"] },
          }),
          stack: null,
        }),
        PullRequests.openClient(),
        PullRequests.mutate(ORIGIN_HOST, "runAction", {
          ...ref,
          action: "merge",
          resolveMergeMethod: () => "squash",
        }),
        PullRequests.mutate(ORIGIN_HOST, "runAction", {
          ...ref,
          action: "merge",
          resolveMergeMethod: () => "squash",
          expectedHeadSha: "shown-head",
        }),
        PullRequests.expectTrace({ pinnedHeadShas: ["checked-head", "shown-head"] }),
      );
    });

    it.effect("propagates detail mergeability to open lists only while branches still match", () =>
      Story.make({
        name: "pr-detail-mergeability-propagation",
        hosts: [ORIGIN_HOST],
      })(
        ...connectOrigin({
          refreshStream: "silent",
          detail: makeDetail({ mergeability: "conflicting", observedAt: 300 }),
          listRow: makeListEntry({ observedAt: 100 }),
        }),
        PullRequests.openClient(),
        PullRequests.mount(ORIGIN_HOST, [
          { kind: "list", as: "list", input: { state: "open" } },
          { kind: "detail", as: "detail", input: ACTION_REFERENCE },
        ]),
        PullRequests.expectEntries("list", [{ mergeability: "conflicting" }]),
        PullRequests.configureHost(ORIGIN_HOST, {
          patchDetail: { baseBranch: "release", mergeability: "mergeable", observedAt: 400 },
        }),
        PullRequests.refreshAtom("detail", { execute: true }),
        PullRequests.expectEntries("list", [{ mergeability: "conflicting" }]),
      ),
    );

    it.effect(
      "patches mounted readers, lists, and query cache from action replies and refetches unmatched lists",
      () => {
        const target = { environmentId: ORIGIN_HOST.environmentId, input: ACTION_REFERENCE };

        return Story.make({
          name: "pr-action-reply-patching",
          hosts: [ORIGIN_HOST],
        })(
          ...connectOrigin({
            refreshStream: "silent",
            detail: makeDetail({ state: "open", isDraft: true, observedAt: 100 }),
            preview: makePreview({ state: "open", isDraft: true, observedAt: 100 }),
            summary: makeSummary({ state: "open", isDraft: true, observedAt: 100 }),
            listRow: makeListEntry({ state: "open", isDraft: true, observedAt: 100 }),
            listEmptyForMerged: true,
            runActionReply: "summary-reply",
            actionReply: ACTION_REPLY,
          }),
          PullRequests.openClient({ clearCache: true }),
          PullRequests.mount(ORIGIN_HOST, [
            { kind: "detail", as: "detail", input: ACTION_REFERENCE },
            { kind: "preview", as: "preview", input: ACTION_REFERENCE },
            { kind: "linkedSummary", as: "summary", input: ACTION_REFERENCE },
            { kind: "list", as: "all", input: { state: "all" } },
            {
              kind: "list",
              as: "openDrafts",
              input: { state: "open", filters: { draft: "only" } },
            },
            { kind: "list", as: "merged", input: { state: "merged" } },
            { kind: "list", as: "literal", input: { state: "all", query: "is:draft" } },
          ]),
          PullRequests.resetTraces(),
          PullRequests.mutate(ORIGIN_HOST, "runAction", { ...ACTION_REFERENCE, action: "merge" }),
          PullRequests.expectLastResult({ successEqual: ACTION_REPLY }),
          PullRequests.expectAtom(["detail", "preview", "summary"], {
            state: "merged",
            isDraft: false,
            title: "Ship it",
          }),
          PullRequests.expectEntries("all", [{ state: "merged", isDraft: false, observedAt: 100 }]),
          PullRequests.expectEntries("openDrafts", []),
          PullRequests.expectEntries("literal", [{ state: "merged", isDraft: false }]),
          PullRequests.expectClientState({
            actionReplies: [{ target, reply: ACTION_REPLY }],
            listAnswersContain: { state: "merged" },
            queryCacheEntry: {
              host: ORIGIN_HOST,
              keyPrefix: "environment-data:pull-requests:linked-summary",
              input: ACTION_REFERENCE,
              match: { state: "merged" },
            },
          }),
          PullRequests.awaitAtom("merged", "resultSuspend"),
          PullRequests.expectHostStats(ORIGIN_HOST, { readLog: ["list:merged"] }),
        );
      },
    );

    it.effect(
      "keeps the last settled description read until the refresh answers, even across GC",
      () =>
        Story.make({ name: "pr-description-read-version", hosts: [ORIGIN_HOST] })(
          ...connectOrigin({ refreshStream: "silent", gateDetailOnRead: 2 }),
          PullRequests.openClient(),
          PullRequests.mount(
            ORIGIN_HOST,
            [{ kind: "detail", as: "detail", input: ACTION_REFERENCE }],
            { load: "getResultSuspend" },
          ),
          PullRequests.expectDetailReadVersion(ORIGIN_HOST, ACTION_REFERENCE, 1),
          PullRequests.refreshAtom("detail"),
          PullRequests.awaitHostGate(ORIGIN_HOST, "detail"),
          Story.do("collect between renders", () => {
            NodeV8.setFlagsFromString("--expose-gc");
            const collect = NodeVM.runInNewContext("gc") as NodeJS.GCFunction;
            // WeakRef targets stay alive until the end of the current job.
            return Effect.promise(() => collect({ type: "major", execution: "async" }));
          }),
          PullRequests.expectDetailReadVersion(ORIGIN_HOST, ACTION_REFERENCE, 1),
          PullRequests.releaseHostGate(ORIGIN_HOST, "detail"),
          PullRequests.awaitAtom("detail", "resultSuspend"),
          PullRequests.expectDetailReadVersion(ORIGIN_HOST, ACTION_REFERENCE, 2),
        ),
    );

    it.effect("keeps action reply state when a pre-mutation detail refresh settles late", () =>
      Story.make({
        name: "pr-stale-pre-mutation-refresh-guard",
        hosts: [ORIGIN_HOST],
      })(
        ...connectOrigin({
          refreshStream: "silent",
          detail: makeDetail({ state: "open", isDraft: false, observedAt: 100 }),
          gateDetailOnRead: 2,
          runActionReply: "summary-reply",
          actionReply: ACTION_REPLY,
        }),
        PullRequests.openClient({ clearCache: true }),
        PullRequests.mount(
          ORIGIN_HOST,
          [{ kind: "detail", as: "detail", input: ACTION_REFERENCE }],
          { load: "getResultSuspend" },
        ),
        PullRequests.refreshAtom("detail"),
        PullRequests.awaitHostGate(ORIGIN_HOST, "detail"),
        PullRequests.mutate(ORIGIN_HOST, "runAction", { ...ACTION_REFERENCE, action: "merge" }),
        PullRequests.releaseHostGate(ORIGIN_HOST, "detail"),
        PullRequests.awaitAtom("detail", "resultSuspend"),
        PullRequests.expectAtom("detail", { state: "merged" }),
      ),
    );

    it.effect(
      "applies optimistic transitions for close, reopen, ready, draft, and auto-merge actions",
      () => {
        const actionCases = [
          ["close", { state: "closed" as const }, "open" as const],
          ["reopen", { state: "open" as const }, "closed" as const],
          ["ready", { isDraft: false }, "open" as const],
          ["draft", { isDraft: true }, "open" as const],
          ["enable-auto-merge", { autoMergeEnabled: true }, "open" as const],
          ["disable-auto-merge", { autoMergeEnabled: false }, "open" as const],
        ] as const;

        return Story.make({
          name: "pr-optimistic-action-transitions",
          hosts: [ORIGIN_HOST],
        })(
          ...connectOrigin({
            refreshStream: "silent",
            incrementObservedAtOnRead: true,
            gateMutations: true,
            runActionReply: "summary-reply",
          }),

          ...actionCases.flatMap(([action, shown, from]) => {
            const autoMergeFields =
              action === "disable-auto-merge"
                ? {
                    mergeQueue: { position: 1, state: "queued" as const },
                    autoMergeMethod: "squash" as const,
                  }
                : {};
            const summaryFixture = makeSummary({
              state: from,
              isDraft: action === "ready",
              autoMergeEnabled: action === "disable-auto-merge",
              ...autoMergeFields,
            });
            const optimisticReaders = action.includes("auto-merge")
              ? ["detail"]
              : ["detail", "preview", "summary"];

            return [
              PullRequests.configureHost(ORIGIN_HOST, {
                gateMutations: true,
                summary: summaryFixture,
                detail: makeDetail({
                  state: from,
                  isDraft: action === "ready",
                  autoMergeEnabled: action === "disable-auto-merge",
                  ...autoMergeFields,
                }),
                preview: makePreview({ state: from, isDraft: action === "ready" }),
                listRow: makeListEntry({ state: from, isDraft: action === "ready" }),
                actionReply: {
                  ...summaryFixture,
                  ...shown,
                  updatedAt: "2026-10-27T10:00:00Z",
                  observedAt: 200,
                },
              }),
              PullRequests.openClient({ clearCache: true }),
              PullRequests.mount(ORIGIN_HOST, [
                { kind: "detail", as: "detail", input: ACTION_REFERENCE },
                { kind: "preview", as: "preview", input: ACTION_REFERENCE },
                { kind: "linkedSummary", as: "summary", input: ACTION_REFERENCE },
                { kind: "list", as: "list", input: { state: from } },
              ]),
              PullRequests.resetTraces(),
              PullRequests.mutate(
                ORIGIN_HOST,
                "runAction",
                { ...ACTION_REFERENCE, action },
                { fork: "acting" },
              ),
              PullRequests.awaitHostGate(ORIGIN_HOST, "mutation"),
              PullRequests.expectAtom(optimisticReaders, shown),
              PullRequests.expectEntries(
                "list",
                "state" in shown ? [] : "isDraft" in shown ? [shown] : { length: 1 },
              ),
              PullRequests.releaseHostGate(ORIGIN_HOST, "mutation"),
              PullRequests.joinFork("acting"),
              action === "reopen" ? PullRequests.awaitAtom("detail", "settled") : Story.settle(4),
              PullRequests.expectAtom("detail", {
                ...shown,
                updatedAt: "2026-10-27T10:00:00Z",
              }),
              action === "disable-auto-merge" &&
                PullRequests.expectAtom(
                  "summary",
                  {},
                  { absentProperties: ["mergeQueue", "autoMergeMethod"] },
                ),
              PullRequests.expectHostStats(ORIGIN_HOST, {
                totalReads: action === "reopen" ? 1 : 0,
              }),
            ];
          }),
        );
      },
    );

    const expectOpenCache = () => [
      PullRequests.expectClientState({
        queryCacheEntry: {
          host: ORIGIN_HOST,
          keyPrefix: "environment-data:pull-requests:detail",
          input: ACTION_REFERENCE,
          match: { state: "open" },
        },
      }),
      PullRequests.expectClientState({
        queryCacheEntry: {
          host: ORIGIN_HOST,
          keyPrefix: "environment-data:pull-requests:list",
          input: { state: "open" },
          match: { entries: [{ state: "open" }] },
        },
      }),
    ];

    it.effect("rolls back refused close actions without persisting optimistic state", () =>
      Story.make({
        name: "pr-optimistic-close-rollback",
        hosts: [ORIGIN_HOST],
      })(
        ...connectOrigin({
          refreshStream: "silent",
          incrementObservedAtOnRead: true,
          gateMutations: true,
          detail: makeDetail({ state: "open", isDraft: false, observedAt: 100 }),
          listRow: makeListEntry({ state: "open", isDraft: false, observedAt: 100 }),
          failMutation: new PullRequestOperationError({
            operation: "runAction",
            detail: "You cannot close this pull request.",
          }),
        }),
        PullRequests.openClient({ clearCache: true }),
        PullRequests.mount(ORIGIN_HOST, [
          { kind: "detail", as: "detail", input: ACTION_REFERENCE },
          { kind: "list", as: "list", input: { state: "open" } },
        ]),
        ...expectOpenCache(),
        PullRequests.mutate(
          ORIGIN_HOST,
          "runAction",
          { ...ACTION_REFERENCE, action: "close" },
          { fork: "acting" },
        ),
        PullRequests.awaitHostGate(ORIGIN_HOST, "mutation"),
        PullRequests.expectAtom("detail", { state: "closed" }),
        PullRequests.expectClientState({
          heldHostAnswerEntries: {
            list: "list",
            host: ORIGIN_HOST,
            listInput: { state: "open" },
            reference: ACTION_REFERENCE,
            expected: [],
          },
        }),
        ...expectOpenCache(),
        PullRequests.releaseHostGate(ORIGIN_HOST, "mutation"),
        PullRequests.joinFork("acting"),
        PullRequests.expectLastResult("failure"),
        PullRequests.expectAtom("detail", { state: "open" }),
        PullRequests.expectEntries("list", [{ state: "open" }]),
        PullRequests.expectClientState({
          heldHostAnswerEntries: {
            list: "list",
            host: ORIGIN_HOST,
            listInput: { state: "open" },
            reference: ACTION_REFERENCE,
            expected: [{ state: "open" }],
          },
        }),
        ...expectOpenCache(),
      ),
    );

    it.effect("applies optimistic title edits across readers and rolls back on refusal", () =>
      Story.make({
        name: "pr-optimistic-title-edit",
        hosts: [ORIGIN_HOST],
      })(
        ...connectOrigin({
          refreshStream: "silent",
          incrementObservedAtOnRead: true,
        }),

        ...(["refused", "accepted"] as const).flatMap((outcome) => {
          const expected = outcome === "refused" ? "Original" : "Edited";
          return [
            PullRequests.resetTraces(),
            PullRequests.configureHost(ORIGIN_HOST, {
              gateMutations: true,
              failMutation:
                outcome === "refused"
                  ? new PullRequestOperationError({
                      operation: "update",
                      detail: "Title update refused.",
                    })
                  : null,
              detail: makeDetail({ state: "open", title: "Original", observedAt: 0 }),
              preview: makePreview({ state: "open", title: "Original", observedAt: 0 }),
              listRow: makeListEntry({
                state: "open",
                title: "Original",
                updatedAt: ACTION_REPLY.updatedAt,
              }),
            }),
            PullRequests.openClient({
              clearCache: true,
              trackHeld: { listInput: { state: "open" }, initialTitle: "Original" },
            }),
            PullRequests.mount(ORIGIN_HOST, [
              { kind: "detail", as: "detail", input: ACTION_REFERENCE },
              { kind: "preview", as: "preview", input: ACTION_REFERENCE },
              { kind: "list", as: "list", input: { state: "open" } },
              {
                kind: "retainedList",
                as: "retained",
                fromList: "list",
                input: { state: "open" },
              },
            ]),
            PullRequests.mutate(
              ORIGIN_HOST,
              "update",
              { ...ACTION_REFERENCE, title: "Edited" },
              { fork: "editing" },
            ),
            PullRequests.awaitHostGate(ORIGIN_HOST, "mutation"),
            PullRequests.expectAtom(["detail", "preview"], { title: "Edited" }),
            PullRequests.expectEntries("list", [{ title: "Edited" }]),
            PullRequests.expectClientState({
              summaryPendingEditTitle: {
                host: ORIGIN_HOST,
                reference: ACTION_REFERENCE,
                expected: "Edited",
              },
            }),
            PullRequests.releaseHostGate(ORIGIN_HOST, "mutation"),
            PullRequests.joinFork("editing"),
            PullRequests.expectAtom(["detail", "preview"], { title: expected }),
            PullRequests.expectEntries("list", [{ title: expected }]),
            PullRequests.expectClientState({
              summaryPendingEditTitle: {
                host: ORIGIN_HOST,
                reference: ACTION_REFERENCE,
                expected,
              },
              observedTitle: expected,
              heldEntries: [{ title: expected }],
            }),
            PullRequests.expectEntries("retained", [{ title: expected }]),
            PullRequests.expectHostStats(ORIGIN_HOST, { totalReads: 3 }),
          ];
        }),
      ),
    );

    it.effect(
      "applies optimistic label edits on detail, candidates, and retained rows and rolls back on refusal",
      () => {
        const existingLabel = { name: "existing", color: "111111" };
        const addedLabel = { name: "new", color: "abcdef" };

        return Story.make({
          name: "pr-optimistic-label-edit",
          hosts: [ORIGIN_HOST],
        })(
          ...connectOrigin({
            refreshStream: "silent",
            incrementObservedAtOnRead: true,
            labelCandidates: {
              candidates: [
                { ...existingLabel, description: null, isApplied: true },
                { ...addedLabel, description: null, isApplied: false },
              ],
              truncated: false,
            },
          }),

          ...(["refused", "accepted"] as const).flatMap((outcome) => {
            const expectedLabels =
              outcome === "refused" ? [existingLabel] : [existingLabel, addedLabel];
            return [
              PullRequests.configureHost(ORIGIN_HOST, {
                gateMutations: true,
                failMutation:
                  outcome === "refused"
                    ? new PullRequestOperationError({
                        operation: "setLabels",
                        detail: "Label update refused.",
                      })
                    : null,
                detail: makeDetail({ state: "open", labels: [existingLabel] }),
              }),
              PullRequests.openClient({
                clearCache: true,
                trackHeld: {
                  listInput: { state: "open" },
                  initialEntries: [makeListEntry({ labels: [existingLabel] })],
                },
              }),
              PullRequests.mount(ORIGIN_HOST, [
                { kind: "retainedList", as: "retained", input: { state: "open" } },
                { kind: "detail", as: "detail", input: ACTION_REFERENCE },
                { kind: "labelCandidates", as: "candidates", input: ACTION_REFERENCE },
              ]),
              PullRequests.mutate(
                ORIGIN_HOST,
                "setLabels",
                { ...ACTION_REFERENCE, labels: ["new"], applied: true },
                { fork: "labelling" },
              ),
              PullRequests.awaitHostGate(ORIGIN_HOST, "mutation"),
              PullRequests.expectAtom("detail", { labels: [existingLabel, addedLabel] }),
              PullRequests.expectAtom("candidates", {
                candidates: [{ isApplied: true }, { isApplied: true }],
              }),
              PullRequests.releaseHostGate(ORIGIN_HOST, "mutation"),
              PullRequests.joinFork("labelling"),
              PullRequests.expectLastResult(outcome === "refused" ? "failure" : "success"),
              outcome === "refused" && PullRequests.awaitAtom("candidates", "settled"),
              PullRequests.expectClientState({ heldEntries: [{ labels: expectedLabels }] }),
              PullRequests.expectEntries("retained", [{ labels: expectedLabels }]),
              PullRequests.expectAtom("detail", { labels: expectedLabels }),
              PullRequests.expectAtom("candidates", {
                candidates: [{ isApplied: true }, { isApplied: outcome !== "refused" }],
              }),
            ];
          }),
        );
      },
    );

    it.effect(
      "keeps review and overview resolutions independent across refresh and refusal",
      () => {
        const thread = { side: "right", isOutdated: false, comments: [], line: null } as const;
        const review = { ...thread, id: "review", path: "file.ts", isResolved: false };
        const overview = { ...thread, id: "overview", path: null, isResolved: true };
        const shown = {
          reviewThreads: [{ isResolved: true }],
          overviewThreads: [{ isResolved: false }],
        };
        return Story.make({ name: "pr-conversation-resolution", hosts: [ORIGIN_HOST] })(
          ...connectOrigin({
            refreshStream: "silent",
            gateMutations: true,
            reviewThreads: [review],
            overviewThreads: [overview],
          }),
          PullRequests.openClient(),
          PullRequests.mount(ORIGIN_HOST, [
            { kind: "activity", as: "activity", input: ACTION_REFERENCE },
          ]),
          PullRequests.mutate(
            ORIGIN_HOST,
            "setThreadResolution",
            { ...ACTION_REFERENCE, threadId: review.id, resolved: true },
            { fork: "resolve" },
          ),
          PullRequests.awaitHostGate(ORIGIN_HOST, "mutation"),
          PullRequests.mutate(
            ORIGIN_HOST,
            "setThreadResolution",
            { ...ACTION_REFERENCE, threadId: overview.id, resolved: false },
            { fork: "unresolve", startImmediately: true },
          ),
          PullRequests.expectAtom("activity", shown),
          PullRequests.configureHost(ORIGIN_HOST, {
            reviewThreads: [{ ...review, commentCount: 2 }],
          }),
          PullRequests.refreshAtom("activity", { execute: true }),
          PullRequests.expectAtom("activity", {
            ...shown,
            reviewThreads: [{ isResolved: true, commentCount: 2 }],
          }),
          PullRequests.releaseHostGate(ORIGIN_HOST, "mutation"),
          PullRequests.joinFork(["resolve", "unresolve"]),
          PullRequests.expectAtom("activity", shown),
          PullRequests.configureHost(ORIGIN_HOST, {
            gateMutations: true,
            failMutation: new PullRequestOperationError({
              operation: "setThreadResolution",
              detail: "Refused",
            }),
            reviewThreads: [{ ...review, isResolved: true, commentCount: 3 }],
            overviewThreads: [{ ...overview, isResolved: false }],
          }),
          PullRequests.mutate(
            ORIGIN_HOST,
            "setThreadResolution",
            { ...ACTION_REFERENCE, threadId: review.id, resolved: false },
            { fork: "refused" },
          ),
          PullRequests.awaitHostGate(ORIGIN_HOST, "mutation"),
          PullRequests.refreshAtom("activity", { execute: true }),
          PullRequests.expectAtom("activity", {
            reviewThreads: [{ isResolved: false, commentCount: 3 }],
          }),
          PullRequests.releaseHostGate(ORIGIN_HOST, "mutation"),
          PullRequests.joinFork("refused"),
          PullRequests.expectLastResult("failure"),
          PullRequests.expectAtom("activity", {
            ...shown,
            reviewThreads: [{ isResolved: true, commentCount: 3 }],
          }),
        );
      },
    );

    it.effect("keeps optimistic closed state in checks panel while re-read remains pending", () =>
      Story.make({
        name: "pr-optimistic-checks-panel",
        hosts: [ORIGIN_HOST],
      })(
        ...connectOrigin({
          refreshStream: "silent",
          gateMutations: true,
          runActionReply: "summary-reply",
          hold: "checksAfterFirst",
          actionReply: { ...ACTION_REPLY, state: "closed" },
        }),
        PullRequests.openClient({ clearCache: true }),
        PullRequests.mount(ORIGIN_HOST, [
          { kind: "checks", as: "checks", input: ACTION_REFERENCE },
        ]),
        PullRequests.mutate(
          ORIGIN_HOST,
          "runAction",
          { ...ACTION_REFERENCE, action: "close" },
          { fork: "acting" },
        ),
        PullRequests.awaitHostGate(ORIGIN_HOST, "mutation"),
        PullRequests.expectAtom("checks", { state: "closed" }),
        PullRequests.releaseHostGate(ORIGIN_HOST, "mutation"),
        PullRequests.joinFork("acting"),
        PullRequests.refreshAtom("checks"),
        PullRequests.awaitHostGate(ORIGIN_HOST, "checksRead"),
        PullRequests.expectHostStats(ORIGIN_HOST, { checks: 2 }),
        PullRequests.expectAtom("checks", { state: "closed" }),
      ),
    );
  });

  describe("cold-start stack persistence and open-detail host-edit refresh", () => {
    it.effect(
      "paints persisted null stack immediately on cold restart while host read stays pending",
      () =>
        Story.make({
          name: "pr-cold-start-stack-persistence",
          hosts: [ORIGIN_HOST],
        })(
          ...connectOrigin({ refreshStream: "silent", stack: null }),

          PullRequests.openClient(),
          PullRequests.mount(ORIGIN_HOST, [
            { kind: "stack", as: "stack", input: ACTION_REFERENCE },
          ]),
          PullRequests.expectAtom("stack", {}, { stackAnswered: true }),
          PullRequests.configureHost(ORIGIN_HOST, { hold: "stack" }),
          PullRequests.closeClient(),

          Story.Client.restart(),
          Story.Client.awaitConnected(ORIGIN_HOST),
          PullRequests.openClient(),
          PullRequests.mount(
            ORIGIN_HOST,
            [{ kind: "stack", as: "stack", input: ACTION_REFERENCE }],
            { load: "none" },
          ),
          PullRequests.awaitHostGate(ORIGIN_HOST, "stackRead"),
          PullRequests.expectAtom(
            "stack",
            { _tag: "Success", value: null },
            { raw: true, stackAnswered: false },
          ),
        ),
    );

    it.effect("refreshes open merged detail after 60 seconds of polling", () => {
      const simpleRef: PullRequestRef = {
        projectId: ProjectId.make("project-1"),
        repository: "acme/web",
        number: 1,
      };

      return Story.make({
        name: "pr-merged-detail-polling-refresh",
        hosts: [ORIGIN_HOST],
      })(
        ...connectOrigin({
          refreshStream: "silent",
          detail: makeDetail({ body: "Old description", state: "merged" }),
        }),
        PullRequests.useFakeTimers(),
        PullRequests.openClient(),
        PullRequests.mount(ORIGIN_HOST, [{ kind: "detail", as: "detail", input: simpleRef }], {
          load: "getResult",
        }),
        PullRequests.expectAtom("detail", { body: "Old description" }),
        PullRequests.configureHost(ORIGIN_HOST, {
          detail: makeDetail({ body: "New description", state: "merged" }),
        }),
        PullRequests.advanceFakeTimers(60_000),
        PullRequests.expectHostStats(ORIGIN_HOST, { detail: 1 }),
        PullRequests.advanceFakeTimers(5_000),
        PullRequests.awaitAtom(
          "detail",
          (value) => (value as { readonly body?: string }).body === "New description",
        ),
        PullRequests.expectHostStats(ORIGIN_HOST, { detail: 2 }),
      );
    });
  });

  describe("detail polling follows its readers", () => {
    const simpleRef: PullRequestRef = {
      projectId: ProjectId.make("project-1"),
      repository: "acme/web",
      number: 1,
    };

    const hasBody = (body: string) => (value: unknown) =>
      (value as { readonly body?: string }).body === body;

    it.effect("stops when the last reader leaves and reads once on return", () =>
      Story.make({
        name: "pr-detail-polling-stops-with-last-reader",
        hosts: [ORIGIN_HOST],
      })(
        ...connectOrigin({ refreshStream: "silent", detail: makeDetail({ body: "Old" }) }),
        PullRequests.useFakeTimers(),
        PullRequests.openClient(),
        PullRequests.mount(ORIGIN_HOST, [{ kind: "detail", as: "panel", input: simpleRef }], {
          load: "getResult",
        }),
        PullRequests.mount(ORIGIN_HOST, [{ kind: "detail", as: "row", input: simpleRef }], {
          load: "getResult",
        }),
        PullRequests.unmount("panel"),
        PullRequests.configureHost(ORIGIN_HOST, { detail: makeDetail({ body: "Polled" }) }),
        PullRequests.advanceFakeTimers(65_000),
        PullRequests.awaitAtom("row", hasBody("Polled")),
        PullRequests.expectHostStats(ORIGIN_HOST, { detail: 2 }),
        PullRequests.unmount("row"),
        PullRequests.configureHost(ORIGIN_HOST, { detail: makeDetail({ body: "New" }) }),
        PullRequests.advanceFakeTimers(4 * 65_000),
        PullRequests.expectHostStats(ORIGIN_HOST, { detail: 2 }),
        PullRequests.mount(ORIGIN_HOST, [{ kind: "detail", as: "reopened", input: simpleRef }], {
          load: "none",
        }),
        PullRequests.expectAtom("reopened", { body: "Polled" }),
        PullRequests.awaitAtom("reopened", hasBody("New")),
        PullRequests.expectHostStats(ORIGIN_HOST, { detail: 3 }),
      ),
    );
  });

  describe("comments are read again when a view returns", () => {
    const simpleRef: PullRequestRef = {
      projectId: ProjectId.make("project-1"),
      repository: "acme/web",
      number: 1,
    };
    const comment = (id: string) => ({
      id,
      kind: "issue-comment" as const,
      author: null,
      body: id,
      createdAt: "2026-10-27T09:00:00Z",
      url: null,
      path: null,
      reviewState: null,
    });
    const hasComments = (count: number) => (value: unknown) =>
      (value as { readonly comments: ReadonlyArray<unknown> }).comments.length === count;

    it.effect("after a hover already loaded the newer detail, and not inside the stale time", () =>
      Story.make({
        name: "pr-activity-revalidates-on-return",
        hosts: [ORIGIN_HOST],
      })(
        ...connectOrigin({ refreshStream: "silent", comments: [comment("first")] }),
        PullRequests.useFakeTimers({ withDate: true }),
        PullRequests.openClient(),
        PullRequests.mount(
          ORIGIN_HOST,
          [
            { kind: "detail", as: "detail", input: simpleRef },
            { kind: "activity", as: "activity", input: simpleRef },
          ],
          { load: "getResult" },
        ),
        PullRequests.unmount("detail"),
        PullRequests.unmount("activity"),
        PullRequests.advanceFakeTimers(30_000),
        PullRequests.mount(ORIGIN_HOST, [{ kind: "activity", as: "soon", input: simpleRef }], {
          load: "none",
        }),
        PullRequests.advanceFakeTimers(0),
        PullRequests.unmount("soon"),
        PullRequests.expectHostStats(ORIGIN_HOST, { activity: 1 }),
        PullRequests.configureHost(ORIGIN_HOST, {
          detail: makeDetail({ updatedAt: "2026-10-27T10:00:00Z" }),
          comments: [comment("first"), comment("second")],
        }),
        PullRequests.advanceFakeTimers(41_000),
        PullRequests.mount(ORIGIN_HOST, [{ kind: "detail", as: "hover", input: simpleRef }], {
          load: "none",
        }),
        PullRequests.awaitAtom(
          "hover",
          (value) =>
            (value as { readonly updatedAt?: string }).updatedAt === "2026-10-27T10:00:00Z",
        ),
        PullRequests.expectHostStats(ORIGIN_HOST, { activity: 1 }),
        PullRequests.mount(ORIGIN_HOST, [{ kind: "activity", as: "reopened", input: simpleRef }], {
          load: "none",
        }),
        PullRequests.expectAtom("reopened", { comments: [{ id: "first" }] }),
        PullRequests.advanceFakeTimers(0),
        PullRequests.awaitAtom("reopened", hasComments(2)),
        PullRequests.expectHostStats(ORIGIN_HOST, { activity: 2 }),
      ),
    );
  });

  describe("shared refresh streams, multi-client sync, scoped filtering, and linked-thread refreshes", () => {
    const p1 = ProjectId.make("project-1");
    const p2 = ProjectId.make("project-2");
    const p3 = ProjectId.make("project-3");
    const p4 = ProjectId.make("project-4");
    const ref1: PullRequestRef = {
      projectId: p1,
      host: "github.example.com",
      repository: "acme/web",
      number: 1,
    };
    const ref2: PullRequestRef = { ...ref1, number: 2 };
    const crossRef: PullRequestRef = {
      projectId: p1,
      host: "github.example.com",
      repository: "external/oss",
      number: 9,
    };

    it.effect("shares a single refresh stream across independently created PR readers", () =>
      Story.make({
        name: "pr-shared-refresh-stream",
        hosts: [ORIGIN_HOST],
      })(
        ...connectOrigin({
          refreshStream: "hub",
          summary: makeSummary({ title: "Original title", state: "open" }),
          detail: makeDetail({ title: "Original title", state: "open", observedAt: 100 }),
        }),
        PullRequests.openClient(),
        PullRequests.mount(
          ORIGIN_HOST,
          [
            {
              kind: "linkedSummary",
              as: "summary",
              input: ref1,
              standaloneRefreshes: true,
            },
            { kind: "detail", as: "detail", input: ref1 },
          ],
          { load: "getResult" },
        ),
        PullRequests.expectAtom(["summary", "detail"], { title: "Original title" }),
        PullRequests.awaitStreamSubscription(ORIGIN_HOST, "refresh", 1),
        PullRequests.publishRefresh(ORIGIN_HOST, 0, 0, []),
        PullRequests.expectHostStats(ORIGIN_HOST, { refreshSubscriptions: 1 }),

        PullRequests.configureHost(ORIGIN_HOST, {
          summary: makeSummary({ title: "Updated title", state: "open" }),
          detail: makeDetail({ title: "Updated title", state: "open", observedAt: 100 }),
        }),
        PullRequests.pushStream(ORIGIN_HOST, "refresh", 1),
        PullRequests.awaitAtom(
          "summary",
          (value) => (value as { readonly title?: string }).title === "Updated title",
        ),
        PullRequests.awaitAtom(
          "detail",
          (value) => (value as { readonly title?: string }).title === "Updated title",
        ),
        PullRequests.expectHostStats(ORIGIN_HOST, { refreshSubscriptions: 1 }),
      ),
    );

    it.effect(
      "propagates close, reopen, and merge actions across separate clients via refresh stream",
      () =>
        Story.make({
          name: "pr-multi-client-sync",
          hosts: [ORIGIN_HOST],
        })(
          ...connectOrigin({
            refreshStream: "hub",
            summary: makeSummary({ title: "Original title", state: "open" }),
            detail: makeDetail({ title: "Original title", state: "open", observedAt: 100 }),
            listRow: makeListEntry({ state: "open" }),
            runActionReply: "update-state-and-push-refresh",
          }),
          PullRequests.openClient({ name: "writer", clearCache: true }),
          PullRequests.openClient({ name: "reader" }),
          PullRequests.mount(
            ORIGIN_HOST,
            [
              { kind: "detail", as: "detail", input: ACTION_REFERENCE },
              { kind: "linkedSummary", as: "summary", input: ACTION_REFERENCE },
              { kind: "list", as: "list", input: { state: "all" } },
            ],
            { client: "reader" },
          ),
          PullRequests.awaitStreamSubscription(ORIGIN_HOST, "refresh", 1),
          ...(
            [
              ["close", "closed"],
              ["reopen", "open"],
              ["merge", "merged"],
            ] as const
          ).flatMap(([action, expected]) => [
            PullRequests.mutate(
              ORIGIN_HOST,
              "runAction",
              { ...ACTION_REFERENCE, action },
              { client: "writer" },
            ),
            PullRequests.awaitAtom(
              "detail",
              (value) => (value as { readonly state?: string }).state === expected,
              { client: "reader" },
            ),
            PullRequests.awaitAtom(
              "summary",
              (value) => (value as { readonly state?: string }).state === expected,
              { client: "reader" },
            ),
            PullRequests.awaitAtom(
              "list",
              (value) =>
                (value as { readonly entries?: ReadonlyArray<{ readonly state?: string }> })
                  .entries?.[0]?.state === expected,
              { client: "reader" },
            ),
          ]),
        ),
    );

    it.effect("filters scoped turn, turn-pushed, mutation, and legacy refresh signals", () =>
      Story.make({
        name: "pr-scoped-refresh-filtering",
        hosts: [ORIGIN_HOST],
      })(
        ...connectOrigin({
          refreshStream: "hub",
          detail: makeDetail({ title: "Updated title", state: "open", observedAt: 100 }),
          listRow: makeListEntry({ state: "open" }),
          listEmptyWhenProjectScoped: true,
        }),
        PullRequests.openClient({ clearCache: true }),
        PullRequests.mount(ORIGIN_HOST, [
          { kind: "detail", as: "detail1", input: ref1 },
          { kind: "detail", as: "detail2", input: ref2 },
          { kind: "activity", as: "activity", input: ref1 },
          { kind: "list", as: "listP1", input: { state: "open", projectId: p1 } },
          { kind: "list", as: "listP2", input: { state: "open", projectId: p2 } },
          { kind: "listStats", as: "listStats", input: { refs: [ref1] } },
        ]),
        PullRequests.awaitStreamSubscription(ORIGIN_HOST, "refresh", 1),
        PullRequests.expectHostStats(ORIGIN_HOST, {
          refreshSubscribedInputs: [{ scoped: true }],
          detailByNumber: { 1: 1, 2: 1 },
          activity: 1,
          listByProject: { [p1]: 1, [p2]: 1 },
          listStats: 1,
        }),

        PullRequests.publishRefresh(
          ORIGIN_HOST,
          { revision: 1, scope: { projectId: p1 }, reason: "turn" },
          1,
          ["detail1", "detail2", "activity", "listP1", "listP2", "listStats"],
        ),
        PullRequests.expectHostStats(ORIGIN_HOST, {
          detailByNumber: { 1: 2, 2: 2 },
          activity: 2,
          listByProject: { [p1]: 1, [p2]: 1 },
          listStats: 2,
        }),

        PullRequests.publishRefresh(
          ORIGIN_HOST,
          { revision: 2, scope: { projectId: p2 }, reason: "turn-pushed" },
          2,
          ["detail1", "detail2", "activity", "listP1", "listP2", "listStats"],
        ),
        PullRequests.expectHostStats(ORIGIN_HOST, {
          detailByNumber: { 1: 2, 2: 2 },
          activity: 2,
          listByProject: { [p1]: 1, [p2]: 2 },
          listStats: 2,
        }),

        PullRequests.publishRefresh(
          ORIGIN_HOST,
          {
            revision: 3,
            scope: {
              projectId: p1,
              projectIds: [p1],
              repositories: [{ host: "github.example.com", repository: "acme/web" }],
              reference: ref1,
            },
            reason: "mutation",
          },
          3,
          ["detail1", "detail2", "activity", "listP1", "listP2", "listStats"],
        ),
        PullRequests.expectHostStats(ORIGIN_HOST, {
          detailByNumber: { 1: 3, 2: 2 },
          activity: 3,
          listByProject: { [p1]: 2, [p2]: 2 },
          listStats: 3,
        }),

        PullRequests.publishRefresh(ORIGIN_HOST, 4, 4, [
          "detail1",
          "detail2",
          "activity",
          "listP1",
          "listP2",
          "listStats",
        ]),
        PullRequests.expectHostStats(ORIGIN_HOST, {
          detailByNumber: { 1: 4, 2: 3 },
          activity: 4,
          listByProject: { [p1]: 3, [p2]: 3 },
          listStats: 4,
        }),
      ),
    );

    it.effect(
      "refreshes sibling checkout lists and cross-project serving project on scoped signals",
      () =>
        Story.make({
          name: "pr-sibling-checkout-and-cross-project-refresh",
          hosts: [ORIGIN_HOST],
        })(
          ...connectOrigin({
            refreshStream: "hub",
            listEmptyWhenProjectScoped: true,
            crossRepo: { repository: crossRef.repository, servingProject: p3 },
          }),
          PullRequests.openClient({ clearCache: true }),
          PullRequests.mount(ORIGIN_HOST, [
            { kind: "list", as: "listP1", input: { state: "open", projectId: p1 } },
            { kind: "list", as: "listP2", input: { state: "open", projectId: p2 } },
            { kind: "list", as: "listP3", input: { state: "open", projectId: p3 } },
            { kind: "detail", as: "crossDetail", input: crossRef },
            { kind: "activity", as: "activity", input: crossRef },
          ]),
          PullRequests.awaitStreamSubscription(ORIGIN_HOST, "refresh", 1),

          PullRequests.publishRefresh(
            ORIGIN_HOST,
            {
              revision: 1,
              scope: {
                projectId: p1,
                projectIds: [p1, p2],
                repositories: [{ host: "github.example.com", repository: "acme/web" }],
                reference: ref1,
              },
              reason: "mutation",
            },
            1,
            ["listP1", "listP2", "listP3", "crossDetail", "activity"],
          ),
          PullRequests.expectHostStats(ORIGIN_HOST, {
            listByProject: { [p1]: 2, [p2]: 2, [p3]: 1 },
            crossDetail: 1,
            activity: 1,
          }),

          PullRequests.publishRefresh(
            ORIGIN_HOST,
            turnSignal(2, p3, "github.example.com", "acme/api"),
            2,
            ["listP1", "listP2", "listP3", "crossDetail", "activity"],
          ),
          PullRequests.expectHostStats(ORIGIN_HOST, {
            listByProject: { [p1]: 2, [p2]: 2, [p3]: 1 },
            crossDetail: 2,
            activity: 2,
          }),
        ),
    );

    it.effect(
      "narrows standalone stack and activity readers once detail, preview, or a linked summary reveals serving project",
      () =>
        Story.make({
          name: "pr-standalone-reader-serving-project-narrowing",
          hosts: [ORIGIN_HOST],
        })(
          ...connectOrigin({
            refreshStream: "hub",
            crossRepo: {
              repository: crossRef.repository,
              servingProject: p2,
              previewTitle: "External OSS PR",
              previewUrl: "https://github.example.com/external/oss/pull/9",
            },
            summary: makeSummary({ ...crossRef, projectId: p2, state: "open" }),
          }),

          ...(
            [
              ["stack", "detail", "crossDetail"],
              ["activity", "previewCard", "preview"],
              ["activity", "linkedSummary", "summary"],
            ] as const
          ).flatMap(([standaloneKey, revealer, revealerKey], index) => {
            return [
              PullRequests.resetTraces(),
              PullRequests.openClient({ clearCache: true }),
              PullRequests.mount(ORIGIN_HOST, [
                standaloneKey === "stack"
                  ? { kind: "stack", as: "standalone", input: crossRef, withRefreshes: true }
                  : { kind: "activity", as: "standalone", input: crossRef },
              ]),
              PullRequests.awaitStreamSubscription(ORIGIN_HOST, "refresh", index + 1),
              PullRequests.expectHostStats(ORIGIN_HOST, { [standaloneKey]: 1 }),

              PullRequests.publishRefresh(
                ORIGIN_HOST,
                turnSignal(1, p2, "github.example.com", "acme/api"),
                1,
                ["standalone"],
              ),
              PullRequests.expectHostStats(ORIGIN_HOST, { [standaloneKey]: 2 }),

              PullRequests.publishRefresh(
                ORIGIN_HOST,
                turnSignal(2, p4, "gitlab.example.com", "acme/ops"),
                2,
                ["standalone"],
              ),
              PullRequests.expectHostStats(ORIGIN_HOST, { [standaloneKey]: 2 }),

              PullRequests.mount(ORIGIN_HOST, [
                { kind: revealer, as: "revealer", input: crossRef },
              ]),
              PullRequests.expectHostStats(ORIGIN_HOST, { [revealerKey]: 1 }),

              PullRequests.publishRefresh(
                ORIGIN_HOST,
                turnSignal(3, p3, "github.example.com", "acme/other"),
                3,
                ["standalone", "revealer"],
              ),
              PullRequests.expectHostStats(ORIGIN_HOST, {
                [standaloneKey]: 2,
                [revealerKey]: 1,
              }),

              PullRequests.publishRefresh(
                ORIGIN_HOST,
                turnSignal(4, p2, "github.example.com", "acme/api"),
                4,
                ["standalone", "revealer"],
              ),
              PullRequests.expectHostStats(ORIGIN_HOST, {
                [standaloneKey]: 3,
                [revealerKey]: 2,
              }),
            ];
          }),
        ),
    );

    it.effect(
      "shares linked-thread refresh stream across PR and issue atoms, resets dedup on reconnect, and ref-scopes PR refreshes",
      () => {
        const origin = Story.Host.define("environment-1", {
          label: "Origin",
          httpBaseUrl: "https://origin.example.test",
          capabilities: { linkedThreadRefreshes: true },
        });

        return Story.make({
          name: "pr-linked-thread-refresh-stream",
          hosts: [origin],
        })(
          PullRequests.setupHost(origin, {
            refreshStream: "hub",
            linkedThreadRefreshStream: true,
          }),
          Story.Client.registerBearer(origin),
          Story.Client.awaitConnected(origin),
          PullRequests.openClient({ awaitCapability: [origin, "linkedThreadRefreshes"] }),
          PullRequests.mount(
            origin,
            [
              { kind: "linkedThreads", as: "prLinked", input: ACTION_REFERENCE },
              {
                kind: "issueLinkedThreads",
                as: "issueLinked",
                input: {
                  tracker: IssueTrackerKind.make("github"),
                  host: "github.com",
                  scope: "acme/web",
                  key: "42",
                },
              },
            ],
            { load: "none" },
          ),
          PullRequests.takeLinkedThreadReads(origin, "both"),
          PullRequests.awaitStreamSubscription(origin, "linkedThread", 1),
          PullRequests.awaitStreamSubscription(origin, "refresh", 1),
          PullRequests.expectHostStats(origin, { linkedThreadSubscriptions: 1 }),

          PullRequests.pushStream(origin, "linkedThread", 1),
          PullRequests.takeLinkedThreadReads(origin, "both"),
          PullRequests.expectHostStats(origin, { linkedThreadSubscriptions: 1 }),

          Story.Host.configure(origin, "re-emit server config snapshot", (host) =>
            host.pushServerConfig({ version: 1, type: "snapshot", config: host.serverConfig }),
          ),
          PullRequests.pushStream(origin, "linkedThread", 1),
          Story.settle(8),
          PullRequests.expectHostStats(origin, { pendingLinkedReads: 0 }),

          Story.Client.reconnect(origin, { minGeneration: 2 }),
          PullRequests.awaitStreamSubscription(origin, "linkedThread", 2),
          PullRequests.takeLinkedThreadReads(origin, "both"),
          PullRequests.expectHostStats(origin, { linkedThreadSubscriptions: 2 }),

          PullRequests.pushStream(origin, "linkedThread", 1),
          PullRequests.takeLinkedThreadReads(origin, "both"),
          Story.settle(4),
          PullRequests.expectHostStats(origin, { pendingLinkedReads: 0 }),

          PullRequests.awaitStreamSubscription(origin, "refresh", 2),
          PullRequests.publishRefresh(
            origin,
            {
              revision: 1,
              scope: {
                projectId: ACTION_REFERENCE.projectId,
                reference: { ...ACTION_REFERENCE, number: 2 },
              },
              reason: "mutation",
            },
            1,
            ["prLinked", "issueLinked"],
          ),
          PullRequests.expectHostStats(origin, { pendingLinkedReads: 0 }),

          PullRequests.publishRefresh(
            origin,
            {
              revision: 2,
              scope: {
                projectId: ACTION_REFERENCE.projectId,
                reference: ACTION_REFERENCE,
              },
              reason: "mutation",
            },
            2,
            ["prLinked", "issueLinked"],
          ),
          PullRequests.takeLinkedThreadReads(origin, "pr"),
          PullRequests.expectHostStats(origin, { pendingLinkedReads: 0 }),
        );
      },
    );
  });
});
