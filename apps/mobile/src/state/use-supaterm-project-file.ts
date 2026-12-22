import { resolveFilesystemReadAccess } from "@supaterm/client-runtime/state/filesystem";
import type { EnvironmentProject } from "@supaterm/client-runtime/state/shell";
import {
  type ProjectReadFileResult,
  SUPATERM_PROJECT_FILE_NAME,
  type SupatermProjectFile,
} from "@supaterm/contracts";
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

export const parseSupatermProjectFileResult = (
  result: ProjectReadFileResult | null,
): SupatermProjectFile | null =>
  result === null || result.exists === false || result.truncated
    ? null
    : parseSupatermProjectFile(result.contents);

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
  return {
    file: parseSupatermProjectFileResult(query.data as ProjectReadFileResult | null),
    isPending: query.isPending || (hasWorkspace && access.isPending),
    retryFailed: () => {
      if (query.error !== null && !query.isPending) query.refresh();
    },
  };
}
