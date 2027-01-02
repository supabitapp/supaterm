import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { DesktopDiscoveredSshHost } from "@supaterm/contracts/ipc";
import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";

import {
  BearerConnectionProfile,
  type ConnectionCatalogEntry,
  type ConnectionRoute,
} from "./catalog.ts";
import {
  BearerConnectionTarget,
  ConnectionTransientError,
  type SupervisorConnectionState,
} from "./model.ts";
import {
  connectionCatalogDisplayUrl,
  distinctRelayLabels,
  environmentConnectionDetails,
  environmentMcpAddresses,
  environmentMcpUrl,
  localEnvironmentMcpUrl,
  presentConnectionState,
  unsavedSshHosts,
} from "./presentation.ts";

const environmentConnectionAddress = (input: Parameters<typeof environmentConnectionDetails>[0]) =>
  environmentConnectionDetails(input).address;

const TARGET = new BearerConnectionTarget({
  environmentId: EnvironmentId.make("environment-1"),
  label: "Remote environment",
  connectionId: "connection-1",
});

const ENTRY: ConnectionCatalogEntry = {
  target: TARGET,
  profile: Option.some(
    new BearerConnectionProfile({
      connectionId: TARGET.connectionId,
      environmentId: TARGET.environmentId,
      label: TARGET.label,
      httpBaseUrl: "https://environment.example.test",
      wsBaseUrl: "wss://environment.example.test",
    }),
  ),
  enabled: true,
};

function supervisorState(overrides: Partial<SupervisorConnectionState>): SupervisorConnectionState {
  return {
    desired: true,
    network: "online",
    phase: "connecting",
    stage: "preparing",
    attempt: 1,
    generation: 0,
    lastFailure: null,
    retryAt: null,
    refusedRouteIds: [],
    ...overrides,
  };
}

describe("connection presentation", () => {
  const lan: ConnectionRoute = {
    target: TARGET,
    profile: Option.some(
      new BearerConnectionProfile({
        connectionId: TARGET.connectionId,
        environmentId: TARGET.environmentId,
        label: TARGET.label,
        httpBaseUrl: "http://192.168.4.53:7373/",
        wsBaseUrl: "ws://192.168.4.53:7373/",
      }),
    ),
  };
  const relayTarget = new BearerConnectionTarget({ ...TARGET, connectionId: "relay" });
  const relay = {
    target: relayTarget,
    profile: Option.some(
      new BearerConnectionProfile({
        connectionId: relayTarget.connectionId,
        environmentId: TARGET.environmentId,
        label: TARGET.label,
        httpBaseUrl: `https://${"11".repeat(16)}.${"22".repeat(16)}.relay.supaterm.alt/`,
        wsBaseUrl: `wss://${"11".repeat(16)}.${"22".repeat(16)}.relay.supaterm.alt/`,
      }),
    ),
  };
  const routedEntry: ConnectionCatalogEntry = { ...lan, enabled: true, alternateRoutes: [relay] };

  it("distinguishes relay machines only when their display names collide", () => {
    const first = { ...relay, enabled: true };
    expect(distinctRelayLabels([first, ENTRY]).size).toBe(0);
    const environmentId = EnvironmentId.make("another");
    const second = {
      ...first,
      target: new BearerConnectionTarget({ ...relayTarget, environmentId }),
      profile: Option.some(
        new BearerConnectionProfile({
          ...Option.getOrThrow(relay.profile),
          environmentId,
          httpBaseUrl: `https://${"33".repeat(16)}.${"22".repeat(16)}.relay.supaterm.alt/`,
        }),
      ),
    };
    const labels = distinctRelayLabels([first, second]);
    expect(labels.size).toBe(2);
    expect(distinctRelayLabels([routedEntry, second])).toEqual(labels);
    expect(labels.get(first.target.environmentId)).not.toEqual(
      labels.get(second.target.environmentId),
    );
  });

  it("shows the active fallback route without changing the saved address", () => {
    expect(
      environmentConnectionAddress({
        entry: routedEntry,
        connectionState: "connected",
        connectedTarget: relayTarget,
      }),
    ).toBe("Encrypted Relay");
    expect(
      environmentConnectionAddress({
        entry: routedEntry,
        connectionState: "connected",
        connectedTarget: relayTarget,
        relayLatency: () => ({ status: "reachable", latencyMs: 25 }),
      }),
    ).toBe("Encrypted Relay · 25 ms");
    expect(
      environmentConnectionAddress({
        entry: routedEntry,
        connectionState: "connected",
        connectedTarget: TARGET,
      }),
    ).toBe("LAN · http://192.168.4.53:7373/");
    expect(connectionCatalogDisplayUrl(routedEntry)).toBe("http://192.168.4.53:7373/");
  });

  it.each([
    ["192.168.1.8", "Direct · LAN"],
    ["100.88.14.7", "Direct · Tailscale"],
    ["100.88.14.8", "Direct"],
    ["fd7a:115c:a1e0::42", "Direct · Tailscale"],
    ["203.0.113.4", "Direct"],
  ])("identifies the active direct path to %s", (peerIp, expected) => {
    expect(
      environmentConnectionAddress({
        entry: { ...relay, enabled: true },
        connectedTarget: relayTarget,
        connectionState: "connected",
        relayPath: () => ({ via: "direct", peerIp }),
        tailscaleIps: ["100.88.14.7"],
      }),
    ).toBe(expected);
  });

  it.each([
    ["direct", "Direct"],
    ["relay", "Relayed"],
  ] as const)("shows %s only while the relay route is in use", (via, path) => {
    const input = {
      entry: { ...relay, enabled: true },
      connectedTarget: relayTarget,
      relayPath: () => ({ via }),
      connectionState: "connected",
    } as const;
    expect(environmentConnectionDetails(input)).toEqual({ address: path, relayPath: { via } });
    expect(
      environmentConnectionAddress({
        ...input,
        relayLatency: () => ({ status: "reachable", latencyMs: 14 }),
      }),
    ).toBe(`${path} · 14 ms`);
    expect(environmentConnectionDetails({ ...input, connectionState: "offline" })).toEqual({
      address: "Encrypted Relay",
    });
  });

  it.each(["available", "offline", "connecting", "reconnecting", "error", "unsupported"] as const)(
    "keeps the saved address while %s instead of claiming a route is active",
    (connectionState) => {
      expect(
        environmentConnectionAddress({
          entry: routedEntry,
          connectionState,
          connectedTarget: relayTarget,
        }),
      ).toBe("http://192.168.4.53:7373/");
    },
  );

  it("keeps the saved address when disabled or the active route is unavailable", () => {
    expect(
      environmentConnectionAddress({
        entry: { ...routedEntry, enabled: false },
        connectionState: "connected",
        connectedTarget: relayTarget,
      }),
    ).toBe("http://192.168.4.53:7373/");
    expect(
      environmentConnectionAddress({
        entry: routedEntry,
        connectionState: "connected",
      }),
    ).toBe("http://192.168.4.53:7373/");
    expect(
      environmentConnectionAddress({
        entry: routedEntry,
        connectionState: "connected",
        connectedTarget: new BearerConnectionTarget({ ...TARGET, connectionId: "removed" }),
      }),
    ).toBe("http://192.168.4.53:7373/");
  });

  const route = (connectionId: string, httpBaseUrl: string): ConnectionRoute => {
    const target = new BearerConnectionTarget({ ...TARGET, connectionId });
    return {
      target,
      profile: Option.some(
        new BearerConnectionProfile({
          connectionId,
          environmentId: TARGET.environmentId,
          label: TARGET.label,
          httpBaseUrl,
          wsBaseUrl: httpBaseUrl.replace(/^http/, "ws"),
        }),
      ),
    };
  };

  it("copies the MCP address of the route this device is connected over", () => {
    const lan = route("lan", "http://192.168.4.53:3773/");
    const tailnet = route("tailnet", "http://100.115.1.44:3773/");
    const serve = route("serve", "https://machine.tailnet.ts.net/");
    const entry: ConnectionCatalogEntry = {
      ...ENTRY,
      target: lan.target,
      profile: lan.profile,
      alternateRoutes: [tailnet, serve],
    };

    expect(environmentMcpUrl({ entry, connectedTarget: tailnet.target })).toBe(
      "http://100.115.1.44:3773/mcp",
    );

    expect(environmentMcpUrl({ entry })).toBe("http://192.168.4.53:3773/mcp");
  });

  it("classifies MCP addresses for sign-in, adds the server's Tailscale HTTPS, and leaves out relay names", () => {
    const tailscaleHttps = {
      kind: "tailnet" as const,
      httpBaseUrl: "https://machine.tailnet.ts.net/",
    };
    expect(
      environmentMcpAddresses({
        entry: routedEntry,
        connectedTarget: relayTarget,
        directEndpoints: [tailscaleHttps],
      }),
    ).toEqual([
      { url: "http://192.168.4.53:7373/mcp", kind: "http" },
      { url: "https://machine.tailnet.ts.net/mcp", kind: "https" },
    ]);
    expect(localEnvironmentMcpUrl({ entry: routedEntry })).toBeNull();

    const local = { ...ENTRY, ...route("local", "http://127.0.0.1:7007/") };
    expect(environmentMcpAddresses({ entry: local })).toEqual([
      { url: "http://127.0.0.1:7007/mcp", kind: "loopback" },
    ]);
  });

  it("distinguishes initial connection, reconnect, and retry errors", () => {
    expect(presentConnectionState(supervisorState({ phase: "connecting", attempt: 1 }))).toEqual({
      phase: "connecting",
      error: null,
      traceId: null,
    });
    expect(
      presentConnectionState(
        supervisorState({
          phase: "connecting",
          attempt: 2,
          lastFailure: new ConnectionTransientError({
            reason: "transport",
            detail: "Socket closed.",
            traceId: "trace-previous",
          }),
        }),
      ),
    ).toEqual({
      phase: "reconnecting",
      error: "Socket closed.",
      traceId: "trace-previous",
    });
    expect(
      presentConnectionState(
        supervisorState({
          phase: "backoff",
          attempt: 2,
          retryAt: 1,
          lastFailure: new ConnectionTransientError({
            reason: "transport",
            detail: "Disconnected.",
            traceId: "trace-1",
          }),
        }),
      ),
    ).toEqual({
      phase: "reconnecting",
      error: "Disconnected.",
      traceId: "trace-1",
    });
  });
});

describe("unsavedSshHosts", () => {
  const base = { alias: "box", hostname: "box", username: null };
  const known = (port: number, configuredPort?: number): DesktopDiscoveredSshHost => ({
    ...base,
    port,
    ...(configuredPort === undefined ? {} : { configuredPort }),
    source: "known-hosts",
  });
  const config = (configuredPort?: number): DesktopDiscoveredSshHost => ({
    ...base,
    hostname: "box.example",
    port: null,
    ...(configuredPort === undefined ? {} : { configuredPort }),
    source: "ssh-config",
  });
  const saved = (port: number | null) => ({
    ...base,
    hostname: "box.example",
    username: "dev",
    port,
  });

  it.each([
    ["a known_hosts sibling", [known(2222), known(2223)], 2222, [known(2223)]],
    ["a sibling of the config port", [config(2222), known(2223)], 2222, [known(2223)]],
    [
      "the config host when its sibling is saved",
      [config(2222), known(2223)],
      2223,
      [config(2222)],
    ],
    [
      "only the sibling when the config port is unknown",
      [config(), known(2223)],
      2222,
      [known(2223)],
    ],
    [
      "only the sibling of a host saved without a port",
      [known(2222, 2222), known(2223, 2222)],
      null,
      [known(2223, 2222)],
    ],
    ["nothing for a portless save when the config port is unknown", [known(2222)], null, []],
  ] as const)("keeps %s", (_name, hosts, port, expected) => {
    expect(unsavedSshHosts(hosts, [saved(port)])).toEqual(expected);
  });
});
