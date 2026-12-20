import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId } from "@supaterm/contracts";
import * as HostProcess from "@supaterm/shared/HostProcess";
import { resolveBaseDir } from "./os-jank.ts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { HttpServer } from "effect/http";
import * as Layer from "effect/Layer";
import * as NetAddress from "effect/net/NetAddress";

import * as EnvironmentAuth from "./auth/EnvironmentAuth.ts";
import * as ServerConfig from "./config.ts";
import * as DirectEndpoints from "./environment/DirectEndpoints.ts";
import * as ServerEnvironment from "./environment/ServerEnvironment.ts";
import {
  headlessServeOutput,
  loopbackUrlHostForAddress,
  resolveHeadlessConnectionString,
  resolveLocalOrigin,
} from "./startupAccess.ts";

it("resolves wildcard hosts to a concrete external interface when one is available", () => {
  const connectionString = resolveHeadlessConnectionString("0.0.0.0", 3773, {
    en0: [
      {
        address: "192.168.1.42",
        netmask: "255.255.255.0",
        family: "IPv4",
        mac: "00:00:00:00:00:00",
        internal: false,
        cidr: "192.168.1.42/24",
      },
    ],
    lo0: [
      {
        address: "127.0.0.1",
        netmask: "255.0.0.0",
        family: "IPv4",
        mac: "00:00:00:00:00:00",
        internal: true,
        cidr: "127.0.0.1/8",
      },
    ],
  });

  expect(connectionString).toBe("http://192.168.1.42:3773");
});

it("pairs over 198.18.0.0/15 TUN addresses only when no other external IPv4 exists", () => {
  const ipv4 = (address: string) => ({
    address,
    netmask: "255.255.255.0",
    family: "IPv4" as const,
    mac: "00:00:00:00:00:00",
    internal: false,
    cidr: `${address}/24`,
  });
  const interfaces = {
    Mihomo: [ipv4("198.18.0.1")],
    utun40: [ipv4("198.19.2.2")],
    Ethernet: [ipv4("192.168.1.3")],
  };

  expect(resolveHeadlessConnectionString("0.0.0.0", 3773, interfaces)).toBe(
    "http://192.168.1.3:3773",
  );
  expect(resolveHeadlessConnectionString("0.0.0.0", 3773, { Mihomo: [ipv4("198.18.0.1")] })).toBe(
    "http://198.18.0.1:3773",
  );
  expect(resolveHeadlessConnectionString("198.18.0.1", 3773, interfaces)).toBe(
    "http://198.18.0.1:3773",
  );
});

it("names the bound loopback address instead of localhost", () => {
  expect(resolveHeadlessConnectionString(undefined, 3773, {})).toBe("http://127.0.0.1:3773");
  expect(resolveHeadlessConnectionString("::", 3773, {})).toBe("http://[::1]:3773");
  expect(resolveLocalOrigin(undefined, 3773)).toBe("http://127.0.0.1:3773");
  expect(resolveLocalOrigin("0.0.0.0", 3773)).toBe("http://127.0.0.1:3773");
  expect(resolveLocalOrigin("[::]", 3773)).toBe("http://[::1]:3773");
  expect(resolveLocalOrigin("192.168.1.42", 3773)).toBe("http://192.168.1.42:3773");
});

describe("headlessServeOutput", () => {
  const output = (serviceManaged: boolean, baseDir?: string) =>
    Effect.gen(function* () {
      let issued = 0;
      const text = yield* headlessServeOutput({ serviceManaged }).pipe(
        Effect.updateService(ServerConfig.ServerConfig, (config) => ({
          ...config,
          baseDir: baseDir ?? config.baseDir,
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
              resolve: () => Effect.succeed([]),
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
