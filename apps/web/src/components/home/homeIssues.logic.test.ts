import {
  EnvironmentId,
  type IssueListEntry,
  type IssueTrackerKind,
  ProjectId,
} from "@supaterm/contracts";
import { describe, expect, it } from "vite-plus/test";

import { issueProjectKeys } from "../issue/issuesSearch.logic";
import { disconnectedIssueTracker, mergeHomeIssues } from "./homeIssues.logic";

const LAPTOP = EnvironmentId.make("laptop");
const SERVER = EnvironmentId.make("server");
const APP = ProjectId.make("app");
const DOCS = ProjectId.make("docs");

function issue(key: string, updatedAt: string, overrides: Partial<IssueListEntry> = {}) {
  return {
    tracker: "github" as IssueTrackerKind,
    host: "github.com",
    scope: "acme/app",
    key,
    displayKey: `#${key}`,
    title: `Issue ${key}`,
    url: `https://github.com/acme/app/issues/${key}`,
    author: null,
    state: { category: "open", name: "open" },
    createdAt: updatedAt,
    updatedAt,
    closedAt: null,
    assignees: [],
    labels: [],
    commentCount: 0,
    projectId: APP,
    projectTitle: "app",
    ...overrides,
  } satisfies IssueListEntry;
}

describe("mergeHomeIssues", () => {
  it("lists an issue two environments read once, from its newest copy, newest first, up to the limit", () => {
    const merged = mergeHomeIssues(
      [
        [
          LAPTOP,
          {
            entries: [
              issue("7", "2026-12-01T00:00:00.000Z"),
              issue("3", "2026-12-04T00:00:00.000Z"),
              issue("8", "2026-12-06T00:00:00.000Z", { projectId: DOCS }),
            ],
          },
        ],
        [
          SERVER,
          {
            entries: [
              issue("7", "2026-12-01T00:00:00.000Z", { host: "GitHub.com" }),
              issue("9", "2026-12-05T00:00:00.000Z"),
              issue("3", "2026-12-04T06:00:00.000Z"),
              issue("1", "2026-11-01T00:00:00.000Z"),
            ],
          },
        ],
      ],
      issueProjectKeys([[LAPTOP, DOCS]]),
      3,
    );

    expect(merged.map(({ key, environmentId }) => [key, environmentId])).toEqual([
      ["9", SERVER],
      ["3", SERVER],
      ["7", LAPTOP],
    ]);
  });
});

describe("disconnectedIssueTracker", () => {
  const tracker = (host: string, configured: boolean) => ({
    tracker: "github" as IssueTrackerKind,
    host,
    projectCount: 1,
    capabilities: null,
    configured,
    detail: configured ? null : `${host} is not signed in`,
  });

  it("blames a tracker that is not set up only when none is", () => {
    const off = tracker("git.example.test", false);
    expect(disconnectedIssueTracker([[LAPTOP, { trackers: [off] }]])).toBe(off);
    expect(
      disconnectedIssueTracker([
        [LAPTOP, { trackers: [off] }],
        [SERVER, { trackers: [tracker("github.com", true)] }],
      ]),
    ).toBeUndefined();
    expect(disconnectedIssueTracker([[LAPTOP, { trackers: [] }]])).toBeUndefined();
  });
});
