import { builtInSourceControlDefinitions } from "@supaterm/source-control-definitions/registry";
import {
  HostCredentialSettings,
  readSourceControlHostSettings,
} from "@supaterm/source-control-core/shared/definition";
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
