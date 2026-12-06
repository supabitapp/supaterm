import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/models";
import { comparePullRequestSummaries } from "@supaterm/client-runtime/state/pull-requests";
import {
  isThreadWorking,
  sortInboxThreadsByReturn,
  sortWorkingThreadsBySend,
} from "@supaterm/client-runtime/state/thread-inbox";
import {
  effectiveSnoozed,
  hasUnseenRunFailure,
} from "@supaterm/client-runtime/state/thread-snooze";
import { threadPullRequestKeyOf } from "@supaterm/client-runtime/thread-pull-requests";
import type { EnvironmentId, ThreadPullRequestLink } from "@supaterm/contracts";
import {
  threadPullRequestUpdatedAtMs,
  visibleThreadPullRequests,
} from "@supaterm/shared/threadPullRequests";

import { ALL_SIDEBAR_SCOPE } from "../../sidebarProjectGrouping";
import { filterSidebarV2VisibleThreads } from "../Sidebar.logic";

type SyncedPullRequestLink = ThreadPullRequestLink & {
  readonly snapshot: NonNullable<ThreadPullRequestLink["snapshot"]>;
};

export interface HomePullRequest {
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  readonly link: SyncedPullRequestLink;
}

/** One list per Home widget, keyed by widget id. */
export interface HomeThreadGroups {
  readonly needsYou: ReadonlyArray<EnvironmentThreadShell>;
  readonly working: ReadonlyArray<EnvironmentThreadShell>;
  readonly finished: ReadonlyArray<EnvironmentThreadShell>;
  readonly pullRequests: ReadonlyArray<HomePullRequest>;
}

// Undated snapshots rank oldest, as they do when links are reconciled with a host answer.
const statusOrder = ({ snapshot }: SyncedPullRequestLink) => ({
  state: snapshot.state,
  updatedAt: snapshot.updatedAt ?? "1970-01-01T00:00:00.000Z",
  observedAt: Date.parse(snapshot.syncedAt),
});

// Threads sync their links separately, so the same pull request can carry an older snapshot on
// one thread. The newest answer wins.
function newestPullRequests(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyMap<string, HomePullRequest> {
  const newest = new Map<string, HomePullRequest>();
  for (const thread of threads) {
    for (const link of visibleThreadPullRequests(thread.pullRequests)) {
      const { snapshot } = link;
      if (snapshot === null) continue;
      const key = threadPullRequestKeyOf(link);
      const incoming = { key, thread, link: { ...link, snapshot } };
      const current = newest.get(key);
      if (
        current === undefined ||
        comparePullRequestSummaries(statusOrder(current.link), statusOrder(incoming.link)) > 0
      ) {
        newest.set(key, incoming);
      }
    }
  }
  return newest;
}

/**
 * Rows come from inbox threads, but whether a pull request is still open is read from every
 * thread that links it: the merge may have been seen on a Done one.
 */
function openPullRequests(
  inbox: ReadonlyArray<EnvironmentThreadShell>,
  known: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<HomePullRequest> {
  const latest = newestPullRequests(known);
  return [...newestPullRequests(inbox).values()]
    .flatMap((row) => {
      const newest = latest.get(row.key) ?? row;
      return newest.link.snapshot.state === "open" ? [{ ...newest, thread: row.thread }] : [];
    })
    .toSorted(
      (left, right) =>
        threadPullRequestUpdatedAtMs(right.link) - threadPullRequestUpdatedAtMs(left.link),
    );
}

// A run that failed before it started has no completion time, so it is dated by its start.
function runEndedAtMs({ latestRun }: EnvironmentThreadShell): number {
  return (
    Date.parse(latestRun?.completedAt ?? latestRun?.startedAt ?? latestRun?.requestedAt ?? "") || 0
  );
}

/**
 * Splits the sidebar's inbox, so a thread shows in one of the three thread groups at most.
 * `isWorking` carries the caller's Working exit grace.
 */
export function groupHomeThreads(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly delegatedUnderParent: ReadonlySet<string>;
  /** Environments the sidebar hides while they are offline. */
  readonly hiddenEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly now: string;
  readonly isWorking?: (thread: EnvironmentThreadShell) => boolean;
}): HomeThreadGroups {
  const isWorking = input.isWorking ?? isThreadWorking;
  const inbox = filterSidebarV2VisibleThreads(
    input.threads,
    ALL_SIDEBAR_SCOPE,
    input.delegatedUnderParent,
  ).filter(
    (thread) =>
      thread.doneOverride !== "done" &&
      !input.hiddenEnvironmentIds.has(thread.environmentId) &&
      !effectiveSnoozed(thread, { now: input.now }),
  );
  const needsYou: EnvironmentThreadShell[] = [];
  const working: EnvironmentThreadShell[] = [];
  const finished: EnvironmentThreadShell[] = [];
  for (const thread of inbox) {
    // Read from the thread, not its row status: a row of an environment that is reconnecting
    // shows the connection instead, and its request is still waiting.
    const waitsOnYou =
      thread.hasPendingApprovals ||
      thread.hasPendingUserInput ||
      thread.pendingSubagentRequest !== null;
    if (waitsOnYou || hasUnseenRunFailure(thread)) {
      needsYou.push(thread);
    } else if (isWorking(thread)) {
      working.push(thread);
    } else if (thread.interactionMode === "plan" && thread.hasActionableProposedPlan) {
      // A plan nobody has answered waits on you once its run has settled.
      needsYou.push(thread);
    } else if (thread.latestRun !== null) {
      finished.push(thread);
    }
  }
  return {
    needsYou: sortInboxThreadsByReturn(needsYou),
    working: sortWorkingThreadsBySend(working),
    finished: finished.toSorted(
      (left, right) => runEndedAtMs(right) - runEndedAtMs(left) || left.id.localeCompare(right.id),
    ),
    pullRequests: openPullRequests(inbox, input.threads),
  };
}
