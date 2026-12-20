import { useAtomValue } from "@effect/atom-react";
import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";
import {
  comparePullRequestSummaries,
  inlinePullRequestState,
  reconcileThreadPullRequestSnapshots,
  type ObservedPullRequestStatus,
} from "@supaterm/client-runtime/state/pull-requests";
import { threadPullRequestKeyOf } from "@supaterm/client-runtime/thread-pull-requests";
import type {
  EnvironmentId,
  PullRequestSummary,
  ScopedThreadRef,
  ThreadPullRequestLink,
} from "@supaterm/contracts";
import { useMemo } from "react";
import * as Equal from "effect/Equal";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { environmentThreadShells } from "./threads";
import { rememberBounded } from "./thread-pr-presentation";

const MAX_OBSERVATIONS = 500;

// Keyed by the host's own URL, so checkout selectors and linked references meet on one entry.
const pullRequestObservationsAtom = Atom.make<ReadonlyMap<string, ObservedPullRequestStatus>>(
  new Map(),
).pipe(Atom.keepAlive, Atom.withLabel("mobile:pull-request-observations"));

const observationKeyFor = (environmentId: EnvironmentId, key: string) =>
  JSON.stringify([environmentId, key]);

const observationKey = (
  environmentId: EnvironmentId,
  link: Pick<ThreadPullRequestLink, "host" | "repository" | "number">,
) => observationKeyFor(environmentId, threadPullRequestKeyOf(link));

/** Records a host answer so linked rows, counts and badges show it over an older saved link. */
export function observePullRequestSummary(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  summary: PullRequestSummary,
): void {
  const link = sourceControlClients.parseChangeRequestUrl(summary.url)?.link;
  if (link === undefined) return;
  const key = observationKey(environmentId, link);
  const { state, isDraft, title, updatedAt } = summary;
  registry.update(pullRequestObservationsAtom, (current) => {
    const previous = current.get(key);
    // A late answer read before a merge must not reopen it.
    return previous !== undefined && comparePullRequestSummaries(previous, summary) < 0
      ? current
      : rememberBounded(current, key, { state, isDraft, title, updatedAt }, MAX_OBSERVATIONS);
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

type InlineState = PullRequestSummary["state"] | "draft";
const emptyStates: ReadonlyMap<string, InlineState> = new Map();
const emptyStatesAtom = Atom.make(emptyStates);

const inlinePullRequestStates = Atom.family(
  ({
    ref,
    targets,
  }: {
    readonly ref: ScopedThreadRef;
    readonly targets: ReadonlyArray<readonly [string, string]>;
  }) =>
    Atom.make((get) => {
      const links = get(environmentThreadShells.quietThreadShellAtom(ref))?.pullRequests ?? [];
      const observed = get(pullRequestObservationsAtom);
      const states = new Map<string, InlineState>();
      for (const [url, key] of targets) {
        const snapshot = links.find((link) => threadPullRequestKeyOf(link) === key)?.snapshot;
        const answer = observed.get(observationKeyFor(ref.environmentId, key));
        const state = inlinePullRequestState(snapshot, answer);
        if (state) states.set(url, state);
      }
      return states.size ? states : emptyStates;
    }).pipe(Atom.withEquality(Equal.equals), Atom.withLabel("mobile:inline-pull-request-states")),
);

export function useInlinePullRequestStates(
  ref: ScopedThreadRef | undefined,
  links: ReadonlyMap<string, { readonly pullRequestUrl?: string }>,
) {
  const states = useMemo(() => {
    if (!ref || !links.size) return emptyStatesAtom;
    const targets: Array<readonly [string, string]> = [];
    for (const [url, link] of links) {
      const href = link.pullRequestUrl ?? url;
      if (!/^https?:\/\//i.test(href)) continue;
      const parsed = sourceControlClients.parseChangeRequestUrl(href)?.link;
      if (parsed) targets.push([url, threadPullRequestKeyOf(parsed)]);
    }
    return targets.length ? inlinePullRequestStates({ ref, targets }) : emptyStatesAtom;
  }, [ref, links]);
  return useAtomValue(states);
}
