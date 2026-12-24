import { ProjectId } from "@supaterm/contracts/baseSchemas";
import type { ThreadPullRequestLink } from "@supaterm/contracts/threadPullRequest";
import { describe, expect, it } from "vite-plus/test";
import { savedPullRequestStack, pullRequestStackView } from "./pullRequestStackSnapshot";

const reference = {
  projectId: ProjectId.make("project"),
  host: "github.com",
  repository: "acme/web",
  number: 2,
};
const link: ThreadPullRequestLink = {
  host: "github.com",
  repository: "acme/web",
  number: 2,
  url: "https://github.com/acme/web/pull/2",
  source: "manual",
  linkedAt: "2026-09-09T10:00:00Z",
  snapshot: {
    title: "Top layer",
    headBranch: "top",
    baseBranch: "bottom",
    state: "open",
    isDraft: false,
    updatedAt: null,
    syncedAt: "2026-09-09T10:00:00Z",
  },
  stack: {
    kind: "native",
    id: "stack",
    number: 3,
    url: "https://github.com/acme/web/pull/3",
    base: "main",
    layers: [
      { number: 1, headBranch: "bottom", state: "open" },
      { number: 2, headBranch: "top", state: "open" },
    ],
  },
};

describe("saved stack navigation", () => {
  it("preserves all native layers even when only one has a linked snapshot, without action SHAs", () => {
    const saved = savedPullRequestStack([link], reference);
    expect(saved?.layers).toEqual([
      { number: 1, headBranch: "bottom", state: "open" },
      { number: 2, headBranch: "top", state: "open", title: "Top layer", isDraft: false },
    ]);
    expect(savedPullRequestStack([link], { ...reference, number: 1 })?.number).toBe(3);
  });
  it("prefers refreshed data and honors a successful absence", () => {
    const saved = savedPullRequestStack([link], reference);
    const query = { data: saved, isSuccess: true, isPending: false, error: null };
    expect(pullRequestStackView(query, null)).toEqual({ data: saved, isFresh: true, notice: null });
    expect(pullRequestStackView({ ...query, data: null }, saved)).toEqual({
      data: null,
      isFresh: true,
      notice: null,
    });
    // A shown answer being read again may be one restored from the device, so it cannot clear a merge.
    expect(pullRequestStackView({ ...query, isPending: true }, saved).isFresh).toBe(false);
    expect(pullRequestStackView({ ...query, data: null, isPending: true }, saved)).toMatchObject({
      data: null,
      isFresh: false,
    });
  });
  it("follows a newer sibling's stack when the exact link was saved before a layer was added", () => {
    const olderOneLayer: ThreadPullRequestLink = {
      ...link,
      stack: { ...link.stack!, layers: link.stack!.layers.slice(1) },
    };
    const newerSibling: ThreadPullRequestLink = {
      ...link,
      number: 1,
      snapshot: { ...link.snapshot!, syncedAt: "2026-10-08T12:00:00Z" },
    };
    expect(
      savedPullRequestStack([olderOneLayer, newerSibling], reference)?.layers.map(
        (layer) => layer.number,
      ),
    ).toEqual([1, 2]);
  });
  it("ignores dismissed tombstones so they neither revive a stack nor shadow a live link", () => {
    const dismissedWithStack: ThreadPullRequestLink = {
      ...link,
      source: "stack-dismissed",
    };
    expect(savedPullRequestStack([dismissedWithStack], reference)).toBeNull();
    const newerDismissedWithoutStack: ThreadPullRequestLink = {
      ...link,
      source: "stack-dismissed",
      linkedAt: "2026-10-08T12:00:00Z",
      snapshot: null,
      stack: null,
    };
    expect(savedPullRequestStack([link, newerDismissedWithoutStack], reference)?.number).toBe(3);
  });
});
