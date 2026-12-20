import { useAtomValue } from "@effect/atom-react";
import {
  mayContainStandaloneIssueLink,
  resolveInlineIssue,
} from "@supaterm/client-runtime/issue-links";
import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";
import { observedIssueAtom } from "@supaterm/client-runtime/state/issues";
import {
  createSavedPullRequestSummariesAtom,
  inlinePullRequestState,
  savedPullRequestKey,
} from "@supaterm/client-runtime/state/pull-requests";
import type { EnvironmentId } from "@supaterm/contracts";
import * as Equal from "effect/Equal";
import { Atom } from "effect/reactivity";
import { useMemo } from "react";

import type { InlineLinkState } from "../lib/composerChipPresentation";
import { environmentProjects } from "./projects";
import { pullRequestObservationsAtom } from "./pull-request-observations";
import { environmentThreadShells } from "./threads";

const savedPullRequests = createSavedPullRequestSummariesAtom(
  environmentThreadShells.threadShellsAtom,
);
const emptyStates: ReadonlyMap<string, InlineLinkState> = new Map();
const emptyStatesAtom = Atom.make(emptyStates);

export function useInlineLinkStates(
  environmentId: EnvironmentId | undefined,
  urls: ReadonlyArray<string>,
  links: ReadonlyMap<string, { readonly pullRequestUrl?: string }>,
) {
  const states = useMemo(() => {
    if (!environmentId || !urls.length) return emptyStatesAtom;
    const pulls = new Map<string, string>();
    const issues = new Set<string>();
    for (const url of urls) {
      const href = links.get(url)?.pullRequestUrl ?? url;
      if (!/^https?:\/\//i.test(href)) continue;
      const parsed = sourceControlClients.parseChangeRequestUrl(href)?.link;
      if (parsed) pulls.set(url, savedPullRequestKey(environmentId, parsed));
      else if (
        /\/(?:issues|work_items|_workitems)\//iu.test(href) ||
        mayContainStandaloneIssueLink(href)
      )
        issues.add(href);
    }
    if (!pulls.size && !issues.size) return emptyStatesAtom;
    return Atom.make((get) => {
      const states = new Map<string, InlineLinkState>();
      if (pulls.size) {
        const saved = get(savedPullRequests).summaries;
        const observed = get(pullRequestObservationsAtom);
        for (const [url, key] of pulls) {
          const state = inlinePullRequestState(saved.get(key), observed.get(key));
          if (state || !links.get(url)?.pullRequestUrl)
            states.set(url, { kind: "pull-request", state });
        }
      }
      if (issues.size) {
        const projects = get(environmentProjects.projectsAtom).filter(
          (p) => p.environmentId === environmentId,
        );
        for (const url of issues) {
          const link = resolveInlineIssue({ url, projects });
          if (link)
            states.set(url, {
              kind: "issue",
              state: get(observedIssueAtom(environmentId, link.issue, url))?.state ?? null,
            });
        }
      }
      return states.size ? states : emptyStates;
    }).pipe(Atom.withEquality(Equal.equals), Atom.withLabel("mobile:inline-link-states"));
  }, [environmentId, urls, links]);
  return useAtomValue(states);
}
