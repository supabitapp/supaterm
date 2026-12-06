import { ProjectId, type ThreadPullRequestLink } from "@supaterm/contracts";
import { describe, expect, it } from "vite-plus/test";

import { resolveThreadPrSource } from "./thread-pr-presentation";

function linkedPr(
  number: number,
  overrides: Partial<ThreadPullRequestLink> = {},
): ThreadPullRequestLink {
  return {
    host: "github.com",
    repository: "supabitapp/supacode-next",
    number,
    url: `https://github.com/supabitapp/supacode-next/pull/${number}`,
    source: "manual",
    linkedAt: "2026-09-08T00:00:00.000Z",
    stack: null,
    snapshot: {
      state: "open",
      title: `Change ${number}`,
      headBranch: `change-${number}`,
      baseBranch: "main",
      isDraft: false,
      updatedAt: null,
      syncedAt: "2026-09-08T00:00:00.000Z",
    },
    ...overrides,
  };
}

describe("resolveThreadPrSource compatibility", () => {
  const branchRef = {
    projectId: ProjectId.make("project"),
    repository: "example/repo",
    number: 2,
    url: "https://github.com/example/repo/pull/2",
  };

  it("uses persisted snapshots without polling", () => {
    expect(
      resolveThreadPrSource({ pullRequests: [linkedPr(3)], branchPullRequest: branchRef }),
    ).toMatchObject({ linkedPresentation: { number: 3 }, pullRequestRef: null });
  });

  it("uses the branch reference when no linked pull requests remain", () => {
    expect(resolveThreadPrSource({ pullRequests: [], branchPullRequest: branchRef })).toEqual({
      linkedPresentation: null,
      pullRequestRef: branchRef,
    });
    expect(resolveThreadPrSource({ pullRequests: [], branchPullRequest: null })).toEqual({
      linkedPresentation: null,
      pullRequestRef: null,
    });
  });
});
