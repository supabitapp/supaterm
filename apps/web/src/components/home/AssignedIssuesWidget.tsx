import { issueTrackerDetailText } from "@supaterm/client-runtime/state/issue-trackers";
import type { IssueListInput } from "@supaterm/contracts";
import { Link } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useLiveRefresh } from "../../hooks/useLiveRefresh";
import { useProjects } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { useIssueList } from "../../state/issues";
import { readIssueListPreferences } from "../issue/issueListPreferences";
import { IssueStateGlyph } from "../issue/issuePresentation";
import {
  issueListTargets,
  issueProjectKeys,
  withoutHiddenIssueProjects,
} from "../issue/issuesSearch.logic";
import { homeIssueKey, mergeHomeIssues } from "./homeIssues.logic";
import {
  HOME_WIDGET_ROW_CLASS,
  HOME_WIDGET_ROW_DETAIL_CLASS,
  HomeWidgetEmpty,
  HomeWidgetList,
} from "./HomeWidgetCard";

const MAX_ROWS = 30;

const ASSIGNED_OPEN: IssueListInput = { state: "open", involvement: "assigned", limit: MAX_ROWS };

export function AssignedIssuesWidget() {
  const gt = useGT();
  const m = useMessages();
  const { environments } = useEnvironments();
  const projects = useProjects();
  // Projects hidden on the Issues page stay hidden here.
  const [preferences] = useState(readIssueListPreferences);
  const hiddenProjects = issueProjectKeys(preferences.hideProjects);
  // Only connected environments: one that is away cannot answer, and waiting on it would hold
  // back the refresh of the others.
  const readable = environments.flatMap((environment) =>
    environment.connection.phase === "connected" &&
    environment.serverConfig?.environment.capabilities.issues === true
      ? [environment.environmentId]
      : [],
  );
  const targets = issueListTargets(
    readable,
    projects.filter((project) => readable.includes(project.environmentId)),
    preferences.hideProjects,
    ASSIGNED_OPEN,
  );
  const list = useIssueList(targets);
  // Refreshing a list still loading would cancel it and start over.
  useLiveRefresh(
    () => {
      if (list.isPending) return false;
      list.reload();
    },
    { key: `home-assigned-issues:${JSON.stringify(targets)}` },
  );

  if (readable.length === 0) {
    return (
      <HomeWidgetEmpty
        title={gt`Issues are not available`}
        hint={gt`No connected environment can read an issue tracker.`}
      />
    );
  }
  const issues = mergeHomeIssues(list.answers, hiddenProjects, MAX_ROWS);
  const failure =
    list.error ??
    list.answers.flatMap(([environmentId, answer]) =>
      withoutHiddenIssueProjects(answer.errors, environmentId, hiddenProjects),
    )[0]?.message ??
    null;
  if (issues.length === 0) {
    if (list.answers.length === 0 && list.isPending) {
      return <HomeWidgetEmpty title={gt`Loading…`} />;
    }
    if (failure !== null) {
      return <HomeWidgetEmpty title={gt`Issues could not be read`} hint={failure} />;
    }
    const unconfigured = list.answers
      .flatMap(([, answer]) => answer.trackers)
      .find((tracker) => !tracker.configured);
    return unconfigured ? (
      <HomeWidgetEmpty
        title={gt`Issue tracker not connected`}
        hint={unconfigured.detail ? issueTrackerDetailText(unconfigured.detail, m) : undefined}
      />
    ) : (
      <HomeWidgetEmpty
        title={gt`No issues assigned to you`}
        hint={gt`Open issues assigned to you show here.`}
      />
    );
  }
  return (
    <HomeWidgetList
      count={issues.length}
      notice={failure === null ? undefined : gt`Some issues could not be read.`}
    >
      {issues.map((issue) => (
        <li key={homeIssueKey(issue)}>
          <Link
            to="/issues"
            search={{
              ...preferences,
              selectedEnvironmentId: issue.environmentId,
              selectedProjectId: issue.projectId,
              selectedHost: issue.host,
              tracker: issue.tracker,
              scope: issue.scope,
              key: issue.key,
            }}
            className={HOME_WIDGET_ROW_CLASS}
          >
            <IssueStateGlyph state={issue.state} className="size-3.5" />
            <span dir="auto" className="min-w-0 flex-1 truncate">
              {issue.title}
            </span>
            <span dir="auto" className={HOME_WIDGET_ROW_DETAIL_CLASS}>
              {issue.projectTitle}
            </span>
            <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
              {issue.displayKey}
            </span>
          </Link>
        </li>
      ))}
    </HomeWidgetList>
  );
}
