import type {
  McpServerConfig,
  McpServerProjectOverride,
  McpServerTransport,
} from "@supaterm/contracts/agentTools";
import type { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import { isManagedSettingPath, type ManagedPolicySummary } from "@supaterm/contracts/managedPolicy";
import type { McpGatewayServer } from "@supaterm/contracts/provider";
import type { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { McpStartupFailure, ServerConfig, ServerProvider } from "@supaterm/contracts/server";
import type { ServerSettings, ServerSettingsPatch } from "@supaterm/contracts/settings";
import { isAgentMcpServerOff, isSupatermMcpServer } from "@supaterm/shared/agentTools";
import * as Atom from "effect/reactivity/Atom";
import { msg, type Msg } from "gt-i18n";

import type { EnvironmentPresentation } from "./connection/presentation.ts";
import type { AtomCommandResult } from "./state/runtime.ts";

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

/** Settings → Tools shows for every environment whose server can change MCP servers. */
export function hasMcpGateway({
  serverConfig,
}: {
  readonly serverConfig: Pick<ServerConfig, "environment"> | null;
}): boolean {
  return serverConfig?.environment.capabilities.agentMcpServerUpdates === true;
}

/** Own entries only: a name such as `constructor` would otherwise read `Object.prototype`. */
export function configOf<Config extends McpServerConfig>(
  configs: Readonly<Record<string, Config>>,
  name: string,
): Config | undefined {
  return Object.hasOwn(configs, name) ? configs[name] : undefined;
}

/** A project's own servers. An entry without a transport only switches the environment's server. */
export function projectMcpServerConfigs(
  settings: Pick<ServerSettings, "projectSettingsOverrides"> | null,
  projectId: ProjectId,
): Readonly<Record<string, McpServerConfig & Pick<McpServerProjectOverride, "eager">>> {
  return Object.fromEntries(
    Object.entries(settings?.projectSettingsOverrides[projectId]?.mcpServers ?? {}).flatMap(
      ([name, { transport, ...entry }]) =>
        transport === undefined ? [] : [[name, { ...entry, transport }]],
    ),
  );
}

/** Saves one server: a project's own, or the environment's without `projectId`. */
export const saveMcpServerPatch = (
  name: string,
  server: McpServerConfig & Pick<McpServerProjectOverride, "eager">,
  projectId: ProjectId | undefined,
): ServerSettingsPatch =>
  projectId === undefined
    ? { mcpServers: { [name]: server } }
    : { setProjectMcpServer: { projectId, name, server } };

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

/** The client's commands for one environment, as removing and saving a server use them. */
export interface McpServerCommands {
  readonly save: (patch: ServerSettingsPatch) => Promise<AtomCommandResult<unknown, unknown>>;
}

export const removeMcpServer = (
  name: string,
  source: McpServerSource,
  { save }: McpServerCommands,
): Promise<AtomCommandResult<unknown, unknown>> => save(removeMcpServerPatch(name, source));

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

/** Whether the user picks which command servers start with every session. Without the gateway all do. */
export const canSetMcpStartup = (policy: ManagedPolicySummary | undefined) =>
  policy?.limits?.mcpGateway !== false && !isManagedSettingPath(policy, "eagerMcpServers");

export function sortMcpServers(servers: ReadonlyArray<McpGatewayServer>) {
  return [...servers].sort(
    (left, right) =>
      serverSortRank(left) - serverSortRank(right) || left.name.localeCompare(right.name),
  );
}

/** Which OAuth-backed servers are affected while the MCP gateway is off. */
export function gatewayOffImpact(
  enabled: boolean,
  servers: ReadonlyArray<McpGatewayServer>,
): "sign-in-and-use" | "sign-in" | "use" | null {
  if (enabled) return null;
  let hasSignedIn = false;
  let hasSignedOut = false;
  for (const server of servers) {
    if (server.unavailable !== "labs-off") continue;
    if (server.signIn === "signed-in") hasSignedIn = true;
    else if (server.signIn === "signed-out") hasSignedOut = true;
  }
  if (hasSignedIn && hasSignedOut) return "sign-in-and-use";
  if (hasSignedOut) return "sign-in";
  if (hasSignedIn) return "use";
  return null;
}

export const MCP_SERVER_GROUP_LABELS: Readonly<Record<McpServerGroup, string | Msg>> = {
  "signed-in": msg({ context: "MCP server group heading" })`Signed in`,
  "needs-sign-in": msg({ context: "MCP server group heading" })`Needs sign-in`,
  other: msg({ context: "MCP server group heading" })`Other servers`,
};

export const GATEWAY_OFF_MESSAGES: Readonly<
  Record<NonNullable<ReturnType<typeof gatewayOffImpact>>, string | Msg>
> = {
  "sign-in": msg("The MCP gateway is off, so you can't sign in here."),
  use: msg("The MCP gateway is off, so agents don't use these sign-ins."),
  "sign-in-and-use": msg(
    "The MCP gateway is off, so you can't sign in here and agents don't use these sign-ins.",
  ),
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
