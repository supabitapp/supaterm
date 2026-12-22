import { executeAtomQuery } from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentProject } from "@supaterm/client-runtime/state/shell";
import {
  DEFAULT_SERVER_SETTINGS,
  type ProjectReadFileResult,
  type ProjectScript,
  type SupatermProjectFile,
} from "@supaterm/contracts";
import { resolveProjectActions } from "@supaterm/shared/projectScripts";

import { appAtomRegistry } from "./atom-registry";
import { useEnvironmentServerConfig } from "./entities";
import {
  parseSupatermProjectFileResult,
  supatermProjectFileAtom,
  useSupatermProjectFile,
} from "./use-supaterm-project-file";

const NO_SCRIPTS: ReadonlyArray<ProjectScript> = [];
const READ_LATEST_TIMEOUT_MS = 5_000;

/** A project's saved actions and those the `supaterm.json` in its checkout declares. */
export function useProjectActions(project: EnvironmentProject | null) {
  const config = useEnvironmentServerConfig(project?.environmentId ?? null);
  const { file } = useSupatermProjectFile(project);
  const resolve = (projectFile: SupatermProjectFile | null) =>
    project === null
      ? null
      : resolveProjectActions({
          settings: config?.settings ?? DEFAULT_SERVER_SETTINGS,
          project,
          projectFile,
          policy: config?.managedPolicy,
        });
  const actions = resolve(file);

  /** The action as the file declares it now, or null once it is gone; saved ones pass through. */
  const readLatest = async (script: ProjectScript): Promise<ProjectScript | null> => {
    const declared = actions?.file.some(
      (action) => action.status === "on" && action.script.id === script.id,
    );
    if (project === null || !declared) return script;
    const result = await executeAtomQuery(appAtomRegistry, supatermProjectFileAtom(project), {
      refresh: true,
      reportFailure: false,
      signal: AbortSignal.timeout(READ_LATEST_TIMEOUT_MS),
    });
    if (result._tag === "Failure") return script;
    const latest = resolve(parseSupatermProjectFileResult(result.value as ProjectReadFileResult));
    return latest?.scripts.find((entry) => entry.id === script.id) ?? null;
  };

  return { scripts: actions?.scripts ?? NO_SCRIPTS, readLatest };
}
