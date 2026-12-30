import { builtInSourceControlDefinitions } from "@supaterm/source-control-definitions/registry";
import {
  HostCredentialSettings,
  readSourceControlHostSettings,
} from "@supaterm/source-control-core/shared/definition";
import type { RepositoryIdentity } from "@supaterm/contracts/environment";
import {
  PullRequestOperationError,
  PullRequestUnavailableError,
} from "@supaterm/contracts/pullRequest";
import type { ServerSettings } from "@supaterm/contracts/settings";
import type { SourceControlProviderKind } from "@supaterm/contracts/sourceControl";
import * as Schema from "effect/Schema";

export {
  isMonochromeSourceControlIcon,
  UNKNOWN_SOURCE_CONTROL_CLIENT,
  type ChangeRequestLink,
  type ChangeRequestTerminology,
  hostAccountsFor,
  type HostAccountChoice,
  type HostCredentialSettings,
  type ParsedChangeRequestUrl,
  type ReferenceAutolink,
  type SourceControlDefinition,
  type SourceControlHostCredentials,
  type SourceControlIcon,
} from "@supaterm/source-control-core/shared/definition";

export const sourceControlClients = builtInSourceControlDefinitions;

const isPullRequestOperationError = Schema.is(PullRequestOperationError);

export function isPullRequestNotFound(failure: unknown): boolean {
  return isPullRequestOperationError(failure) && failure.reason === "not-found";
}

/**
 * What a forge is called where someone chooses or sets it up. Older servers report "Bitbucket" for
 * one of its two products; a sentence about a repository keeps the definition's `label`.
 */
export function sourceControlProviderName(kind: string, reported?: string): string {
  const definition = sourceControlClients.find(kind);
  return definition?.edition === undefined
    ? (reported ?? sourceControlClients.get(kind).label)
    : definition.pickerLabel;
}

/** A project's `owner/name` on its forge host, for a project on that forge. */
export function projectRepositoryOn(
  kind: SourceControlProviderKind,
  identity: RepositoryIdentity | null | undefined,
): { readonly host: string; readonly owner: string; readonly repository: string } | null {
  const owner = identity?.owner?.trim();
  const name = identity?.name?.trim();
  if (!identity || identity.provider !== kind || !owner || !name) return null;
  return {
    host: sourceControlClients.changeRequestHost(identity, kind),
    owner,
    repository: `${owner}/${name}`,
  };
}

/** Display spellings by account rule key, which is lower-case. */
export interface AccountRuleLabels {
  readonly owners: ReadonlyMap<string, string>;
  readonly repositories: ReadonlyMap<string, string>;
}

/** How the projects on `host` spell their owners and repositories. */
export function accountRuleLabels(
  kind: SourceControlProviderKind,
  host: string,
  identities: ReadonlyArray<RepositoryIdentity | null | undefined>,
): AccountRuleLabels {
  const owners = new Map<string, string>();
  const repositories = new Map<string, string>();
  // Remotes can differ only by case; the lowest spelling wins so project order cannot change it.
  const add = (labels: Map<string, string>, name: string) => {
    const key = name.toLowerCase();
    const current = labels.get(key);
    if (current === undefined || name < current) labels.set(key, name);
  };
  for (const identity of identities) {
    const project = projectRepositoryOn(kind, identity);
    if (project?.host !== host) continue;
    add(owners, project.owner);
    add(repositories, project.repository);
  }
  return { owners, repositories };
}

const isPullRequestUnavailable = Schema.is(PullRequestUnavailableError);

export function pullRequestAuthenticationSettingsProvider(
  failure: unknown,
): SourceControlProviderKind | undefined {
  if (
    !isPullRequestUnavailable(failure) ||
    failure.reason !== "cli-unauthenticated" ||
    (failure.provider !== "bitbucket" && failure.provider !== "bitbucket-data-center")
  ) {
    return undefined;
  }
  return failure.provider;
}

/** The saved per-hostname accounts and tokens of a host whose definition has `credentials`. */
export function readHostCredentialSettings(
  settings: Pick<ServerSettings, "sourceControlHosts">,
  kind: string,
): HostCredentialSettings {
  return readSourceControlHostSettings(HostCredentialSettings, settings.sourceControlHosts[kind]);
}

/** A host's change request term where it opens a sentence: "Merge request merged". */
export function capitalizeTerm(term: string): string {
  return term.charAt(0).toUpperCase() + term.slice(1);
}
