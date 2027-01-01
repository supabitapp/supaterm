// oxlint-disable effecttsgo/node-builtin-import -- The private-network gate guards the node:http server.
import type * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import type { ServerDirectEndpoint } from "@supaterm/contracts/server";
import { tunnelTransportOfSocket } from "./relay/tunnelPeer.ts";
import * as Clock from "effect/Clock";
import * as NodeOS from "node:os";

import {
  formatHostForUrl,
  isBenchmarkingAddressHost,
  isPrivateNetworkHost,
  isSharedAddressSpaceHost,
  isWildcardHost,
} from "@supaterm/shared/hostClassification";
import { QrCode } from "@supaterm/shared/qrCode";
import { buildPairingAppLink, buildPairingUrl } from "@supaterm/shared/remote";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as HttpServer from "effect/http/HttpServer";
import * as NetAddress from "effect/net/NetAddress";

import * as ServerConfig from "./config.ts";
import * as EnvironmentAuth from "./auth/EnvironmentAuth.ts";
import { hostShellWord } from "./cli/invocation.ts";
import * as DirectEndpoints from "./environment/DirectEndpoints.ts";
import * as ServerEnvironment from "./environment/ServerEnvironment.ts";
import { resolveBaseDir } from "./os-jank.ts";

export interface HeadlessServeAccessInfo {
  readonly connectionString: string;
  readonly token: string;
  readonly pairingUrl: string;
}

type NetworkInterfacesMap = ReturnType<typeof NodeOS.networkInterfaces>;

export const isLoopbackHost = (host: string | undefined): boolean => {
  if (!host || host.length === 0) {
    return true;
  }

  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "[::1]" ||
    host.startsWith("127.")
  );
};

export const isPrivateNetworkAddress = (address: string): boolean =>
  NodeNet.isIPv4(address) && !address.startsWith("169.254.") && isPrivateNetworkHost(address);

export const acceptsPrivateNetworkConnection = (socket: {
  readonly localAddress?: string | undefined;
  readonly remoteAddress?: string | undefined;
}): boolean =>
  [socket.localAddress, socket.remoteAddress].every(
    (address) => address !== undefined && isPrivateNetworkAddress(address.replace(/^::ffff:/i, "")),
  );

const CLOSED_CONNECTION_LOG_INTERVAL_NANOS = 60_000_000_000n;

export const closeNonPrivateNetworkConnections = Effect.fnUntraced(function* (
  server: NodeHttp.Server,
) {
  const runSync = Effect.runSyncWith(yield* Effect.context<never>());
  let nextLogAt: bigint | undefined;
  let closedSinceLastLog = 0;
  server.on("connection", (socket) => {
    if (tunnelTransportOfSocket(socket) !== undefined || acceptsPrivateNetworkConnection(socket))
      return;

    const addresses = { localAddress: socket.localAddress, remoteAddress: socket.remoteAddress };
    socket.destroy();
    runSync(
      Effect.gen(function* () {
        const now = yield* Clock.monotonicTimeNanos;
        if (nextLogAt !== undefined && now < nextLogAt) {
          closedSinceLastLog += 1;
          return;
        }
        nextLogAt = now + CLOSED_CONNECTION_LOG_INTERVAL_NANOS;
        yield* Effect.logWarning("closed a connection outside the private network", {
          ...addresses,
          ...(closedSinceLastLog > 0 ? { closedSinceLastLog } : {}),
        });
        closedSinceLastLog = 0;
      }),
    );
  });
});

export const loopbackUrlHostForAddress = (address: NetAddress.InetAddress): string =>
  NetAddress.isUnspecified(address.address)
    ? "127.0.0.1"
    : NetAddress.formatUrlHostString(NetAddress.formatIp(address.address));

const normalizeHost = (host: string): string =>
  host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;

const isLinkLocalAddress = (address: string): boolean =>
  address.startsWith("169.254.") || /^fe[89ab][\da-f]:/iu.test(address);

const isIpv4Family = (family: string | number): boolean => family === "IPv4" || family === 4;

const isIpv6Family = (family: string | number): boolean => family === "IPv6" || family === 6;

// A startup URL names the address the server bound; `localhost` can resolve to the other
// address family, where this server is not listening.
const loopbackAddressFor = (host: string | undefined): string =>
  host !== undefined && normalizeHost(host) === "::" ? "::1" : "127.0.0.1";

/** The origin a browser on this machine uses to reach a server bound to `host`. */
export const resolveLocalOrigin = (host: string | undefined, port: number): string =>
  `http://${formatHostForUrl(host && !isWildcardHost(host) ? normalizeHost(host) : loopbackAddressFor(host))}:${port}`;

export const resolveHeadlessConnectionString = (
  host: string | undefined,
  port: number,
  options: {
    readonly interfaces?: NetworkInterfacesMap;
    readonly privateEndpoints?: ReadonlyArray<ServerDirectEndpoint> | undefined;
  },
): string => {
  if (!host || !isWildcardHost(host)) return resolveLocalOrigin(host, port);
  if (options.privateEndpoints !== undefined) {
    const addresses = options.privateEndpoints.flatMap(({ httpBaseUrl }) =>
      httpBaseUrl.startsWith("http://") ? [new URL(httpBaseUrl).hostname] : [],
    );
    const routable = addresses.filter(
      (value) => !isBenchmarkingAddressHost(value) && !isLinkLocalAddress(normalizeHost(value)),
    );
    const address =
      routable.find((value) => !isSharedAddressSpaceHost(value)) ?? routable[0] ?? addresses[0];
    return resolveLocalOrigin(address ?? host, port);
  }
  const entries = Object.values(options.interfaces ?? NodeOS.networkInterfaces()).flatMap(
    (entry) => entry ?? [],
  );
  const ipv4 = entries.filter((entry) => !entry.internal && isIpv4Family(entry.family));
  const ipv6 = entries.filter((entry) => !entry.internal && isIpv6Family(entry.family));
  const external =
    ipv4.find(
      (entry) => !isBenchmarkingAddressHost(entry.address) && !isLinkLocalAddress(entry.address),
    ) ??
    (normalizeHost(host) === "::"
      ? ipv6.find((entry) => !isLinkLocalAddress(entry.address))
      : undefined) ??
    ipv4[0] ??
    ipv6[0];
  return resolveLocalOrigin(external?.address ?? host, port);
};

const resolveListeningPort = (address: unknown, fallbackPort: number): number => {
  if (
    typeof address === "object" &&
    address !== null &&
    "port" in address &&
    typeof address.port === "number"
  ) {
    return address.port;
  }
  return fallbackPort;
};

export const renderTerminalQrCode = (value: string, margin = 2): string => {
  const qrCode = QrCode.encodeText(value, QrCode.Ecc.MEDIUM);
  const rows: Array<string> = [];
  const isDark = (x: number, y: number): boolean =>
    x >= 0 && x < qrCode.size && y >= 0 && y < qrCode.size && qrCode.getModule(x, y);

  for (let y = -margin; y < qrCode.size + margin; y += 2) {
    let row = "";

    for (let x = -margin; x < qrCode.size + margin; x += 1) {
      const topDark = isDark(x, y);
      const bottomDark = isDark(x, y + 1);

      row += topDark ? (bottomDark ? "█" : "▀") : bottomDark ? "▄" : " ";
    }

    rows.push(row);
  }

  return rows.join("\n");
};

const formatHeadlessServeOutput = (accessInfo: HeadlessServeAccessInfo): string =>
  [
    "Supaterm server is ready.",
    `Connection string: ${accessInfo.connectionString}`,
    `Token: ${accessInfo.token}`,
    `Pairing URL: ${accessInfo.pairingUrl}`,
    `App link: ${buildPairingAppLink(accessInfo.pairingUrl)}`,
    ...(accessInfo.connectionString.startsWith("https://") ||
    isLoopbackHost(new URL(accessInfo.connectionString).hostname)
      ? []
      : [
          "",
          "Warning: this address uses plain HTTP. Anyone on the same network can read the",
          "token and control this machine. Use it over a VPN or tailnet you trust.",
        ]),
    "",
    renderTerminalQrCode(accessInfo.pairingUrl),
    "",
  ].join("\n");

const resolveServeConnectionString = Effect.fn("resolveServeConnectionString")(function* (
  endpoints?: ReadonlyArray<ServerDirectEndpoint>,
) {
  const config = yield* ServerConfig.ServerConfig;
  const httpServer = yield* HttpServer.HttpServer;
  const privateEndpoints = config.privateNetworkOnly
    ? (endpoints ?? (yield* (yield* DirectEndpoints.DirectEndpoints).resolveAvailable()))
    : undefined;
  return resolveHeadlessConnectionString(
    config.host,
    resolveListeningPort(httpServer.address, config.port),
    { privateEndpoints },
  );
});

const issueHeadlessServeAccessInfo = Effect.fn("issueHeadlessServeAccessInfo")(function* (
  tailscalePublished: boolean,
) {
  const serverAuth = yield* EnvironmentAuth.EnvironmentAuth;
  const environment = yield* ServerEnvironment.ServerEnvironmentIdentity;
  const discovery = yield* DirectEndpoints.DirectEndpoints;
  const serveEnabled = (yield* ServerConfig.ServerConfig).tailscaleServeEnabled;
  let endpoints = yield* discovery.resolve();
  let servedOrigin: string | undefined;
  if (serveEnabled && tailscalePublished) {
    for (let attempt = 0; attempt < 5; attempt++) {
      if (attempt > 0) {
        yield* Effect.sleep("1 second");
        endpoints = yield* discovery.resolve();
      }
      const served = endpoints.find(
        (endpoint) => endpoint.kind === "tailnet" && endpoint.httpBaseUrl.startsWith("https://"),
      );
      if (served) {
        servedOrigin = new URL(served.httpBaseUrl).origin;
        break;
      }
    }
  }
  const connectionString = servedOrigin ?? (yield* resolveServeConnectionString(endpoints));
  const issued = yield* serverAuth.issueStartupPairingCredential();

  return {
    connectionString,
    token: issued.credential,
    pairingUrl: buildPairingUrl(connectionString, issued.credential, {
      environmentId: yield* environment.getEnvironmentId,
      routes: endpoints.map((endpoint) => endpoint.httpBaseUrl),
    }),
  } satisfies HeadlessServeAccessInfo;
});

/**
 * What `supaterm serve` prints once it is ready. A terminal gets pairing details. The background
 * service's output is its log file, so it gets the address and the command that pairs a device.
 */
export const headlessServeOutput = Effect.fn("headlessServeOutput")(function* (options: {
  readonly serviceManaged: boolean;
  readonly tailscalePublished?: boolean;
}) {
  if (!options.serviceManaged) {
    return formatHeadlessServeOutput(
      yield* issueHeadlessServeAccessInfo(options.tailscalePublished ?? false),
    );
  }
  const { baseDir } = yield* ServerConfig.ServerConfig;
  const pairCommand =
    baseDir === (yield* resolveBaseDir(undefined))
      ? "supaterm pair"
      : `supaterm pair --base-dir ${hostShellWord(yield* HostProcess.Platform, baseDir)}`;
  return [
    "Supaterm server is ready.",
    `Connection string: ${yield* resolveServeConnectionString()}`,
    `Run \`${pairCommand}\` on this machine to connect a device.`,
    "",
  ].join("\n");
});
