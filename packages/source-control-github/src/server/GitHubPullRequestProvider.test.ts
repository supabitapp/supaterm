import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { SourceControlProviderKind, type PullRequestReaction } from "@supaterm/contracts";

import * as GitHubRequestPolicy from "./GitHubRequestPolicy.ts";
import * as SourceControlRateLimit from "@supaterm/source-control-core/server/SourceControlRateLimit";
import * as GitHubPullRequestApi from "./GitHubPullRequestApi.ts";
import type {
  GitHubPullRequestCore,
  GitHubPullRequestSearchItem,
} from "./gitHubPullRequestJson.ts";
import { gitHubViewerPermissions, make } from "./GitHubPullRequestProvider.ts";
import type { GitHubReviewThreadComments } from "./gitHubPullRequestJson.ts";

const coreFields = {
  maintainerCanModify: true,
  canEditMaintainerEdits: false,
  reviewRequestTeams: [],
  checksTruncated: false,
  comparison: { behindBy: 0, viewerCanUpdate: true },
  viewerAccess: {
    canWrite: true,
    canTriage: true,
    canUpdate: true,
    didAuthor: false,
    mergeCapabilities: { merge: true, squash: true, rebase: true },
    autoMergeAllowed: true,
  },
};

it.effect("maps credential verification failures without relabeling operation failures", () =>
  Effect.gen(function* () {
    let verificationFails = true;
    let operations = 0;
    const provider = yield* make.pipe(
      Effect.provide(
        Layer.mock(GitHubPullRequestApi.GitHubPullRequestApi)({
          revalidateChecks: (_input, read) => read,
          withVerifiedCredential: (_input, use) =>
            verificationFails
              ? Effect.fail(
                  new GitHubPullRequestApi.GitHubViewerLoginUnavailableError({
                    cwd: "/w",
                  }),
                )
              : use({ accountId: "123", viewer: "viewer", credentialFingerprint: "fingerprint" }),
        }),
      ),
    );
    const verify = provider.withVerifiedCredential;
    if (verify === undefined)
      return yield* Effect.die("credential verification was not implemented");
    const input = { cwd: "/w", host: "github.com" };
    const operation = () =>
      Effect.sync(() => {
        operations++;
      }).pipe(Effect.andThen(Effect.fail("operation-failed")));
    expect(yield* verify(input, operation).pipe(Effect.flip)).toMatchObject({
      _tag: "PullRequestProviderError",
      operation: "routeIdentity",
    });
    expect(operations).toBe(0);
    verificationFails = false;
    expect(yield* verify(input, operation).pipe(Effect.flip)).toBe("operation-failed");
    expect(operations).toBe(1);
  }),
);

it.effect.each([
  { status: 403, githubErrorTypes: [], reason: "forbidden" },
  { status: 503, githubErrorTypes: [], reason: "failed" },
  { status: 200, githubErrorTypes: ["FORBIDDEN"], reason: "forbidden" },
])("classifies GitHub response $status as $reason", ({ status, githubErrorTypes, reason }) =>
  Effect.gen(function* () {
    const provider = yield* make.pipe(
      Effect.provide(
        Layer.mock(GitHubPullRequestApi.GitHubPullRequestApi)({
          revalidateChecks: (_input, read) => read,
          getPullRequestDetail: () =>
            Effect.fail(
              new GitHubRequestPolicy.GitHubApiResponseError({
                host: "github.com",
                operation: "detail",
                status,
                githubErrorTypes,
              }),
            ),
        }),
      ),
    );
    const error = yield* provider
      .getChangeRequest({
        cwd: "/w",
        repository: "acme/web",
        host: "github.com",
        number: 7,
      })
      .pipe(Effect.flip);
    expect(error.reason).toBe(reason);
  }),
);

// v26.10.1 clients reject a whole pull request payload over one action they do not know.
const V26_10_1_LISTED_ACTIONS: ReadonlySet<string> = new Set([
  "merge",
  "ready",
  "draft",
  "close",
  "reopen",
  "update-branch",
  "enable-auto-merge",
  "disable-auto-merge",
  "revert",
  "approve-workflows",
]);

it.effect("names only actions v26.10.1 clients decode, with branch deletion as its own flag", () =>
  Effect.gen(function* () {
    const provider = yield* make.pipe(
      Effect.provide(Layer.mock(GitHubPullRequestApi.GitHubPullRequestApi)({})),
    );
    const permissions = gitHubViewerPermissions({
      canWrite: true,
      canDeleteBranch: true,
      autoMergeAllowed: true,
      canTriage: true,
      canUpdate: true,
      canUpdateBranch: true,
      didAuthor: false,
    });
    const sent = [...provider.capabilities.actions, ...permissions.actions];
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.filter((action) => !V26_10_1_LISTED_ACTIONS.has(action))).toEqual([]);
    expect(provider.capabilities.deleteBranch).toBe(true);
    expect(permissions.deleteBranch).toBe(true);
  }),
);

describe("gitHubViewerPermissions", () => {
  it("offers everything to a viewer who can write to the repository", () => {
    expect(
      gitHubViewerPermissions({
        canWrite: true,
        canDeleteBranch: true,
        canTriage: true,
        canUpdate: true,
        didAuthor: false,
        autoMergeAllowed: true,
      }),
    ).toEqual({
      actions: [
        "merge",
        "enable-auto-merge",
        "disable-auto-merge",
        "revert",
        "approve-workflows",
        "ready",
        "draft",
        "close",
        "reopen",
      ],
      comment: true,
      resolve: true,
      stackRebase: true,
      deleteBranch: true,
      verdicts: ["comment", "approve", "request-changes"],
      requestReviewers: true,
      labels: true,
    });
  });

  it("leaves a passer-by on a repository they can only read nothing but the review", () => {
    expect(
      gitHubViewerPermissions({
        canWrite: false,
        canTriage: false,
        canUpdate: false,
        didAuthor: false,
        autoMergeAllowed: true,
      }),
    ).toEqual({
      actions: [],
      comment: true,
      resolve: false,
      verdicts: ["comment", "approve", "request-changes"],
      requestReviewers: false,
      labels: false,
    });
  });

  it("keeps an author's own pull request theirs to close, with read access and no more", () => {
    expect(
      gitHubViewerPermissions({
        canWrite: false,
        canTriage: false,
        canUpdate: true,
        didAuthor: true,
        autoMergeAllowed: true,
      }),
    ).toEqual({
      actions: ["ready", "draft", "close", "reopen"],
      comment: true,
      resolve: true,
      verdicts: ["comment"],
      requestReviewers: false,
      labels: false,
    });
  });

  it.effect("uses the permissions carried by the core read without a second request", () =>
    Effect.gen(function* () {
      const provider = yield* make;
      const detail = yield* provider.getChangeRequest({
        cwd: "/w",
        repository: "acme/web",
        host: "github.com",
        number: 7,
      });

      expect(detail.viewerPermissions).toEqual({
        maintainerEdits: false,
        actions: ["ready", "draft", "close", "reopen"],
        comment: true,
        resolve: false,
        verdicts: ["comment", "approve", "request-changes"],
        requestReviewers: false,
        labels: false,
      });
      expect(detail.workflowApprovalsRequired).toBeUndefined();
      expect(detail.checks).toContainEqual({
        name: "Workflow approval status",
        status: "action-required",
        description: "GitHub could not determine whether workflows are awaiting approval.",
        url: null,
        placeholder: true,
      });
      for (const fingerprint of ["broad", "restricted", "broad"]) {
        const scoped = yield* provider
          .getChangeRequest({
            cwd: "/w",
            repository: "acme/web",
            host: "github.com",
            number: 7,
          })
          .pipe(
            Effect.provideService(GitHubRequestPolicy.PinnedGitHubCredential, {
              host: "github.com",
              token: Redacted.make("credential"),
              credentialFingerprint: fingerprint,
            }),
          );
        expect(scoped.mergeCapabilities.squash).toBe(fingerprint !== "restricted");
      }
    }).pipe(
      Effect.provide(
        Layer.mock(GitHubPullRequestApi.GitHubPullRequestApi)({
          revalidateChecks: (_input, read) => read,
          getPullRequestDetail: () =>
            Effect.succeed({
              ...coreFields,
              comparison: null,
              viewerAccess: { ...coreFields.viewerAccess, canWrite: false, canTriage: false },
              number: 7,
              title: "Pull request 7",
              url: "https://github.com/acme/web/pull/7",
              author: null,
              isCrossRepository: true,
              headRepositoryOwner: null,
              headBranch: "feat/page",
              baseBranch: "main",
              state: "open" as const,
              isDraft: false,
              mergeability: "mergeable" as const,
              reviewDecision: null,
              additions: 1,
              deletions: 1,
              createdAt: "2026-07-01T00:00:00Z",
              updatedAt: "2026-07-02T00:00:00Z",
              reviewRequestLogins: [],
              hasTeamReviewRequest: false,
              checksState: null,
              labels: [],
              body: "",
              changedFiles: 1,
              mergedAt: null,
              closedAt: null,
              checks: [],
              comments: [],
              commits: [],
            }).pipe(
              Effect.flatMap((detail) =>
                GitHubRequestPolicy.PinnedGitHubCredential.pipe(
                  Effect.map((credential) => ({
                    ...detail,
                    viewerAccess: {
                      ...detail.viewerAccess,
                      mergeCapabilities: {
                        ...detail.viewerAccess.mergeCapabilities,
                        squash: credential?.credentialFingerprint !== "restricted",
                      },
                    },
                  })),
                ),
              ),
            ),
        }),
      ),
    ),
  );

  it.effect("keeps fork workflows awaiting approval out of the passing state", () =>
    Effect.gen(function* () {
      const provider = yield* make;
      const detail = yield* provider.getChangeRequest({
        cwd: "/w",
        repository: "acme/web",
        host: "github.com",
        number: 7,
      });

      const readChecks = provider.getChangeRequestChecks;
      if (readChecks === undefined) return yield* Effect.die("checks read missing");
      expect(
        yield* readChecks({ cwd: "/w", repository: "acme/web", host: "github.com", number: 7 }),
      ).toEqual({ state: detail.state, checks: detail.checks, workflowApprovalsRequired: 1 });
      expect(detail.workflowApprovalsRequired).toBe(1);
      expect(detail.checks).toEqual([
        {
          name: "manual gate",
          status: "action-required",
          description: null,
          url: "https://example.com/manual-gate",
        },
        {
          name: "build",
          status: "success",
          description: null,
          url: null,
        },
        {
          name: "contributor tests",
          status: "action-required",
          description: "A maintainer must approve this workflow before it can run.",
          url: "https://github.com/acme/web/actions/runs/123",
        },
      ]);
    }).pipe(
      Effect.provide(
        Layer.mock(GitHubPullRequestApi.GitHubPullRequestApi)({
          revalidateChecks: (_input, read) => read,
          getPullRequestDetail: () =>
            Effect.succeed({
              ...coreFields,
              number: 7,
              title: "Pull request 7",
              url: "https://github.com/acme/web/pull/7",
              author: null,
              isCrossRepository: true,
              headRepositoryOwner: "octocat",
              headSha: "abc123",
              headBranch: "feat/page",
              baseBranch: "main",
              state: "open",
              isDraft: false,
              mergeability: "mergeable",
              reviewDecision: null,
              additions: 1,
              deletions: 1,
              createdAt: "2026-07-01T00:00:00Z",
              updatedAt: "2026-07-02T00:00:00Z",
              reviewRequestLogins: [],
              hasTeamReviewRequest: false,
              checksState: "passing",
              labels: [],
              body: "",
              changedFiles: 1,
              mergedAt: null,
              closedAt: null,
              checks: [
                {
                  name: "manual gate",
                  status: "action-required",
                  description: null,
                  url: "https://example.com/manual-gate",
                },
                { name: "build", status: "success", description: null, url: null },
              ],
              comments: [],
              commits: [],
            }),
          listHeadWorkflowRuns: () => Effect.succeed([]),
          listWorkflowRunsRequiringApproval: () =>
            Effect.succeed([
              {
                pullRequestNumbers: [7],
                id: 123,
                name: "contributor tests",
                url: "https://github.com/acme/web/actions/runs/123",
              },
            ]),
          getViewerAccess: () =>
            Effect.succeed({
              canWrite: true,
              canTriage: true,
              canUpdate: true,
              didAuthor: false,
              mergeCapabilities: { merge: true, squash: true, rebase: true },
              autoMergeAllowed: true,
            }),
        }),
      ),
    ),
  );
});

const openDetail = {
  ...coreFields,
  number: 7,
  title: "Pull request 7",
  url: "https://github.com/acme/web/pull/7",
  author: null,
  isCrossRepository: true,
  headRepositoryOwner: "acme",
  headSha: "abc123",
  headBranch: "feat/page",
  baseBranch: "main",
  state: "open" as const,
  isDraft: false,
  mergeability: "mergeable" as const,
  reviewDecision: null,
  additions: 1,
  deletions: 1,
  createdAt: "2026-07-01T00:00:00Z",
  updatedAt: "2026-07-02T00:00:00Z",
  reviewRequestLogins: [],
  hasTeamReviewRequest: false,
  checksState: null,
  labels: [],
  body: "",
  changedFiles: 1,
  mergedAt: null,
  closedAt: null,
  checks: [],
  comments: [],
  commits: [],
};

const sameRepositoryChecks = [
  { name: "CodeRabbit", status: "skipped" as const, description: null, url: null },
  {
    name: "lint",
    status: "pending" as const,
    description: null,
    url: "https://github.com/acme/web/actions/runs/201/job/1",
  },
];

it.effect("adds unstarted same-repository workflow runs as pending, not as approvals", () =>
  Effect.gen(function* () {
    const provider = yield* make;
    const detail = yield* provider.getChangeRequest({
      cwd: "/w",
      repository: "acme/web",
      host: "github.com",
      number: 7,
    });

    expect(detail.workflowApprovalsRequired).toBe(0);
    expect(detail.checks).toEqual([
      ...sameRepositoryChecks,
      {
        name: "CI",
        status: "pending",
        description: "This workflow run has not started.",
        url: "https://github.com/acme/web/actions/runs/202",
        notStarted: true,
      },
      {
        name: "Deploy",
        status: "pending",
        description: "This workflow run has not finished.",
        url: "https://github.com/acme/web/actions/runs/203",
      },
      {
        name: "Size",
        status: "failure",
        description: "This workflow run failed to start.",
        url: "https://github.com/acme/web/actions/runs/204",
      },
    ]);
  }).pipe(
    Effect.provide(
      Layer.mock(GitHubPullRequestApi.GitHubPullRequestApi)({
        revalidateChecks: (_input, read) => read,
        getPullRequestDetail: () =>
          Effect.succeed({ ...openDetail, isCrossRepository: false, checks: sameRepositoryChecks }),
        // Run 201 is represented by its running job; run 202 is queued before any job exists.
        listHeadWorkflowRuns: () =>
          Effect.succeed([
            {
              pullRequestNumbers: [],
              id: 201,
              name: "Lint",
              url: "https://github.com/acme/web/actions/runs/201",
              state: "running",
            },
            {
              pullRequestNumbers: [],
              id: 202,
              name: "CI",
              url: "https://github.com/acme/web/actions/runs/202",
              state: "queued",
            },
            {
              pullRequestNumbers: [],
              id: 203,
              name: "Deploy",
              url: "https://github.com/acme/web/actions/runs/203",
              state: "running",
            },
            {
              pullRequestNumbers: [],
              id: 204,
              name: "Size",
              url: "https://github.com/acme/web/actions/runs/204",
              state: "startup-failure",
            },
          ]),
        listWorkflowRunsRequiringApproval: () => Effect.succeed([]),
        getViewerAccess: () =>
          Effect.succeed({
            canWrite: true,
            canTriage: true,
            canUpdate: true,
            didAuthor: false,
            mergeCapabilities: { merge: true, squash: true, rebase: true },
            autoMergeAllowed: true,
          }),
      }),
    ),
  ),
);

describe("getViewerPermissions", () => {
  const layerWithDetail = (
    detail: Effect.Effect<GitHubPullRequestCore, GitHubPullRequestApi.GitHubPullRequestApiError>,
    onDetail: (allowReserve: boolean) => void = () => {},
  ) =>
    Layer.mock(GitHubPullRequestApi.GitHubPullRequestApi)({
      revalidateChecks: (_input, read) => read,
      getPullRequestDetail: () =>
        SourceControlRateLimit.Interactive.pipe(
          Effect.tap((allowReserve) => Effect.sync(() => onDetail(allowReserve))),
          Effect.flatMap(() => detail),
        ),
      getViewerAccess: () => Effect.die("Unexpected access read"),
    });

  it.effect("answers access and update-branch from the one detail read", () =>
    Effect.gen(function* () {
      const provider = yield* make;
      const permissions = yield* provider.getViewerPermissions({
        cwd: "/w",
        repository: "acme/web",
        host: "github.com",
        number: 7,
      });

      expect(permissions.actions).toContain("merge");
      expect(permissions.actions).toContain("update-branch");
      expect(permissions.updateMethods).toEqual(["merge", "rebase"]);
    }).pipe(
      Effect.provide(
        layerWithDetail(
          Effect.succeed({ ...openDetail, comparison: { behindBy: 3, viewerCanUpdate: true } }),
        ),
      ),
    ),
  );
});

describe("getChangeRequest commits", () => {
  const baseDetail = {
    number: 7,
    title: "Pull request 7",
    url: "https://github.com/acme/web/pull/7",
    author: null,
    headBranch: "feat/page",
    baseBranch: "main",
    state: "open" as const,
    isDraft: false,
    mergeability: "mergeable" as const,
    additions: 1,
    deletions: 1,
    createdAt: "2026-07-01T00:00:00Z",
    updatedAt: "2026-07-02T00:00:00Z",
    reviewRequestLogins: [],
    hasTeamReviewRequest: false,
    checksState: null,
    labels: [],
    body: "",
    changedFiles: 1,
    mergedAt: null,
    closedAt: null,
    checks: [],
    comments: [],
  };

  const baseThreadComments = {
    comments: [],
    dismissalsByReviewId: new Map<string, string>(),
    reviewThreads: [],
    commentCount: 0,
    truncated: false,
    reviewThreadsTruncated: false,
    reactions: [],
    reactionsById: new Map<string, ReadonlyArray<PullRequestReaction>>(),
    editedAtById: new Map<string, string>(),
    reviewers: [],
    avatarsByLogin: new Map<string, string>(),
    botLogins: new Set<string>(),
    viewer: { canUpdate: true, didAuthor: false },
  };

  const layerWith = (commits: GitHubReviewThreadComments["commits"]) =>
    Layer.mock(GitHubPullRequestApi.GitHubPullRequestApi)({
      revalidateChecks: (_input, read) => read,
      getPullRequestActivity: () =>
        Effect.succeed({
          author: baseDetail.author,
          comments: baseDetail.comments,
          commits: [
            {
              oid: "graphql-newest",
              messageHeadline: "Activity metadata",
              committedDate: "2026-07-06T00:00:00Z",
              additions: 18,
              deletions: 7,
              changedFiles: 12,
              authors: [],
            },
            {
              oid: "view-oldest",
              messageHeadline: "gh pr view's oldest commit",
              committedDate: "2026-01-01T00:00:00Z",
              authors: [],
            },
          ],
          truncated: false,
        }),
      listReviewThreadComments: () => Effect.succeed({ ...baseThreadComments, commits }),
    });

  it.effect("prefers the GraphQL commits, which are the newest, over the gh view list", () =>
    Effect.gen(function* () {
      const provider = yield* make;
      const detail = yield* provider.getChangeRequestActivity({
        cwd: "/w",
        repository: "acme/web",
        host: "github.com",
        number: 7,
      });

      expect(detail.commits.map((commit) => commit.oid)).toEqual(["graphql-newest"]);
      expect(detail.commits[0]).toMatchObject({
        messageHeadline: "the newest commit gh pr view drops",
        additions: 18,
        deletions: 7,
        changedFiles: 12,
      });
    }).pipe(
      Effect.provide(
        layerWith([
          {
            oid: "graphql-newest",
            messageHeadline: "the newest commit gh pr view drops",
            committedDate: "2026-07-06T00:00:00Z",
            authors: [],
          },
        ]),
      ),
    ),
  );
});

describe("getChangeRequestActivity", () => {
  const readActivity = Effect.gen(function* () {
    const provider = yield* make;
    return yield* provider.getChangeRequestActivity({
      cwd: "/w",
      repository: "acme/web",
      host: "github.com",
      number: 7,
    });
  });

  const failingThreadRead = (error: GitHubPullRequestApi.GitHubPullRequestApiError) =>
    Layer.mock(GitHubPullRequestApi.GitHubPullRequestApi)({
      getPullRequestActivity: () =>
        Effect.succeed({ author: null, comments: [], commits: [], truncated: false }),
      listReviewThreadComments: () => Effect.fail(error),
    });
  const retryAt = 1_900_000_000_000;

  it.effect.each([
    {
      name: "rate limit",
      error: new GitHubRequestPolicy.GitHubApiRateLimitError({
        host: "github.com",
        operation: "listReviewThreadComments",
        retryAt,
      }),
    },
    {
      name: "rate-limit pause",
      error: new SourceControlRateLimit.SourceControlRateLimitPausedError({
        provider: SourceControlProviderKind.make("github"),
        host: "github.com",
        retryAt,
      }),
    },
  ])("fails rate-limited when the review-thread read hits a $name", ({ error }) =>
    readActivity.pipe(
      Effect.flip,
      Effect.map((failure) => expect(failure).toMatchObject({ reason: "rate-limited", retryAt })),
      Effect.provide(failingThreadRead(error)),
    ),
  );

  it.effect(
    "keeps activity with truncated threads when the review-thread read fails otherwise",
    () =>
      readActivity.pipe(
        Effect.map((activity) => {
          expect(activity.reviewThreads).toEqual([]);
          expect(activity.reviewThreadsTruncated).toBe(true);
        }),
        Effect.provide(
          failingThreadRead(
            new GitHubRequestPolicy.GitHubApiResponseError({
              host: "github.com",
              operation: "listReviewThreadComments",
              status: 500,
            }),
          ),
        ),
      ),
  );
});

describe("listChangeRequests", () => {
  it.effect("counts a team review request as the viewer's only on search rows", () =>
    Effect.gen(function* () {
      const teamOnly = {
        number: 1,
        title: "Change",
        url: "https://github.com/acme/web/pull/1",
        author: null,
        headBranch: "feature",
        baseBranch: "main",
        state: "open" as const,
        isDraft: false,
        mergeability: "mergeable" as const,
        additions: 0,
        deletions: 0,
        createdAt: "2026-07-01T00:00:00Z",
        updatedAt: "2026-07-02T00:00:00Z",
        reviewRequestLogins: ["someone-else"],
        hasTeamReviewRequest: true,
        labels: [],
        reviewDecision: null,
        checksState: null,
      };
      const list = (continues: boolean, involvement: "all" | "reviewing") =>
        make.pipe(
          Effect.provide(
            Layer.mock(GitHubPullRequestApi.GitHubPullRequestApi)({
              listPullRequests: () =>
                Effect.succeed({ items: [teamOnly], truncated: false, continues }),
            }),
          ),
          Effect.flatMap((provider) =>
            provider.listChangeRequests({
              cwd: "/w",
              host: "github.com",
              repository: "acme/web",
              state: "open",
              involvement,
              viewer: "Viewer",
              limit: 50,
            }),
          ),
        );
      const searched = yield* list(true, "reviewing");
      expect(searched.items[0]!.reviewRequestLogins).toEqual(["someone-else", "Viewer"]);
      const all = yield* list(true, "all");
      expect(all.items[0]!.reviewRequestLogins).toEqual(["someone-else"]);
      // The listing fallback keeps any team's request; it cannot say the team is the viewer's.
      const listed = yield* list(false, "reviewing");
      expect(listed.items[0]!.reviewRequestLogins).toEqual(["someone-else"]);
    }),
  );
});

describe("listChangeRequestsAcross", () => {
  const searched = (repository: string): GitHubPullRequestSearchItem => ({
    repository,
    number: 1,
    title: "Change",
    url: `https://github.com/${repository}/pull/1`,
    author: null,
    headBranch: "feature",
    baseBranch: "main",
    state: "open" as const,
    isDraft: false,
    mergeability: "mergeable" as const,
    additions: 0,
    deletions: 0,
    createdAt: "2026-07-01T00:00:00Z",
    updatedAt: "2026-07-02T00:00:00Z",
    reviewRequestLogins: [],
    hasTeamReviewRequest: false,
    labels: [],
    reviewDecision: null,
    checksState: null,
  });
  const across = {
    cwd: "/w",
    host: "github.com",
    repositories: ["acme/web", "acme/docs"],
    state: "open" as const,
    involvement: "all" as const,
    viewer: "viewer",
    limit: 50,
  };
  type Search = Parameters<
    GitHubPullRequestApi.GitHubPullRequestApi["Service"]["searchPullRequests"]
  >[0];
  // Pages answer in turn; a one-repository check for any pull request answers from `covered`.
  const providerAnswering = (input: {
    readonly pages: Array<GitHubPullRequestApi.GitHubPullRequestSearchBatch>;
    readonly covered?: (repository: string) => boolean;
    readonly checks?: Array<string>;
  }) =>
    make.pipe(
      Effect.provide(
        Layer.mock(GitHubPullRequestApi.GitHubPullRequestApi)({
          searchPullRequests: (search: Search) => {
            if (search.state !== "all") return Effect.succeed(input.pages.shift()!);
            const repository = search.repositories[0]!;
            input.checks?.push(repository);
            return input.covered === undefined
              ? Effect.fail(
                  new GitHubPullRequestApi.GitHubViewerLoginUnavailableError({ cwd: search.cwd }),
                )
              : Effect.succeed({
                  items: input.covered(repository) ? [searched(repository)] : [],
                  truncated: false,
                });
          },
        }),
      ),
      Effect.map((provider) => provider.listChangeRequestsAcross!),
    );

  it.effect("believes silence about a repository search covers, and checks it once", () =>
    Effect.gen(function* () {
      const checks: Array<string> = [];
      const read = yield* providerAnswering({
        pages: [
          { items: [searched("acme/web")], truncated: false },
          { items: [searched("acme/web")], truncated: false },
        ],
        covered: () => true,
        checks,
      });
      expect((yield* read(across)).unresolved).toEqual([]);
      expect((yield* read(across)).unresolved).toEqual([]);
      expect(checks).toEqual(["acme/docs"]);
    }),
  );

  it.effect("leaves a repository search does not cover to be read on its own", () =>
    Effect.gen(function* () {
      const read = yield* providerAnswering({
        pages: [{ items: [searched("acme/web")], truncated: false }],
        covered: (repository) => repository !== "acme/docs",
      });
      expect((yield* read(across)).unresolved).toEqual(["acme/docs"]);
    }),
  );

  it.effect("vouches for no silent repository in a truncated first slice", () =>
    Effect.gen(function* () {
      const read = yield* providerAnswering({
        pages: [{ items: [searched("acme/web")], truncated: true }],
        covered: () => true,
      });
      expect((yield* read(across)).unresolved).toEqual(["acme/docs"]);
    }),
  );
  it.effect(
    "searches repositories the viewer only reads for what involves or asks the viewer",
    () =>
      Effect.gen(function* () {
        const searches: Array<Search> = [];
        const permissionReads: Array<string> = [];
        const read = yield* make.pipe(
          Effect.provide(
            Layer.mock(GitHubPullRequestApi.GitHubPullRequestApi)({
              getViewerPermission: ({ repository }) => {
                permissionReads.push(repository);
                if (repository === "acme/docs") {
                  return Effect.fail(
                    new GitHubPullRequestApi.GitHubViewerLoginUnavailableError({ cwd: "/w" }),
                  );
                }
                return Effect.succeed(repository.startsWith("acme/") ? "WRITE" : "READ");
              },
              searchPullRequests: (search: Search) => {
                if (search.state === "all") {
                  return Effect.succeed({
                    items: [searched(search.repositories[0]!)],
                    truncated: false,
                  });
                }
                searches.push(search);
                const asked = { ...searched("neovim/neovim"), updatedAt: "2026-07-03T00:00:00Z" };
                const older = { ...asked, number: 2, updatedAt: "2026-07-01T00:00:00Z" };
                if (search.involvement === "involved") {
                  return Effect.succeed({ items: [asked, older], truncated: false });
                }
                // Cut short, it vouches for no silent repository, yet `vim/vim` stays resolved.
                if (search.involvement === "reviewing") {
                  return Effect.succeed({ items: [asked], truncated: true });
                }
                return Effect.succeed({ items: [searched("acme/web")], truncated: true });
              },
            }),
          ),
          Effect.map((provider) => provider.listChangeRequestsAcross!),
        );
        const inbox = {
          ...across,
          repositories: ["acme/web", "neovim/neovim", "vim/vim", "acme/docs"],
          involvedWhereReadOnly: true,
          limit: 10,
        };

        const page = yield* read(inbox);

        expect(
          Object.fromEntries(searches.map((search) => [search.involvement, search.repositories])),
        ).toEqual({
          all: ["acme/web", "acme/docs"],
          involved: ["neovim/neovim", "vim/vim"],
          reviewing: ["neovim/neovim", "vim/vim"],
        });
        // Once, and nothing older than where the latest cut-short search stopped.
        expect(page.items.map((item) => [item.repository, item.number])).toEqual([
          ["neovim/neovim", 1],
        ]);
        expect(page.items[0]!.reviewRequestLogins).toEqual(["viewer"]);
        expect(page.truncated).toBe(true);
        expect(page.unresolved).toEqual(["acme/docs"]);

        yield* read(inbox);
        expect(permissionReads).toEqual([...inbox.repositories, "acme/docs"]);
      }),
  );
});
