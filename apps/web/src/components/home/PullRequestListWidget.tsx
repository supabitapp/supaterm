import type {
  EnvironmentId,
  PullRequestInvolvement,
  PullRequestListInput,
} from "@supaterm/contracts";
import { Link } from "@tanstack/react-router";
import { msg, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useLiveRefresh } from "../../hooks/useLiveRefresh";
import { useConnectedEnvironmentIds } from "../../state/environments";
import { type EnvironmentQueryTarget, usePullRequestHostList } from "../../state/pullRequests";
import { PULL_REQUEST_LIST_PAGE_SIZE } from "../pullRequest/pullRequestList.logic";
import { readPullRequestListPreferences } from "../pullRequest/pullRequestListPreferences";
import {
  type PullRequestHostRead,
  rememberPullRequestHosts,
} from "../pullRequest/pullRequestProjectAssignment.logic";
import { usePullRequestScope } from "../pullRequest/usePullRequestListView";
import { HomePullRequestRowContent } from "./HomePullRequestRow";
import { HOME_WIDGET_ROW_CLASS, HomeWidgetEmpty, HomeWidgetList } from "./HomeWidgetCard";

const MAX_ROWS = 30;

const EVERY_OPEN = { state: "open", involvement: "all" } as const;
const NO_TARGETS: ReadonlyArray<EnvironmentQueryTarget<PullRequestListInput>> = [];

// Each pull request widget has its own timer and both read every open pull request, so one that
// finds that list this fresh leaves it for the other.
const EVERY_OPEN_FRESH_MS = 4 * 60_000;

const EMPTY = {
  reviewing: {
    title: msg("No review requests"),
    hint: msg("Open pull requests that ask for your review show here."),
  },
  authored: {
    title: msg("No open pull requests"),
    hint: msg("Pull requests you open show here with their checks."),
  },
} as const;

export function PullRequestListWidget({
  involvement,
}: {
  readonly involvement: keyof typeof EMPTY;
}) {
  const gt = useGT();
  const m = useMessages();
  const [preferences] = useState(readPullRequestListPreferences);
  const [hostReads, setHostReads] = useState<ReadonlyMap<EnvironmentId, PullRequestHostRead>>(
    () => new Map(),
  );
  const connected = useConnectedEnvironmentIds();
  const { environmentQueries } = usePullRequestScope(EVERY_OPEN, hostReads);
  // The same questions the Pull requests page asks, so both read one answer. Only connected
  // environments: one that is away cannot answer, and waiting on it would hold back the others.
  const targetsFor = (asked: PullRequestInvolvement) =>
    environmentQueries.flatMap(({ environmentId, projectIds }) =>
      connected.includes(environmentId)
        ? [
            {
              environmentId,
              input: {
                state: "open",
                involvement: asked,
                limit: PULL_REQUEST_LIST_PAGE_SIZE,
                ...(projectIds ? { projectIds } : {}),
              } satisfies PullRequestListInput,
            },
          ]
        : [],
    );
  const everyOpenTargets = targetsFor("all");
  const everyOpen = usePullRequestHostList(everyOpenTargets);
  // Which environment could read a host decides who is asked about a repository two of them have.
  const observedHosts = rememberPullRequestHosts(hostReads, everyOpen.observations);
  if (observedHosts !== hostReads) setHostReads(observedHosts);
  // Every open pull request is read first: a host with none answers this list from that read,
  // where asking it directly would search each repository in turn.
  const anyOpen = everyOpen.data !== null && everyOpen.data.entries.length > 0;
  const list = usePullRequestHostList(anyOpen ? targetsFor(involvement) : NO_TARGETS);
  useLiveRefresh(
    () => {
      // Refreshing a read still in flight would cancel it and start over.
      if (everyOpen.isPending || list.isPending) return false;
      const now = Date.now();
      if (
        everyOpen.observations.length === 0 ||
        everyOpen.observations.some(([, , readAt]) => now - readAt >= EVERY_OPEN_FRESH_MS)
      ) {
        everyOpen.refresh();
      } else {
        everyOpen.retry();
      }
      list.refresh();
    },
    { enabled: everyOpenTargets.length > 0, key: `home-pull-requests:${involvement}` },
  );

  if (everyOpenTargets.length === 0) {
    return (
      <HomeWidgetEmpty
        title={gt`Pull requests are not available`}
        hint={gt`They show once an environment connects.`}
      />
    );
  }
  const pullRequests = list.data?.entries.slice(0, MAX_ROWS) ?? [];
  // A project that could not be read comes back inside an answer, not as a failed read.
  const failure =
    everyOpen.error?.message ??
    list.error?.message ??
    everyOpen.data?.errors[0]?.message ??
    list.data?.errors[0]?.message ??
    null;
  if (pullRequests.length === 0) {
    if (
      (everyOpen.data === null && everyOpen.isPending) ||
      (list.data === null && list.isPending)
    ) {
      return <HomeWidgetEmpty title={gt`Loading…`} />;
    }
    if (failure !== null) {
      return <HomeWidgetEmpty title={gt`Pull requests could not be read`} hint={failure} />;
    }
    return (
      <HomeWidgetEmpty title={m(EMPTY[involvement].title)} hint={m(EMPTY[involvement].hint)} />
    );
  }
  return (
    <HomeWidgetList
      count={pullRequests.length}
      tone={involvement === "reviewing" ? "attention" : "default"}
      notice={failure === null ? undefined : gt`Some pull requests could not be read.`}
    >
      {pullRequests.map((pullRequest) => (
        <li
          key={`${pullRequest.environmentId} ${pullRequest.host} ${pullRequest.repository} ${pullRequest.number}`}
        >
          <Link
            to="/pull-requests"
            search={{
              ...preferences,
              repository: pullRequest.repository,
              number: pullRequest.number,
              selectedHost: pullRequest.host,
              selectedProjectId: pullRequest.projectId,
              selectedEnvironmentId: pullRequest.environmentId,
            }}
            className={HOME_WIDGET_ROW_CLASS}
          >
            <HomePullRequestRowContent
              state={pullRequest.state}
              isDraft={pullRequest.isDraft}
              title={pullRequest.title}
              number={pullRequest.number}
              checksState={pullRequest.checksState}
              detail={pullRequest.repository}
            />
          </Link>
        </li>
      ))}
    </HomeWidgetList>
  );
}
