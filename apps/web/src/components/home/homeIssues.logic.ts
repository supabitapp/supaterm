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
 * issue two environments both read shows once, from whichever read it last changed.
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
      const held = issues.get(key);
      if (held === undefined || entry.updatedAt > held.updatedAt) {
        issues.set(key, { ...entry, environmentId });
      }
    }
  }
  return [...issues.values()]
    .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, limit);
}

/** The tracker to blame for an empty list: one that is not set up, and only when none is. */
export function disconnectedIssueTracker(
  answers: ReadonlyArray<readonly [EnvironmentId, Pick<IssueListResult, "trackers">]>,
) {
  const trackers = answers.flatMap(([, answer]) => answer.trackers);
  return trackers.some((tracker) => tracker.configured) ? undefined : trackers[0];
}
