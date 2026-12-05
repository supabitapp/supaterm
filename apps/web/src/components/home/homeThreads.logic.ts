import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/models";
import {
  isThreadWorking,
  sortInboxThreadsByReturn,
  sortWorkingThreadsBySend,
} from "@supaterm/client-runtime/state/thread-inbox";
import {
  effectiveSnoozed,
  hasUnseenRunFailure,
} from "@supaterm/client-runtime/state/thread-snooze";
import type { ThreadPullRequestLink } from "@supaterm/contracts";
import {
  threadPullRequestUpdatedAtMs,
  visibleThreadPullRequests,
} from "@supaterm/shared/threadPullRequests";

import { ALL_SIDEBAR_SCOPE } from "../../sidebarProjectGrouping";
import { filterSidebarV2VisibleThreads, resolveSidebarThreadStatus } from "../Sidebar.logic";

export interface HomeThreadGroups {
  readonly needsYou: ReadonlyArray<EnvironmentThreadShell>;
  readonly working: ReadonlyArray<EnvironmentThreadShell>;
  readonly finished: ReadonlyArray<EnvironmentThreadShell>;
  readonly pullRequests: ReadonlyArray<HomePullRequest>;
}

export interface HomePullRequest {
  readonly thread: EnvironmentThreadShell;
  readonly link: ThreadPullRequestLink & {
    readonly snapshot: NonNullable<ThreadPullRequestLink["snapshot"]>;
  };
}

function openPullRequests(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<HomePullRequest> {
  const byKey = new Map<string, HomePullRequest>();
  for (const thread of threads) {
    for (const link of visibleThreadPullRequests(thread.pullRequests)) {
      const { snapshot } = link;
      if (snapshot?.state !== "open") continue;
      const key = `${link.host}/${link.repository}#${link.number}`.toLowerCase();
      if (!byKey.has(key)) byKey.set(key, { thread, link: { ...link, snapshot } });
    }
  }
  return [...byKey.values()].toSorted(
    (left, right) =>
      threadPullRequestUpdatedAtMs(right.link) - threadPullRequestUpdatedAtMs(left.link),
  );
}

/**
 * Splits the sidebar's inbox, so a thread shows in one of the three thread groups at most.
 * `isWorking` carries the caller's Working exit grace.
 */
export function groupHomeThreads(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly now: string;
  readonly isWorking?: (thread: EnvironmentThreadShell) => boolean;
}): HomeThreadGroups {
  const isWorking = input.isWorking ?? isThreadWorking;
  const listed = filterSidebarV2VisibleThreads(
    input.threads,
    ALL_SIDEBAR_SCOPE,
    input.delegatedUnderParent,
  );
  const needsYou: EnvironmentThreadShell[] = [];
  const working: EnvironmentThreadShell[] = [];
  const finished: EnvironmentThreadShell[] = [];
  for (const thread of listed) {
    if (thread.doneOverride === "done" || effectiveSnoozed(thread, { now: input.now })) continue;
    const status = resolveSidebarThreadStatus(thread);
    if (status === "approval" || status === "input" || hasUnseenRunFailure(thread)) {
      needsYou.push(thread);
    } else if (isWorking(thread)) {
      working.push(thread);
    } else if (thread.latestRun?.completedAt != null) {
      finished.push(thread);
    }
  }
  return {
    needsYou: sortInboxThreadsByReturn(needsYou),
    working: sortWorkingThreadsBySend(working),
    finished: sortInboxThreadsByReturn(finished),
    pullRequests: openPullRequests(listed),
  };
}
