import * as NodeOS from "node:os";

import {
  formatHostForUrl,
  isBenchmarkingAddressHost,
  isWildcardHost,
} from "@supaterm/shared/hostClassification";
import { QrCode } from "@supaterm/shared/qrCode";
import { buildPairingAppLink, buildPairingUrl } from "@supaterm/shared/remote";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Effect from "effect/Effect";
import { HttpServer } from "effect/http";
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

export const loopbackUrlHostForAddress = (address: NetAddress.InetAddress): string =>
  NetAddress.isUnspecified(address.address)
    ? "127.0.0.1"
    : NetAddress.formatUrlHostString(NetAddress.formatIp(address.address));

const normalizeHost = (host: string): string =>
  host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;

const isIpv4Family = (family: string | number): boolean => family === "IPv4" || family === 4;

const isIpv6Family = (family: string | number): boolean => family === "IPv6" || family === 6;

// A startup URL names the address the server bound; `localhost` can resolve to the other
// address family, where this server is not listening.
const loopbackAddressFor = (host: string | undefined): string =>
  host !== undefined && normalizeHost(host) === "::" ? "::1" : "127.0.0.1";

/** The origin a browser on this machine uses to reach a server bound to `host`. */
export const resolveLocalOrigin = (host: string | undefined, port: number): string =>
  `http://${formatHostForUrl(host && !isWildcardHost(host) ? normalizeHost(host) : loopbackAddressFor(host))}:${port}`;

const resolveHeadlessConnectionHost = (
  host: string | undefined,
  interfaces: NetworkInterfacesMap = NodeOS.networkInterfaces(),
): string => {
  if (!host) {
    return loopbackAddressFor(host);
  }

  if (!isWildcardHost(host)) {
    return normalizeHost(host);
  }

  const interfaceEntries = Object.values(interfaces).flatMap((entries) => entries ?? []);
  const eligibleIpv4Entries = interfaceEntries.filter(
    (entry) => !entry.internal && isIpv4Family(entry.family),
  );
  // Proxy TUN adapters use 198.18.0.0/15 for fake-IP routing; use one only when nothing else is
  // external, since falling back to loopback would point the scanning device at itself.
  const externalIpv4 =
    eligibleIpv4Entries.find((entry) => !isBenchmarkingAddressHost(entry.address)) ??
    eligibleIpv4Entries[0];
  if (externalIpv4) {
    return externalIpv4.address;
  }

  const externalIpv6 = interfaceEntries.find(
    (entry) => !entry.internal && isIpv6Family(entry.family),
  );
  return externalIpv6 ? normalizeHost(externalIpv6.address) : loopbackAddressFor(host);
};

export const resolveHeadlessConnectionString = (
  host: string | undefined,
  port: number,
  interfaces: NetworkInterfacesMap = NodeOS.networkInterfaces(),
): string => {
  const connectionHost = resolveHeadlessConnectionHost(host, interfaces);
  return `http://${formatHostForUrl(connectionHost)}:${port}`;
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
    ...(isLoopbackHost(new URL(accessInfo.connectionString).hostname)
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

const resolveServeConnectionString = Effect.gen(function* () {
  const serverConfig = yield* ServerConfig.ServerConfig;
  const httpServer = yield* HttpServer.HttpServer;
  return resolveHeadlessConnectionString(
    serverConfig.host,
    resolveListeningPort(httpServer.address, serverConfig.port),
  );
});

const issueHeadlessServeAccessInfo = Effect.fn("issueHeadlessServeAccessInfo")(function* () {
  const serverAuth = yield* EnvironmentAuth.EnvironmentAuth;
  const environment = yield* ServerEnvironment.ServerEnvironmentIdentity;
  const endpoints = yield* DirectEndpoints.DirectEndpoints;
  const connectionString = yield* resolveServeConnectionString;
  const issued = yield* serverAuth.issueStartupPairingCredential();

  return {
    connectionString,
    token: issued.credential,
    pairingUrl: buildPairingUrl(connectionString, issued.credential, {
      environmentId: yield* environment.getEnvironmentId,
      routes: (yield* endpoints.resolve()).map((endpoint) => endpoint.httpBaseUrl),
    }),
  } satisfies HeadlessServeAccessInfo;
});

/**
 * What `supaterm serve` prints once it is ready. A terminal gets pairing details. The background
 * service's output is its log file, so it gets the address and the command that pairs a device.
 */
export const headlessServeOutput = Effect.fn("headlessServeOutput")(function* (options: {
  readonly serviceManaged: boolean;
}) {
  if (!options.serviceManaged) {
    return formatHeadlessServeOutput(yield* issueHeadlessServeAccessInfo());
  }
  const { baseDir } = yield* ServerConfig.ServerConfig;
  const pairCommand =
    baseDir === (yield* resolveBaseDir(undefined))
      ? "supaterm pair"
      : `supaterm pair --base-dir ${hostShellWord(yield* HostProcess.Platform, baseDir)}`;
  return [
    "Supaterm server is ready.",
    `Connection string: ${yield* resolveServeConnectionString}`,
    `Run \`${pairCommand}\` on this machine to connect a device.`,
    "",
  ].join("\n");
});
