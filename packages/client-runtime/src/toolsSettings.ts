import {
  isManagedSettingPath,
  type ManagedPolicySummary,
  type McpGatewayServer,
  type McpServerConfig,
  type ProjectId,
  type ServerConfig,
  type ServerSettings,
} from "@supaterm/contracts";
import { msg, type Msg } from "gt-i18n";

export type McpServerGroup = "signed-in" | "needs-sign-in" | "other";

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

export function classifyMcpServerGroup(server: McpGatewayServer): McpServerGroup {
  if (server.signIn === "signed-in") return "signed-in";
  const unavailable = server.unavailable === "labs-off" ? undefined : server.unavailable;
  return server.signIn === "signed-out" && unavailable === undefined ? "needs-sign-in" : "other";
}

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
