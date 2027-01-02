import { type M, msg, mSource } from "gt-i18n";
import * as Option from "effect/Option";
import type { SourceControlProviderDiscoveryItem } from "@supaterm/contracts/sourceControl";
import { sourceControlInstallHintText } from "./contractLabels.ts";
import { builtInSourceControlDefinitions } from "@supaterm/source-control-definitions/registry";
import {
  HostCredentialSettings,
  readSourceControlHostSettings,
} from "@supaterm/source-control-core/shared/definition";
import type { RepositoryIdentity } from "@supaterm/contracts/environment";
import {
  PullRequestOperationError,
  type PullRequestReferenceSigil,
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

/** What a host writes before a change request's number, as GitLab's `!12`. */
export function changeRequestSigil(kind: string | null | undefined): PullRequestReferenceSigil {
  return sourceControlClients.get(kind).changeRequestSigil ?? "#";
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

/**
 * The host a change request's media is named by, for `mediaUrl`. Only GitHub reads it: an
 * Enterprise Server can run on any hostname, while another forge's same-host links load as written.
 */
export function changeRequestMediaHost(
  changeRequest: { readonly provider: string; readonly url: string } | null | undefined,
): string | undefined {
  if (changeRequest?.provider !== "github") return undefined;
  const host = URL.parse(changeRequest.url)?.host;
  return host && host !== "github.com" ? host : undefined;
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

export function sourceControlProviderSummary(
  item: SourceControlProviderDiscoveryItem,
  resolve: M = mSource,
): string {
  const installHint = sourceControlInstallHintText(item.installHint, resolve);
  if (item.status !== "available")
    return resolve(msg`Not available on this server: ${{ hint: installHint }}`);
  const { auth } = item;
  const detail = Option.getOrNull(auth.detail);
  if (auth.status === "authenticated") {
    const account = Option.getOrNull(auth.account);
    if (account && detail) return resolve(msg`Authenticated as ${{ account }} · ${{ detail }}`);
    if (account) return resolve(msg`Authenticated as ${{ account }}`);
    if (detail) return resolve(msg`Authenticated · ${{ detail }}`);
    return resolve(msg("Authenticated"));
  }
  if (auth.status === "unauthenticated") {
    if (!item.executable) return resolve(msg`Available. ${{ hint: installHint }}`);
    if (auth.accounts?.some((entry) => entry.authenticated))
      return (
        detail ??
        resolve(
          msg`Every ${{ provider: sourceControlProviderName(item.kind, item.label) }} host is turned off.`,
        )
      );
    return resolve(
      msg`Not authenticated on this server. Sign in with the ${{ tool: item.executable }} tool on the server host, or save a token here.`,
    );
  }
  return resolve(
    msg`Could not verify ${{ provider: sourceControlProviderName(item.kind, item.label) }}. ${{ detail: detail ?? installHint }}`,
  );
}
