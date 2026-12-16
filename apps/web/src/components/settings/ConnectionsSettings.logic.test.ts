import type { AdvertisedEndpoint, DesktopWslState } from "@supaterm/contracts";
import { describe, expect, it } from "vite-plus/test";
import { buildPairingUrl, resolveRemotePairingTarget } from "@supaterm/shared/remote";
import {
  canRevokeOtherClients,
  isServerNetworkAccessible,
  resolveAccessReachability,
  isWslSettingsRowVisible,
  resolveCurrentOriginPairingUrl,
  selectQrEndpointOption,
  togglePairingScopeSelection,
  resolvePairingLinkRoutes,
  resolveTailscaleHttpsRow,
  createRelayPairingEndpoint,
} from "./ConnectionsSettings.logic";

it("shares the confirmed relay route before its status subscription arrives", () => {
  const relay = {
    relayEndpoint: `https://${"11".repeat(16)}.${"22".repeat(16)}.relay.supaterm.alt/`,
    relayUrl: "wss://custom-relay.invalid",
  };
  const settings = { publicRelayEnabled: true, publicRelayUrl: relay.relayUrl };
  const { endpoints, pairingHints } = resolvePairingLinkRoutes([], {}, relay, settings);
  const endpoint = endpoints[0];
  if (!endpoint) throw new Error("The prepared relay must be shareable.");
  const url = new URL(buildPairingUrl(endpoint.httpBaseUrl, "test-credential", pairingHints));
  expect(url.origin).toBe(new URL(relay.relayEndpoint).origin);
  expect(new URLSearchParams(url.hash.slice(1)).get("relay")).toBe(relay.relayUrl);
  expect(new URLSearchParams(url.hash.slice(1)).has("iroh")).toBe(false);
  const speaksIroh = {
    ...relay,
    irohRelayUrls: ["https://iroh.invalid/", "https://b.invalid/"],
  } as const;
  const marked = resolvePairingLinkRoutes([], {}, speaksIroh, settings).pairingHints;
  expect(
    resolveRemotePairingTarget({
      pairingUrl: buildPairingUrl(endpoint.httpBaseUrl, "test-credential", marked),
    }).irohRelayUrls,
  ).toEqual(speaksIroh.irohRelayUrls);
  expect(resolvePairingLinkRoutes(endpoints, {}, relay, settings).endpoints).toHaveLength(1);
  expect(resolvePairingLinkRoutes([], {}, undefined, settings).endpoints).toEqual([]);
});

describe("togglePairingScopeSelection", () => {
  it.each([
    {
      label: "adds terminal:read when terminal:operate is selected",
      current: ["orchestration:read"],
      scope: "terminal:operate",
      checked: true,
      expected: ["orchestration:read", "terminal:operate", "terminal:read"],
    },
    {
      label: "drops terminal:operate when terminal:read is cleared",
      current: ["terminal:read", "terminal:operate", "preview:operate"],
      scope: "terminal:read",
      checked: false,
      expected: ["preview:operate"],
    },
    {
      label: "toggles unrelated scopes on their own",
      current: ["terminal:read"],
      scope: "filesystem:read",
      checked: true,
      expected: ["terminal:read", "filesystem:read"],
    },
  ] as const)("$label", ({ current, scope, checked, expected }) => {
    expect(togglePairingScopeSelection(current, scope, checked)).toEqual(expected);
  });
});

describe("canRevokeOtherClients", () => {
  it.each([
    {
      label: "an unreadable list, which may still hold other clients",
      sessions: null,
      expected: true,
    },
    { label: "another client beside this one", sessions: [true, false], expected: true },
    { label: "only this client", sessions: [true], expected: false },
    { label: "no clients", sessions: [], expected: false },
  ])("is $expected for $label", ({ sessions, expected }) => {
    expect(canRevokeOtherClients(sessions?.map((current) => ({ current })) ?? null)).toBe(expected);
  });
});

describe("resolveAccessReachability", () => {
  const local = { connected: true, relayActive: false, relayState: null, networkAccessible: false };
  it.each([
    {
      label: "a relay that has yet to report",
      input: { ...local, relayActive: true },
      expected: "anywhere",
    },
    {
      label: "a relay another host took over",
      input: { ...local, relayActive: true, relayState: "superseded" },
      expected: "this-machine",
    },
    {
      label: "an exposed server",
      input: { ...local, networkAccessible: true },
      expected: "network",
    },
    {
      label: "a machine this client reaches remotely",
      input: { ...local, networkAccessible: null },
      expected: "connected",
    },
    {
      label: "a disconnected machine with its relay on",
      input: { ...local, connected: false, relayActive: true, relayState: "registered" },
      expected: "offline",
    },
  ] as const)("reports $expected for $label", ({ input, expected }) => {
    expect(resolveAccessReachability(input)).toBe(expected);
  });
});

describe("resolveCurrentOriginPairingUrl", () => {
  it.each([
    ["supaterm://app/settings/connections", null],
    ["http://127.0.0.1:3774/settings", null],
    ["https://host.example.ts.net/settings", "https://host.example.ts.net/pair#token=abc"],
  ])("from %s", (href, expected) => {
    expect(resolveCurrentOriginPairingUrl("abc", {}, href)).toBe(expected);
  });
});

const baseWslState: DesktopWslState = {
  enabled: false,
  distro: null,
  available: true,
  wslOnly: true,
  distros: [],
  preflightError: null,
};

describe("isWslSettingsRowVisible", () => {
  it("shows why a managed policy keeps an installed WSL off", () => {
    const off = { ...baseWslState, available: false, enabled: false, wslOnly: false };
    expect(isWslSettingsRowVisible({ state: off, error: null })).toBe(false);
    expect(
      isWslSettingsRowVisible({
        state: { ...off, managedPolicyReason: "Example Corp manages Supaterm on this machine." },
        error: null,
      }),
    ).toBe(true);
  });
});

function makeEndpoint(overrides: Partial<AdvertisedEndpoint>): AdvertisedEndpoint {
  return {
    id: "desktop-lan:http://192.168.1.42:4780",
    label: "Local network",
    provider: { id: "desktop-core", label: "Desktop", kind: "core", isAddon: false },
    httpBaseUrl: "http://192.168.1.42:4780",
    wsBaseUrl: "ws://192.168.1.42:4780",
    reachability: "lan",
    compatibility: { hostedHttpsApp: "unknown", desktopApp: "compatible" },
    source: "desktop-core",
    status: "available",
    ...overrides,
  };
}

describe("selectQrEndpointOption", () => {
  const options = [
    {
      id: "desktop-loopback:4780",
      preferenceKey: "desktop-core:loopback:http",
      qrShareable: false,
    },
    {
      id: "tailscale-ip:http://100.84.12.7:4780",
      preferenceKey: "tailscale:ip:http",
      qrShareable: true,
    },
    {
      id: "tailscale-ip:http://100.84.12.8:4780",
      preferenceKey: "tailscale:ip:http",
      qrShareable: true,
    },
    {
      id: "desktop-lan:http://192.168.1.42:4780",
      preferenceKey: "desktop-core:lan:http",
      qrShareable: true,
    },
  ];

  it("skips non-QR-shareable options in the fallback so the panel never opens on loopback", () => {
    expect(selectQrEndpointOption(options, "tailscale-ip:gone", "nope")?.id).toBe(
      "tailscale-ip:http://100.84.12.7:4780",
    );
  });
});

it("uses current routing when the relay server changes after link creation", () => {
  const prepared = {
    relayEndpoint: "https://relay.supaterm.alt/",
    relayUrl: "wss://old-relay.invalid",
  };
  const settings = { publicRelayEnabled: true, publicRelayUrl: "wss://new-relay.invalid" };
  const currentHints = { relayUrl: settings.publicRelayUrl };
  const live = [createRelayPairingEndpoint(prepared.relayEndpoint)];
  expect(
    resolvePairingLinkRoutes(live, currentHints, prepared, settings).pairingHints.relayUrl,
  ).toBe(settings.publicRelayUrl);
  expect(resolvePairingLinkRoutes([], currentHints, prepared, settings).endpoints).toEqual([]);
  expect(
    resolvePairingLinkRoutes([], {}, prepared, { ...settings, publicRelayEnabled: false })
      .endpoints,
  ).toEqual([]);
});

describe("resolveTailscaleHttpsRow", () => {
  const endpoint = makeEndpoint({
    id: "tailscale-magicdns:https://machine.tailnet.ts.net",
    label: "Tailscale HTTPS",
    httpBaseUrl: "https://machine.tailnet.ts.net",
    reachability: "private-network",
  });

  it("offers setup before Tailscale has reported a MagicDNS name", () => {
    expect(resolveTailscaleHttpsRow({ endpoint: null, serveEnabled: false })).toEqual({
      description: "Use Tailscale Serve to expose this backend through a MagicDNS HTTPS URL.",
      status: null,
    });
  });

  it("reports unavailable HTTPS when Serve is on but no MagicDNS name is reported", () => {
    expect(resolveTailscaleHttpsRow({ endpoint: null, serveEnabled: true })).toEqual({
      description: "Use Tailscale Serve to expose this backend through a MagicDNS HTTPS URL.",
      status:
        "Tailscale HTTPS is unavailable. Check that Tailscale is running and its command works, then restart Supaterm.",
    });
  });

  it("shows the command error and clears it when HTTPS is disabled", () => {
    const error = "tailscale status exited with code 1.";
    expect(resolveTailscaleHttpsRow({ endpoint: null, serveEnabled: true, error }).status).toBe(
      error,
    );
    expect(
      resolveTailscaleHttpsRow({ endpoint: null, serveEnabled: false, error }).status,
    ).toBeNull();
  });

  it("shows the URL and flags it when this machine cannot reach it", () => {
    expect(
      resolveTailscaleHttpsRow({
        endpoint: { ...endpoint, status: "unavailable" },
        serveEnabled: true,
      }),
    ).toEqual({
      description: endpoint.httpBaseUrl,
      status:
        "Tailscale HTTPS is unavailable. Check that Tailscale is running and its command works, then restart Supaterm.",
    });
  });
});

describe("isServerNetworkAccessible", () => {
  const served = [{ kind: "tailnet", httpBaseUrl: "https://host.example.ts.net:8443/" }] as const;
  it.each([
    { authPolicy: "remote-reachable", directEndpoints: undefined, expected: true },
    { authPolicy: "loopback-browser", directEndpoints: undefined, expected: false },
    { authPolicy: "loopback-browser", directEndpoints: served, expected: true },
  ] as const)("$authPolicy with $directEndpoints.length endpoints", (row) => {
    expect(isServerNetworkAccessible(row)).toBe(row.expected);
  });
});
