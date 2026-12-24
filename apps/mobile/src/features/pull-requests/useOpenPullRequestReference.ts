import { resolveChangeRequestLinkTarget } from "@supaterm/client-runtime/change-request-links";
import { parsePullRequestReference } from "@supaterm/client-runtime/pull-request-link-input";
import { parsePullRequestAnchor } from "@supaterm/shared/pullRequestAnchor";
import { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Keyboard } from "react-native";

import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { environmentProjects } from "../../state/projects";
import { environmentServerConfigsAtom } from "../../state/server";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";

export function useOpenPullRequestReference() {
  const selectDetail = useSelectWorkspaceDetail();
  return (query: string) => {
    const reference = parsePullRequestReference(query);
    if (reference === null) return false;
    const serverConfigs = appAtomRegistry.get(environmentServerConfigsAtom);
    const preferences = appAtomRegistry.get(mobilePreferencesAtom);
    const filters = AsyncResult.isSuccess(preferences)
      ? preferences.value.pullRequestListFilters
      : undefined;
    const controls = filters?.controls[filters.environmentId ?? ""];
    const environment = filters?.environmentId ?? controls?.projectEnvironmentId;
    const target = resolveChangeRequestLinkTarget({
      url: reference,
      projects: appAtomRegistry.get(environmentProjects.projectsAtom),
      environmentId: environment ? EnvironmentId.make(environment) : undefined,
      projectId: controls?.projectId ? ProjectId.make(controls.projectId) : undefined,
      reads: (environmentId) => serverConfigs.has(environmentId),
      lendHostProject: true,
    });
    if (target === null) return false;
    Keyboard.dismiss();
    selectDetail({
      name: "PullRequest",
      params: {
        environmentId: String(target.project.environmentId),
        projectId: String(target.project.id),
        repository: target.repository,
        number: target.number,
        host: target.host,
        ...(parsePullRequestAnchor(reference) === null
          ? {}
          : { navigationUrl: reference, navigationId: Date.now() }),
      },
    });
    return true;
  };
}
