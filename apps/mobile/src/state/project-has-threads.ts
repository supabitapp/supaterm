import { useAtomValue } from "@effect/atom-react";
import { createProjectHasThreadsAtom } from "@supaterm/client-runtime/state/threads";
import type { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

import { environmentThreadShells, olderDoneThreads } from "./threads";

const projectHasThreadsAtom = createProjectHasThreadsAtom({
  threadRefsByProject: environmentThreadShells.environmentThreadRefsByProjectAtom,
  olderDone: olderDoneThreads.withAllDelegatedAtom,
});

const NO_PROJECT_HAS_THREADS = Atom.make(false).pipe(
  Atom.withLabel("mobile:project-has-threads:none"),
);

export function useProjectHasThreads(
  project: { readonly environmentId: EnvironmentId; readonly id: ProjectId } | null,
): boolean {
  return useAtomValue(
    project === null
      ? NO_PROJECT_HAS_THREADS
      : projectHasThreadsAtom({ environmentId: project.environmentId, projectId: project.id }),
  );
}
