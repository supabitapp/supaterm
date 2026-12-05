import { type DesktopWslState, EnvironmentId } from "@supaterm/contracts";
import { createAdvertisedEndpoint } from "@supaterm/shared/advertisedEndpoint";
import { describe, expect, it, vi } from "vite-plus/test";
import { buildPairingUrl } from "@supaterm/shared/remote";
import {
  applyWslEnableSelection,
  endpointDefaultPreferenceKey,
  formatAccessTimestamp,
  isServerNetworkAccessible,
  isWslSettingsRowVisible,
  parseManualDesktopSshTarget,
  resolveAccessEnvironmentId,
  resolveCurrentOriginPairingUrl,
  selectQrEndpointOption,
  togglePairingScopeSelection,
  resolvePairingLinkRoutes,
  createRelayPairingEndpoint,
} from "./ConnectionsSettings.logic";
import { formatDesktopSshTarget } from "./EnvironmentRow";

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
      label: "keeps terminal:read when terminal:operate is cleared",
      current: ["terminal:read", "terminal:operate"],
      scope: "terminal:operate",
      checked: false,
      expected: ["terminal:read"],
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

describe("formatAccessTimestamp", () => {
  const afternoon = new Date(2026, 0, 2, 13, 5).toISOString();

  it("follows the Time format setting", () => {
    expect(formatAccessTimestamp(afternoon, "24-hour")).toContain("13:05");
    expect(formatAccessTimestamp(afternoon, "12-hour")).toMatch(/1:05\s?PM/);
  });

  it("keeps a value it cannot parse", () => {
    expect(formatAccessTimestamp("soon", "24-hour")).toBe("soon");
  });
});

describe("parseManualDesktopSshTarget", () => {
  it.each(["22.5", "1e3", "2222garbage"])("rejects explicit port %j", (port) => {
    expect(() => parseManualDesktopSshTarget({ host: "devbox", username: "", port })).toThrow(
      "SSH port must be between 1 and 65535.",
    );
  });
});

describe("formatDesktopSshTarget", () => {
  const target = { alias: "devbox", username: "root", hostname: "::1", port: 2222 };

  it("brackets an IPv6 host when a port is shown", () => {
    expect(formatDesktopSshTarget(target)).toBe("root@[::1]:2222");
    expect(
      parseManualDesktopSshTarget({ host: formatDesktopSshTarget(target), username: "", port: "" }),
    ).toMatchObject({ username: "root", hostname: "::1", port: 2222 });
  });

  it("leaves IPv6 without a port and named hosts unchanged", () => {
    expect(formatDesktopSshTarget({ ...target, username: null, port: null })).toBe("::1");
    expect(formatDesktopSshTarget({ ...target, hostname: "devbox" })).toBe("root@devbox:2222");
  });
});

describe("resolveCurrentOriginPairingUrl", () => {
  it.each([
    ["supaterm://app/settings/connections", null],
    ["http://127.0.0.1:3774/settings", null],
    ["http://localhost:5173/", null],
    ["https://host.example.ts.net/settings", "https://host.example.ts.net/pair#token=abc"],
    ["http://192.168.1.20:3773/", "http://192.168.1.20:3773/pair#token=abc"],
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

describe("applyWslEnableSelection", () => {
  it("clears WSL-only and updates the distro before enabling both backends", async () => {
    const calls: Array<string> = [];
    let persistedWslOnly = true;
    let persistedDistro: string | null = "Ubuntu";
    const setWslDistro = vi.fn(async (distro: string | null) => {
      calls.push(`setWslDistro:${distro ?? "default"}`);
      persistedDistro = distro;
      return { ...baseWslState, distro, wslOnly: persistedWslOnly };
    });
    const setWslBackendEnabled = vi.fn(async (enabled: boolean) => {
      calls.push(`setWslBackendEnabled:${enabled}`);
      return {
        ...baseWslState,
        enabled,
        distro: persistedDistro,
        wslOnly: persistedWslOnly,
      };
    });
    const setWslOnly = vi.fn(async (enabled: boolean) => {
      calls.push(`setWslOnly:${enabled}`);
      persistedWslOnly = enabled;
      return { ...baseWslState, distro: persistedDistro, wslOnly: enabled };
    });

    const state = await applyWslEnableSelection({
      bridge: { setWslDistro, setWslBackendEnabled, setWslOnly },
      mode: "both",
      nextDistro: "Debian",
      persistedDistro: "Ubuntu",
    });

    expect(calls).toEqual(["setWslOnly:false", "setWslDistro:Debian", "setWslBackendEnabled:true"]);
    expect(state).toMatchObject({ enabled: true, distro: "Debian", wslOnly: false });
  });
});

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

  it("resolves an explicit selection by unique endpoint id, not the shared preference key", () => {
    expect(selectQrEndpointOption(options, "tailscale-ip:http://100.84.12.8:4780", null)?.id).toBe(
      "tailscale-ip:http://100.84.12.8:4780",
    );
  });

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

describe("endpointDefaultPreferenceKey", () => {
  it("keeps two VPN addresses apart so setting one default does not mark the other", () => {
    const vpnEndpoint = (address: string) =>
      createAdvertisedEndpoint({
        id: `vpn-ip:http://${address}:3773`,
        label: "VPN IP",
        provider: { id: "vpn", label: "VPN", kind: "private-network", isAddon: true },
        httpBaseUrl: `http://${address}:3773`,
        reachability: "private-network",
        source: "desktop-addon",
      });

    expect(endpointDefaultPreferenceKey(vpnEndpoint("100.81.22.33"))).not.toBe(
      endpointDefaultPreferenceKey(vpnEndpoint("100.82.22.33")),
    );
  });
});

describe("resolveAccessEnvironmentId", () => {
  const primary = EnvironmentId.make("primary");
  const service = EnvironmentId.make("service");
  const laptop = EnvironmentId.make("laptop");
  it.each([
    {
      label: "defaults to the primary environment",
      primaryEnvironmentId: primary,
      environments: [
        { environmentId: primary, connected: true },
        { environmentId: service, connected: true },
      ],
      selected: null,
      expected: primary,
    },
    {
      label: "falls back to a connected saved environment without a primary",
      primaryEnvironmentId: null,
      environments: [
        { environmentId: laptop, connected: false },
        { environmentId: service, connected: true },
      ],
      selected: null,
      expected: service,
    },
    {
      label: "keeps an explicit choice",
      primaryEnvironmentId: primary,
      environments: [
        { environmentId: primary, connected: true },
        { environmentId: laptop, connected: false },
      ],
      selected: laptop,
      expected: laptop,
    },
    {
      label: "drops a choice that is no longer listed",
      primaryEnvironmentId: null,
      environments: [{ environmentId: service, connected: true }],
      selected: laptop,
      expected: service,
    },
    {
      label: "has nothing to show without environments",
      primaryEnvironmentId: null,
      environments: [],
      selected: null,
      expected: null,
    },
  ])("$label", ({ primaryEnvironmentId, environments, selected, expected }) => {
    expect(resolveAccessEnvironmentId({ primaryEnvironmentId, environments, selected })).toBe(
      expected,
    );
  });
});

describe("isServerNetworkAccessible", () => {
  const served = [{ kind: "tailnet", httpBaseUrl: "https://host.example.ts.net:8443/" }] as const;
  it.each([
    { authPolicy: "remote-reachable", directEndpoints: undefined, expected: true },
    { authPolicy: "loopback-browser", directEndpoints: undefined, expected: false },
    { authPolicy: "loopback-browser", directEndpoints: [], expected: false },
    { authPolicy: "loopback-browser", directEndpoints: served, expected: true },
    { authPolicy: "desktop-managed-local", directEndpoints: [], expected: false },
    { authPolicy: "desktop-managed-local", directEndpoints: served, expected: true },
    { authPolicy: null, directEndpoints: served, expected: false },
  ] as const)("$authPolicy with $directEndpoints.length endpoints", (row) => {
    expect(isServerNetworkAccessible(row)).toBe(row.expected);
  });
});
