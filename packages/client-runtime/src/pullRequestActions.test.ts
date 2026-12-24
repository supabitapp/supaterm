import type { PullRequestListedAction } from "@supaterm/contracts/pullRequest";
import { describe, expect, it } from "vite-plus/test";

import {
  canPerformPullRequestAction,
  type PullRequestActionSubject,
} from "./pullRequestActions.ts";

const ACTIONS: ReadonlyArray<PullRequestListedAction> = [
  "merge",
  "ready",
  "draft",
  "close",
  "update-branch",
  "enable-auto-merge",
];

function subject(overrides: Partial<PullRequestActionSubject> = {}): PullRequestActionSubject {
  return {
    state: "open",
    isDraft: false,
    mergeability: "mergeable",
    autoMergeEnabled: false,
    baseComparison: "behind",
    capabilities: { actions: ACTIONS, mergeMethods: ["squash"], updateMethods: ["merge"] },
    viewerPermissions: { actions: ACTIONS, updateMethods: ["merge"] },
    mergeCapabilities: { merge: false, squash: true, rebase: false },
    ...overrides,
  };
}

describe("canPerformPullRequestAction", () => {
  it("needs host support, viewer permission, and a state the action applies to", () => {
    expect(canPerformPullRequestAction(subject(), "merge")).toBe(true);
    expect(
      canPerformPullRequestAction(
        subject({ viewerPermissions: { actions: [], updateMethods: [] } }),
        "merge",
      ),
    ).toBe(false);
    expect(canPerformPullRequestAction(subject(), "ready")).toBe(false);
    expect(canPerformPullRequestAction(subject({ isDraft: true }), "merge")).toBe(false);
    expect(canPerformPullRequestAction(subject({ state: "merged" }), "close")).toBe(false);

    const conflicting = subject({ mergeability: "conflicting" });
    expect(canPerformPullRequestAction(conflicting, "merge")).toBe(false);
    expect(canPerformPullRequestAction(conflicting, "enable-auto-merge")).toBe(false);
    expect(canPerformPullRequestAction(conflicting, "update-branch")).toBe(false);
    expect(canPerformPullRequestAction(subject(), "update-branch")).toBe(true);
    expect(
      canPerformPullRequestAction(subject({ baseComparison: "up-to-date" }), "update-branch"),
    ).toBe(false);
  });

  it("offers Delete branch from its own grant, which the action lists never name", () => {
    const { capabilities, viewerPermissions } = subject();
    const granted = subject({
      state: "merged",
      capabilities: { ...capabilities, deleteBranch: true },
      viewerPermissions: { ...viewerPermissions, deleteBranch: true },
    });
    expect(canPerformPullRequestAction(granted, "delete-branch")).toBe(true);
    expect(canPerformPullRequestAction({ ...granted, state: "open" }, "delete-branch")).toBe(false);
    expect(canPerformPullRequestAction({ ...granted, viewerPermissions }, "delete-branch")).toBe(
      false,
    );
  });
});
