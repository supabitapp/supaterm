import { useAtomValue } from "@effect/atom-react";
import { resolveInlineIssue } from "@supaterm/client-runtime/issue-links";
import { observedIssueAtom } from "@supaterm/client-runtime/state/issues";
import { useMemo } from "react";
import * as Equal from "effect/Equal";
import { environmentProjects } from "./projects";
import { environmentThreadShells } from "./threads";
import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";
import { inlinePullRequestState } from "@supaterm/client-runtime/state/pull-requests";
import { threadPullRequestKeyOf } from "@supaterm/client-runtime/thread-pull-requests";
import type { ScopedThreadRef } from "@supaterm/contracts";
import { Atom } from "effect/reactivity";
import type { InlineLinkState } from "../lib/composerChipPresentation";
import { pullRequestObservationsAtom, observationKeyFor } from "./pull-request-observations";

const emptyStates: ReadonlyMap<string, InlineLinkState> = new Map();
const emptyStatesAtom = Atom.make(emptyStates);

export function useInlineLinkStates(
  ref: ScopedThreadRef | undefined,
  urls: ReadonlyArray<string>,
  links: ReadonlyMap<string, { readonly pullRequestUrl?: string }>,
) {
  const states = useMemo(() => {
    if (!ref || !urls.length) return emptyStatesAtom;
    const pulls = new Map<string, string>();
    const issues = new Set<string>();
    for (const url of urls) {
      const href = links.get(url)?.pullRequestUrl ?? url;
      if (!/^https?:\/\//i.test(href)) continue;
      const parsed = sourceControlClients.parseChangeRequestUrl(href)?.link;
      if (parsed) pulls.set(url, threadPullRequestKeyOf(parsed));
      else issues.add(href);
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
          if (state || !links.get(url)?.pullRequestUrl)
            states.set(url, { kind: "pull-request", state });
        }
      }
      if (issues.size) {
        const projects = get(environmentProjects.projectsAtom).filter(
          (p) => p.environmentId === ref.environmentId,
        );
        for (const url of issues) {
          const link = resolveInlineIssue({ url, projects });
          if (link)
            states.set(url, {
              kind: "issue",
              state: get(observedIssueAtom(ref.environmentId, link.issue, url))?.state ?? null,
            });
        }
      }
      return states.size ? states : emptyStates;
    }).pipe(Atom.withEquality(Equal.equals), Atom.withLabel("mobile:inline-link-states"));
  }, [ref, urls, links]);
  return useAtomValue(states);
}
