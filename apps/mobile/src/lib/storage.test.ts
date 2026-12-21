import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => {
  const values = new Map<string, string>();
  let preferencesJson: string | null = null;
  let preferencesUpdatedAt = 0;
  let loadPreferencesFails = false;
  let savePreferencesFails = false;
  return {
    clear: () => {
      values.clear();
      preferencesJson = null;
      preferencesUpdatedAt = 0;
      loadPreferencesFails = false;
      savePreferencesFails = false;
    },
    getStoredValue: (key: string) => values.get(key) ?? null,
    getPreferencesJson: () => preferencesJson,
    setPreferencesJson: (value: string, updatedAt: number) => {
      preferencesJson = value;
      preferencesUpdatedAt = updatedAt;
    },
    setDatabaseFailures: (load: boolean, save: boolean) => {
      loadPreferencesFails = load;
      savePreferencesFails = save;
    },
    getItemAsync: vi.fn((key: string) => Promise.resolve(values.get(key) ?? null)),
    setItemAsync: vi.fn((key: string, value: string) => {
      values.set(key, value);
      return Promise.resolve();
    }),
    deleteItemAsync: vi.fn((key: string) => {
      values.delete(key);
      return Promise.resolve();
    }),
    database: {
      closeAsync: vi.fn(() => Promise.resolve()),
      execAsync: vi.fn(() => Promise.resolve()),
      withExclusiveTransactionAsync: vi.fn(
        (
          run: (transaction: {
            execAsync: () => Promise<void>;
            getFirstAsync: () => Promise<{ readonly user_version: number }>;
          }) => Promise<void>,
        ) =>
          run({
            execAsync: () => Promise.resolve(),
            getFirstAsync: () => Promise.resolve({ user_version: 0 }),
          }),
      ),
      getFirstAsync: vi.fn((sql: string) => {
        if (sql === "PRAGMA user_version") return Promise.resolve({ user_version: 0 });
        if (loadPreferencesFails) {
          return Promise.reject(new Error("database unavailable"));
        }
        return Promise.resolve(
          preferencesJson === null
            ? null
            : { payload: preferencesJson, updatedAt: preferencesUpdatedAt },
        );
      }),
      runAsync: vi.fn((_sql: string, payload?: unknown, updatedAt?: unknown) => {
        if (savePreferencesFails) {
          return Promise.reject(new Error("database unavailable"));
        }
        if (typeof payload === "string") {
          preferencesJson = payload;
        }
        if (typeof updatedAt === "number") {
          preferencesUpdatedAt = updatedAt;
        }
        return Promise.resolve();
      }),
    },
  };
});

vi.mock("expo", () => ({
  requireOptionalNativeModule: () => null,
}));

vi.mock("expo-secure-store", () => ({
  deleteItemAsync: mocks.deleteItemAsync,
  getItemAsync: mocks.getItemAsync,
  setItemAsync: mocks.setItemAsync,
}));

vi.mock("expo-sqlite", () => ({
  openDatabaseAsync: vi.fn(() => Promise.resolve(mocks.database)),
}));

vi.mock("expo-crypto", () => ({
  getRandomBytes: vi.fn(() => new Uint8Array(16)),
}));

vi.mock("expo-constants", () => ({
  default: { expoConfig: { extra: {} } },
}));

vi.mock("react-native", () => ({
  AppState: {
    currentState: "active",
    addEventListener: vi.fn(() => ({ remove: vi.fn() })),
  },
  Platform: {
    OS: "ios",
  },
}));

import * as Effect from "effect/Effect";
import { loadPreferences, savePreferencesPatch } from "../persistence/imperative";
import { MobilePreferencesStore } from "../persistence/mobile-preferences";
import { runtime } from "./runtime";

describe("mobile storage", () => {
  beforeEach(() => {
    mocks.clear();
    vi.clearAllMocks();
  });

  it("persists tab order locally and retains it when another preference changes", async () => {
    const navigationTabOrder = ["usage", "threads", "pullRequests"];
    const hiddenNavigationTabs = ["issues", "home"];
    await savePreferencesPatch({
      navigationTabOrder,
      hiddenNavigationTabs,
      resizeImageAttachments: false,
      dictationEnabled: false,
    });
    await savePreferencesPatch({ baseFontSize: 19, fontId: "dm-sans", monoFontId: "meslo" });
    await expect(loadPreferences()).resolves.toEqual({
      fontId: "dm-sans",
      monoFontId: "meslo",
      navigationTabOrder,
      hiddenNavigationTabs,
      baseFontSize: 19,
      resizeImageAttachments: false,
      dictationEnabled: false,
    });
  });

  it("discards malformed saved PR and issue views without discarding other preferences", async () => {
    const validView = {
      id: "reviewing",
      name: "Review queue",
      environmentId: null,
      query: "bug",
      controls: { state: "open", involvement: "reviewing", filters: {}, sort: "updated" },
    } as const;
    const validIssueView = {
      id: "assigned",
      name: "Assigned",
      query: "",
      state: "open",
      involvement: "assigned",
      sort: "updated",
      labels: ["bug"],
      assignee: { login: "octocat", name: null },
    } as const;
    const projectIssueView = {
      ...validIssueView,
      id: "project-assigned",
      name: "Project assigned",
      projectId: "proj-1",
      projectEnvironmentId: "env-1",
    } as const;
    mocks.setPreferencesJson(
      JSON.stringify({
        baseFontSize: 17,
        pullRequestSavedViews: [
          validView,
          {
            ...validView,
            id: "invalid",
            name: "Broken",
            controls: { ...validView.controls, sort: "unknown" },
          },
        ],
        issueSavedViews: [
          validIssueView,
          projectIssueView,
          { ...validIssueView, id: "invalid", involvement: "x" },
          { ...validIssueView, id: "invalid-project", projectId: "" },
        ],
      }),
      10,
    );
    expect(await loadPreferences()).toEqual({
      baseFontSize: 17,
      pullRequestSavedViews: [validView],
      issueSavedViews: [validIssueView, projectIssueView],
    });
  });

  it("never replaces saved views from a partial fallback when SQLite cannot be read", async () => {
    const original = {
      id: "review",
      name: "Review",
      environmentId: null,
      query: "bug",
      controls: { state: "open", involvement: "reviewing", filters: {}, sort: "updated" },
    } as const;
    await savePreferencesPatch({ pullRequestSavedViews: [original] });
    mocks.setDatabaseFailures(true, false);
    await savePreferencesPatch({ language: "de" });
    const append = () =>
      runtime.runPromise(
        MobilePreferencesStore.pipe(
          Effect.flatMap((store) =>
            store.update((current) => ({
              pullRequestSavedViews: [
                ...(current.pullRequestSavedViews ?? []),
                { ...original, id: "new", name: "New" },
              ],
            })),
          ),
        ),
      );
    await expect(append()).rejects.toMatchObject({ _tag: "MobilePreferencesSaveError" });
    mocks.setDatabaseFailures(false, false);
    await append();
    expect(await loadPreferences()).toEqual({
      language: "de",
      pullRequestSavedViews: [original, { ...original, id: "new", name: "New" }],
    });
  });

  it("does not revive a stale snapshot after failed fallback cleanup and a failed read", async () => {
    mocks.setDatabaseFailures(false, true);
    await savePreferencesPatch({ baseFontSize: 17 });
    mocks.setDatabaseFailures(false, false);
    mocks.deleteItemAsync.mockRejectedValueOnce(new Error("locked"));
    await savePreferencesPatch({ baseFontSize: 19 });
    expect(mocks.getStoredValue("supaterm.preferences.fallback")).not.toBeNull();
    mocks.setDatabaseFailures(true, false);
    await savePreferencesPatch({ language: "de" });
    mocks.setDatabaseFailures(false, false);
    await expect(loadPreferences()).resolves.toEqual({ baseFontSize: 19, language: "de" });
  });

  it("ignores invalid tab-order entries without dropping other saved preferences", async () => {
    mocks.setPreferencesJson(
      JSON.stringify({
        navigationTabOrder: ["usage", null, 4, "threads"],
        hiddenNavigationTabs: ["home", null],
        fontId: "unknown",
        monoFontId: "unknown",
        baseFontSize: 18,
      }),
      1,
    );
    await expect(loadPreferences()).resolves.toEqual({
      navigationTabOrder: ["usage", "threads"],
      hiddenNavigationTabs: ["home"],
      baseFontSize: 18,
    });
  });

  it("persists independent light and dark theme choices", async () => {
    mocks.setPreferencesJson(
      JSON.stringify({
        lightThemeId: "catppuccin-latte",
        darkThemeId: "nord",
        themeMode: "system",
      }),
      10,
    );

    await expect(loadPreferences()).resolves.toEqual({
      lightThemeId: "catppuccin-latte",
      darkThemeId: "nord",
      themeMode: "system",
    });
  });

  it("persists Material You independently for each appearance", async () => {
    const themes = { lightThemeId: "material-you", darkThemeId: "nord" } as const;
    await savePreferencesPatch(themes);
    await expect(loadPreferences()).resolves.toEqual(themes);
    await savePreferencesPatch({ lightThemeId: "one-light" });
    await expect(loadPreferences()).resolves.toEqual({ ...themes, lightThemeId: "one-light" });
  });

  it.each([true, false])(
    "preserves unrelated settings after a failed read (write failure: %s)",
    async (failWrite) => {
      const original = { baseFontSize: 17, dictationEnabled: false };
      mocks.setPreferencesJson(JSON.stringify(original), 1);
      mocks.setDatabaseFailures(true, failWrite);
      await savePreferencesPatch({ language: "de" });
      await savePreferencesPatch({ codeFontSize: null });
      expect(JSON.parse(mocks.getPreferencesJson()!)).toEqual(original);

      mocks.setDatabaseFailures(false, false);
      const recovered = { ...original, language: "de", codeFontSize: null };
      await expect(loadPreferences()).resolves.toEqual(recovered);
      expect(JSON.parse(mocks.getPreferencesJson()!)).toEqual(recovered);
      expect(mocks.getStoredValue("supaterm.preferences.fallback")).toBeNull();
    },
  );

  it("keeps pending edits when secure storage is temporarily unreadable", async () => {
    mocks.setPreferencesJson(JSON.stringify({ baseFontSize: 17 }), 1);
    mocks.setDatabaseFailures(true, true);
    await savePreferencesPatch({ language: "fr" });
    mocks.setDatabaseFailures(false, false);
    mocks.getItemAsync.mockRejectedValueOnce(new Error("locked"));
    await expect(savePreferencesPatch({ baseFontSize: 19 })).rejects.toMatchObject({
      _tag: "MobilePreferencesSaveError",
    });
    await expect(loadPreferences()).resolves.toEqual({ baseFontSize: 17, language: "fr" });
  });

  it("recovers a pending reset even when the first database write fails", async () => {
    mocks.setPreferencesJson(JSON.stringify({ language: "fr", baseFontSize: 17 }), 1);
    await mocks.setItemAsync(
      "supaterm.preferences.fallback",
      JSON.stringify({
        payload: "{}",
        patchKeys: ["language"],
        updatedAt: 2,
      }),
    );
    mocks.setDatabaseFailures(false, true);
    await expect(loadPreferences()).resolves.toEqual({ baseFontSize: 17 });
    mocks.setDatabaseFailures(false, false);
    await expect(savePreferencesPatch({ codeFontSize: null })).resolves.toEqual({
      baseFontSize: 17,
      codeFontSize: null,
    });
    expect(JSON.parse(mocks.getPreferencesJson()!)).toEqual({
      baseFontSize: 17,
      codeFontSize: null,
    });
  });

  it("falls back to secure storage when SQLite cannot save preferences", async () => {
    mocks.setDatabaseFailures(false, true);
    await expect(savePreferencesPatch({ baseFontSize: 19 })).resolves.toEqual({ baseFontSize: 19 });
    const fallback = JSON.parse(mocks.getStoredValue("supaterm.preferences.fallback") ?? "") as {
      readonly payload: string;
      readonly updatedAt: number;
    };
    expect(JSON.parse(fallback.payload)).toEqual({ baseFontSize: 19 });
    expect(fallback.updatedAt).toEqual(expect.any(Number));
  });

  it.each(["status", "project"] as const)("persists %s thread grouping", async (threadGrouping) => {
    await savePreferencesPatch({ threadGrouping });
    await expect(loadPreferences()).resolves.toEqual({ threadGrouping });
  });

  it("drops invalid thread grouping without discarding other preferences", async () => {
    mocks.setPreferencesJson(JSON.stringify({ threadGrouping: "unknown", baseFontSize: 17 }), 10);
    await expect(loadPreferences()).resolves.toEqual({ baseFontSize: 17 });
  });

  it("persists collapsed thread list groups and drops non-string keys", async () => {
    await savePreferencesPatch({ threadListCollapsedGroups: ["project:a", "project:b"] });
    await expect(loadPreferences()).resolves.toEqual({
      threadListCollapsedGroups: ["project:a", "project:b"],
    });
    mocks.setPreferencesJson(JSON.stringify({ threadListCollapsedGroups: ["project:a", 1] }), 10);
    await expect(loadPreferences()).resolves.toEqual({ threadListCollapsedGroups: ["project:a"] });
  });

  it("moves Bluetooth below the built-in microphone once in orders saved by older versions", async () => {
    const airPods = { kind: "bluetooth", uid: "airpods", name: "AirPods" } as const;
    const microphones = [
      { kind: "bluetooth" },
      airPods,
      { kind: "wired" },
      { kind: "builtIn" },
      { kind: "carPlay" },
    ];
    mocks.setPreferencesJson(JSON.stringify({ microphones }), 10);
    await expect(loadPreferences()).resolves.toEqual({
      microphoneOrder: [
        { kind: "wired" },
        { kind: "builtIn" },
        { kind: "bluetooth" },
        airPods,
        { kind: "carPlay" },
      ],
    });
    const microphoneOrder = [airPods, { kind: "builtIn" }] as const;
    await savePreferencesPatch({ microphoneOrder });
    await expect(loadPreferences()).resolves.toEqual({ microphoneOrder });
  });

  it("keeps the issue project filter scoped to its environment", async () => {
    const issueProjectFilter = { environmentId: "env-1", projectId: "proj-1" };
    mocks.setPreferencesJson(JSON.stringify({ issueProjectFilter }), 10);
    await expect(loadPreferences()).resolves.toEqual({ issueProjectFilter });
    mocks.setPreferencesJson(
      JSON.stringify({ issueProjectFilter: { projectId: "proj-1" }, baseFontSize: 17 }),
      11,
    );
    await expect(loadPreferences()).resolves.toEqual({ baseFontSize: 17 });
  });

  it("drops invalid thread list shelf expansion preferences", async () => {
    mocks.setPreferencesJson(
      JSON.stringify({
        baseFontSize: 17,
        threadListDoneShelfExpanded: "false",
        threadListSnoozedShelfExpanded: 1,
      }),
      10,
    );

    await expect(loadPreferences()).resolves.toEqual({ baseFontSize: 17 });
  });
});
