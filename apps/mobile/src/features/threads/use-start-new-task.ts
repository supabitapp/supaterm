import type { EnvironmentProject } from "@supaterm/client-runtime/state/shell";
import type { ScopedProjectRef } from "@supaterm/contracts/environment";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { appAtomRegistry } from "../../state/atom-registry";
import { readNewThreadProject } from "../../state/new-thread-project";
import { mobilePreferencesAtom } from "../../state/preferences";
import {
  DEFAULT_MOBILE_PROJECT_GROUPING_SETTINGS,
  resolveMobileProjectGroupingSettings,
} from "../../state/project-grouping.logic";
import { environmentProjects } from "../../state/projects";
import {
  stickyNewTaskProjectAtom,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import { workspaceConnections } from "../../state/workspace";
import { buildHomeProjectScopes, resolveHomeProjectFilterScope } from "../home/homeThreadList";
import {
  newTaskDestination,
  newTaskFilteredProject,
  newTaskListEnvironmentId,
} from "./new-task-project-selection";

/**
 * Compose opens a draft in the project the thread list is filtered to, else in the
 * last project used on this device while it is listed; otherwise, or with Use last
 * project off, the project picker opens.
 */
export function resolveStartNewTaskDestination(input: {
  readonly stickyProject: ScopedProjectRef | null;
  readonly filteredProject:
    | { readonly environmentId: string; readonly projectId: string }
    | undefined;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly requestId: string;
  readonly useLastProject: boolean | undefined;
  readonly onReadyMachine: (project: EnvironmentProject) => EnvironmentProject;
}) {
  return newTaskDestination({
    projects: input.projects,
    requestId: input.requestId,
    useLastProject: input.useLastProject,
    currentProject: undefined,
    filteredProject: input.filteredProject,
    lastProject: input.stickyProject ?? undefined,
    onReadyMachine: input.onReadyMachine,
  });
}

/**
 * Waits for the remembered project to hydrate and reads state at press time, so
 * callers do not re-render on project changes.
 */
export async function readStartNewTaskDestination(requestId: string) {
  const stickyProject = await waitForComposerDraftsLoaded().then(
    () => appAtomRegistry.get(stickyNewTaskProjectAtom),
    () => null,
  );
  const preferences = appAtomRegistry.get(mobilePreferencesAtom);
  const saved = AsyncResult.isSuccess(preferences) ? preferences.value : undefined;
  // The draft's own catalog: projects on enabled environments only.
  const projects = appAtomRegistry.get(environmentProjects.projectsAtom);
  const projectGroupingMode = (
    saved ? resolveMobileProjectGroupingSettings(saved) : DEFAULT_MOBILE_PROJECT_GROUPING_SETTINGS
  ).sidebarProjectGroupingMode;
  const listFilters = saved?.threadListFilters;
  const environments = appAtomRegistry.get(workspaceConnections.environmentsAtom);
  const listEnvironmentId = newTaskListEnvironmentId(listFilters?.environmentId, environments);
  const filteredScope = resolveHomeProjectFilterScope(
    buildHomeProjectScopes({ projects, environmentId: listEnvironmentId, projectGroupingMode }),
    projects,
    { selectedProjectKey: listFilters?.projectKey ?? null, projectGroupingMode },
  );
  const connectedEnvironmentIds = new Set(
    environments
      .filter((environment) => environment.connectionState === "connected")
      .map((environment) => environment.environmentId),
  );
  return resolveStartNewTaskDestination({
    stickyProject,
    filteredProject: filteredScope
      ? newTaskFilteredProject(
          filteredScope,
          listEnvironmentId,
          connectedEnvironmentIds,
          stickyProject ?? undefined,
        )
      : undefined,
    useLastProject: saved?.useLastProjectForNewThreads,
    projects,
    requestId,
    onReadyMachine: readNewThreadProject,
  });
}
