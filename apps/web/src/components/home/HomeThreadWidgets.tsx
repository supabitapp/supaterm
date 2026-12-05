import { useAtomValue } from "@effect/atom-react";
import { isEnvironmentConnected } from "@supaterm/client-runtime/connection";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/models";
import { resolveThreadActivityTimestamp } from "@supaterm/client-runtime/state/thread-sort";
import { Link } from "@tanstack/react-router";
import { T, useMessages } from "gt-react";
import type { ReactNode } from "react";

import { cn } from "../../lib/utils";
import { useProjects } from "../../state/entities";
import { environmentPresentations } from "../../state/presentation";
import { buildThreadRouteParams } from "../../threadRoutes";
import { PULL_REQUEST_ROW_NUMBER_CLASS } from "../pullRequest/PullRequestListRow";
import {
  pullRequestChecksStatePresentation,
  PullRequestStateGlyph,
} from "../pullRequest/pullRequestPresentation";
import { SidebarRelativeTime } from "../sidebar/SidebarThreadRow";
import { resolveThreadStatusPill } from "../Sidebar.logic";
import { ThreadStatusLabel } from "../ThreadStatusIndicators";
import { useHomeThreadGroups } from "./HomeThreadGroups";
import {
  HOME_WIDGET_ROW_CLASS,
  HomeWidgetCount,
  HomeWidgetEmpty,
  HomeWidgetList,
} from "./HomeWidgetCard";
import type { HomePullRequest } from "./homeThreads.logic";

// A widget is a glance, so a long list stops here; the sidebar holds the rest.
const MAX_ROWS = 30;

function threadRouteParams(thread: EnvironmentThreadShell) {
  return buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id));
}

function HomeThreadRow({
  thread,
  projectTitle,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly projectTitle: string | null;
}) {
  const environmentConnected = useAtomValue(
    environmentPresentations.presentationAtom(thread.environmentId),
    isEnvironmentConnected,
  );
  const status = resolveThreadStatusPill({
    environmentConnected,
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
          <span
            dir="auto"
            className="hidden max-w-40 shrink truncate text-xs text-muted-foreground @sm/home-widget:inline"
          >
            {projectTitle}
          </span>
        ) : null}
        <SidebarRelativeTime timestamp={resolveThreadActivityTimestamp(thread)} />
      </Link>
    </li>
  );
}

function HomeThreadList({
  threads,
  empty,
}: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly empty: ReactNode;
}) {
  const projects = useProjects();
  if (threads.length === 0) return empty;
  const projectTitles = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project.title] as const),
  );
  return (
    <HomeWidgetList>
      {threads.slice(0, MAX_ROWS).map((thread) => (
        <HomeThreadRow
          key={`${thread.environmentId}:${thread.id}`}
          thread={thread}
          projectTitle={projectTitles.get(`${thread.environmentId}:${thread.projectId}`) ?? null}
        />
      ))}
    </HomeWidgetList>
  );
}

export function NeedsYouWidget() {
  const { needsYou } = useHomeThreadGroups();
  return (
    <HomeThreadList
      threads={needsYou}
      empty={
        <HomeWidgetEmpty
          title={<T>Nothing needs you</T>}
          hint={<T>A thread that asks for an approval or an answer shows here.</T>}
        />
      }
    />
  );
}

export function NeedsYouCount() {
  const { needsYou } = useHomeThreadGroups();
  return <HomeWidgetCount value={needsYou.length} tone="attention" />;
}

export function WorkingWidget() {
  const { working } = useHomeThreadGroups();
  return (
    <HomeThreadList
      threads={working}
      empty={
        <HomeWidgetEmpty
          title={<T>No agents at work</T>}
          hint={<T>Threads show here while their agent runs.</T>}
        />
      }
    />
  );
}

export function WorkingCount() {
  const { working } = useHomeThreadGroups();
  return <HomeWidgetCount value={working.length} />;
}

export function FinishedWidget() {
  const { finished } = useHomeThreadGroups();
  return (
    <HomeThreadList
      threads={finished}
      empty={
        <HomeWidgetEmpty
          title={<T>Nothing finished yet</T>}
          hint={<T>Threads show here when their latest run ends, until you mark them Done.</T>}
        />
      }
    />
  );
}

export function FinishedCount() {
  const { finished } = useHomeThreadGroups();
  return <HomeWidgetCount value={finished.length} />;
}

function HomePullRequestRow({ pullRequest }: { readonly pullRequest: HomePullRequest }) {
  const m = useMessages();
  const { link, thread } = pullRequest;
  const checks = link.snapshot.checksState
    ? pullRequestChecksStatePresentation(link.snapshot.checksState, m)
    : null;
  return (
    <li>
      <Link
        to="/$environmentId/$threadId"
        params={threadRouteParams(thread)}
        className={HOME_WIDGET_ROW_CLASS}
      >
        <PullRequestStateGlyph
          state={link.snapshot.state}
          isDraft={link.snapshot.isDraft}
          className="size-3.5"
        />
        <span dir="auto" className="min-w-0 flex-1 truncate">
          {link.snapshot.title}
        </span>
        {checks ? (
          <checks.Icon
            role="img"
            aria-label={checks.label}
            className={cn("size-3.5 shrink-0", checks.toneClassName)}
          />
        ) : null}
        <span className={PULL_REQUEST_ROW_NUMBER_CLASS}>#{link.number}</span>
      </Link>
    </li>
  );
}

export function PullRequestsWidget() {
  const { pullRequests } = useHomeThreadGroups();
  if (pullRequests.length === 0) {
    return (
      <HomeWidgetEmpty
        title={<T>No open pull requests</T>}
        hint={<T>Pull requests your threads open or link show here with their checks.</T>}
      />
    );
  }
  return (
    <HomeWidgetList>
      {pullRequests.slice(0, MAX_ROWS).map((pullRequest) => (
        <HomePullRequestRow
          key={`${pullRequest.link.host}/${pullRequest.link.repository}#${pullRequest.link.number}`}
          pullRequest={pullRequest}
        />
      ))}
    </HomeWidgetList>
  );
}

export function PullRequestsCount() {
  const { pullRequests } = useHomeThreadGroups();
  return <HomeWidgetCount value={pullRequests.length} />;
}
