import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@supaterm/client-runtime/environment";
import type { EnvironmentProject } from "@supaterm/client-runtime/state/models";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ScopedProjectRef } from "@supaterm/contracts/environment";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { scopedProjectKey } from "../../lib/scopedEntities";
import { mobilePreferencesAtom } from "../../state/preferences";
import {
  DEFAULT_MOBILE_PROJECT_GROUPING_SETTINGS,
  resolveMobileProjectGroupingSettings,
} from "../../state/project-grouping.logic";
import { environmentProjects } from "../../state/projects";
import { buildHomeProjectScopes, homeProjectIconFallbacksByKey } from "../home/homeThreadList";

const projectGroupingModeAtom = Atom.make((get) => {
  const preferences = get(mobilePreferencesAtom);
  return AsyncResult.isSuccess(preferences)
    ? resolveMobileProjectGroupingSettings(preferences.value).sidebarProjectGroupingMode
    : DEFAULT_MOBILE_PROJECT_GROUPING_SETTINGS.sidebarProjectGroupingMode;
}).pipe(Atom.withLabel("mobile-project-grouping-mode"));

// The thread list's per-checkout fallbacks for one environment filter, shared so chips match its rows.
const projectIconFallbacksByKeyAtom = Atom.family((environmentId: EnvironmentId | null) =>
  Atom.make((get) => {
    return homeProjectIconFallbacksByKey(
      buildHomeProjectScopes({
        projects: get(environmentProjects.projectsAtom),
        environmentId,
        projectGroupingMode: get(projectGroupingModeAtom),
      }),
    );
  }).pipe(Atom.withLabel(`mobile-project-icon-fallbacks:${environmentId ?? "all"}`)),
);

const threadListEnvironmentFilterAtom = Atom.make((get) => {
  const preferences = get(mobilePreferencesAtom);
  return AsyncResult.isSuccess(preferences)
    ? (preferences.value.threadListFilters?.environmentId ?? null)
    : null;
}).pipe(Atom.withLabel("mobile-thread-list-environment-filter"));

const NO_ICON_FALLBACKS: ReadonlyArray<EnvironmentProject> = [];

export const projectIconFallbacksAtom = Atom.family((ref: ScopedProjectRef) =>
  Atom.make((get) => {
    const filter = get(threadListEnvironmentFilterAtom);
    return (
      get(projectIconFallbacksByKeyAtom(filter === ref.environmentId ? filter : null)).get(
        scopedProjectKey(ref.environmentId, ref.projectId),
      ) ?? NO_ICON_FALLBACKS
    );
  }).pipe(Atom.withLabel("mobile-project-icon-fallbacks-for-project")),
);

export function useProjectIconFallbacks(project: EnvironmentProject) {
  return useAtomValue(projectIconFallbacksAtom(scopeProjectRef(project.environmentId, project.id)));
}
