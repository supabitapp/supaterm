import { PullRequestListedAction } from "@supaterm/contracts/pullRequest";
import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";
import { describe, expect, it } from "vite-plus/test";
import type { PullRequestActionSubject } from "@supaterm/client-runtime/pull-request-actions";
import { mergeUnavailableReason, resolveMergeMethod } from "./pullRequestActions";

const LISTED_ACTIONS = PullRequestListedAction.literals;
const GITHUB = sourceControlClients.get("github").changeRequest;

type Detail = PullRequestActionSubject;

function detail(overrides: Partial<Detail> = {}): Detail {
  return {
    state: "open",
    isDraft: false,
    mergeability: "mergeable",
    autoMergeEnabled: false,
    capabilities: {
      actions: LISTED_ACTIONS,
      mergeMethods: ["merge", "squash", "rebase"],
      updateMethods: ["merge", "rebase"],
    },
    viewerPermissions: { actions: LISTED_ACTIONS, updateMethods: ["merge"] },
    mergeCapabilities: { merge: true, squash: true, rebase: false },
    ...overrides,
  };
}

describe("mobile pull request actions", () => {
  it("explains a read-only connection", () => {
    expect(mergeUnavailableReason(detail(), false, GITHUB)).toContain("read-only");
  });

  it("picks the chosen, project default, then last used merge method the repository allows", () => {
    const pr = detail();
    expect(resolveMergeMethod(pr, null, "merge", "squash")).toBe("merge");
    expect(resolveMergeMethod(pr, "squash", "merge", "merge")).toBe("squash");
    expect(resolveMergeMethod(pr, null, "rebase", "merge")).toBe("merge");
    expect(resolveMergeMethod(pr, null, null, undefined)).toBe("squash");
    expect(
      resolveMergeMethod(
        detail({ mergeCapabilities: { merge: true, squash: false, rebase: false } }),
        null,
        null,
        "rebase",
      ),
    ).toBe("merge");
  });
});
