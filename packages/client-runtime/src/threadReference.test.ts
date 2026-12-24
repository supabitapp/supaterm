import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ThreadPullRequestLink } from "@supaterm/contracts/threadPullRequest";
import {
  decodeComposerContextFragment,
  encodeComposerContextFragment,
} from "@supaterm/shared/composerContextClipboard";
import { collectComposerContextReferences } from "@supaterm/shared/composerContextReferences";
import { describe, expect, it } from "vite-plus/test";

import { resolveThreadReferenceCopyTarget } from "./threadReference.ts";

const thread = {
  threadRef: { environmentId: EnvironmentId.make("env-1"), threadId: ThreadId.make("thread-1") },
  title: "Fix the login flow",
};

const crossRepositoryPullRequest: ThreadPullRequestLink = {
  host: "github.com",
  repository: "other/repo",
  number: 42,
  url: "https://github.com/other/repo/pull/42",
  source: "manual",
  linkedAt: "2026-01-01T00:00:00.000Z",
  snapshot: null,
  stack: null,
};

describe("resolveThreadReferenceCopyTarget", () => {
  it("prefers the open panel pull request over the thread pull request", () => {
    expect(
      resolveThreadReferenceCopyTarget({
        ...thread,
        openPanelPullRequestUrl: "https://github.com/supaterm/pr/14",
        pullRequests: [crossRepositoryPullRequest],
        linkedPullRequestUrl: "https://github.com/supaterm/pr/12",
      }),
    ).toMatchObject({
      kind: "pull-request",
      value: "https://github.com/supaterm/pr/14",
      successTitle: "PR link copied",
    });
  });

  it("copies a thread chip that pastes back as the same thread on its machine", () => {
    const target = resolveThreadReferenceCopyTarget({ ...thread, linkedPullRequestUrl: null });

    expect(target).toMatchObject({
      kind: "thread",
      description: "Fix the login flow",
      successTitle: "Thread copied",
    });
    const pasted = decodeComposerContextFragment(encodeComposerContextFragment(target!.fragment!));
    expect(pasted).toEqual({
      version: 1,
      source: { environmentId: "env-1" },
      records: [
        expect.objectContaining({
          kind: "thread",
          environmentId: "env-1",
          threadId: "thread-1",
          title: "Fix the login flow",
        }),
      ],
    });
    // A paste keeps only the records its plain text references.
    expect(collectComposerContextReferences(target!.value)).toEqual([
      expect.objectContaining({
        kind: "thread",
        contextId: pasted!.records[0]!.contextId,
        label: "Fix the login flow",
      }),
    ]);
  });
});
