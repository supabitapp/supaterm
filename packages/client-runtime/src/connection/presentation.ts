import type { ServerConfig, ServerDirectEndpoint } from "@supaterm/contracts";
import { relayName } from "@supaterm/shared/relay/name";
import * as Option from "effect/Option";

import type { ConnectionCatalogEntry } from "./catalog.ts";
import type { ConnectionTarget, SupervisorConnectionState } from "./model.ts";
import {
  connectionRouteAddress,
  connectionRouteId,
  connectionRouteKind,
  type ConnectionRouteKind,
  connectionRouteLabelText,
  connectionRoutes,
  routeHttpBaseUrl,
} from "./routes.ts";
import { mFallback, msg } from "gt-i18n";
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
  readonly error: string | null;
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
        error: state.lastFailure?.message ?? null,
        traceId: state.lastFailure?.traceId ?? null,
      };
    case "connected":
      return { phase: "connected", error: null, traceId: null };
    case "backoff":
      return {
        phase: "reconnecting",
        error: state.lastFailure?.message ?? null,
        traceId: state.lastFailure?.traceId ?? null,
      };
    case "blocked":
      return {
        phase: state.lastFailure?.reason === "unsupported" ? "unsupported" : "error",
        error: state.lastFailure?.message ?? null,
        traceId: state.lastFailure?.traceId ?? null,
      };
  }
}

export function connectionStatusText(
  connection: EnvironmentConnectionPresentation,
  resolve: M = mFallback,
): string {
  switch (connection.phase) {
    case "available":
      return resolve(msg({ context: "connection status" })`Available`);
    case "offline":
      return resolve(msg({ context: "connection status" })`Offline`);
    case "connecting":
      return resolve(msg("Connecting..."));
    case "reconnecting":
      return connection.error
        ? resolve(msg`Failed to connect. Reconnecting... Reason: ${{ error: connection.error }}`)
        : resolve(msg("Reconnecting..."));
    case "connected":
      return resolve(msg({ context: "connection status" })`Connected`);
    case "unsupported":
      return resolve(msg("Client not supported"));
    case "error":
      return connection.error
        ? resolve(msg`Connection failed. Reason: ${{ error: connection.error }}`)
        : resolve(msg("Connection failed"));
  }
}

export function connectionStatusTitle(
  connection: EnvironmentConnectionPresentation,
  resolve: M = mFallback,
): string {
  if (connection.phase === "reconnecting" && connection.error) {
    return resolve(msg("Failed to connect. Reconnecting..."));
  }
  return connectionStatusText({ ...connection, error: null }, resolve);
}

export interface EnvironmentMcpUrl {
  readonly kind: ConnectionRouteKind;
  readonly url: string;
}

/**
 * One MCP URL per kind of network that reaches the environment. The route this device is
 * connected over wins its kind; elsewhere HTTPS wins, since MCP clients may refuse OAuth over
 * plain http off loopback. The relay is left out: an app cannot speak its encrypted tunnel.
 */
export function environmentMcpUrls(input: {
  readonly entry: ConnectionCatalogEntry;
  readonly connectedTarget?: ConnectionTarget | null | undefined;
  readonly directEndpoints?: ReadonlyArray<ServerDirectEndpoint> | undefined;
}): ReadonlyArray<EnvironmentMcpUrl> {
  const connectedRouteId = input.connectedTarget ? connectionRouteId(input.connectedTarget) : null;
  const routes = connectionRoutes(input.entry).flatMap((route) => {
    const kind = connectionRouteKind(route);
    const httpBaseUrl = routeHttpBaseUrl(route);
    const url = kind === "relay" || httpBaseUrl === null ? null : mcpUrlFromBase(httpBaseUrl);
    return url === null
      ? []
      : [{ kind, url, connected: connectionRouteId(route.target) === connectedRouteId }];
  });
  const reported = (input.directEndpoints ?? []).flatMap((endpoint) => {
    const url = mcpUrlFromBase(endpoint.httpBaseUrl);
    return url === null ? [] : [{ kind: endpoint.kind, url, connected: false }];
  });
  const rank = (candidate: (typeof routes)[number]) =>
    candidate.connected ? 0 : candidate.url.startsWith("https:") ? 1 : 2;
  const byKind = new Map<ConnectionRouteKind, string>();
  for (const { kind, url } of [...routes, ...reported].sort((a, b) => rank(a) - rank(b)))
    if (!byKind.has(kind)) byKind.set(kind, url);
  return Array.from(byKind, ([kind, url]) => ({ kind, url }));
}

function mcpUrlFromBase(httpBaseUrl: string): string | null {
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

export function connectionAddressLabel(url: string, resolve: M = mFallback): string {
  const name = relayName(url);
  return name === null ? url : resolve(msg`Relay · ${{ name }}`);
}

export function environmentConnectionAddress(
  input: {
    readonly entry: ConnectionCatalogEntry;
    readonly connectionState: EnvironmentConnectionPhase;
    readonly connectedTarget?: ConnectionTarget | null;
  },
  resolve: M = mFallback,
): string | null {
  if (input.entry.enabled && input.connectionState === "connected" && input.connectedTarget) {
    const activeId = connectionRouteId(input.connectedTarget);
    const route = connectionRoutes(input.entry).find(
      (candidate) => connectionRouteId(candidate.target) === activeId,
    );
    if (route !== undefined) {
      const label = connectionRouteLabelText(route, resolve);
      const address = connectionRouteAddress(route);
      return address === null ? label : `${label} · ${address}`;
    }
  }
  const savedAddress = connectionCatalogDisplayUrl(input.entry);
  return savedAddress === null ? null : connectionAddressLabel(savedAddress, resolve);
}
