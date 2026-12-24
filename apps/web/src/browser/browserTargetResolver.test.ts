import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const readPreparedConnection = vi.fn();
const env = vi.hoisted(() => ({ isElectron: false }));
const readEnvironmentSupportsServerBrowser = vi.fn();
const readEnvironmentServerConfig = vi.fn();
const readEnvironmentScope = vi.fn();

vi.mock("~/state/session", () => ({ readPreparedConnection, readEnvironmentScope }));
vi.mock("~/env", () => env);
vi.mock("~/state/entities", () => ({
  readEnvironmentSupportsServerBrowser,
  readEnvironmentServerConfig,
}));

describe("browser target resolver", () => {
  beforeEach(() => {
    readPreparedConnection.mockReset();
    readEnvironmentSupportsServerBrowser.mockReset();
    readEnvironmentServerConfig.mockReset();
    readEnvironmentScope.mockReset();
  });

  it("resolves relay ports on the host browser and refuses a host without browser support", async () => {
    readPreparedConnection.mockReturnValue({
      httpBaseUrl: "http://127.0.0.1:5774",
      connectionMethod: "relay",
    });
    const { resolveDiscoveredServerUrl } = await import("./browserTargetResolver");
    const environmentId = EnvironmentId.make("relay-host");
    expect(() =>
      resolveDiscoveredServerUrl(environmentId, "localhost:5173/app", { requireReachable: true }),
    ).toThrow("browser support on the host");
    expect(resolveDiscoveredServerUrl(environmentId, "localhost:5173/app")).toBe(
      "localhost:5173/app",
    );
    readEnvironmentSupportsServerBrowser.mockReturnValue(true);
    expect(
      resolveDiscoveredServerUrl(environmentId, "localhost:5173/app", { requireReachable: true }),
    ).toBe("http://localhost:5173/app");
  });

  it("refuses Encrypted Relay hosts until the authenticated gateway exists", async () => {
    readPreparedConnection.mockReturnValue({ httpBaseUrl: "https://relay.example.com" });
    const { resolveDiscoveredServerUrl } = await import("./browserTargetResolver");
    expect(
      resolveDiscoveredServerUrl(EnvironmentId.make("environment-1"), "http://localhost:5173"),
    ).toBe("http://localhost:5173");
  });

  it("refuses a system-browser localhost URL the client has no route to", async () => {
    const { resolveReachableExternalServerUrl } = await import("./browserTargetResolver");
    const environmentId = EnvironmentId.make("environment-1");
    readPreparedConnection.mockReturnValue({ httpBaseUrl: "https://relay.example.com" });
    expect(() =>
      resolveReachableExternalServerUrl(environmentId, "http://localhost:3000/docs"),
    ).toThrow();
    expect(() => resolveReachableExternalServerUrl(environmentId, "http://[::]:8000/")).toThrow();
    readPreparedConnection.mockReturnValue(undefined);
    expect(() =>
      resolveReachableExternalServerUrl(environmentId, "http://localhost:3000/docs"),
    ).toThrow();
    readPreparedConnection.mockReturnValue({ httpBaseUrl: "http://192.168.1.25:3773" });
    expect(
      resolveReachableExternalServerUrl(environmentId, "http://localhost:3000/docs?x=1#top"),
    ).toBe("http://192.168.1.25:3000/docs?x=1#top");
    expect(resolveReachableExternalServerUrl(environmentId, "http://[::]:8000/")).toBe(
      "http://192.168.1.25:8000/",
    );
  });

  it("maps discovered loopback servers onto a remote environment host", async () => {
    readPreparedConnection.mockReturnValue({ httpBaseUrl: "http://192.168.1.25:3773" });
    const { resolveDiscoveredServerUrl } = await import("./browserTargetResolver");
    expect(
      resolveDiscoveredServerUrl(EnvironmentId.make("environment-1"), "localhost:3000/app"),
    ).toBe("http://192.168.1.25:3000/app");
  });

  it("keeps an explicit loopback host when the web client reaches the environment on loopback", async () => {
    readPreparedConnection.mockReturnValue({ httpBaseUrl: "http://127.0.0.1:3773" });
    const { resolveReachableExternalServerUrl } = await import("./browserTargetResolver");
    const environmentId = EnvironmentId.make("environment-1");
    expect(
      resolveReachableExternalServerUrl(environmentId, "http://127.0.0.1:8081/config?q=1#top"),
    ).toBe("http://127.0.0.1:8081/config?q=1#top");
    expect(resolveReachableExternalServerUrl(environmentId, "http://[::1]:8081/config")).toBe(
      "http://[::1]:8081/config",
    );
    expect(resolveReachableExternalServerUrl(environmentId, "http://0.0.0.0:8081/config")).toBe(
      "http://localhost:8081/config",
    );
  });

  it("keeps localhost on the desktop's own backends, and elsewhere only through a usable tunnel", async () => {
    const { resolveDiscoveredServerUrl, resolveExternalServerUrl } =
      await import("./browserTargetResolver");
    env.isElectron = true;
    try {
      for (const target of [
        { _tag: "BearerConnectionTarget", connectionId: "local:wsl:Ubuntu" },
        { _tag: "PrimaryConnectionTarget" },
      ]) {
        readPreparedConnection.mockReturnValue({ httpBaseUrl: "http://172.24.66.27:3773", target });
        expect(
          resolveDiscoveredServerUrl(EnvironmentId.make("environment-1"), "localhost:3001/"),
        ).toBe("http://localhost:3001/");
      }
      readPreparedConnection.mockReturnValue({
        httpBaseUrl: "http://192.168.1.25:3773",
        target: { _tag: "BearerConnectionTarget", connectionId: "saved:remote" },
      });
      const tunnelHost = {
        environment: { capabilities: { previewTunnelSetting: true } },
        settings: { enablePreviewTunnel: true },
      };
      const cases = [
        { serverConfig: tunnelHost, canOperateTerminal: true, url: "http://localhost:3001/" },
        { serverConfig: null, canOperateTerminal: true, url: "http://192.168.1.25:3001/" },
        {
          serverConfig: { ...tunnelHost, environment: { capabilities: {} } },
          canOperateTerminal: true,
          url: "http://192.168.1.25:3001/",
        },
        {
          serverConfig: { ...tunnelHost, settings: { enablePreviewTunnel: false } },
          canOperateTerminal: true,
          url: "http://192.168.1.25:3001/",
        },
        {
          serverConfig: {
            ...tunnelHost,
            managedPolicy: {
              organization: "Example Corp",
              lockedSettings: [],
              limits: { previewTunnel: false },
            },
          },
          canOperateTerminal: true,
          url: "http://192.168.1.25:3001/",
        },
        { serverConfig: tunnelHost, canOperateTerminal: false, url: "http://192.168.1.25:3001/" },
      ];
      for (const { serverConfig, canOperateTerminal, url } of cases) {
        readEnvironmentServerConfig.mockReturnValue(serverConfig);
        readEnvironmentScope.mockReturnValue(canOperateTerminal);
        expect(
          resolveDiscoveredServerUrl(EnvironmentId.make("environment-1"), "localhost:3001/"),
          JSON.stringify({ serverConfig, canOperateTerminal }),
        ).toBe(url);
        // The system browser has no tunnel.
        expect(
          resolveExternalServerUrl(EnvironmentId.make("environment-1"), "localhost:3001/"),
        ).toBe("http://192.168.1.25:3001/");
      }
      readPreparedConnection.mockReturnValue({
        httpBaseUrl: "http://127.0.0.1:43123",
        target: { _tag: "SshConnectionTarget" },
      });
      expect(
        resolveExternalServerUrl(EnvironmentId.make("environment-1"), "http://[::1]:8081/config"),
      ).toBe("http://localhost:8081/config");
    } finally {
      env.isElectron = false;
    }
  });
});
