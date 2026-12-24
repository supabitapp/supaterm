import { readActionToRun } from "@supaterm/client-runtime/state/project-actions";
import type { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import type { ProjectScript } from "@supaterm/contracts/project";
import type { ServerSettings } from "@supaterm/contracts/settings";
import {
  SUPATERM_PROJECT_FILE_NAME,
  type SupatermProjectFile,
} from "@supaterm/contracts/supatermProjectFile";
import { type ProjectActions, resolveProjectActions } from "@supaterm/shared/projectScripts";

import { getProjectFileQueryAtom } from "../components/files/projectFilesQueryState";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useManagedPolicy } from "../state/managedPolicy";
import { useLiveRefresh } from "./useLiveRefresh";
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
  const { file, refresh } = useSupatermProjectFileState(environmentId, workspaceRoot);
  // An editor outside the app may have added the first action while the thread stayed open.
  useLiveRefresh(workspaceRoot === null ? null : refresh, {
    key: `supaterm-json:${environmentId}:${workspaceRoot}`,
  });
  const resolve = (projectFile: SupatermProjectFile | null) =>
    project === null
      ? NO_ACTIONS
      : resolveProjectActions({ settings, project, projectFile, policy });
  const actions = resolve(file);
  return {
    actions,
    refresh,
    readToRun: (script: ProjectScript) =>
      readActionToRun(appAtomRegistry, {
        script,
        shown: actions,
        file: getProjectFileQueryAtom(
          environmentId,
          workspaceRoot ?? "",
          SUPATERM_PROJECT_FILE_NAME,
        ),
        resolve,
      }),
  };
}
