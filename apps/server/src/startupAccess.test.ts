// oxlint-disable effecttsgo/node-builtin-import -- occupies ports with a real node:http server and a raw socket; node:os is type-only
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import type * as NodeOS from "node:os";

import { markTunnelSocket } from "./relay/tunnelPeer.ts";
import * as Logger from "effect/Logger";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ServerDirectEndpoint } from "@supaterm/contracts/server";
import * as HostProcess from "@supaterm/shared/HostProcess";
import { resolveBaseDir } from "./os-jank.ts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as HttpServer from "effect/http/HttpServer";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as TestClock from "effect/testing/TestClock";
import * as Layer from "effect/Layer";
import * as NetAddress from "effect/net/NetAddress";

import * as EnvironmentAuth from "./auth/EnvironmentAuth.ts";
import * as ServerConfig from "./config.ts";
import * as DirectEndpoints from "./environment/DirectEndpoints.ts";
import * as ServerEnvironment from "./environment/ServerEnvironment.ts";
import {
  acceptsPrivateNetworkConnection,
  closeNonPrivateNetworkConnections,
  headlessServeOutput,
  loopbackUrlHostForAddress,
  resolveHeadlessConnectionString,
  resolveLocalOrigin,
} from "./startupAccess.ts";

const ipv4 = (address: string, internal = false): NodeOS.NetworkInterfaceInfo => ({
  address,
  netmask: "255.255.255.0",
  family: "IPv4",
  mac: "00:00:00:00:00:00",
  internal,
  cidr: `${address}/24`,
});

it("prefers reachable IPv6 to link-local IPv4 for a dual-stack listener", () => {
  const interfaces = {
    ethernet: [
      ipv4("169.254.22.1"),
      {
        ...ipv4("fd00::1234"),
        family: "IPv6" as const,
        scopeid: 0,
        netmask: "ffff:ffff:ffff:ffff::",
        cidr: "fd00::1234/64",
      },
    ],
  };
  expect(resolveHeadlessConnectionString("::", 3773, { interfaces })).toBe(
    "http://[fd00::1234]:3773",
  );
  expect(resolveHeadlessConnectionString("0.0.0.0", 3773, { interfaces })).toBe(
    "http://169.254.22.1:3773",
  );
});

const privateConnection = (
  interfaces: ReturnType<typeof NodeOS.networkInterfaces>,
  platform: NodeJS.Platform = "linux",
) =>
  resolveHeadlessConnectionString("0.0.0.0", 3773, {
    privateEndpoints: DirectEndpoints.resolveBoundEndpoints({
      host: "0.0.0.0",
      port: 3773,
      platform,
      interfaces,
      privateNetworkOnly: true,
    }),
  });

it("resolves wildcard hosts to a concrete external interface when one is available", () => {
  const connectionString = resolveHeadlessConnectionString("0.0.0.0", 3773, {
    interfaces: { en0: [ipv4("192.168.1.42")], lo0: [ipv4("127.0.0.1", true)] },
  });

  expect(connectionString).toBe("http://192.168.1.42:3773");
});

it("skips public and container addresses for a private-network listener", () => {
  const interfaces = {
    eth0: [ipv4("203.0.113.7")],
    docker0: [ipv4("172.17.0.1")],
    bridge200: [ipv4("192.168.64.1")],
    eth1: [ipv4("10.0.0.5")],
  };

  expect(resolveHeadlessConnectionString("0.0.0.0", 3773, { interfaces })).toBe(
    "http://203.0.113.7:3773",
  );
  expect(privateConnection(interfaces)).toBe("http://10.0.0.5:3773");
  expect(privateConnection({ eth0: [ipv4("203.0.113.7")] })).toBe("http://127.0.0.1:3773");
});

it.effect("uses the same uplinked network for the pairing URL and route hints", () =>
  Effect.gen(function* () {
    const privateEndpoints = yield* DirectEndpoints.discoverBoundEndpoints({
      host: "0.0.0.0",
      port: 3773,
      platform: "linux",
      privateNetworkOnly: true,
      interfaces: {
        fhciowner: [ipv4("10.221.0.1")],
        tailscale0: [ipv4("100.90.1.2")],
        eth0: [ipv4("192.168.1.42")],
      },
    }).pipe(
      Effect.provideService(
        FileSystem.FileSystem,
        FileSystem.makeNoop({
          exists: (path) => Effect.succeed(path === "/sys/class/net/fhciowner/bridge"),
          readDirectory: () => Effect.succeed([]),
        }),
      ),
    );
    expect(privateEndpoints.map((item) => item.httpBaseUrl)).toEqual([
      "http://100.90.1.2:3773/",
      "http://192.168.1.42:3773/",
    ]);
    expect(resolveHeadlessConnectionString("0.0.0.0", 3773, { privateEndpoints })).toBe(
      "http://192.168.1.42:3773",
    );
  }),
);

it("pairs over a br-* host bridge only when no other LAN address exists", () => {
  expect(
    privateConnection({
      "br-3f2a1b4c5d6e": [ipv4("172.18.0.1")],
      "br-lan": [ipv4("192.168.10.20")],
    }),
  ).toBe("http://192.168.10.20:3773");
  expect(privateConnection({ "br-test": [ipv4("10.99.0.1")], eth0: [ipv4("192.168.1.42")] })).toBe(
    "http://192.168.1.42:3773",
  );
  expect(
    resolveHeadlessConnectionString("0.0.0.0", 3773, {
      interfaces: { "br-lan": [ipv4("192.168.10.20")], docker0: [ipv4("172.17.0.1")] },
    }),
  ).toBe("http://192.168.10.20:3773");
});

it("pairs over 198.18.0.0/15 TUN addresses only when no other external IPv4 exists", () => {
  const interfaces = {
    Mihomo: [ipv4("198.18.0.1")],
    utun40: [ipv4("198.19.2.2")],
    Ethernet: [ipv4("192.168.1.3")],
  };

  expect(resolveHeadlessConnectionString("0.0.0.0", 3773, { interfaces })).toBe(
    "http://192.168.1.3:3773",
  );
  expect(privateConnection(interfaces, "win32")).toBe("http://192.168.1.3:3773");
  expect(
    resolveHeadlessConnectionString("0.0.0.0", 3773, {
      interfaces: { Mihomo: [ipv4("198.18.0.1")] },
    }),
  ).toBe("http://198.18.0.1:3773");
  expect(resolveHeadlessConnectionString("198.18.0.1", 3773, { interfaces })).toBe(
    "http://198.18.0.1:3773",
  );
});

it("pairs over link-local addresses only when no other external address exists", () => {
  const ipv6 = (address: string): NodeOS.NetworkInterfaceInfo => ({
    ...ipv4(address),
    family: "IPv6",
    scopeid: 0,
  });
  const pair = (host: string, interfaces: Record<string, NodeOS.NetworkInterfaceInfo[]>) =>
    resolveHeadlessConnectionString(host, 3773, { interfaces });

  expect(
    pair("0.0.0.0", { "Ethernet 2": [ipv4("169.254.83.10")], "Wi-Fi": [ipv4("192.168.1.5")] }),
  ).toBe("http://192.168.1.5:3773");
  expect(pair("::", { eth0: [ipv6("fe80::1c2:3ff:fe04:506"), ipv6("2001:db8::5")] })).toBe(
    "http://[2001:db8::5]:3773",
  );
  // An IPv4 listener cannot serve the IPv6 address, so the link-local IPv4 one still wins.
  expect(pair("0.0.0.0", { eth0: [ipv4("169.254.83.10"), ipv6("2001:db8::5")] })).toBe(
    "http://169.254.83.10:3773",
  );
});

it("names the bound loopback address instead of localhost", () => {
  const options = { interfaces: {} };
  expect(resolveHeadlessConnectionString(undefined, 3773, options)).toBe("http://127.0.0.1:3773");
  expect(resolveHeadlessConnectionString("::", 3773, options)).toBe("http://[::1]:3773");
  expect(resolveLocalOrigin(undefined, 3773)).toBe("http://127.0.0.1:3773");
  expect(resolveLocalOrigin("0.0.0.0", 3773)).toBe("http://127.0.0.1:3773");
  expect(resolveLocalOrigin("[::]", 3773)).toBe("http://[::1]:3773");
  expect(resolveLocalOrigin("192.168.1.42", 3773)).toBe("http://192.168.1.42:3773");
});

describe("acceptsPrivateNetworkConnection", () => {
  const accepts = (localAddress: string | undefined, remoteAddress: string | undefined) =>
    acceptsPrivateNetworkConnection({ localAddress, remoteAddress });

  it("serves loopback, LAN, and tailnet clients", () => {
    expect(accepts("127.0.0.1", "127.0.0.1")).toBe(true);
    expect(accepts("::ffff:192.168.1.20", "::ffff:192.168.1.31")).toBe(true);
    expect(accepts("100.101.102.103", "100.90.1.2")).toBe(true);
  });

  it("closes connections from or to a public address", () => {
    expect(accepts("172.31.4.10", "203.0.113.7")).toBe(false);
    expect(accepts("203.0.113.7", "192.168.1.31")).toBe(false);
    expect(accepts("169.254.10.1", "169.254.10.2")).toBe(false);
    expect(accepts(undefined, "192.168.1.31")).toBe(false);
  });
});

describe("closeNonPrivateNetworkConnections", () => {
  it.effect("logs the local and remote address of a connection it closes", () =>
    Effect.gen(function* () {
      const warnings: Array<Logger.Options<unknown>> = [];
      const server = NodeHttp.createServer();
      yield* closeNonPrivateNetworkConnections(server).pipe(
        Effect.provide(
          Logger.layer([Logger.make((entry) => warnings.push(entry))], {
            mergeWithExisting: false,
          }),
        ),
      );

      const tunnel = new NodeNet.Socket();
      markTunnelSocket(tunnel, { transport: "relay" });
      server.emit("connection", tunnel);
      expect(tunnel.destroyed).toBe(false);
      tunnel.destroy();
      const socket = new NodeNet.Socket();
      server.emit("connection", socket);

      expect(socket.destroyed).toBe(true);
      expect(warnings.map((entry) => entry.logLevel)).toEqual(["Warn"]);
      const line = Logger.formatLogFmt.log(warnings[0]!);
      expect(line).toMatch(/localAddress\W+undefined/);
      expect(line).toMatch(/remoteAddress\W+undefined/);
    }),
  );
});

describe("headlessServeOutput", () => {
  const output = (
    serviceManaged: boolean,
    baseDir?: string,
    serve?: {
      published: boolean;
      resolve: () => Effect.Effect<ReadonlyArray<ServerDirectEndpoint>>;
    },
  ) =>
    Effect.gen(function* () {
      let issued = 0;
      const text = yield* headlessServeOutput({
        serviceManaged,
        tailscalePublished: serve?.published ?? false,
      }).pipe(
        Effect.updateService(ServerConfig.ServerConfig, (config) => ({
          ...config,
          baseDir: baseDir ?? config.baseDir,
          tailscaleServeEnabled: serve !== undefined,
        })),
        Effect.provide(
          Layer.mergeAll(
            Layer.mock(EnvironmentAuth.EnvironmentAuth)({
              issueStartupPairingCredential: () =>
                Effect.sync(() => {
                  issued += 1;
                  return {
                    id: "startup",
                    credential: "FIXTURECODE1",
                    expiresAt: DateTime.makeUnsafe("2026-01-01T00:05:00Z"),
                  };
                }),
            }),
            Layer.mock(ServerEnvironment.ServerEnvironmentIdentity)({
              getEnvironmentId: Effect.succeed(EnvironmentId.make("environment-startup-test")),
            }),
            Layer.mock(DirectEndpoints.DirectEndpoints)({
              resolve: serve?.resolve ?? (() => Effect.succeed([])),
            }),
            Layer.mock(HttpServer.HttpServer)({
              address: NetAddress.inetAddressFromIpStringUnsafe("127.0.0.1", 3773),
            }),
            NodeServices.layer,
            ServerConfig.layerTest(process.cwd(), { prefix: "supaterm-startup-access-test-" }).pipe(
              Layer.provide(NodeServices.layer),
            ),
          ),
        ),
      );
      return { text, issued };
    });

  it.effect("prints pairing details for a server run in a terminal", () =>
    Effect.gen(function* () {
      const { text, issued } = yield* output(false);
      expect(issued).toBe(1);
      expect(text).toContain("Token: FIXTURECODE1");
      expect(text).toContain("#token=FIXTURECODE1");
    }),
  );

  it.effect(
    "prints the verified Serve HTTPS address and pairs through it after certificate setup",
    () =>
      Effect.gen(function* () {
        const firstProbe = yield* Deferred.make<void>();
        const fiber = yield* output(false, undefined, {
          published: true,
          resolve: () =>
            Effect.gen(function* () {
              if (yield* Deferred.succeed(firstProbe, undefined)) return [];
              return [
                { kind: "lan" as const, httpBaseUrl: "http://192.168.1.2:3773/" },
                { kind: "tailnet" as const, httpBaseUrl: "https://host.tail.ts.net:8443/" },
              ];
            }),
        }).pipe(Effect.forkChild);
        yield* Deferred.await(firstProbe);
        yield* TestClock.adjust("1 second");
        const { text, issued } = yield* Fiber.join(fiber);
        expect(issued).toBe(1);
        expect(text).toContain("Connection string: https://host.tail.ts.net:8443\n");
        expect(text).toContain("Pairing URL: https://host.tail.ts.net:8443/");
        expect(text).not.toContain("plain HTTP");
      }),
  );

  it.effect("falls back without retries when Serve could not publish", () =>
    Effect.gen(function* () {
      const { text } = yield* output(false, undefined, {
        published: false,
        resolve: () =>
          Effect.succeed([{ kind: "tailnet" as const, httpBaseUrl: "http://100.90.1.2:3773/" }]),
      });
      expect(text).toContain("Connection string: http://127.0.0.1:3773");
    }),
  );

  it.effect("prints the address and the pair command for the background service", () =>
    Effect.gen(function* () {
      const { text, issued } = yield* output(true, yield* resolveBaseDir(undefined));
      expect(issued).toBe(0);
      expect(text).not.toContain("oken");
      expect(text).toBe(
        [
          "Supaterm server is ready.",
          "Connection string: http://127.0.0.1:3773",
          "Run `supaterm pair` on this machine to connect a device.",
          "",
        ].join("\n"),
      );
    }).pipe(
      Effect.provide(NodeServices.layer),
      Effect.provideService(HostProcess.HomeDirectory, "/home/tester"),
    ),
  );
  it.effect(
    "names the service's Supaterm home in the pair command when it is not the default",
    () =>
      Effect.gen(function* () {
        const { text } = yield* output(true, "/srv/supaterm home");
        expect(text).toContain(
          "Run `supaterm pair --base-dir '/srv/supaterm home'` on this machine",
        );
      }).pipe(Effect.provideService(HostProcess.HomeDirectory, "/home/tester")),
  );
});

it("targets the bound interface when the listener binds a specific address", () => {
  const hostFor = (ip: string) =>
    loopbackUrlHostForAddress(NetAddress.inetAddressFromIpStringUnsafe(ip, 3773));

  expect(hostFor("0.0.0.0")).toBe("127.0.0.1");
  expect(hostFor("::")).toBe("127.0.0.1");
  expect(hostFor("::1")).toBe("[::1]");
  expect(hostFor("127.0.0.1")).toBe("127.0.0.1");
  expect(hostFor("127.0.0.2")).toBe("127.0.0.2");
  expect(hostFor("100.101.102.103")).toBe("100.101.102.103");
});
