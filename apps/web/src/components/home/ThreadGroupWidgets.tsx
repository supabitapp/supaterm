import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/models";
import { resolveThreadActivityTimestamp } from "@supaterm/client-runtime/state/thread-sort";
import { Link } from "@tanstack/react-router";
import { msg, useMessages } from "gt-react";

import { useProjects } from "../../state/entities";
import { buildThreadRouteParams } from "../../threadRoutes";
import { SidebarRelativeTime } from "../sidebar/SidebarThreadRow";
import { resolveThreadStatusPill } from "../Sidebar.logic";
import { ThreadStatusLabel } from "../ThreadStatusIndicators";
import { HomePullRequestRowContent } from "./HomePullRequestRow";
import { useHomeThreadGroups } from "./HomeThreadGroups";
import {
  HOME_WIDGET_ROW_CLASS,
  HOME_WIDGET_ROW_DETAIL_CLASS,
  HomeWidgetEmpty,
  HomeWidgetList,
} from "./HomeWidgetCard";
import type { HomePullRequest } from "./homeThreads.logic";

// A widget is a glance, so a long list stops here; the sidebar holds the rest.
const MAX_ROWS = 30;

const THREAD_GROUP_EMPTY = {
  needsYou: {
    title: msg("Nothing needs you"),
    hint: msg("A thread that asks for an approval or an answer shows here."),
  },
  working: {
    title: msg("No agents at work"),
    hint: msg("Threads show here while their agent runs."),
  },
  finished: {
    title: msg("Nothing finished yet"),
    hint: msg("Threads show here when their latest run ends, until you mark them Done."),
  },
} as const;

function threadRouteParams(thread: EnvironmentThreadShell) {
  return buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id));
}

function ThreadRow({
  thread,
  projectTitle,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly projectTitle: string | null;
}) {
  const status = resolveThreadStatusPill({
    thread: { ...thread, lastVisitedAt: thread.lastVisitedAt ?? undefined },
  });
  return (
    <li>
      <Link
        to="/$environmentId/$threadId"
        params={threadRouteParams(thread)}
        className={HOME_WIDGET_ROW_CLASS}
      >
        <span className="flex size-3.5 shrink-0 items-center justify-center">
          {status ? <ThreadStatusLabel status={status} compact /> : null}
        </span>
        <span dir="auto" className="min-w-0 flex-1 truncate">
          {thread.title}
        </span>
        {projectTitle ? (
          <span dir="auto" className={HOME_WIDGET_ROW_DETAIL_CLASS}>
            {projectTitle}
          </span>
        ) : null}
        <SidebarRelativeTime timestamp={resolveThreadActivityTimestamp(thread)} />
      </Link>
    </li>
  );
}

export function ThreadGroupWidget({ group }: { readonly group: keyof typeof THREAD_GROUP_EMPTY }) {
  const m = useMessages();
  const threads = useHomeThreadGroups()[group];
  const projectTitles = new Map(
    useProjects().map(
      (project) => [`${project.environmentId}:${project.id}`, project.title] as const,
    ),
  );
  if (threads.length === 0) {
    const empty = THREAD_GROUP_EMPTY[group];
    return <HomeWidgetEmpty title={m(empty.title)} hint={m(empty.hint)} />;
  }
  return (
    <HomeWidgetList count={threads.length} tone={group === "needsYou" ? "attention" : "default"}>
      {threads.slice(0, MAX_ROWS).map((thread) => (
        <ThreadRow
          key={`${thread.environmentId}:${thread.id}`}
          thread={thread}
          projectTitle={projectTitles.get(`${thread.environmentId}:${thread.projectId}`) ?? null}
        />
      ))}
    </HomeWidgetList>
  );
}

function PullRequestRow({ pullRequest }: { readonly pullRequest: HomePullRequest }) {
  const { link, thread } = pullRequest;
  return (
    <li>
      <Link
        to="/$environmentId/$threadId"
        params={threadRouteParams(thread)}
        className={HOME_WIDGET_ROW_CLASS}
      >
        <HomePullRequestRowContent
          state={link.snapshot.state}
          isDraft={link.snapshot.isDraft}
          title={link.snapshot.title}
          number={link.number}
          checksState={link.snapshot.checksState}
        />
      </Link>
    </li>
  );
}

export function ThreadPullRequestsWidget() {
  const m = useMessages();
  const { pullRequests } = useHomeThreadGroups();
  if (pullRequests.length === 0) {
    return (
      <HomeWidgetEmpty
        title={m(msg("No open pull requests"))}
        hint={m(msg("Pull requests your threads open or link show here with their checks."))}
      />
    );
  }
  return (
    <HomeWidgetList count={pullRequests.length}>
      {pullRequests.slice(0, MAX_ROWS).map((pullRequest) => (
        <PullRequestRow key={pullRequest.key} pullRequest={pullRequest} />
      ))}
    </HomeWidgetList>
  );
}
