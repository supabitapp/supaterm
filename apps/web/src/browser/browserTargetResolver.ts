import { AuthTerminalOperateScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ExecutionEnvironmentCapabilities } from "@supaterm/contracts/environment";
import { allowsPreviewTunnel, type ManagedPolicySummary } from "@supaterm/contracts/managedPolicy";
import type {
  BrowserNavigationTarget,
  PreviewUrlResolution,
} from "@supaterm/contracts/previewAutomation";
import type { ServerSettings } from "@supaterm/contracts/settings";
import { markedTextEnglish, type MarkedText } from "@supaterm/client-runtime/errors";
import { msg } from "gt-react";
import * as Schema from "effect/Schema";
import { isLoopbackHost, normalizePreviewUrl } from "@supaterm/shared/preview";
import {
  isLocalLoopbackHost,
  isPrivateNetworkHost,
  isWildcardHost,
} from "@supaterm/shared/hostClassification";

import type { ConnectionTarget } from "@supaterm/client-runtime/connection";

import { isDesktopLocalConnectionTarget } from "~/connection/desktopLocal";
import { isElectron } from "~/env";
import {
  readEnvironmentServerConfig,
  readEnvironmentSupportsServerBrowser,
} from "~/state/entities";

import { readEnvironmentScope, readPreparedConnection } from "~/state/session";

export { normalizeHostname, isLocalLoopbackHost } from "@supaterm/shared/hostClassification";

export class RelayHostBrowserUnavailableError extends Schema.TaggedError<RelayHostBrowserUnavailableError>()(
  "RelayHostBrowserUnavailableError",
  {},
) {
  override get message(): string {
    return markedTextEnglish(this.i18nMessage);
  }

  get i18nMessage(): MarkedText {
    return [msg("Relay port previews require browser support on the host.")];
  }
}

export const isRelayHostBrowserUnavailableError = Schema.is(RelayHostBrowserUnavailableError);

const readEnvironmentUrl = (environmentId: EnvironmentId): URL => {
  const connection = readPreparedConnection(environmentId);
  if (!connection) throw new Error(`Environment ${environmentId} is not connected.`);
  if (connection.connectionMethod === "relay") {
    if (!readEnvironmentSupportsServerBrowser(environmentId))
      throw new RelayHostBrowserUnavailableError();
    return new URL("http://127.0.0.1");
  }
  return new URL(connection.httpBaseUrl);
};

const resolveEnvironmentPortTarget = (
  environmentId: EnvironmentId,
  target: Extract<BrowserNavigationTarget, { readonly kind: "environment-port" }>,
  environmentUrl: URL,
  requestedUrl?: string,
  sourceUrl?: URL,
): PreviewUrlResolution => {
  if (!isPrivateNetworkHost(environmentUrl.hostname)) {
    throw new Error(
      "This environment port needs the planned authenticated preview gateway; its server address is not directly private-network reachable.",
    );
  }
  const protocol = target.protocol ?? "http";
  const path = target.path?.startsWith("/") ? target.path : `/${target.path ?? ""}`;
  const normalizedEnvironmentHost = environmentUrl.hostname.replace(/^\[|\]$/g, "");
  // Keep explicit loopback hosts on web; fall back to localhost so Chromium reaches IPv4 or IPv6.
  const resolvedHost = isLocalLoopbackHost(normalizedEnvironmentHost)
    ? !isElectron && sourceUrl && isLocalLoopbackHost(sourceUrl.hostname)
      ? sourceUrl.hostname
      : "localhost"
    : normalizedEnvironmentHost.includes(":")
      ? `[${normalizedEnvironmentHost}]`
      : normalizedEnvironmentHost;
  const resolved = sourceUrl
    ? new URL(sourceUrl)
    : new URL(path, `${protocol}://${resolvedHost}:${target.port}`);
  if (sourceUrl) {
    resolved.hostname = resolvedHost;
    resolved.port = String(target.port);
  }
  return {
    requestedUrl: requestedUrl ?? `${protocol}://localhost:${target.port}${path}`,
    resolvedUrl: resolved.toString(),
    resolutionKind: isLocalLoopbackHost(normalizedEnvironmentHost)
      ? "direct"
      : "direct-private-network",
    environmentId,
  };
};

// Loopback servers on the desktop's own primary and WSL backends answer on this machine's localhost.
const reachesEnvironmentLoopback = (target: ConnectionTarget): boolean =>
  isElectron &&
  (target._tag === "PrimaryConnectionTarget" || isDesktopLocalConnectionTarget(target));

/** Desktop carries every other environment's loopback traffic through the preview tunnel. */
export const tunnelsEnvironmentLoopback = (target: ConnectionTarget | undefined): boolean =>
  isElectron && !(target !== undefined && reachesEnvironmentLoopback(target));

/** Whether the desktop may load the environment's localhost through its tunnel, not at its address. */
export const loopbackTunnelUsable = (environment: {
  readonly target: ConnectionTarget | undefined;
  readonly serverConfig:
    | {
        readonly environment: {
          readonly capabilities: Pick<ExecutionEnvironmentCapabilities, "previewTunnelSetting">;
        };
        readonly settings: Pick<ServerSettings, "enablePreviewTunnel">;
        readonly managedPolicy?: ManagedPolicySummary | undefined;
      }
    | null
    | undefined;
  readonly canOperateTerminal: boolean;
}): boolean =>
  tunnelsEnvironmentLoopback(environment.target) &&
  environment.canOperateTerminal &&
  environment.serverConfig?.environment.capabilities.previewTunnelSetting === true &&
  allowsPreviewTunnel(environment.serverConfig);

const resolveLoopbackUrlOrThrow = (
  environmentId: EnvironmentId,
  rawUrl: string,
  tunnelled: boolean,
): string => {
  const normalizedUrl = normalizePreviewUrl(rawUrl);
  const parsed = new URL(normalizedUrl);
  const host = parsed.hostname;
  if (tunnelled || (!isLoopbackHost(host) && !isWildcardHost(host))) return normalizedUrl;
  const target = readPreparedConnection(environmentId)?.target;
  if (target && reachesEnvironmentLoopback(target)) return normalizedUrl;
  return resolveEnvironmentPortTarget(
    environmentId,
    {
      kind: "environment-port",
      port: Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80)),
      protocol: parsed.protocol === "https:" ? "https" : "http",
      path: `${parsed.pathname}${parsed.search}${parsed.hash}`,
    },
    readEnvironmentUrl(environmentId),
    rawUrl,
    parsed,
  ).resolvedUrl;
};

const resolveLoopbackUrl = (
  environmentId: EnvironmentId,
  rawUrl: string,
  tunnelled: boolean,
  options?: { readonly requireReachable: boolean },
): string => {
  try {
    return resolveLoopbackUrlOrThrow(environmentId, rawUrl, tunnelled);
  } catch (error) {
    if (options?.requireReachable && isRelayHostBrowserUnavailableError(error)) throw error;
    return rawUrl;
  }
};

/** The URL an in-app tab loads. A tunnelled desktop webview keeps localhost; its partition reaches the environment. */
export const resolveDiscoveredServerUrl = (
  environmentId: EnvironmentId,
  rawUrl: string,
  options?: { readonly requireReachable: boolean },
): string =>
  resolveLoopbackUrl(
    environmentId,
    rawUrl,
    loopbackTunnelUsable({
      target: readPreparedConnection(environmentId)?.target,
      serverConfig: readEnvironmentServerConfig(environmentId),
      canOperateTerminal: readEnvironmentScope(environmentId, AuthTerminalOperateScope),
    }),
    options,
  );

/** The URL for the system browser, which has no tunnel and needs an address it can reach itself. */
export const resolveExternalServerUrl = (environmentId: EnvironmentId, rawUrl: string): string =>
  resolveLoopbackUrl(environmentId, rawUrl, false);

export function loopbackWebPort(url: string): number | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!isLoopbackHost(parsed.hostname) && !isWildcardHost(parsed.hostname)) return null;
    return Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));
  } catch {
    return null;
  }
}

export const isRelayLoopbackLink = (environmentId: EnvironmentId | null, url: string): boolean =>
  environmentId !== null &&
  loopbackWebPort(url) !== null &&
  readPreparedConnection(environmentId)?.connectionMethod === "relay";

export const resolveReachableExternalServerUrl = (
  environmentId: EnvironmentId,
  url: string,
): string => {
  if (isRelayLoopbackLink(environmentId, url)) throw new RelayHostBrowserUnavailableError();
  return resolveLoopbackUrlOrThrow(environmentId, url, false);
};
