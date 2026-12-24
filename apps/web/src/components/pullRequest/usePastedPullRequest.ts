import { findProjectForChangeRequest } from "@supaterm/client-runtime/change-request-links";
import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";
import type { EnvironmentProject } from "@supaterm/client-runtime/state/shell";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { GitManagerError } from "@supaterm/contracts/git";
import * as Schema from "effect/Schema";

import { useProjects } from "~/state/entities";
import { gitEnvironment } from "~/state/git";
import { useEnvironmentQuery } from "~/state/query";
import { usePullRequestHandoffs } from "./usePullRequestActions";

const isGitManagerError = Schema.is(GitManagerError);

type ParsedChangeRequest = NonNullable<
  ReturnType<typeof sourceControlClients.parseChangeRequestUrl>
>;

export interface PullRequestElsewhere extends ParsedChangeRequest {
  readonly kind: "elsewhere";
  readonly project: EnvironmentProject | undefined;
  readonly checkOut: () => void;
}

/** Whether a reference pasted into `project` can be checked out there, or belongs elsewhere. */
export function usePastedPullRequest({
  environmentId,
  project,
  reference,
}: {
  environmentId: EnvironmentId;
  project: EnvironmentProject | null;
  reference: string | null;
}): { readonly kind: "none" | "checking" | "here" } | PullRequestElsewhere {
  const parsed = reference === null ? null : sourceControlClients.parseChangeRequestUrl(reference);
  const isKnownHere =
    parsed === null || (project && findProjectForChangeRequest([project], parsed.link));
  // Only the server knows the project's other remotes, renames and forks.
  const { data, failure, isPending } = useEnvironmentQuery(
    !isKnownHere && project && reference !== null
      ? gitEnvironment.pullRequestResolution({
          environmentId,
          input: { cwd: project.workspaceRoot, reference },
        })
      : null,
  );
  const projects = useProjects();
  const isForeign = isGitManagerError(failure) && failure.reason === "foreign_repository";
  const target =
    isForeign && parsed
      ? findProjectForChangeRequest(
          projects.filter((candidate) => candidate.environmentId === environmentId),
          parsed.link,
        )
      : undefined;
  const { startHandoff } = usePullRequestHandoffs({
    environmentId,
    detail:
      target && reference !== null
        ? { projectId: target.id, workspaceRoot: target.workspaceRoot, url: reference }
        : null,
  });
  if (reference === null) return { kind: "none" };
  if (isForeign && parsed) {
    return {
      ...parsed,
      kind: "elsewhere",
      project: target,
      checkOut: () => void startHandoff("checkout", null),
    };
  }
  return { kind: isPending && data === null && failure === null ? "checking" : "here" };
}
