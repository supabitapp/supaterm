import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  SUPATERM_PROJECT_FILE_NAME,
  type SupatermProjectFile,
} from "@supaterm/contracts/supatermProjectFile";
import { parseSupatermProjectFile } from "@supaterm/shared/supatermProjectFile";

import { useProjectFileQuery } from "~/components/files/projectFilesQueryState";

export interface SupatermProjectFileState {
  status: "loading" | "missing" | "invalid" | "valid";
  file: SupatermProjectFile | null;
  refresh: () => void;
}

export function useSupatermProjectFileState(
  environmentId: EnvironmentId,
  cwd: string | null,
): SupatermProjectFileState {
  const query = useProjectFileQuery(
    environmentId,
    cwd ?? "",
    SUPATERM_PROJECT_FILE_NAME,
    cwd !== null,
  );
  const contents = query.data && !query.data.truncated ? query.data.contents : null;
  const isPending = query.isPending;
  const refresh = query.refresh;
  if (contents === null) {
    return {
      status: isPending ? "loading" : "missing",
      file: null,
      refresh,
    } as const;
  }
  const file = parseSupatermProjectFile(contents);
  if (file === null) {
    return { status: "invalid", file: null, refresh } as const;
  }
  return { status: "valid", file, refresh } as const;
}
