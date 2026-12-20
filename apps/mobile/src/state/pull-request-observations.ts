import { useAtomValue } from "@effect/atom-react";
import { parseStandaloneIssueLink } from "@supaterm/client-runtime/issue-links";
import { observedIssueAtom } from "@supaterm/client-runtime/state/issues";
import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";
import {
  comparePullRequestSummaries,
  inlinePullRequestState,
  reconcileThreadPullRequestSnapshots,
  type ObservedPullRequestStatus,
} from "@supaterm/client-runtime/state/pull-requests";
import { threadPullRequestKeyOf } from "@supaterm/client-runtime/thread-pull-requests";
import { IssueTrackerKind } from "@supaterm/contracts";
import type {
  EnvironmentId,
  IssueState,
  ThreadIssueKey,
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

export type InlineLinkState =
  | PullRequestSummary["state"]
  | "draft"
  | "unknown-pr"
  | "unknown-issue"
  | IssueState;
const emptyStates: ReadonlyMap<string, InlineLinkState> = new Map();
const emptyStatesAtom = Atom.make(emptyStates);

function issueKey(href: string): ThreadIssueKey | null {
  const parsed = sourceControlClients.parseIssueUrl(href);
  if (parsed) return { ...parsed.link, tracker: IssueTrackerKind.make(parsed.definition.kind) };
  const standalone = parseStandaloneIssueLink(href);
  return standalone && { ...standalone.link, tracker: standalone.tracker };
}

export function useInlineLinkStates(
  ref: ScopedThreadRef | undefined,
  urls: ReadonlyArray<string>,
  links: ReadonlyMap<string, { readonly pullRequestUrl?: string }>,
) {
  const states = useMemo(() => {
    if (!ref || !urls.length) return emptyStatesAtom;
    const pulls = new Map<string, string>();
    const issues = new Map<string, ReturnType<typeof observedIssueAtom>>();
    for (const url of urls) {
      const href = links.get(url)?.pullRequestUrl ?? url;
      if (!/^https?:\/\//i.test(href)) continue;
      const parsed = sourceControlClients.parseChangeRequestUrl(href)?.link;
      if (parsed) pulls.set(url, threadPullRequestKeyOf(parsed));
      else {
        const issue = issueKey(href);
        if (issue) issues.set(url, observedIssueAtom(ref.environmentId, issue, href));
      }
    }
    if (!pulls.size && !issues.size) return emptyStatesAtom;
    return Atom.make((get) => {
      const states = new Map<string, InlineLinkState>();
      if (pulls.size) {
        const saved = get(environmentThreadShells.quietThreadShellAtom(ref))?.pullRequests;
        const observed = get(pullRequestObservationsAtom);
        for (const [url, key] of pulls) {
          const snapshot = saved?.find((link) => threadPullRequestKeyOf(link) === key)?.snapshot;
          const state = inlinePullRequestState(
            snapshot,
            observed.get(observationKeyFor(ref.environmentId, key)),
          );
          if (state) states.set(url, state);
          else if (!links.get(url)?.pullRequestUrl) states.set(url, "unknown-pr");
        }
      }
      for (const [url, atom] of issues) states.set(url, get(atom)?.state ?? "unknown-issue");
      return states.size ? states : emptyStates;
    }).pipe(Atom.withEquality(Equal.equals), Atom.withLabel("mobile:inline-link-states"));
  }, [ref, urls, links]);
  return useAtomValue(states);
}
