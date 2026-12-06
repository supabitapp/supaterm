import * as NodeModule from "node:module";
import type { NavigationState, PartialState } from "@react-navigation/native";
import { expect, it, vi } from "vite-plus/test";

const requireFromNative = NodeModule.createRequire(
  NodeModule.createRequire(import.meta.url).resolve("@react-navigation/native/package.json"),
);
const { getStateFromPath } = requireFromNative("@react-navigation/core") as {
  readonly getStateFromPath: typeof import("@react-navigation/native").getStateFromPath;
};

const harness = vi.hoisted(() => ({
  pair: vi.fn(),
  goBack: vi.fn(),
  dispatch: vi.fn(),
  // The root stack the form sits on when pairing succeeds.
  rootState: {
    key: "root",
    index: 2,
    routes: [
      { key: "home", name: "Home" },
      { key: "settings", name: "Settings" },
      { key: "new", name: "SettingsEnvironmentNew" },
    ],
  },
  // Navigation that is not ready yet holds callbacks here until the test flushes them.
  deferred: null as Array<() => void> | null,
}));

vi.mock("@react-navigation/native", () => ({
  StackActions: { replace: vi.fn() },
  CommonActions: {
    replaceParams: (params: object) => ({ type: "REPLACE_PARAMS", payload: { params } }),
  },
}));
vi.mock("../../state/use-remote-environment-registry", () => ({
  pairEnvironment: harness.pair,
}));
vi.mock("../../lib/rootNavigation", () => ({
  rootNavigationRef: {
    getCurrentRoute: () => harness.rootState.routes[harness.rootState.index],
    getRootState: () => harness.rootState,
    getState: () => harness.rootState,
    getParent: () => undefined,
    canGoBack: () => true,
    goBack: harness.goBack,
    dispatch: harness.dispatch,
  },
  whenRootNavigationReady: (navigate: () => void) => {
    if (harness.deferred) harness.deferred.push(navigate);
    else navigate();
  },
}));

import { findLinkedRoute } from "../../lib/appLinking";
import { pairingFormLinkAction, startDevAutoConnect, withoutPairingTarget } from "./devAutoConnect";

const PAIRING_URL = "http://192.168.1.10:3773/pair#token=abc";

function settingsLink(params: object): PartialState<NavigationState> {
  return {
    routes: [
      { name: "Home" },
      { name: "Settings", state: { routes: [{ name: "SettingsEnvironmentNew", params }] } },
    ],
  };
}

it("only prefills without the flag, and ignores the flag in production builds", () => {
  harness.pair.mockClear();
  vi.stubGlobal("__DEV__", true);
  startDevAutoConnect(settingsLink({ pairingUrl: PAIRING_URL }));
  vi.stubGlobal("__DEV__", false);
  startDevAutoConnect(settingsLink({ pairingUrl: PAIRING_URL, autoConnect: "1" }));
  expect(harness.pair).not.toHaveBeenCalled();
});

it("fills the Settings pairing form open inside the settings sheet's own stack", () => {
  const link = { routes: [{ name: "ConnectionsNew", params: { pairingUrl: PAIRING_URL } }] };
  const open = {
    key: "root",
    index: 1,
    routes: [
      { key: "home", name: "Home" },
      {
        key: "sheet",
        name: "SettingsSheet",
        state: {
          key: "settings-stack",
          index: 1,
          routes: [
            { key: "settings", name: "Settings" },
            { key: "new", name: "SettingsEnvironmentNew" },
          ],
        },
      },
    ],
  } as unknown as NavigationState;
  expect(pairingFormLinkAction(link, open)).toEqual({
    type: "REPLACE_PARAMS",
    payload: { params: { pairingUrl: PAIRING_URL } },
    source: "new",
    target: "settings-stack",
  });
});

it("a link cannot aim a pairing at a saved environment", () => {
  vi.stubGlobal("__DEV__", true);
  harness.pair.mockClear();
  harness.pair.mockResolvedValue({ ok: false, error: null });
  const linking = {
    initialRouteName: "Home",
    screens: {
      Home: "",
      Settings: { path: "settings", screens: { SettingsEnvironmentNew: "environment-new" } },
      ConnectionsNew: "connections/new",
    },
  };
  for (const path of ["connections/new", "settings/environment-new"]) {
    const link = withoutPairingTarget(
      getStateFromPath(
        `${path}?routeFor=victim&pairingUrl=${encodeURIComponent(PAIRING_URL)}&autoConnect=1`,
        linking,
      ),
    );
    expect(findLinkedRoute(link, ["ConnectionsNew", "SettingsEnvironmentNew"])?.params).toEqual({
      pairingUrl: PAIRING_URL,
      autoConnect: "1",
    });

    startDevAutoConnect(link);
    expect(harness.pair).toHaveBeenLastCalledWith(PAIRING_URL);
  }
});
