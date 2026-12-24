import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  parsePersistedState,
  PERSISTED_STATE_KEY,
  type PersistedUiState,
  persistState,
  reorderProjects,
  type UiState,
} from "./uiStateStore";

function makeUiState(overrides: Partial<UiState> = {}): UiState {
  return {
    projectOrder: [],
    sidebarProjectScopeKeys: [],
    sidebarExcludedEnvironmentIds: [],
    sidebarEnvironmentScopeId: null,
    defaultAdvertisedEndpointKey: null,
    pullRequestMergeMethod: "merge",
    ...overrides,
  };
}

describe("uiStateStore pure functions", () => {
  it("moves grouped project members together", () => {
    const keyALocal = "env-local:proj-a";
    const keyARemote = "env-remote:proj-a";
    const keyB = "env-local:proj-b";
    const keyC = "env-local:proj-c";
    const currentOrder = [keyALocal, keyARemote, keyB, keyC];

    const next = reorderProjects(makeUiState(), currentOrder, [keyALocal, keyARemote], [keyC]);

    expect(next.projectOrder).toEqual([keyB, keyC, keyALocal, keyARemote]);
  });
});

describe("parsePersistedState", () => {
  it("hydrates raw UI-owned state without server entities", () => {
    const parsed = parsePersistedState({
      sidebarExcludedEnvironmentIds: ["studio", "", " ", "offline-host", "studio"],
      projectOrder: ["physical-b", "", "physical-a", "physical-b"],
      defaultAdvertisedEndpointKey: "desktop-core:lan:http",
      sidebarEnvironmentScopeId: "",
    });

    expect(parsed).toEqual({
      projectOrder: ["physical-b", "physical-a"],
      defaultAdvertisedEndpointKey: "desktop-core:lan:http",
      sidebarProjectScopeKeys: [],
      sidebarEnvironmentScopeId: null,
      sidebarExcludedEnvironmentIds: ["studio", "offline-host"],
      pullRequestMergeMethod: "merge",
    });
  });
});

function createLocalStorageStub(): Storage {
  const store = new Map<string, string>();
  return {
    clear: () => {
      store.clear();
    },
    getItem: (key) => store.get(key) ?? null,
    key: (index) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
    removeItem: (key) => {
      store.delete(key);
    },
    setItem: (key, value) => {
      store.set(key, value);
    },
  };
}

describe("uiStateStore persistence", () => {
  let localStorageStub: Storage;

  beforeEach(() => {
    localStorageStub = createLocalStorageStub();
    vi.stubGlobal("window", { localStorage: localStorageStub });
    vi.stubGlobal("localStorage", localStorageStub);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps another tab's preferences when flushing local changes", async () => {
    const tab = Object.assign(new EventTarget(), { localStorage: localStorageStub });
    vi.stubGlobal("window", tab);
    vi.resetModules();
    const { useUiStateStore } = await import("./uiStateStore");
    const local = useUiStateStore.getState();
    local.setDefaultAdvertisedEndpointKey("desktop-core:lan:http");
    persistState(makeUiState({ pullRequestMergeMethod: "squash" }));
    tab.dispatchEvent(new Event("beforeunload"));
    expect(JSON.parse(localStorageStub.getItem(PERSISTED_STATE_KEY)!)).toMatchObject({
      pullRequestMergeMethod: "squash",
      defaultAdvertisedEndpointKey: "desktop-core:lan:http",
    });
  });

  it("restores each tab's own project filter after a reload", async () => {
    const openTab = () =>
      Object.assign(new EventTarget(), {
        localStorage: localStorageStub,
        sessionStorage: createLocalStorageStub(),
      });
    const load = async (tab: ReturnType<typeof openTab>) => {
      vi.stubGlobal("window", tab);
      vi.stubGlobal("sessionStorage", tab.sessionStorage);
      vi.resetModules();
      return (await import("./uiStateStore")).useUiStateStore;
    };
    const tabA = openTab();
    const tabB = openTab();

    (await load(tabA)).getState().setSidebarProjectScopeKeys(["project-a"]);
    tabA.dispatchEvent(new Event("beforeunload"));
    (await load(tabB)).getState().setSidebarProjectScopeKeys(["project-b"]);
    tabB.dispatchEvent(new Event("beforeunload"));

    expect((await load(tabB)).getState().sidebarProjectScopeKeys).toEqual(["project-b"]);
    expect((await load(tabA)).getState().sidebarProjectScopeKeys).toEqual(["project-a"]);
  });

  it("persists UI-owned preferences", () => {
    const state = makeUiState({
      sidebarExcludedEnvironmentIds: [EnvironmentId.make("studio")],
      projectOrder: ["physical-b", "physical-a"],
      defaultAdvertisedEndpointKey: "desktop-core:lan:http",
    });

    persistState(state);

    const persisted = JSON.parse(
      localStorageStub.getItem(PERSISTED_STATE_KEY) ?? "{}",
    ) as PersistedUiState;
    expect(persisted).toEqual({
      projectOrder: ["physical-b", "physical-a"],
      defaultAdvertisedEndpointKey: "desktop-core:lan:http",
      sidebarProjectScopeKeys: [],
      sidebarProjectScopeKey: null,
      sidebarEnvironmentScopeId: null,
      sidebarExcludedEnvironmentIds: ["studio"],
      pullRequestMergeMethod: "merge",
    });
    expect(parsePersistedState(persisted)).toEqual({
      ...state,
    });
  });

  it("restores the sidebar project and environment scope across reloads", () => {
    const keys = ["github.com/supabitapp/supacode-next", "github.com/supabitapp/uploadthing"];
    const environmentId = EnvironmentId.make("environment-remote");
    persistState(
      makeUiState({ sidebarProjectScopeKeys: keys, sidebarEnvironmentScopeId: environmentId }),
    );

    const persisted = JSON.parse(
      localStorageStub.getItem(PERSISTED_STATE_KEY) ?? "{}",
    ) as PersistedUiState;

    expect(parsePersistedState(persisted)).toMatchObject({
      sidebarProjectScopeKeys: keys,
      sidebarEnvironmentScopeId: environmentId,
    });
  });
});
