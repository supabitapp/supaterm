import { useAtomValue } from "@effect/atom-react";
import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";
import {
  comparePullRequestSummaries,
  reconcileThreadPullRequestSnapshots,
  type ObservedPullRequestStatus,
} from "@supaterm/client-runtime/state/pull-requests";
import { threadPullRequestKeyOf } from "@supaterm/client-runtime/thread-pull-requests";
import type { EnvironmentId, PullRequestPreview, ThreadPullRequestLink } from "@supaterm/contracts";
import { Atom, type AtomRegistry } from "effect/reactivity";

const MAX_OBSERVATIONS = 500;

// Keyed by the host's own URL, so checkout selectors and linked references meet on one entry.
export const pullRequestObservationsAtom = Atom.make<
  ReadonlyMap<string, ObservedPullRequestStatus>
>(new Map()).pipe(Atom.keepAlive, Atom.withLabel("mobile:pull-request-observations"));

export const observationKeyFor = (environmentId: EnvironmentId, key: string) =>
  JSON.stringify([environmentId, key]);

const observationKey = (
  environmentId: EnvironmentId,
  link: Pick<ThreadPullRequestLink, "host" | "repository" | "number">,
) => observationKeyFor(environmentId, threadPullRequestKeyOf(link));

export function observePullRequestSummaries(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  summaries: ReadonlyArray<
    Pick<PullRequestPreview, "url" | "title" | "state" | "updatedAt" | "observedAt"> & {
      readonly isDraft?: boolean | undefined;
    }
  >,
): void {
  registry.update(pullRequestObservationsAtom, (current) => {
    let next: Map<string, ObservedPullRequestStatus> | undefined;
    for (const summary of summaries) {
      const link = sourceControlClients.parseChangeRequestUrl(summary.url)?.link;
      if (!link || !summary.updatedAt) continue;
      const key = observationKey(environmentId, link);
      const previous = (next ?? current).get(key);
      if (previous && comparePullRequestSummaries(previous, summary) < 0) continue;
      const { state, isDraft, title, updatedAt, observedAt } = summary;
      if (
        previous &&
        previous.state === state &&
        previous.isDraft === isDraft &&
        previous.title === title &&
        previous.updatedAt === updatedAt &&
        previous.observedAt === observedAt
      )
        continue;
      next ??= new Map(current);
      next.delete(key);
      next.set(key, { state, isDraft, title, updatedAt, observedAt });
    }
    if (!next) return current;
    for (const oldest of next.keys()) {
      if (next.size <= MAX_OBSERVATIONS) break;
      next.delete(oldest);
    }
    return next;
  });
}

/** The thread's links with each saved snapshot overlaid by any newer host answer. */
export function useReconciledThreadPullRequests(
  environmentId: EnvironmentId | null,
  links: ReadonlyArray<ThreadPullRequestLink>,
): ReadonlyArray<ThreadPullRequestLink> {
  // Returns `links` itself when nothing applies, so unrelated answers do not re-render rows.
  return useAtomValue(pullRequestObservationsAtom, (observations) =>
    environmentId === null || observations.size === 0
      ? links
      : reconcileThreadPullRequestSnapshots(links, (link) =>
          observations.get(observationKey(environmentId, link)),
        ),
  );
}
