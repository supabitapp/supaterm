import { useAtomValue } from "@effect/atom-react";
import { isEnvironmentConnected } from "@supaterm/client-runtime/connection";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import type { HomeWidgetId } from "@supaterm/client-runtime/home-layout";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/models";
import { resolveThreadActivityTimestamp } from "@supaterm/client-runtime/state/thread-sort";
import { Link } from "@tanstack/react-router";
import { useMessages } from "gt-react";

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
import type { HomePullRequest } from "./homeThreads.logic";
import { HOME_WIDGET_VIEWS } from "./homeWidgetViews";

// A widget is a glance, so a long list stops here; the sidebar holds the rest.
const MAX_ROWS = 30;

const ROW_CLASS =
  "flex h-8 min-w-0 items-center gap-2 rounded-md px-2 text-sm outline-none hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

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
      <Link to="/$environmentId/$threadId" params={threadRouteParams(thread)} className={ROW_CLASS}>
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

function ThreadRows({ threads }: { readonly threads: ReadonlyArray<EnvironmentThreadShell> }) {
  const projectTitles = new Map(
    useProjects().map(
      (project) => [`${project.environmentId}:${project.id}`, project.title] as const,
    ),
  );
  return (
    <ul className="flex flex-col">
      {threads.slice(0, MAX_ROWS).map((thread) => (
        <ThreadRow
          key={`${thread.environmentId}:${thread.id}`}
          thread={thread}
          projectTitle={projectTitles.get(`${thread.environmentId}:${thread.projectId}`) ?? null}
        />
      ))}
    </ul>
  );
}

function PullRequestRow({ pullRequest }: { readonly pullRequest: HomePullRequest }) {
  const m = useMessages();
  const { link, thread } = pullRequest;
  const checks = link.snapshot.checksState
    ? pullRequestChecksStatePresentation(link.snapshot.checksState, m)
    : null;
  return (
    <li>
      <Link to="/$environmentId/$threadId" params={threadRouteParams(thread)} className={ROW_CLASS}>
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

export function HomeWidgetBody({ id }: { readonly id: HomeWidgetId }) {
  const m = useMessages();
  const groups = useHomeThreadGroups();
  if (groups[id].length === 0) {
    const { emptyTitle, emptyHint } = HOME_WIDGET_VIEWS[id];
    return (
      <div className="flex h-full flex-col items-center justify-center gap-0.5 px-4 pb-2 text-center">
        <p className="text-sm font-medium">{m(emptyTitle)}</p>
        <p className="text-xs text-balance text-muted-foreground">{m(emptyHint)}</p>
      </div>
    );
  }
  if (id !== "pullRequests") return <ThreadRows threads={groups[id]} />;
  return (
    <ul className="flex flex-col">
      {groups.pullRequests.slice(0, MAX_ROWS).map((pullRequest) => (
        <PullRequestRow key={pullRequest.key} pullRequest={pullRequest} />
      ))}
    </ul>
  );
}
