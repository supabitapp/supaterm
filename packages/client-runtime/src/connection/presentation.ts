import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type {
  DesktopDiscoveredSshHost,
  DesktopSshEnvironmentTarget,
} from "@supaterm/contracts/ipc";
import type { ServerConfig, ServerDirectEndpoint } from "@supaterm/contracts/server";
import type { RelayPath } from "@supaterm/shared/relay/loopbackPool";
import { relayName } from "@supaterm/shared/relay/name";
import { isRelayAddress } from "@supaterm/shared/relay/protocol";
import { isLocalLoopbackHost } from "@supaterm/shared/hostClassification";
import * as Option from "effect/Option";

import { type MarkedText, resolveMarkedText } from "../errors/translatable.ts";
import type { ConnectionCatalogEntry, ConnectionRoute } from "./catalog.ts";
import type { ConnectionTarget, SupervisorConnectionState } from "./model.ts";
import {
  directAddressKind,
  connectionRouteAddress,
  connectionRouteKind,
  relayPathIsDirect,
  relayRouteIdentity,
  routeForTarget,
  connectionRouteLabelText,
  connectionRoutes,
  routeHttpBaseUrl,
  ENCRYPTED_RELAY_LABEL,
} from "./routes.ts";
import { connectionRouteLatencyLabel, type ConnectionRouteLatency } from "./routeLatency.ts";
import { msg, mSource } from "gt-i18n";
import type { M } from "gt-i18n";

export type EnvironmentConnectionPhase =
  | "available"
  | "offline"
  | "connecting"
  | "reconnecting"
  | "connected"
  | "error"
  | "unsupported";

export interface EnvironmentConnectionPresentation {
  readonly phase: EnvironmentConnectionPhase;
  readonly isError?: true;
  readonly error: string | null;
  /** `error` as marked text, when the failure carries it. Read both through `connectionErrorText`. */
  readonly i18nError?: MarkedText;
  readonly traceId: string | null;
}

/**
 * Provider statuses are pushed every few minutes with fresh `checkedAt` stamps, and every root
 * coordinator reads environment presentations. Leaving them out keeps a presentation stable
 * across those pushes; provider readers subscribe to the server's providers atom instead.
 */
export type EnvironmentServerConfig = Omit<ServerConfig, "providers">;

export interface EnvironmentPresentation {
  readonly entry: ConnectionCatalogEntry;
  readonly connection: EnvironmentConnectionPresentation;
  readonly serverConfig: EnvironmentServerConfig | null;
  /** See `SupervisorConnectionState.refusedRouteIds`. */
  readonly refusedRouteIds: ReadonlyArray<string>;
}

export function isEnvironmentConnected(environment: EnvironmentPresentation | null): boolean {
  return environment?.connection.phase === "connected";
}

export function macServiceDiskAccessNotice(
  environments: Iterable<EnvironmentPresentation>,
  dismissed: readonly EnvironmentId[],
) {
  for (const presentation of environments) {
    const host = presentation.serverConfig?.environment;
    if (
      isEnvironmentConnected(presentation) &&
      host?.macServiceSigningChanged &&
      !dismissed.includes(host.environmentId)
    ) {
      return {
        environmentId: host.environmentId,
        title: msg`Full Disk Access on ${{ name: host.label }}`,
        description: msg("If the service had access, grant it again even if the switch is on."),
        action: msg("Show steps"),
      };
    }
  }
  return null;
}

export function isDeviceOffline(state: SupervisorConnectionState): boolean {
  return state.phase === "offline" || (state.phase !== "blocked" && state.network === "offline");
}

function failureError(
  state: SupervisorConnectionState,
): Omit<EnvironmentConnectionPresentation, "phase"> {
  const failure = state.lastFailure;
  const isError =
    !isDeviceOffline(state) &&
    (failure?._tag === "ConnectionBlockedError" || failure?.failureCause === "server_error");
  return {
    ...(isError ? { isError: true } : {}),
    error: failure?.message ?? null,
    ...(failure?.i18nMessage !== undefined ? { i18nError: failure.i18nMessage } : {}),
    traceId: failure?.traceId ?? null,
  };
}

export function presentConnectionState(
  state: SupervisorConnectionState,
): EnvironmentConnectionPresentation {
  switch (state.phase) {
    case "available":
      return { phase: "available", error: null, traceId: null };
    case "offline":
      return { phase: "offline", error: null, traceId: null };
    case "connecting":
      return {
        phase: state.attempt <= 1 && state.lastFailure === null ? "connecting" : "reconnecting",
        ...failureError(state),
      };
    case "connected":
      return state.heldOffline === true
        ? { phase: "offline", error: null, traceId: null }
        : { phase: "connected", error: null, traceId: null };
    case "backoff":
      return {
        phase: "reconnecting",
        ...failureError(state),
      };
    case "blocked":
      return {
        phase: state.lastFailure?.reason === "unsupported" ? "unsupported" : "error",
        ...failureError(state),
      };
  }
}

/** The connection's error in the active language, or null when it has none. */
export function connectionErrorText(
  connection: Pick<EnvironmentConnectionPresentation, "error" | "i18nError">,
  resolve: M = mSource,
): string | null {
  if (connection.error === null) return null;
  return connection.i18nError !== undefined
    ? resolveMarkedText(connection.i18nError, resolve)
    : connection.error;
}

export function connectionStatusText(
  connection: EnvironmentConnectionPresentation,
  resolve: M = mSource,
): string {
  switch (connection.phase) {
    case "available":
      return resolve(msg({ context: "connection status" })`Available`);
    case "offline":
      return resolve(msg({ context: "connection status" })`Offline`);
    case "connecting":
      return resolve(msg("Connecting"));
    case "reconnecting":
      return resolve(msg("Reconnecting"));
    case "connected":
      return resolve(msg({ context: "connection status" })`Connected`);
    case "unsupported":
      return resolve(msg("Client not supported"));
    case "error": {
      const error = connectionErrorText(connection, resolve);
      return error
        ? resolve(msg`Connection failed. Reason: ${{ error }}`)
        : resolve(msg("Connection failed"));
    }
  }
}

export function connectionStatusTitle(
  connection: EnvironmentConnectionPresentation,
  resolve: M = mSource,
): string {
  return connectionStatusText({ ...connection, error: null }, resolve);
}

export function connectionListStatus(
  connection: Pick<EnvironmentConnectionPresentation, "phase" | "isError">,
  enabled: boolean,
  resolve: M = mSource,
): string {
  if (!enabled && connection.phase !== "unsupported") {
    return resolve(msg({ context: "environment is switched off" })`Off`);
  }
  if (connection.isError) {
    if (connection.phase === "connecting" || connection.phase === "reconnecting") {
      return resolve(msg("Can't connect · trying again"));
    }
    if (connection.phase === "error") return resolve(msg("Can't connect"));
  }
  return connectionStatusTitle({ phase: connection.phase, error: null, traceId: null }, resolve);
}

export interface EnvironmentMcpAddress {
  readonly url: string;
  /** Agents finish sign-in only at `loopback` or `https` addresses. */
  readonly kind: "loopback" | "https" | "http";
}

/**
 * MCP addresses for an environment, the connected route first. The server's own direct
 * endpoints add names such as Tailscale HTTPS that this device does not dial. Relay routes are
 * left out: their names resolve only inside Supaterm's tunnel.
 */
export function environmentMcpAddresses(input: {
  readonly entry: ConnectionCatalogEntry;
  readonly connectedTarget?: ConnectionTarget | null | undefined;
  readonly directEndpoints?: ReadonlyArray<ServerDirectEndpoint> | undefined;
}): ReadonlyArray<EnvironmentMcpAddress> {
  const routes = connectionRoutes(input.entry).filter(
    (route) => connectionRouteKind(route) !== "relay",
  );
  const connectedRoute = routeForTarget(routes, input.connectedTarget);
  const baseUrls = [
    ...(connectedRoute ? [connectedRoute, ...routes] : routes).map(routeHttpBaseUrl),
    ...(input.directEndpoints ?? []).map((endpoint) => endpoint.httpBaseUrl),
  ];
  const urls = new Set(baseUrls.flatMap((baseUrl) => mcpUrlFromBase(baseUrl) ?? []));
  return [...urls].map((url) => {
    const { protocol, hostname } = new URL(url);
    return {
      url,
      kind: protocol === "https:" ? "https" : isLocalLoopbackHost(hostname) ? "loopback" : "http",
    };
  });
}

export function environmentMcpUrl(input: {
  readonly entry: ConnectionCatalogEntry;
  readonly connectedTarget?: ConnectionTarget | null | undefined;
}): string | null {
  return environmentMcpAddresses(input)[0]?.url ?? null;
}

/** The first MCP address on this app's own environment that an agent can sign in at. */
export function localEnvironmentMcpUrl(input: {
  readonly entry: ConnectionCatalogEntry;
}): string | null {
  return environmentMcpAddresses(input).find((address) => address.kind !== "http")?.url ?? null;
}

function mcpUrlFromBase(httpBaseUrl: string | null): string | null {
  if (httpBaseUrl === null) return null;
  let url: URL;
  try {
    url = new URL(httpBaseUrl);
  } catch {
    return null;
  }
  url.pathname = "/mcp";
  url.search = "";
  url.hash = "";
  return url.toString();
}

export function connectionCatalogDisplayUrl(entry: ConnectionCatalogEntry): string | null {
  switch (entry.target._tag) {
    case "PrimaryConnectionTarget":
      return entry.target.httpBaseUrl;
    case "BearerConnectionTarget":
      return Option.isSome(entry.profile) && entry.profile.value._tag === "BearerConnectionProfile"
        ? entry.profile.value.httpBaseUrl
        : null;
    case "SshConnectionTarget":
      return Option.isSome(entry.profile) && entry.profile.value._tag === "SshConnectionProfile"
        ? `${entry.profile.value.target.username}@${entry.profile.value.target.hostname}`
        : null;
  }
}

export function connectionAddressLabel(url: string): string {
  return isRelayAddress(url) ? ENCRYPTED_RELAY_LABEL : url;
}

export function distinctRelayLabels(entries: Iterable<ConnectionCatalogEntry>) {
  const first = new Map<string, { id: EnvironmentId; address: string }>();
  const labels = new Map<EnvironmentId, string>();
  for (const entry of entries) {
    const address = connectionRoutes(entry)
      .map(relayRouteIdentity)
      .find((identity) => identity !== null);
    if (!address) continue;
    const { label, environmentId: id } = entry.target;
    const other = first.get(label);
    if (!other) {
      first.set(label, { id, address });
      continue;
    }
    for (const candidate of [other, { id, address }]) {
      if (labels.has(candidate.id)) continue;
      const name = relayName(candidate.address);
      if (name) labels.set(candidate.id, `${label} · ${name}`);
    }
  }
  return labels;
}

export function relayPathLabel(
  route: ConnectionRoute,
  transport: RelayPath | undefined,
  latency: ConnectionRouteLatency | null,
  resolve: M = mSource,
  tailscaleIps?: ReadonlyArray<string>,
): string {
  const via = transport?.via;
  const path =
    via === undefined
      ? connectionRouteLabelText(route, resolve)
      : relayPathIsDirect(via)
        ? resolve(msg({ context: "route connects straight to the host" })`Direct`)
        : resolve(msg({ context: "connection goes through a relay server" })`Relayed`);
  const ip = transport?.peerIp;
  const kind = ip && directAddressKind(ip, tailscaleIps?.includes(ip));
  const network = kind === "tailnet" ? "Tailscale" : kind === "lan" ? "LAN" : null;
  const timing =
    latency?.status === "reachable" ? connectionRouteLatencyLabel(latency, resolve) : null;
  return [path, network, timing].filter(Boolean).join(" · ");
}

export function environmentConnectionDetails(
  input: {
    readonly entry: ConnectionCatalogEntry;
    readonly connectionState: EnvironmentConnectionPhase;
    readonly connectedTarget?: ConnectionTarget | null;
    readonly relayPath?: (route: ConnectionRoute) => RelayPath | undefined;
    readonly tailscaleIps?: ReadonlyArray<string> | undefined;
    readonly relayLatency?: (route: ConnectionRoute) => ConnectionRouteLatency | null;
  },
  resolve: M = mSource,
): { address: string | null; relayPath?: RelayPath | undefined } {
  if (input.entry.enabled && input.connectionState === "connected" && input.connectedTarget) {
    const route = routeForTarget(connectionRoutes(input.entry), input.connectedTarget);
    if (route !== undefined) {
      if (connectionRouteKind(route) === "relay") {
        const path = input.relayPath?.(route);
        return {
          relayPath: path,
          address: relayPathLabel(
            route,
            path,
            input.relayLatency?.(route) ?? null,
            resolve,
            input.tailscaleIps,
          ),
        };
      }
      const label = connectionRouteLabelText(route, resolve);
      const address = connectionRouteAddress(route);
      return { address: address === null ? label : `${label} · ${address}` };
    }
  }
  return {
    address:
      connectionRouteKind(input.entry) === "relay"
        ? connectionRouteLabelText(input.entry, resolve)
        : connectionCatalogDisplayUrl(input.entry),
  };
}

export function unsavedSshHosts(
  hosts: ReadonlyArray<DesktopDiscoveredSshHost>,
  saved: ReadonlyArray<DesktopSshEnvironmentTarget>,
): ReadonlyArray<DesktopDiscoveredSshHost> {
  const savedPorts = new Map<string, Set<number | null>>();
  for (const { alias, port } of saved) {
    const ports = savedPorts.get(alias);
    if (ports) ports.add(port);
    else savedPorts.set(alias, new Set([port]));
  }
  return hosts.filter((host) => {
    const ports = savedPorts.get(host.alias);
    if (ports === undefined) return true;
    const { configuredPort } = host;
    const port = host.port ?? configuredPort;
    // With an unknown port, a save of this alias may be this host.
    if (port === undefined || ports.has(port)) return false;
    // A host saved without a port follows the configured one.
    return !ports.has(null) || (configuredPort !== undefined && port !== configuredPort);
  });
}
