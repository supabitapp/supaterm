import {
  EnvironmentId,
  type IssueListEntry,
  type IssueTrackerKind,
  ProjectId,
} from "@supaterm/contracts";
import { describe, expect, it } from "vite-plus/test";

import { issueProjectKeys } from "../issue/issuesSearch.logic";
import { mergeHomeIssues } from "./homeIssues.logic";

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
  it("lists an issue two environments read once, newest first, up to the limit", () => {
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
      ["3", LAPTOP],
      ["7", LAPTOP],
    ]);
  });
});
