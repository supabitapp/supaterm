import * as AzureDevOps from "@supaterm/source-control-azure-devops/shared/definition";
import * as Bitbucket from "@supaterm/source-control-bitbucket/shared/definition";
import * as BitbucketDataCenter from "@supaterm/source-control-bitbucket-data-center/shared/definition";
import { makeSourceControlDefinitionRegistry } from "@supaterm/source-control-core/shared/definition";
import * as CursorOrigin from "@supaterm/source-control-cursor-origin/shared/definition";
import * as Forgejo from "@supaterm/source-control-forgejo/shared/definition";
import * as GitCafe from "@supaterm/source-control-gitcafe/shared/definition";
import * as GitHub from "@supaterm/source-control-github/shared/definition";
import * as GitLab from "@supaterm/source-control-gitlab/shared/definition";

export { canonicalizePullRequestUrl as canonicalizeGitCafePullRequestUrl } from "@supaterm/source-control-gitcafe/shared/definition";

/**
 * GitHub comes first as the client default for unknown hosts. GitCafe and Cursor Origin claim URLs
 * first: GitHub and Forgejo accept the same routes on any hostname. GitLab's `/-/` routes claim
 * before GitHub's, which a nested project path can also match. Remote recognition needs its own
 * order because host labels can overlap (`gitea.github.example`).
 */
export const builtInSourceControlDefinitions = makeSourceControlDefinitionRegistry(
  [
    GitHub.definition,
    CursorOrigin.definition,
    GitLab.definition,
    GitCafe.definition,
    Forgejo.definition,
    Bitbucket.definition,
    BitbucketDataCenter.definition,
    AzureDevOps.definition,
  ],
  {
    claimChangeRequestUrlsFirst: [
      GitCafe.definition.kind,
      CursorOrigin.definition.kind,
      AzureDevOps.definition.kind,
      GitLab.definition.kind,
    ],
    recognizeRemotesIn: [
      GitCafe.definition.kind,
      CursorOrigin.definition.kind,
      Forgejo.definition.kind,
      GitHub.definition.kind,
      GitLab.definition.kind,
      AzureDevOps.definition.kind,
      // Bitbucket Cloud also claims self-hosted names, for a server too old to tell them apart.
      BitbucketDataCenter.definition.kind,
      Bitbucket.definition.kind,
    ],
  },
);
