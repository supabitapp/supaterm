import { scopeProjectRef } from "@supaterm/client-runtime/environment";
import {
  projectHasReadyProvider,
  resolveNewThreadProject,
} from "@supaterm/client-runtime/state/new-thread-project";
import { selectProjectGroupingSettings } from "@supaterm/client-runtime/state/project-grouping";
import type { EnvironmentProject } from "@supaterm/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ScopedProjectRef } from "@supaterm/contracts/environment";

import { getClientSettings } from "../hooks/useSettings";
import { appAtomRegistry } from "../rpc/atomRegistry";
import {
  isInSidebarEnvironmentScope,
  resolveSidebarEnvironmentScope,
} from "../sidebarProjectGrouping";
import { readProject, readProjects } from "../state/entities";
import { environmentSummaries } from "../state/presentation";
import { environmentProjects } from "../state/projects";
import { environmentServerConfigsAtom } from "../state/server";
import { readEnvironmentScope } from "../state/session";
import { allEnvironmentProjectSnapshotsReadyAtom, knownEnvironmentsAtom } from "../state/shell";
import { useUiStateStore } from "../uiStateStore";

export function readNewThreadEnvironmentScope(
  environmentId: EnvironmentId | null,
  excludedEnvironmentIds: Iterable<EnvironmentId>,
) {
  return resolveSidebarEnvironmentScope({
    environmentId,
    excludedEnvironmentIds,
    environments: appAtomRegistry.get(knownEnvironmentsAtom),
    canClearMissingScope:
      environmentId !== null &&
      appAtomRegistry.get(allEnvironmentProjectSnapshotsReadyAtom) &&
      appAtomRegistry.get(environmentProjects.projectConfigsReadyAtom),
  });
}

export function readProjectHasReadyProvider({
  environmentId,
  id,
}: Pick<EnvironmentProject, "environmentId" | "id">): boolean | null {
  return projectHasReadyProvider(
    appAtomRegistry.get(environmentSummaries.connectedEnvironmentIdsAtom).includes(environmentId) &&
      readEnvironmentScope(environmentId, AuthOrchestrationOperateScope),
    appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId),
    id,
  );
}

/** Where a new thread opens when the user named `project` but not a machine. */
export function readNewThreadProject(project: EnvironmentProject): EnvironmentProject {
  const { sidebarEnvironmentScopeId, sidebarExcludedEnvironmentIds } = useUiStateStore.getState();
  // Machines the sidebar filters out were the user's choice, so a thread never moves to one.
  const scope = readNewThreadEnvironmentScope(
    sidebarEnvironmentScopeId,
    sidebarExcludedEnvironmentIds,
  );
  return resolveNewThreadProject({
    project,
    projects: readProjects().filter(({ environmentId }) =>
      isInSidebarEnvironmentScope(scope, environmentId),
    ),
    settings: selectProjectGroupingSettings(getClientSettings()),
    hasReadyProvider: readProjectHasReadyProvider,
  });
}

export function readNewThreadProjectRef(projectRef: ScopedProjectRef): ScopedProjectRef {
  const project = readProject(projectRef);
  if (project === null) return projectRef;
  const target = readNewThreadProject(project);
  return target === project ? projectRef : scopeProjectRef(target.environmentId, target.id);
}
