import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, ProjectId } from "@supaterm/contracts";

import {
  issueListTargets,
  issueProjectKeys,
  withoutHiddenIssueProjects,
} from "./issuesSearch.logic";

describe("issueListTargets", () => {
  it("leaves hidden projects out and skips an environment with every project hidden", () => {
    const laptop = EnvironmentId.make("laptop");
    const vps = EnvironmentId.make("vps");
    const projects = [
      { environmentId: laptop, id: ProjectId.make("web") },
      { environmentId: laptop, id: ProjectId.make("api") },
      { environmentId: vps, id: ProjectId.make("docs") },
    ];
    const input = { state: "open" } as const;
    const hidden = [
      [laptop, ProjectId.make("api")],
      [laptop, ProjectId.make("removed")],
      [vps, ProjectId.make("docs")],
    ] as const;
    expect(issueListTargets([laptop, vps], projects, hidden, input)).toEqual([
      { environmentId: laptop, input: { state: "open", excludeProjectIds: ["api"] } },
    ]);
    // Before the project list loads, the saved choice still leaves its projects out.
    expect(issueListTargets([laptop, vps], [], hidden, input)).toEqual([
      { environmentId: laptop, input: { state: "open", excludeProjectIds: ["api", "removed"] } },
      { environmentId: vps, input: { state: "open", excludeProjectIds: ["docs"] } },
    ]);
    expect(issueListTargets([laptop, vps], projects, undefined, input)).toEqual([
      { environmentId: laptop, input },
      { environmentId: vps, input },
    ]);
  });
});

describe("withoutHiddenIssueProjects", () => {
  it("drops the rows an older server still returns for a hidden project", () => {
    const laptop = EnvironmentId.make("laptop");
    const hidden = issueProjectKeys([[laptop, ProjectId.make("api")]]);
    const rows = [{ projectId: ProjectId.make("api") }, { projectId: ProjectId.make("web") }];
    expect(withoutHiddenIssueProjects(rows, laptop, hidden)).toEqual([{ projectId: "web" }]);
    expect(withoutHiddenIssueProjects(rows, EnvironmentId.make("vps"), hidden)).toEqual(rows);
  });
});
