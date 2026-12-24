import type { RepositoryIdentity } from "@supaterm/contracts/environment";
import {
  IssueTrackerKind,
  issueTrackerBindingScopes,
  type IssueRef,
  type ThreadIssueKey,
  type IssueTrackerConnectionList,
} from "@supaterm/contracts/issue";
import { JIRA_KIND, parseJiraIssueUrl } from "@supaterm/issue-tracker-jira/shared/issueUrl";
import {
  LINEAR_HOST,
  LINEAR_KIND,
  parseLinearIssueUrl,
} from "@supaterm/issue-tracker-linear/shared/issueUrl";

import { sourceControlClients } from "./sourceControlClients.ts";
import type { EnvironmentProject } from "./state/shell.ts";

type LinkProject = Pick<EnvironmentProject, "id" | "environmentId" | "repositoryIdentity">;

const issueBindingsByRepository = new WeakMap<
  RepositoryIdentity,
  ReturnType<typeof sourceControlClients.issueBindings>
>();

/** The hosts and scopes a project's git-host tracker is bound to, the way the server resolves them. */
function projectIssueBindings(project: LinkProject) {
  const identity = project.repositoryIdentity;
  if (identity == null) return [];
  const cached = issueBindingsByRepository.get(identity);
  if (cached !== undefined) return cached;
  const bindings = sourceControlClients
    .issueBindings(identity)
    .map((binding) => ({ ...binding, scope: binding.scope.toLowerCase() }));
  issueBindingsByRepository.set(identity, bindings);
  return bindings;
}

function linkAuthority(url: string): string | null {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
}

/** A host whose hostname does not name it, such as GitHub Enterprise Server, is vouched for by a project on it. */
function parseIssueLink(
  url: string,
  authority: string | null,
  projects: ReadonlyArray<LinkProject>,
) {
  const parsed = sourceControlClients.parseIssueUrl(url);
  if (parsed !== null || authority === null) return parsed;
  const hostname = new URL(url).hostname.toLowerCase();
  for (const project of projects) {
    const bindings = projectIssueBindings(project);
    if (!bindings.some((binding) => binding.host === hostname || binding.host === authority))
      continue;
    const known = sourceControlClients.parseIssueUrl(url, project.repositoryIdentity?.provider);
    if (known !== null) return known;
  }
  return null;
}

export function parseStandaloneIssueLink(url: string) {
  try {
    const parsed = new URL(url);
    const linear = parseLinearIssueUrl(parsed);
    if (linear !== null) return { tracker: LINEAR_KIND, link: linear };
    const jira = parseJiraIssueUrl(parsed);
    return jira === null ? null : { tracker: JIRA_KIND, link: jira };
  } catch {
    return null;
  }
}

/** Whether `url` is a standalone tracker's issue link, which only bindings can resolve. */
export function isStandaloneIssueLink(url: string): boolean {
  return parseStandaloneIssueLink(url) !== null;
}

const LINEAR_LINK_HINT_PATTERN = new RegExp(
  `${LINEAR_HOST.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?::\\d*)?/`,
  "i",
);

/** A cheap pre-check, so text without such a link never asks for the bindings. */
export function mayContainStandaloneIssueLink(text: string): boolean {
  return LINEAR_LINK_HINT_PATTERN.test(text) || /\.atlassian\.net(?::443)?\/browse\//i.test(text);
}

/**
 * A standalone tracker link resolves through the project bound to its scope, else any bound to
 * the tracker, and only through an account whose credential reaches the workspace it names: team
 * keys repeat across workspaces, so a link elsewhere stays an ordinary link.
 */
function resolveStandaloneIssueLink<Project extends LinkProject>(
  parsed: NonNullable<ReturnType<typeof parseStandaloneIssueLink>>,
  projects: ReadonlyArray<Project>,
  trackers: IssueTrackerConnectionList | undefined,
  preferredProjectId: string | undefined,
): { readonly project: Project; readonly ref: IssueRef & ThreadIssueKey } | null {
  if (trackers === undefined) return null;
  const { tracker, link } = parsed;
  const accounts = new Set(
    [...trackers.trackers, ...(trackers.accounts ?? [])].flatMap((connection) =>
      connection.tracker === tracker &&
      connection.account !== null &&
      connection.workspace?.toLowerCase() === link.workspace.toLowerCase()
        ? [connection.accountId ?? null]
        : [],
    ),
  );
  if (accounts.size === 0) return null;
  const bindings = { ...trackers.bindings, ...trackers.accountBindings };
  const onTracker = projects.flatMap((project) => {
    const binding = bindings[project.id];
    return binding?.tracker === tracker && accounts.has(binding.accountId ?? null)
      ? [{ project, binding }]
      : [];
  });
  const preferFirst = (candidates: typeof onTracker) =>
    candidates.find((candidate) => candidate.project.id === preferredProjectId) ?? candidates[0];
  const scope = link.scope.toLowerCase();
  const boundScope = (candidate: (typeof onTracker)[number]) =>
    issueTrackerBindingScopes(candidate.binding).find((key) => key.toLowerCase() === scope);
  const own = preferFirst(onTracker.filter((candidate) => boundScope(candidate) !== undefined));
  const lender = own ?? preferFirst(onTracker);
  if (lender === undefined) return null;
  return {
    project: lender.project,
    ref: {
      projectId: lender.project.id,
      tracker: lender.binding.tracker,
      host: link.host,
      scope: (own && boundScope(own)) ?? link.scope,
      key: link.key,
    },
  };
}

type IssueLinkInput<Project extends LinkProject> = {
  readonly url: string;
  /** The projects of the environment the link is read in. */
  readonly projects: ReadonlyArray<Project>;
  readonly preferredProjectId?: string | undefined;
  /** The environment's standalone trackers and bindings; without them only git-host links resolve. */
  readonly trackers?: IssueTrackerConnectionList | undefined;
};

type IssueLinkTarget<Project extends LinkProject> = {
  readonly project: Project;
  readonly ref: IssueRef & ThreadIssueKey;
};

/**
 * The reference an issue link resolves to, and the project it is read through: the project whose
 * tracker binding is that host and scope, else any project on the same tracker and host lending
 * its credentials for a read-only view. The same rule as the server's `IssueService.resolveUrl`,
 * applied on the client so a lookalike hostname matches no project and stays an ordinary link.
 */
export function resolveIssueLinkTarget<Project extends LinkProject>(
  input: IssueLinkInput<Project>,
) {
  return resolveInlineIssue(input)?.target ?? null;
}

export function resolveInlineIssue<Project extends LinkProject>(
  input: IssueLinkInput<Project>,
): {
  readonly issue: ThreadIssueKey;
  readonly target: IssueLinkTarget<Project> | null;
} | null {
  const authority = linkAuthority(input.url);
  const parsed = parseIssueLink(input.url, authority, input.projects);
  if (parsed === null) {
    if (!mayContainStandaloneIssueLink(input.url)) return null;
    const standalone = parseStandaloneIssueLink(input.url);
    if (!standalone) return null;
    const target = resolveStandaloneIssueLink(
      standalone,
      input.projects,
      input.trackers,
      input.preferredProjectId,
    );
    return { issue: target?.ref ?? { ...standalone.link, tracker: standalone.tracker }, target };
  }
  const target = resolveGitIssue(input, authority, parsed);
  return {
    issue: target?.ref ?? {
      ...parsed.link,
      tracker: IssueTrackerKind.make(parsed.definition.kind),
    },
    target,
  };
}

function resolveGitIssue<Project extends LinkProject>(
  input: IssueLinkInput<Project>,
  authority: string | null,
  parsed: NonNullable<ReturnType<typeof parseIssueLink>>,
): IssueLinkTarget<Project> | null {
  const { definition, link } = parsed;
  const onHost = input.projects.flatMap((project) =>
    projectIssueBindings(project)
      .filter(
        (binding) =>
          binding.tracker === definition.kind &&
          (binding.host === link.host || binding.host === authority),
      )
      .map((binding) => ({ project, binding })),
  );
  const onAuthority = onHost.filter((candidate) => candidate.binding.host === authority);
  const bound = onAuthority.length > 0 ? onAuthority : onHost;
  const preferFirst = (candidates: typeof bound) =>
    candidates.find((candidate) => candidate.project.id === input.preferredProjectId) ??
    candidates[0];
  const own =
    preferFirst(bound.filter((candidate) => candidate.binding.scope === link.scope)) ??
    preferFirst(bound.filter((candidate) => candidate.binding.scope === link.scopeAlias));
  const lender = own ?? preferFirst(bound);
  if (lender === undefined) return null;
  return {
    project: lender.project,
    ref: {
      projectId: lender.project.id,
      tracker: IssueTrackerKind.make(lender.binding.tracker),
      host: lender.binding.host,
      scope: own === undefined ? link.scope : lender.binding.scope,
      key: link.key,
    },
  };
}
