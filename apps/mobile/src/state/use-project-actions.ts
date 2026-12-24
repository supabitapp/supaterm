import { readActionToRun } from "@supaterm/client-runtime/state/project-actions";
import type { EnvironmentProject } from "@supaterm/client-runtime/state/shell";
import type { ProjectScript } from "@supaterm/contracts/project";
import { DEFAULT_SERVER_SETTINGS } from "@supaterm/contracts/settings";
import type { SupatermProjectFile } from "@supaterm/contracts/supatermProjectFile";
import { useFocusEffect } from "@react-navigation/native";
import { type ProjectActions, resolveProjectActions } from "@supaterm/shared/projectScripts";
import { useCallback } from "react";
import { AppState } from "react-native";

import { useStableCallback } from "../lib/useStableCallback";
import { appAtomRegistry } from "./atom-registry";
import { useEnvironmentServerConfig } from "./entities";
import { supatermProjectFileAtom, useSupatermProjectFile } from "./use-supaterm-project-file";

const NO_ACTIONS: ProjectActions = { saved: [], file: [], scripts: [] };

/** A project's saved actions and those the `supaterm.json` in its checkout declares. */
export function useProjectActions(project: EnvironmentProject | null) {
  const config = useEnvironmentServerConfig(project?.environmentId ?? null);
  const { file, isPending, refresh } = useSupatermProjectFile(project);
  const refreshSettled = useStableCallback(() => {
    if (!isPending) refresh();
  });
  // The file is edited elsewhere, so coming back to the screen or the app reads it again.
  useFocusEffect(
    useCallback(() => {
      refreshSettled();
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") refreshSettled();
      });
      return () => subscription.remove();
    }, [refreshSettled]),
  );
  const resolve = (projectFile: SupatermProjectFile | null) =>
    project === null
      ? NO_ACTIONS
      : resolveProjectActions({
          settings: config?.settings ?? DEFAULT_SERVER_SETTINGS,
          project,
          projectFile,
          policy: config?.managedPolicy,
        });
  const actions = resolve(file);
  return {
    scripts: actions.scripts,
    readToRun: async (script: ProjectScript) =>
      project === null
        ? { script }
        : readActionToRun(appAtomRegistry, {
            script,
            shown: actions,
            file: supatermProjectFileAtom(project),
            resolve,
          }),
  };
}
