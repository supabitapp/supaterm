import type { DesktopWslState, DesktopUpdateState } from "@supaterm/contracts/ipc";
import type { AdvertisedEndpoint } from "@supaterm/contracts/remoteAccess";
import { describe, expect, it } from "vite-plus/test";
import {
  isServerNetworkAccessible,
  isWslSettingsRowVisible,
  parseManualDesktopSshTarget,
  resolveLocalVersionStatusLabel,
  resolveTailscaleHttpsRow,
} from "./ConnectionsSettings.logic";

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

  it("says which tailnet turns a paused row back on, and is not an error", () => {
    expect(
      resolveTailscaleHttpsRow({
        endpoint: {
          ...endpoint,
          id: "tailscale-magicdns:paused:example.ts.net",
          status: "unavailable",
        },
        serveEnabled: true,
      }),
    ).toEqual({
      description: "Paused. Turns back on when Tailscale is on example.ts.net.",
      status: null,
    });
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

describe("parseManualDesktopSshTarget", () => {
  it.each(["22", "۲۲", "٢٢"])("reads port %s as 22", (port) => {
    expect(parseManualDesktopSshTarget({ host: "example.com", username: "", port }).port).toBe(22);
  });
});

describe("resolveLocalVersionStatusLabel", () => {
  const baseState: DesktopUpdateState = {
    enabled: true,
    channel: "latest",
    status: "up-to-date",
    currentVersion: "0.1.16",
    hostArch: "arm64",
    appArch: "arm64",
    runningUnderArm64Translation: false,
    availableVersion: null,
    downloadedVersion: null,
    downloadPercent: null,
    checkedAt: "2026-12-17T00:00:00.000Z",
    message: null,
    errorContext: null,
    canRetry: false,
    releaseNotes: [],
    omittedReleaseCount: 0,
  };

  it.each([
    { errorContext: "check", availableVersion: null, expected: "Could not check for updates" },
    { errorContext: "download", availableVersion: null, expected: "Update failed" },
    { errorContext: "download", availableVersion: "0.1.17", expected: "Update 0.1.17 available" },
  ] as const)("labels a failed $errorContext with $availableVersion", (row) => {
    expect(
      resolveLocalVersionStatusLabel({
        ...baseState,
        status: "error",
        errorContext: row.errorContext,
        availableVersion: row.availableVersion,
        canRetry: row.availableVersion !== null,
      }),
    ).toBe(row.expected);
  });
});
