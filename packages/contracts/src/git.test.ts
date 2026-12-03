import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import {
  GitActionProgressEvent,
  GitCommandError,
  GitPreparePullRequestThreadResult,
  GitRunStackedActionInput,
  refsForTrimmingClients,
  VcsCreateRefInput,
  VcsCreateWorktreeInput,
  VcsListRefsInput,
  VcsListRefsResult,
  VcsPullInput,
  VcsRef,
  VcsStatusInput,
  VcsStatusSubscriptionInput,
  VcsSwitchRefInput,
} from "./git.ts";
import { WorktreeMcpHandoffInput } from "./worktreeMcp.ts";
import { PullRequestDiffFileContentsInput } from "./pullRequest.ts";
import {
  ReviewBranchCommitsInput,
  ReviewDiffFileContentsInput,
  ReviewDiffPreviewInput,
  ReviewDiffPreviewResult,
} from "./review.ts";

const encodeVcsRef = Schema.encodeUnknownSync(VcsRef);
const decodeVcsRef = Schema.decodeUnknownSync(VcsRef);
const encodeCreateWorktreeInput = Schema.encodeUnknownSync(VcsCreateWorktreeInput);
const decodeCreateWorktreeInput = Schema.decodeUnknownSync(VcsCreateWorktreeInput);
const decodeWorktreeHandoffInput = Schema.decodeUnknownSync(WorktreeMcpHandoffInput);
const decodeGitCommandError = Schema.decodeUnknownSync(Schema.toCodecJson(GitCommandError));
const decodePreparePullRequestThreadResult = Schema.decodeUnknownSync(
  GitPreparePullRequestThreadResult,
);
const decodeRunStackedActionInput = Schema.decodeUnknownSync(GitRunStackedActionInput);
const encodeRunStackedActionInput = Schema.encodeUnknownSync(GitRunStackedActionInput);
const decodeReviewDiffFileContentsInput = Schema.decodeUnknownSync(ReviewDiffFileContentsInput);
const encodeReviewDiffFileContentsInput = Schema.encodeUnknownSync(ReviewDiffFileContentsInput);
const decodePullRequestDiffFileContentsInput = Schema.decodeUnknownSync(
  PullRequestDiffFileContentsInput,
);
const encodePullRequestDiffFileContentsInput = Schema.encodeUnknownSync(
  PullRequestDiffFileContentsInput,
);

// The ref list as clients from before GitRefName decode it.
const decodeTrimmingClientRefs = Schema.decodeUnknownResult(
  Schema.toCodecJson(
    Schema.Struct({
      ...VcsListRefsResult.fields,
      refs: Schema.Array(Schema.Struct({ ...VcsRef.fields, name: TrimmedNonEmptyString })),
    }),
  ),
);
const encodeRefList = Schema.encodeSync(Schema.toCodecJson(VcsListRefsResult));

describe("GitCommandError", () => {
  it("decodes an unknown failure reason as absent", () => {
    const error = decodeGitCommandError({
      _tag: "GitCommandError",
      operation: "GitVcsDriver.createWorktree",
      command: "git",
      cwd: "/repo",
      detail: "git worktree add failed",
      reason: "added_by_a_newer_server",
    });

    expect(error.reason).toBeUndefined();
    expect(error.message).toBe(
      "Git command failed in GitVcsDriver.createWorktree (/repo): git worktree add failed",
    );
  });
});

describe("GitPreparePullRequestThreadResult", () => {
  it("defaults legacy responses to the pull request head", () => {
    const parsed = decodePreparePullRequestThreadResult({
      pullRequest: {
        number: 42,
        title: "PR threads",
        url: "https://github.com/supabitapp/supaterm/pull/42",
        baseBranch: "main",
        headBranch: "feature/pr-threads",
        state: "open",
      },
      branch: "feature/pr-threads",
      worktreePath: "/tmp/pr-threads",
    });

    expect(parsed.isOnPullRequestHead).toBe(true);
  });
});

describe("Git file paths", () => {
  it.each([
    {
      operation: "commit",
      decode: decodeRunStackedActionInput,
      encode: encodeRunStackedActionInput,
      input: {
        actionId: "action-1",
        cwd: "/repo",
        action: "commit",
        filePaths: [" leading.txt", "trailing.txt "],
      },
    },
    {
      operation: "local diff expansion",
      decode: decodeReviewDiffFileContentsInput,
      encode: encodeReviewDiffFileContentsInput,
      input: {
        cwd: "/repo",
        sourceKind: "working-tree",
        changeType: "rename-changed",
        baseRef: "HEAD",
        headRef: null,
        oldPath: " leading.txt",
        newPath: "trailing.txt ",
      },
    },
    {
      operation: "pull request diff expansion",
      decode: decodePullRequestDiffFileContentsInput,
      encode: encodePullRequestDiffFileContentsInput,
      input: {
        projectId: "project-1",
        repository: "owner/repo",
        number: 1,
        changeType: "rename-changed",
        oldPath: " leading.txt",
        newPath: "trailing.txt ",
      },
    },
  ])("preserves leading and trailing whitespace for $operation", ({ decode, encode, input }) => {
    expect(decode(input)).toEqual(input);
    expect(encode(input)).toEqual(input);
  });
});

describe("Git ref names", () => {
  it.each(["origin/release/v2\u3000", "\u00a0release", "\u3000"])(
    "keeps Unicode whitespace at the edges of %j across the wire",
    (name) => {
      const ref = { name, upstreamRef: `refs/remotes/${name}`, current: false, isDefault: false };
      const wireRef = encodeVcsRef({ ...ref, worktreePath: null });
      expect(decodeVcsRef(wireRef)).toMatchObject(ref);

      const input = { cwd: "/repo", refName: name, newRefName: name, baseRefName: name };
      const wireInput = encodeCreateWorktreeInput({ ...input, path: null });
      expect(decodeCreateWorktreeInput(wireInput)).toMatchObject(input);

      const handoff = { branch: name, baseRef: name, startFromOrigin: true };
      expect(decodeWorktreeHandoffInput(handoff)).toEqual(handoff);
    },
  );

  it("lists to a client that trims names only the refs it can name exactly", () => {
    const ref = (name: string) => ({ name, current: false, isDefault: false, worktreePath: null });
    const result: VcsListRefsResult = {
      refs: [ref("topic"), ref("topic\u00a0"), ref("\u00a0"), ref("origin/topic")],
      isRepo: true,
      hasPrimaryRemote: false,
      nextCursor: null,
      totalCount: 4,
    };
    const read = (value: VcsListRefsResult) => decodeTrimmingClientRefs(encodeRefList(value));

    expect(read(result)._tag).toBe("Failure");
    const shaped = read(refsForTrimmingClients(result));
    expect(shaped._tag === "Success" && shaped.success.refs.map((entry) => entry.name)).toEqual([
      "topic",
      "origin/topic",
    ]);
    const plain = { ...result, refs: [ref("topic"), ref("origin/topic")] };
    expect(refsForTrimmingClients(plain)).toBe(plain);
  });

  it("still trims ASCII whitespace and rejects a blank name", () => {
    expect(
      decodeCreateWorktreeInput({ cwd: "/repo", refName: " \tmain\n", path: null }).refName,
    ).toBe("main");
    expect(() => decodeCreateWorktreeInput({ cwd: "/repo", refName: " \t", path: null })).toThrow();
  });
});

describe("Review repository paths", () => {
  const literalCwd = "/workspace/repo ";
  const cwdSchemas: ReadonlyArray<{
    readonly schema: Schema.Top;
    readonly payload: (cwd: string) => Record<string, unknown>;
  }> = [
    { schema: ReviewDiffPreviewInput, payload: (cwd) => ({ cwd, sourceKind: "working-tree" }) },
    { schema: ReviewBranchCommitsInput, payload: (cwd) => ({ cwd }) },
    {
      schema: ReviewDiffFileContentsInput,
      payload: (cwd) => ({
        cwd,
        sourceKind: "working-tree",
        changeType: "change",
        baseRef: "HEAD",
        headRef: null,
        oldPath: "file.txt",
        newPath: "file.txt",
      }),
    },
    {
      schema: Schema.toCodecJson(ReviewDiffPreviewResult),
      payload: (cwd) => ({ cwd, generatedAt: "2026-12-02T00:00:00.000Z", sources: [] }),
    },
    { schema: VcsStatusInput, payload: (cwd) => ({ cwd }) },
    { schema: VcsStatusSubscriptionInput, payload: (cwd) => ({ cwd, includeRemote: false }) },
    { schema: VcsListRefsInput, payload: (cwd) => ({ cwd, refKind: "local" }) },
    { schema: VcsPullInput, payload: (cwd) => ({ cwd }) },
    {
      schema: GitRunStackedActionInput,
      payload: (cwd) => ({ actionId: "action-1", cwd, action: "commit" }),
    },
    { schema: VcsCreateRefInput, payload: (cwd) => ({ cwd, refName: "feature/test" }) },
    { schema: VcsSwitchRefInput, payload: (cwd) => ({ cwd, refName: "main" }) },
    {
      schema: GitActionProgressEvent,
      payload: (cwd) => ({
        actionId: "action-1",
        cwd,
        action: "commit",
        kind: "action_started",
        phases: ["commit"],
      }),
    },
  ];

  it("preserves trailing spaces in review and paired VCS read/write cwd schemas", () => {
    for (const { schema, payload } of cwdSchemas) {
      const wire = payload(literalCwd);
      const codec = schema as Schema.Codec<unknown, unknown>;
      const decoded = Schema.decodeSync(codec)(wire);
      expect((decoded as { readonly cwd: string }).cwd).toBe(literalCwd);
      expect(Schema.encodeSync(codec)(decoded)).toEqual(wire);
    }
  });

  it("still rejects blank cwd values", () => {
    for (const { schema, payload } of cwdSchemas) {
      expect(() =>
        Schema.decodeSync(schema as Schema.Codec<unknown, unknown>)(payload("   ")),
      ).toThrow();
    }
  });
});
