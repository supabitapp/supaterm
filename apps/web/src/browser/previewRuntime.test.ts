import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { Atom, local, relay, withoutTunnel, state } = await vi.hoisted(async () => {
  const { Atom } = await import("effect/reactivity");
  const { EnvironmentId } = await import("@supaterm/contracts/baseSchemas");
  return {
    Atom,
    local: EnvironmentId.make("local"),
    relay: EnvironmentId.make("relay"),
    withoutTunnel: EnvironmentId.make("without-tunnel"),
    state: { desktop: true },
  };
});

vi.mock("~/state/session", () => ({
  readPreparedConnection: (id: string) => ({ connectionMethod: id === local ? "direct" : "relay" }),
  environmentSession: { sessionStateAtom: () => Atom.make(true) },
  sessionHasScope: () => true,
}));
vi.mock("~/env", () => ({
  get isElectron() {
    return state.desktop;
  },
}));
vi.mock("~/previewStateStore", () => ({ isPreviewSupportedInRuntime: () => state.desktop }));
vi.mock("~/state/server", () => {
  const config = (enablePreviewTunnel: boolean) => ({
    environment: { capabilities: { previewTunnelSetting: true } },
    settings: { enablePreviewTunnel },
  });
  return {
    environmentServerConfigsAtom: Atom.make(
      new Map([
        [relay, config(true)],
        [withoutTunnel, config(false)],
      ]),
    ),
  };
});
vi.mock("~/connection/catalog", () => ({
  environmentCatalog: {
    catalogValueAtom: Atom.make({
      entries: new Map([
        [local, { target: { _tag: "PrimaryConnectionTarget" } }],
        [relay, { target: { _tag: "BearerConnectionTarget", connectionId: "saved:relay" } }],
        [
          withoutTunnel,
          { target: { _tag: "BearerConnectionTarget", connectionId: "saved:disabled" } },
        ],
      ]),
    }),
  },
}));
vi.mock("~/state/entities", () => ({
  readEnvironmentSupportsServerBrowser: () => true,
  useEnvironmentSupportsServerBrowser: () => false,
}));

import {
  alternatePreviewRuntime,
  previewRuntimeFor,
  rendersServerTabNatively,
} from "./previewRuntime";

beforeEach(() => {
  state.desktop = true;
});

describe("previewRuntimeFor", () => {
  it("opens another environment's tabs locally when its tunnel is usable", () => {
    expect(previewRuntimeFor(relay)).toBeUndefined();
    expect(previewRuntimeFor(local)).toBe("server");
    expect(previewRuntimeFor(withoutTunnel)).toBe("server");
  });

  it("keeps remote tabs on the host in the web client", () => {
    state.desktop = false;
    expect(previewRuntimeFor(relay)).toBe("server");
  });
});

describe("alternatePreviewRuntime", () => {
  it("offers a move to the desktop only with a usable tunnel and always allows moving back", () => {
    expect(alternatePreviewRuntime(relay, local, true, true, { runtime: "server" })).toBe(
      "desktop",
    );
    expect(alternatePreviewRuntime(relay, local, true, false, { runtime: "server" })).toBeNull();
    expect(alternatePreviewRuntime(relay, local, true, false, {})).toBe("server");
  });
});

describe("rendersServerTabNatively", () => {
  it("streams another environment's server tab even with a usable tunnel", () => {
    expect(rendersServerTabNatively(relay, local, { runtime: "server" })).toBe(false);
  });

  it("streams a headless-backed server tab even in the primary desktop environment", () => {
    expect(
      rendersServerTabNatively(local, local, {
        runtime: "server",
        browserBacking: "headless",
      }),
    ).toBe(false);
  });

  it("keeps native rendering for an attached primary-environment server tab", () => {
    expect(
      rendersServerTabNatively(local, local, {
        runtime: "server",
        browserBacking: "desktop",
      }),
    ).toBe(true);
  });

  it("preserves legacy native behavior when the backing is absent", () => {
    expect(rendersServerTabNatively(local, local, { runtime: "server" })).toBe(true);
  });
});
