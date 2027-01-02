import { isScratchProject } from "@supaterm/client-runtime/state/projects";
import type { EnvironmentProject } from "@supaterm/client-runtime/state/shell";
import { DEFAULT_SERVER_SETTINGS } from "@supaterm/contracts/settings";
import { resolveNewThreadEnvMode, resolveProjectSettings } from "@supaterm/shared/projectSettings";

import { useEnvironmentServerConfig } from "../../state/entities";
import { useProjectHasThreads } from "../../state/project-has-threads";
import { useSupatermProjectFile } from "../../state/use-supaterm-project-file";

/**
 * A project's new-task defaults: server settings merged with its supaterm.json, from shared atoms. The
 * new-task flow and the home pending-drafts list both read the default workspace mode here, so a
 * draft that never picked one shows what it sends. Without `load`, nothing is requested yet.
 */
export function useNewTaskProjectDefaults(project: EnvironmentProject | null, load = true) {
  const serverConfig = useEnvironmentServerConfig(project?.environmentId ?? null);
  const isScratch =
    project !== null && isScratchProject(project, serverConfig?.scratchWorkspaceRoot);
  const projectFile = useSupatermProjectFile(load ? project : null);
  const projectSettings = resolveProjectSettings(
    serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS,
    project?.id ?? null,
    project,
    projectFile.file,
    serverConfig?.providers,
  );
  const projectHasThreads = useProjectHasThreads(project);
  const defaultWorkspaceMode = isScratch
    ? "local"
    : resolveNewThreadEnvMode({
        projectId: project?.id ?? null,
        projectSettings,
        workspaceRoot: project?.workspaceRoot ?? null,
        newProjectsRoot: serverConfig?.newProjectsRoot,
        projectHasThreads,
      });
  // While supaterm.json loads, the environment default is provisional; supaterm.json may replace it.
  const defaultWorkspaceModeSettled =
    projectSettings.sources.defaultThreadEnvMode !== "environment" ||
    (load && !projectFile.isPending);
  return {
    serverConfig,
    isScratch,
    projectSettings,
    defaultWorkspaceMode,
    defaultWorkspaceModeSettled,
    retryFailedProjectFile: projectFile.retryFailed,
  };
}
