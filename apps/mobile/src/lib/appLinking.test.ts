import * as NodeModule from "node:module";
import { describe, expect, it, vi } from "vite-plus/test";

import type { NavigationState } from "@react-navigation/native";
import {
  appSchemeURL,
  consumeInitialAppURL,
  FILE_PATH_LINK_PARAM,
  findLinkedRoute,
  findStackRoute,
  restoreDraftLinkState,
  shouldHandleAppLink,
  takeCachedAndroidNotificationPath,
  updateLinkedRoute,
} from "./appLinking";

describe("shouldHandleAppLink", () => {
  it.each(["supaterm://"])("ignores scheme-only URL %s", (url) => {
    expect(shouldHandleAppLink(url)).toBe(false);
  });

  it.each(["supaterm://threads/env-1/thread-1", "supaterm://pair?pairingUrl=x"])(
    "handles path-bearing URL %s",
    (url) => {
      expect(shouldHandleAppLink(url)).toBe(true);
    },
  );

  it.each(["supaterm://expo-sharing/anything"])("ignores lifecycle URL %s", (url) => {
    expect(shouldHandleAppLink(url)).toBe(false);
  });
});

describe("appSchemeURL", () => {
  it("turns a thread link on app.supaterm.com into the app's own link, its web address a query", () => {
    expect(
      appSchemeURL("https://app.supaterm.com/env-1/mcp%3Alaunch%3Aabc#at=https://box.ts.net:4433"),
    ).toBe("supaterm://threads/env-1/mcp%3Alaunch%3Aabc?at=https%3A%2F%2Fbox.ts.net%3A4433");
    expect(appSchemeURL("https://app.supaterm.com/env-1/thread-1?prompt=go")).toBe(
      "supaterm://threads/env-1/thread-1?prompt=go",
    );
  });

  it.each([
    "supaterm://threads/env-1/thread-1",
    "https://app.supaterm.com/settings/general",
    "https://example.test/env-1/thread-1",
  ])("leaves %s as it is", (url) => {
    expect(appSchemeURL(url)).toBe(url);
  });
});

describe("consumeInitialAppURL", () => {
  it("clears a handled Android launch URL once consumed so a later reload does not reopen it", async () => {
    let activityUrl: string | null = "supaterm://threads/env-1/done-thread";
    const clearInitialURL = vi.fn();
    const consumeNativeLaunchIntent = vi.fn(async () => {
      if (activityUrl === null) return false;
      activityUrl = null;
      return true;
    });
    const read = () =>
      consumeInitialAppURL({
        getInitialURL: async () => activityUrl,
        clearInitialURL,
        consumeNativeLaunchIntent,
        isAndroid: true,
      });

    await expect(read()).resolves.toBe("supaterm://threads/env-1/done-thread");
    expect(clearInitialURL).toHaveBeenCalledTimes(1);
    expect(consumeNativeLaunchIntent).toHaveBeenCalledTimes(1);

    await expect(read()).resolves.toBeNull();
    expect(clearInitialURL).toHaveBeenCalledTimes(1);
    expect(consumeNativeLaunchIntent).toHaveBeenCalledTimes(1);
  });

  it("does not reopen a handled iOS launch URL after a JS reload", async () => {
    let launchUrl: string | null = "supaterm://threads/env-1/launch-thread";
    const read = () =>
      consumeInitialAppURL({
        getInitialURL: async () => launchUrl,
        consumeNativeLaunchIntent: async () => {
          launchUrl = null;
          return true;
        },
        cloudConfigured: true,
        isAndroid: false,
      });

    await expect(read()).resolves.toBe("supaterm://threads/env-1/launch-thread");
    await expect(read()).resolves.toBeNull();
  });

  it("drops an iOS launch URL that an earlier JS instance consumed", async () => {
    const url = "supaterm://threads/env-1/launch-thread";
    let consumedUrl: string | null = null;
    const read = () =>
      consumeInitialAppURL({
        getInitialURL: async () => url,
        consumeNativeLaunchIntent: (launchUrl) => {
          if (consumedUrl === launchUrl) return false;
          consumedUrl = launchUrl;
          return true;
        },
        cloudConfigured: true,
        isAndroid: false,
      });

    await expect(read()).resolves.toBe(url);
    await expect(read()).resolves.toBeNull();
  });

  it("leaves dev-client and expo-sharing launch URLs untouched", async () => {
    const clearInitialURL = vi.fn();
    const consumeNativeLaunchIntent = vi.fn(async () => true);

    await expect(
      consumeInitialAppURL({
        getInitialURL: async () =>
          "supaterm-dev://expo-development-client/?url=http%3A%2F%2F127.0.0.1",
        clearInitialURL,
        consumeNativeLaunchIntent,
        isAndroid: true,
      }),
    ).resolves.toBe("supaterm-dev://expo-development-client/?url=http%3A%2F%2F127.0.0.1");

    await expect(
      consumeInitialAppURL({
        getInitialURL: async () => "supaterm://expo-sharing/anything",
        clearInitialURL,
        consumeNativeLaunchIntent,
        isAndroid: true,
      }),
    ).resolves.toBe("supaterm://expo-sharing/anything");

    await expect(
      consumeInitialAppURL({
        getInitialURL: async () => "supaterm://threads/env-1/thread-1",
        clearInitialURL,
        consumeNativeLaunchIntent,
        isAndroid: false,
      }),
    ).resolves.toBe("supaterm://threads/env-1/thread-1");

    expect(clearInitialURL).not.toHaveBeenCalled();
    expect(consumeNativeLaunchIntent).not.toHaveBeenCalled();
  });

  it("still returns a valid cold-start link when cleanup hooks throw", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const clearInitialURL = vi.fn(() => {
      throw new Error("clear failed");
    });
    const consumeNativeLaunchIntent = vi.fn(async () => {
      throw new Error("native consume failed");
    });

    try {
      await expect(
        consumeInitialAppURL({
          getInitialURL: async () => "supaterm://threads/env-1/thread-1",
          clearInitialURL,
          consumeNativeLaunchIntent,
          isAndroid: true,
        }),
      ).resolves.toBe("supaterm://threads/env-1/thread-1");

      expect(clearInitialURL).toHaveBeenCalledTimes(1);
      expect(consumeNativeLaunchIntent).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
    }
  });
});

describe("takeCachedAndroidNotificationPath", () => {
  function cachedLinking(url: string | null) {
    const linking = {
      url,
      getLinkingURL: () => linking.url,
      clearInitialURL: vi.fn(() => {
        linking.url = null;
      }),
    };
    return linking;
  }

  it("opens a notification tap that arrived before navigation was ready, once", () => {
    const linking = cachedLinking("supaterm-preview://threads/env-1/thread-1");

    expect(takeCachedAndroidNotificationPath(linking)).toBe("/threads/env-1/thread-1");
    expect(takeCachedAndroidNotificationPath(linking)).toBeUndefined();
    expect(linking.clearInitialURL).toHaveBeenCalledTimes(1);
  });

  it("leaves other cached links and a newer cached tap alone", () => {
    const other = cachedLinking("supaterm://pair?pairingUrl=x");
    expect(takeCachedAndroidNotificationPath(other)).toBeUndefined();

    const newer = cachedLinking("supaterm://threads/env-1/thread-2");
    expect(
      takeCachedAndroidNotificationPath(newer, "supaterm://threads/env-1/thread-1"),
    ).toBeUndefined();
    expect(other.clearInitialURL).not.toHaveBeenCalled();
    expect(newer.clearInitialURL).not.toHaveBeenCalled();
  });
});

describe("file deep links", () => {
  const { getStateFromPath } = NodeModule.createRequire(
    NodeModule.createRequire(import.meta.url).resolve("@react-navigation/native/package.json"),
  )("@react-navigation/core") as {
    readonly getStateFromPath: typeof import("@react-navigation/native").getStateFromPath;
  };
  const screens = {
    ThreadFiles: "threads/:environmentId/:threadId/files",
    ThreadFile: `threads/:environmentId/:threadId/files/${FILE_PATH_LINK_PARAM}`,
    NotFound: "*",
  };

  it.each(["packages/expo-development-client.ts"])("opens the file %s", (path) => {
    expect(getStateFromPath(`threads/env-1/thread-1/files/${path}`, { screens })?.routes).toEqual([
      expect.objectContaining({
        name: "ThreadFile",
        params: {
          environmentId: "env-1",
          threadId: "thread-1",
          path: decodeURIComponent(path),
        },
      }),
    ]);
  });
});

describe("draft deep links", () => {
  it("opens the old draft URL on the thread screen with its draft identity", () => {
    const draft = { projectId: "project-1", environmentId: "env-1", draftId: "draft-1" };
    expect(
      restoreDraftLinkState(
        { routes: [{ name: "Home" }, { name: "Thread", params: draft }] },
        "/new/draft?draftId=draft-1",
      ),
    ).toEqual({
      index: 1,
      routes: [{ name: "Home" }, { name: "Thread", params: { draft } }],
    });
  });

  it.each([["environment", "NewTaskEnvironment"]])(
    "restores a draft beneath its %s screen",
    (path, name) => {
      const params = { environmentId: "env-1", projectId: "project-1" };
      const target = { name, params };
      expect(
        restoreDraftLinkState({ routes: [{ name: "Home" }, target] }, `/new/draft/${path}`),
      ).toEqual({
        index: 2,
        routes: [{ name: "Home" }, { name: "Thread", params: { draft: params } }, target],
      });
    },
  );

  it.each(["/new/draft"])("drops the checkout a %s link names", (path) => {
    const project = { environmentId: "env-1", projectId: "project-1" };
    const linked = { ...project, branch: "other", worktreePath: "/elsewhere" };
    const name = path === "/new/draft" ? "Thread" : "NewTaskBranch";
    expect(restoreDraftLinkState({ routes: [{ name, params: linked }] }, path)?.routes[0]).toEqual({
      name: "Thread",
      params: { draft: project },
    });
  });

  it("leaves live-thread and project-selection links unchanged", () => {
    const state = { routes: [{ name: "Thread", params: { threadId: "thread-1" } }] };
    expect(restoreDraftLinkState(state, "/threads/env-1/thread-1")).toBe(state);
    expect(restoreDraftLinkState(state, "/new")).toBe(state);
    expect(restoreDraftLinkState(undefined, "/new/draft")).toBeUndefined();
  });
});

describe("nested link routes", () => {
  const settingsLink = {
    routes: [
      { name: "Home" },
      {
        name: "SettingsSheet",
        state: {
          routes: [
            { name: "Settings" },
            { name: "SettingsEnvironmentNew", params: { pairingUrl: "x", autoConnect: "1" } },
          ],
        },
      },
    ],
  };

  it("rewrites a nested route without touching the rest of the state", () => {
    const next = updateLinkedRoute(settingsLink, ["SettingsEnvironmentNew"], (route) => ({
      ...route,
      params: { pairingUrl: "x" },
    }));
    expect(findLinkedRoute(next, ["SettingsEnvironmentNew"])?.params).toEqual({ pairingUrl: "x" });
    expect(next?.routes[0]).toBe(settingsLink.routes[0]);
    expect(updateLinkedRoute(settingsLink, ["ConnectionsNew"], (route) => route)).toBe(
      settingsLink,
    );
  });
});

describe("findStackRoute", () => {
  const stack = (key: string, routes: NavigationState["routes"]) =>
    ({
      key,
      index: routes.length - 1,
      routeNames: routes.map((route) => route.name),
      routes,
      stale: false,
      type: "stack",
    }) as NavigationState;

  it("finds a nested screen with the navigator that holds it", () => {
    const root = stack("root", [
      { key: "home", name: "Home" },
      {
        key: "settings",
        name: "Settings",
        state: stack("settings-stack", [{ key: "new-task", name: "NewTaskProject" }]),
      },
    ]);
    expect(findStackRoute(root, "NewTaskProject")).toEqual({
      navigatorKey: "settings-stack",
      routeKey: "new-task",
      focused: true,
    });
  });
});
