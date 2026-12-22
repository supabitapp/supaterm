import type {
  EnvironmentId,
  ProjectId,
  ProjectScript,
  ServerSettings,
  SupatermProjectFile,
} from "@supaterm/contracts";
import { SUPATERM_PROJECT_FILE_NAME } from "@supaterm/contracts";
import { type ProjectActions, resolveProjectActions } from "@supaterm/shared/projectScripts";

import { getProjectFileQueryAtom } from "../components/files/projectFilesQueryState";
import { readSupatermProjectFile } from "../lib/supatermProjectFileDefaults";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useManagedPolicy } from "../state/managedPolicy";
import { useSupatermProjectFileState } from "./useSupatermProjectFileScripts";

const NO_ACTIONS: ProjectActions = { saved: [], file: [], scripts: [] };

/** A project's saved actions and those the `supaterm.json` in its checkout declares. */
export function useProjectActions(
  environmentId: EnvironmentId,
  project: {
    readonly id: ProjectId;
    readonly workspaceRoot: string;
    readonly scripts: readonly ProjectScript[];
  } | null,
  settings: ServerSettings,
) {
  const policy = useManagedPolicy(environmentId);
  const workspaceRoot = project?.workspaceRoot || null;
  const { file, status, refresh } = useSupatermProjectFileState(environmentId, workspaceRoot);
  const resolve = (projectFile: SupatermProjectFile | null) =>
    project === null
      ? NO_ACTIONS
      : resolveProjectActions({ settings, project, projectFile, policy });
  const actions = resolve(file);

  /** The action as the file declares it now, or null once it is gone; saved ones pass through. */
  const readLatest = async (script: ProjectScript): Promise<ProjectScript | null> => {
    const declared = actions.file.some(
      (action) => action.status === "on" && action.script.id === script.id,
    );
    if (workspaceRoot === null || !declared) return script;
    appAtomRegistry.refresh(
      getProjectFileQueryAtom(environmentId, workspaceRoot, SUPATERM_PROJECT_FILE_NAME),
    );
    const latest = resolve(await readSupatermProjectFile(environmentId, workspaceRoot));
    return latest.scripts.find((entry) => entry.id === script.id) ?? null;
  };

  return { actions, fileStatus: status, refresh, readLatest };
}
