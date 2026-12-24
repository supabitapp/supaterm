import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ProviderAuthState, ProviderInstallState } from "@supaterm/contracts/providerSetup";
import {
  PrimaryConnectionTarget,
  type PreparedConnection,
} from "@supaterm/client-runtime/connection";
import {
  isLocalProviderAuthConnection,
  settleAuthorizationPage,
  settleProviderInstall,
} from "./CodexSetupSection.logic";

const target = new PrimaryConnectionTarget({
  environmentId: EnvironmentId.make("auth-environment"),
  label: "Host",
  httpBaseUrl: "http://127.0.0.1:5774",
  wsBaseUrl: "ws://127.0.0.1:5774",
});
const prepared: PreparedConnection = {
  environmentId: target.environmentId,
  label: target.label,
  target,
  httpBaseUrl: target.httpBaseUrl,
  socketUrl: target.wsBaseUrl + "/ws",
  httpAuthorization: null,
};

describe("provider callback locality", () => {
  it("preserves existing direct and SSH loopback callbacks", () => {
    expect(isLocalProviderAuthConnection({ ...prepared, connectionMethod: "direct" })).toBe(true);
    expect(isLocalProviderAuthConnection(prepared)).toBe(true);
    expect(isLocalProviderAuthConnection({ ...prepared, connectionMethod: "ssh" })).toBe(true);
    expect(
      isLocalProviderAuthConnection({ ...prepared, httpBaseUrl: "https://remote.example.test" }),
    ).toBe(false);
    expect(isLocalProviderAuthConnection(null)).toBe(false);
  });
  it("uses client callbacks for relay hosts even with a loopback gateway", () => {
    expect(isLocalProviderAuthConnection({ ...prepared, connectionMethod: "relay" })).toBe(false);
  });
});

const install = (overrides: Partial<ProviderInstallState>) =>
  ({
    driver: "codex",
    operationId: "op-1",
    phase: "downloading",
    downloadedBytes: 0,
    totalBytes: null,
    version: "0.2.0",
    installedVersion: "0.1.0",
    canRemove: true,
    message: null,
    ...overrides,
  }) as ProviderInstallState;

const auth = (overrides: Partial<ProviderAuthState>) =>
  ({
    instanceId: "codex",
    phase: "starting",
    flowId: "flow-1",
    authorizationUrl: null,
    expiresAt: null,
    message: null,
    ...overrides,
  }) as ProviderAuthState;

describe("settleProviderInstall", () => {
  it("settles on the started operation's terminal phase", () => {
    const started = install({ operationId: "op-2" });
    expect(
      settleProviderInstall(
        started,
        install({ operationId: "op-2", phase: "succeeded", installedVersion: "0.2.0" }),
      ),
    ).toBe(true);
    expect(settleProviderInstall(started, install({ operationId: "op-2", phase: "failed" }))).toBe(
      false,
    );
    expect(
      settleProviderInstall(started, install({ operationId: "op-2", phase: "cancelled" })),
    ).toBe(false);
  });

  it("settles immediately when start reused an existing runtime", () => {
    expect(settleProviderInstall(install({ operationId: null, phase: "succeeded" }), null)).toBe(
      true,
    );
    expect(
      settleProviderInstall(
        install({ operationId: null, phase: "idle", installedVersion: null }),
        null,
      ),
    ).toBe(false);
  });
});

describe("settleAuthorizationPage", () => {
  it("waits for its own flow to reach the browser step", () => {
    expect(settleAuthorizationPage(null, "flow-1")).toBeUndefined();
    expect(settleAuthorizationPage(auth({ phase: "starting" }), "flow-1")).toBeUndefined();
    expect(
      settleAuthorizationPage(auth({ phase: "waiting", authorizationUrl: "https://a" }), "flow-1"),
    ).toBe("https://a");
    expect(
      settleAuthorizationPage(
        auth({
          phase: "waiting",
          authorizationUrl: "https://a",
          interaction: {
            type: "browser",
            id: "interaction-1",
            url: "https://b",
            requiresConsent: false,
          } as ProviderAuthState["interaction"],
        }),
        "flow-1",
      ),
    ).toBe("https://b");
  });
});
