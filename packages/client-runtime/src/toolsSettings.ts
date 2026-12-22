import {
  isManagedSettingPath,
  type EnvironmentId,
  type ManagedPolicySummary,
  type McpGatewayServer,
  type McpServerConfig,
  type McpServerTransport,
  type McpStartupFailure,
  type ProjectId,
  type ProviderInstanceId,
  type ServerConfig,
  type ServerProvider,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@supaterm/contracts";
import { isAgentMcpServerOff, isSupatermMcpServer } from "@supaterm/shared/agentTools";
import { Atom } from "effect/reactivity";
import { msg, type Msg } from "gt-i18n";

import type { EnvironmentPresentation } from "./connection/presentation.ts";

const MCP_SERVER_GROUPS = ["signed-in", "needs-sign-in", "other"] as const;
export type McpServerGroup = (typeof MCP_SERVER_GROUPS)[number];

export type McpServerNoteKind =
  | "signed-in-turned-off"
  | "signed-in-local"
  | "signed-in-insecure"
  | "unreachable"
  | "headers"
  | "no-sign-in"
  | "local"
  | "insecure"
  | "turned-off";

export type McpServerNoteTone = "ready" | "muted" | "warning" | "error";

export interface McpServerNote {
  readonly kind: McpServerNoteKind;
  readonly tone: McpServerNoteTone;
  readonly unreachableReason?: McpGatewayServer["unreachableReason"];
}

/** Settings → Tools shows only for environments with the MCP gateway on. */
export function hasMcpGateway({
  serverConfig,
}: {
  readonly serverConfig: Pick<ServerConfig, "environment" | "settings"> | null;
}): boolean {
  return (
    serverConfig?.environment.capabilities.agentMcpServerUpdates === true &&
    serverConfig.settings.mcpGatewayEnabled
  );
}

/** Own entries only: a name such as `constructor` would otherwise read `Object.prototype`. */
export function configOf(
  configs: Readonly<Record<string, McpServerConfig>>,
  name: string,
): McpServerConfig | undefined {
  return Object.hasOwn(configs, name) ? configs[name] : undefined;
}

/** A project's own servers. An entry without a transport only switches the environment's server. */
export function projectMcpServerConfigs(
  settings: Pick<ServerSettings, "projectSettingsOverrides"> | null,
  projectId: ProjectId,
): Readonly<Record<string, McpServerConfig>> {
  return Object.fromEntries(
    Object.entries(settings?.projectSettingsOverrides[projectId]?.mcpServers ?? {}).flatMap(
      ([name, { enabled, transport }]) =>
        transport === undefined ? [] : [[name, { enabled, transport }]],
    ),
  );
}

/** An MCP server an agent couldn't start in a thread, and the provider that reported it. */
export interface McpServerFailure extends McpStartupFailure {
  readonly instanceId: ProviderInstanceId;
  readonly provider: string;
}

/** What the environment's enabled agents couldn't start, without what was turned off or dismissed. */
function mcpServerFailures(
  settings: ServerSettings,
  providers: ReadonlyArray<ServerProvider>,
): ReadonlyArray<McpServerFailure> {
  return providers.flatMap((provider) =>
    !provider.enabled
      ? []
      : (provider.mcpStartupFailures ?? [])
          .filter(
            ({ name, projectId, signIn }) =>
              !isAgentMcpServerOff(settings, name, projectId) &&
              !(signIn && settings.dismissedMcpSignIns.includes(name)),
          )
          .map((failure) => ({
            ...failure,
            instanceId: provider.instanceId,
            provider: provider.displayName ?? provider.driver,
          })),
  );
}

export interface EnvironmentMcpFailures {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly failures: ReadonlyArray<McpServerFailure>;
  /** Settings lists them under Tools with the MCP gateway on, and under Providers with it off. */
  readonly gateway: boolean;
}

/** The connected environments with servers that need attention. */
export function createMcpFailuresAtom(input: {
  readonly presentationsAtom: Atom.Atom<ReadonlyMap<EnvironmentId, EnvironmentPresentation>>;
  readonly providersByEnvironmentAtom: Atom.Atom<
    ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>
  >;
}): Atom.Atom<ReadonlyArray<EnvironmentMcpFailures>> {
  return Atom.make((get) => {
    const presentations = get(input.presentationsAtom);
    return [...get(input.providersByEnvironmentAtom)].flatMap(([environmentId, providers]) => {
      const environment = presentations.get(environmentId);
      if (
        environment?.connection.phase !== "connected" ||
        !environment.serverConfig?.environment.capabilities.agentMcpServerUpdates
      )
        return [];
      const { settings } = environment.serverConfig;
      const failures = mcpServerFailures(settings, providers);
      return failures.length === 0
        ? []
        : [
            {
              environmentId,
              label: environment.entry.target.label,
              failures,
              gateway: settings.mcpGatewayEnabled,
            },
          ];
    });
  }).pipe(Atom.withLabel("environment-mcp-failures"));
}

/**
 * One environment's failures. With projects selected, only theirs and those of servers every
 * project gets.
 */
export function mcpFailuresInScope(
  environments: ReadonlyArray<EnvironmentMcpFailures>,
  environmentId: EnvironmentId,
  projectIds: ReadonlyArray<ProjectId> | null,
): ReadonlyArray<McpServerFailure> {
  const failures =
    environments.find((entry) => entry.environmentId === environmentId)?.failures ?? [];
  return projectIds === null
    ? failures
    : failures.filter(({ projectId }) => projectId === null || projectIds.includes(projectId));
}

export const mcpFailureKey = ({ instanceId, name, definedBy, projectId }: McpServerFailure) =>
  JSON.stringify([instanceId, name, definedBy, projectId]);

/** Where Remove takes a server from: an agent's own config stays, so there it's turned off. */
export type McpServerSource =
  | "agent"
  | { readonly transport: McpServerTransport; readonly projectId?: ProjectId };

/** What Remove does about a failed server, or null when settings can't stop it from loading. */
export function mcpFailureSource(
  settings: ServerSettings,
  { name, definedBy, projectId, canDisable }: McpServerFailure,
): McpServerSource | null {
  switch (definedBy) {
    case "settings": {
      const config = configOf(settings.mcpServers, name);
      return config ? { transport: config.transport } : null;
    }
    case "project": {
      const transport = projectId
        ? settings.projectSettingsOverrides[projectId]?.mcpServers?.[name]?.transport
        : undefined;
      return projectId && transport ? { transport, projectId } : null;
    }
    case "agent":
      return canDisable && !isSupatermMcpServer(settings, name, projectId) ? "agent" : null;
  }
}

/** The setting Remove would change, which an administrator's policy can lock. */
export const mcpFailureSettingPath = ({ name, definedBy }: McpServerFailure) =>
  definedBy === "agent" ? "disabledAgentMcpServers" : `mcpServers.${name}`;

/** Removes a server. The environment signs out of it unless another configuration still uses it. */
export function removeMcpServerPatch(name: string, source: McpServerSource): ServerSettingsPatch {
  if (source === "agent") return { setAgentMcpServerOff: { name, off: true } };
  return source.projectId
    ? { removeProjectMcpServer: { projectId: source.projectId, name } }
    : { mcpServers: { [name]: null } };
}

/** What the Remove confirmation says will happen. */
export function removeMcpServerCopy(source: McpServerSource): string {
  if (source === "agent") {
    return msg(
      "Agents in Supaterm will stop loading this server. The original config stays in place. You can turn it back on under Disabled agent servers.",
    );
  }
  return source.transport.type === "http"
    ? msg("Supaterm signs out unless another configuration uses this sign-in.")
    : msg("Agents stop getting it from Supaterm.");
}

/**
 * The environment's checkouts by project id. A project with several there is named by folder, since
 * its name doesn't tell them apart.
 */
export function projectCheckouts(
  environmentId: EnvironmentId,
  groups: ReadonlyArray<{
    readonly label: string;
    readonly projects: ReadonlyArray<{
      readonly environmentId: EnvironmentId;
      readonly id: ProjectId;
      readonly workspaceRoot: string;
    }>;
  }>,
): ReadonlyMap<ProjectId, { readonly label: string; readonly workspaceRoot: string }> {
  return new Map(
    groups.flatMap(({ label, projects }) => {
      const local = projects.filter((project) => project.environmentId === environmentId);
      return local.map(
        ({ id, workspaceRoot }) =>
          [id, { label: local.length > 1 ? workspaceRoot : label, workspaceRoot }] as const,
      );
    }),
  );
}

export function classifyMcpServerGroup(server: McpGatewayServer): McpServerGroup {
  if (server.signIn === "signed-in") return "signed-in";
  const unavailable = server.unavailable === "labs-off" ? undefined : server.unavailable;
  return server.signIn === "signed-out" && unavailable === undefined ? "needs-sign-in" : "other";
}

export const offersMcpSignIn = (server: McpGatewayServer) =>
  server.signIn === "signed-out" && server.unavailable === undefined;

export function mcpServerNote(
  server: McpGatewayServer,
  config: McpServerConfig | undefined,
): McpServerNote | null {
  if (server.signIn === "signed-in") {
    switch (server.unavailable) {
      case "turned-off":
        return { kind: "signed-in-turned-off", tone: "warning" };
      case "runs-locally":
        return { kind: "signed-in-local", tone: "warning" };
      case "insecure-address":
        return { kind: "signed-in-insecure", tone: "warning" };
      case "labs-off":
      default:
        return null;
    }
  }

  switch (server.unavailable) {
    case "turned-off":
      return { kind: "turned-off", tone: "muted" };
    case "runs-locally":
      return { kind: "local", tone: "ready" };
    case "insecure-address":
      return { kind: "insecure", tone: "warning" };
    case "labs-off":
    default:
      if (server.signIn === "unreachable") {
        return { kind: "unreachable", tone: "error", unreachableReason: server.unreachableReason };
      }
      if (server.signIn === "no-sign-in") {
        return config?.transport.type === "http" && config.transport.headers.length > 0
          ? { kind: "headers", tone: "ready" }
          : { kind: "no-sign-in", tone: "ready" };
      }
      return null;
  }
}

function serverSortRank(server: McpGatewayServer): number {
  const group = classifyMcpServerGroup(server);
  if (group === "signed-in") {
    return server.unavailable === undefined || server.unavailable === "labs-off" ? 0 : 1;
  }
  if (group === "needs-sign-in") return 2;
  switch (server.unavailable) {
    case "turned-off":
      return 6;
    case "insecure-address":
      return 5;
    case "runs-locally":
      return 4;
    default:
      return server.signIn === "unreachable" ? 3 : 4;
  }
}

/** Whether a command server starts with every Claude session; null where that can't be chosen. */
export function mcpServerStartup(
  settings: Pick<ServerSettings, "mcpGatewayEnabled" | "eagerMcpServers"> | null,
  policy: ManagedPolicySummary | undefined,
  name: string,
  server: McpServerConfig | undefined,
) {
  if (!settings?.mcpGatewayEnabled || server?.transport.type !== "stdio") return null;
  return {
    value: settings.eagerMcpServers?.includes(name) ?? false,
    disabled:
      isManagedSettingPath(policy, "eagerMcpServers") ||
      isManagedSettingPath(policy, `mcpServers.${name}`),
  };
}

export function sortMcpServers(servers: ReadonlyArray<McpGatewayServer>) {
  return [...servers].sort(
    (left, right) =>
      serverSortRank(left) - serverSortRank(right) || left.name.localeCompare(right.name),
  );
}

/** The servers sorted into the groups that have any, for clients that list each group on its own. */
export function groupMcpServers(servers: ReadonlyArray<McpGatewayServer>) {
  const sorted = sortMcpServers(servers);
  return MCP_SERVER_GROUPS.flatMap((group) => {
    const members = sorted.filter((server) => classifyMcpServerGroup(server) === group);
    return members.length > 0 ? [{ group, servers: members }] : [];
  });
}

export const MCP_SERVER_GROUP_LABELS: Readonly<Record<McpServerGroup, string | Msg>> = {
  "signed-in": msg({ context: "MCP server group heading" })`Signed in`,
  "needs-sign-in": msg({ context: "MCP server group heading" })`Needs sign-in`,
  other: msg({ context: "MCP server group heading" })`Other servers`,
};

/** A row note's short label and the full explanation behind it. */
export function mcpServerNoteCopy(
  note: McpServerNote,
  /** One of a project's own servers, which only that project's agents get. */
  project: boolean,
): { readonly label: string | Msg; readonly detail: string | Msg } {
  switch (note.kind) {
    case "signed-in-turned-off":
      return {
        label: msg({ context: "MCP server status" })`Turned off`,
        detail: msg("Turned off in settings. Supaterm still holds its sign-in."),
      };
    case "signed-in-local":
      return {
        label: msg({ context: "MCP server runs locally as a command" })`Local`,
        detail: msg("Runs on this machine. Supaterm still holds its sign-in."),
      };
    case "signed-in-insecure":
      return {
        label: msg({ context: "MCP server uses unencrypted HTTP" })`Plain HTTP`,
        detail: msg(
          "Plain HTTP to another machine; Supaterm won't send it a sign-in. Supaterm still holds its sign-in.",
        ),
      };
    case "unreachable":
      if (note.unreachableReason === "untrusted-certificate") {
        return {
          label: msg({ context: "MCP server status" })`Untrusted certificate`,
          detail: msg(
            "Supaterm couldn't verify the MCP server's TLS certificate when checking for sign-in. If you use a private CA, set NODE_EXTRA_CA_CERTS to its PEM file and restart the Supaterm server.",
          ),
        };
      }
      return {
        label: msg({ context: "MCP server did not answer" })`Unreachable`,
        detail: msg("Couldn't reach it to check for a sign-in."),
      };
    case "headers":
      return {
        label: msg({ context: "MCP server authenticates via custom HTTP headers" })`Uses headers`,
        detail: project
          ? msg("Uses the headers set here. Every agent in this project gets it.")
          : msg("Uses the headers set here. Every agent gets it."),
      };
    case "no-sign-in":
      return {
        label: msg({ context: "MCP server needs no OAuth sign-in" })`No sign-in`,
        detail: project
          ? msg("Needs no sign-in. Every agent in this project gets it.")
          : msg("Needs no sign-in. Every agent gets it."),
      };
    case "local":
      return {
        label: msg({ context: "MCP server runs locally as a command" })`Local`,
        detail: msg("Runs on this machine."),
      };
    case "insecure":
      return {
        label: msg({ context: "MCP server uses unencrypted HTTP" })`Plain HTTP`,
        detail: msg("Plain HTTP to another machine; Supaterm won't send it a sign-in."),
      };
    case "turned-off":
      return {
        label: msg({ context: "MCP server status" })`Turned off`,
        detail: msg("Turned off in settings."),
      };
  }
}
