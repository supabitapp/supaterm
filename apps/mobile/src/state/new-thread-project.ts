import {
  projectHasReadyProvider,
  resolveNewThreadProject,
} from "@supaterm/client-runtime/state/new-thread-project";
import type { EnvironmentProject } from "@supaterm/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { appAtomRegistry } from "./atom-registry";
import { connectedEnvironmentIdsAtom } from "./presentation";
import { mobilePreferencesAtom } from "./preferences";
import { readMobileProjectGroupingSettings } from "./project-grouping";
import { environmentProjects } from "./projects";
import { environmentServerConfigsAtom } from "./server";
import { readEnvironmentScope } from "./session";
import { workspaceConnections } from "./workspace";

/** The machine the thread list is filtered to, which is the user's choice. A removed one is not. */
function readChosenEnvironmentId() {
  const preferences = appAtomRegistry.get(mobilePreferencesAtom);
  const chosen = AsyncResult.isSuccess(preferences)
    ? preferences.value.threadListFilters?.environmentId
    : undefined;
  return appAtomRegistry
    .get(workspaceConnections.environmentsAtom)
    .find((environment) => environment.isEnabled && environment.environmentId === chosen)
    ?.environmentId;
}

/** Where a new thread opens when the user named `project` but not a machine. */
export function readNewThreadProject(project: EnvironmentProject): EnvironmentProject {
  const configs = appAtomRegistry.get(environmentServerConfigsAtom);
  const connectedIds = appAtomRegistry.get(connectedEnvironmentIdsAtom);
  const chosenId = readChosenEnvironmentId();
  return resolveNewThreadProject({
    project,
    projects: appAtomRegistry
      .get(environmentProjects.projectsAtom)
      .filter((candidate) => chosenId === undefined || candidate.environmentId === chosenId),
    settings: readMobileProjectGroupingSettings(),
    hasReadyProvider: ({ environmentId, id }) =>
      projectHasReadyProvider(
        connectedIds.includes(environmentId) &&
          readEnvironmentScope(environmentId, AuthOrchestrationOperateScope),
        configs.get(environmentId),
        id,
      ),
  });
}
