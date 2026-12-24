import { resolveFilesystemReadAccess } from "@supaterm/client-runtime/state/filesystem";
import type { EnvironmentProject } from "@supaterm/client-runtime/state/shell";
import type { ProjectReadFileResult } from "@supaterm/contracts/project";
import { SUPATERM_PROJECT_FILE_NAME } from "@supaterm/contracts/supatermProjectFile";
import { parseSupatermProjectFile } from "@supaterm/shared/supatermProjectFile";
import { useMessages } from "gt-react-native";

import { useEnvironmentConnection } from "./presentation";
import { projectEnvironment } from "./projects";
import { useEnvironmentQuery } from "./query";
import { environmentSession } from "./session";

export const supatermProjectFileAtom = (
  project: Pick<EnvironmentProject, "environmentId" | "workspaceRoot">,
) =>
  projectEnvironment.readFile({
    environmentId: project.environmentId,
    input: {
      cwd: project.workspaceRoot,
      relativePath: SUPATERM_PROJECT_FILE_NAME,
      allowMissing: true,
    },
  });

/** The `supaterm.json` in a project's checkout, once this connection may read host files. */
export function useSupatermProjectFile(project: EnvironmentProject | null) {
  const m = useMessages();
  const hasWorkspace = project !== null && project.workspaceRoot !== "";
  const session = useEnvironmentQuery(
    hasWorkspace ? environmentSession.sessionStateAtom(project.environmentId) : null,
  );
  const environment = useEnvironmentConnection(project?.environmentId ?? null);
  const access = resolveFilesystemReadAccess(
    {
      isCatalogReady: environment.isReady,
      connection: environment.connection,
      session: session.data,
      sessionError: session.error,
    },
    m,
  );
  const query = useEnvironmentQuery(
    access.canReadFiles && hasWorkspace ? supatermProjectFileAtom(project) : null,
  );
  const data = query.data as ProjectReadFileResult | null;
  return {
    file:
      data === null || data.exists === false || data.truncated
        ? null
        : parseSupatermProjectFile(data.contents),
    isPending: query.isPending || (hasWorkspace && access.isPending),
    refresh: query.refresh,
    retryFailed: () => {
      if (query.error !== null && !query.isPending) query.refresh();
    },
  };
}
