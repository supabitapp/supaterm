import type { EnvironmentId, IssueListEntry, IssueListResult } from "@supaterm/contracts";

import { withoutHiddenIssueProjects } from "../issue/issuesSearch.logic";

export interface HomeIssue extends IssueListEntry {
  readonly environmentId: EnvironmentId;
}

export function homeIssueKey(issue: Pick<IssueListEntry, "tracker" | "host" | "scope" | "key">) {
  return `${issue.tracker} ${issue.host.toLowerCase()} ${issue.scope.toLowerCase()} ${issue.key}`;
}

/**
 * Every environment's issues as one list, newest first, without those of hidden projects. An
 * issue two environments both read shows once.
 */
export function mergeHomeIssues(
  answers: ReadonlyArray<readonly [EnvironmentId, Pick<IssueListResult, "entries">]>,
  hiddenProjects: ReadonlySet<string>,
  limit: number,
): ReadonlyArray<HomeIssue> {
  const issues = new Map<string, HomeIssue>();
  for (const [environmentId, { entries }] of answers) {
    for (const entry of withoutHiddenIssueProjects(entries, environmentId, hiddenProjects)) {
      const key = homeIssueKey(entry);
      if (!issues.has(key)) issues.set(key, { ...entry, environmentId });
    }
  }
  return [...issues.values()]
    .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, limit);
}
