import type { SourceControlProviderAuth } from "@supaterm/contracts/sourceControl";
import {
  type AccountRuleLabels,
  type HostCredentialSettings,
  hostAccountsFor,
} from "@supaterm/client-runtime/source-control-clients";

export type DiscoveredAccount = NonNullable<SourceControlProviderAuth["accounts"]>[number];

export interface HostAccountGroup {
  readonly host: string;
  readonly activeAccount: string | null;
  readonly selectable: ReadonlyArray<string>;
  readonly broken: ReadonlyArray<DiscoveredAccount>;
  readonly environmentVariable: string | null;
}

export function groupHostAccounts(
  accounts: ReadonlyArray<DiscoveredAccount>,
  additionalHosts: readonly string[] = [],
): ReadonlyArray<HostAccountGroup> {
  const hosts = [...new Set([...accounts.map((entry) => entry.host), ...additionalHosts])];
  return hosts.map((host) => {
    const entries = accounts.filter((entry) => entry.host === host);
    const stored = entries.filter((entry) => entry.environmentVariable === undefined);
    const selectable = stored.filter((entry) => entry.authenticated);
    return {
      host,
      activeAccount: (selectable.find((entry) => entry.active) ?? selectable[0])?.account ?? null,
      selectable: selectable.map((entry) => entry.account),
      broken: stored.filter((entry) => !entry.authenticated),
      environmentVariable:
        entries.find((entry) => entry.environmentVariable)?.environmentVariable ?? null,
    };
  });
}

/** A host with no discovered login. Its saved rules stay listed so they can be cleared. */
export function emptyHostAccountGroup(host: string): HostAccountGroup {
  return { host, activeAccount: null, selectable: [], broken: [], environmentVariable: null };
}

type AccountRules = Readonly<Record<string, string>>;

const hasRules = (rules: AccountRules | undefined): rules is AccountRules =>
  rules !== undefined && Object.keys(rules).length > 0;

export function nextHostAccountChoices(
  current: HostCredentialSettings["hosts"],
  host: string,
  change: {
    readonly enabled?: boolean;
    readonly account?: string | null;
  },
): HostCredentialSettings["hosts"] {
  const previous = current[host];
  const enabled = change.enabled ?? previous?.enabled ?? true;
  const account = change.account === undefined ? previous?.account : (change.account ?? undefined);
  const { owners, repositories } = previous ?? {};
  const { [host]: _replaced, ...rest } = current;
  if (enabled && account === undefined && !hasRules(owners) && !hasRules(repositories)) {
    return rest;
  }
  return {
    ...rest,
    [host]: {
      enabled,
      ...(account === undefined ? {} : { account }),
      ...(hasRules(owners) ? { owners } : {}),
      ...(hasRules(repositories) ? { repositories } : {}),
    },
  };
}

const sorted = (values: Iterable<string>) =>
  [...values].toSorted((left, right) => left.localeCompare(right));

/** The owners and repositories of a host's projects that have no rule yet, sorted. */
export function accountRuleCandidates(
  labels: AccountRuleLabels,
  choice: HostCredentialSettings["hosts"][string] | undefined,
): { readonly owners: ReadonlyArray<string>; readonly repositories: ReadonlyArray<string> } {
  const unruled = (names: ReadonlyMap<string, string>, rules: AccountRules | undefined) =>
    sorted([...names].filter(([key]) => !Object.hasOwn(rules ?? {}, key)).map(([, name]) => name));
  return {
    owners: unruled(labels.owners, choice?.owners),
    repositories: unruled(labels.repositories, choice?.repositories),
  };
}

/** The saved rules on a host, owners first, each list sorted. */
export function accountOverrides(
  labels: AccountRuleLabels,
  choice: HostCredentialSettings["hosts"][string] | undefined,
): ReadonlyArray<{
  readonly kind: "owner" | "repository";
  readonly name: string;
  readonly account: string;
}> {
  const entries = (
    kind: "owner" | "repository",
    names: ReadonlyMap<string, string>,
    rules: AccountRules | undefined,
  ) =>
    sorted(Object.keys(rules ?? {})).map((key) => ({
      kind,
      name: names.get(key) ?? key,
      account: rules![key]!,
    }));
  return [
    ...entries("owner", labels.owners, choice?.owners),
    ...entries("repository", labels.repositories, choice?.repositories),
  ];
}

/** The login a new override starts on: the first one that differs from what it reads as now. */
export function newOverrideAccount(
  group: HostAccountGroup,
  choice: HostCredentialSettings["hosts"][string] | undefined,
  kind: "owner" | "repository",
  name: string,
): string | null {
  const current = effectiveHostAccount(group, choice, kind === "owner" ? "" : name);
  return group.selectable.find((account) => account !== current) ?? group.selectable[0] ?? null;
}

/** The login a repository or owner reads as now: its rules, the host's pin, then the CLI's. */
export function effectiveHostAccount(
  group: HostAccountGroup,
  choice: HostCredentialSettings["hosts"][string] | undefined,
  repository: string,
): string | null {
  return (
    hostAccountsFor(choice, repository).find((account) => group.selectable.includes(account)) ??
    group.activeAccount
  );
}
