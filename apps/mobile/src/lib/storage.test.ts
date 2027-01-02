import { describe, expect, it } from "@effect/vitest";
import { beforeEach, vi } from "vite-plus/test";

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

vi.mock("expo-secure-store", () => ({
  deleteItemAsync: mocks.deleteItemAsync,
  getItemAsync: mocks.getItemAsync,
  setItemAsync: mocks.setItemAsync,
}));

vi.mock("expo-sqlite", () => ({
  openDatabaseAsync: vi.fn(() => Promise.resolve(mocks.database)),
}));

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as MobileDatabase from "../persistence/mobile-database";
import * as MobilePreferences from "../persistence/mobile-preferences";
import * as MobileSecureStorage from "../persistence/mobile-secure-storage";

// Provided per test, so each test gets a fresh store over the rows it sets up.
const PreferencesLayer = MobilePreferences.layer.pipe(
  Layer.provide(Layer.merge(MobileDatabase.layer, MobileSecureStorage.layer)),
);
// The store keeps its last clean read, so rows that change behind it need another app session.
const inOtherSession = Effect.provide(PreferencesLayer, { local: true });
const Store = MobilePreferences.MobilePreferencesStore;
const loadPreferences = Store.pipe(Effect.flatMap((store) => store.load));
const savePreferencesPatch = (patch: Partial<MobilePreferences.Preferences>) =>
  Store.pipe(Effect.flatMap((store) => store.savePatch(patch)));
const setSecureItem = (key: string, value: string) =>
  Effect.promise(() => mocks.setItemAsync(key, value));

function preferenceIoCalls() {
  const isPreferenceQuery = (sql: string) => sql.includes("client_preferences");
  return {
    selects: mocks.database.getFirstAsync.mock.calls.filter(([sql]) => isPreferenceQuery(sql))
      .length,
    upserts: mocks.database.runAsync.mock.calls.filter(([sql]) => isPreferenceQuery(sql)).length,
    secureStore: mocks.getItemAsync.mock.calls.length + mocks.deleteItemAsync.mock.calls.length,
  };
}

describe("mobile storage", () => {
  beforeEach(() => {
    mocks.clear();
    vi.clearAllMocks();
  });

  it.effect(
    "reads stored preferences once at launch and saves a Done shelf toggle with one write",
    () =>
      Effect.gen(function* () {
        mocks.setPreferencesJson(JSON.stringify({ baseFontSize: 17 }), 10);

        const launched = yield* Effect.all(
          Array.from({ length: 5 }, () => loadPreferences),
          { concurrency: "unbounded" },
        );
        expect(launched).toEqual(Array.from({ length: 5 }, () => ({ baseFontSize: 17 })));
        yield* savePreferencesPatch({ threadListDoneShelfExpanded: true });

        expect(
          preferenceIoCalls(),
          "launch and a settled toggle redo preference reads or fallback deletes",
        ).toEqual({ selects: 1, upserts: 1, secureStore: 1 });
        const expected = { baseFontSize: 17, threadListDoneShelfExpanded: true };
        expect(yield* loadPreferences).toEqual(expected);
        expect(JSON.parse(mocks.getPreferencesJson() ?? "")).toEqual(expected);
      }).pipe(Effect.provide(PreferencesLayer)),
  );

  it.effect("reads a fresh install's empty preferences once and saves its first toggle once", () =>
    Effect.gen(function* () {
      const launched = yield* Effect.all(
        Array.from({ length: 5 }, () => loadPreferences),
        { concurrency: "unbounded" },
      );
      expect(launched).toEqual(Array.from({ length: 5 }, () => ({})));
      yield* savePreferencesPatch({ threadListDoneShelfExpanded: true });

      expect(
        preferenceIoCalls(),
        "a fresh launch and its first toggle redo empty preference reads or fallback deletes",
      ).toEqual({ selects: 1, upserts: 1, secureStore: 1 });
      expect(yield* loadPreferences).toEqual({ threadListDoneShelfExpanded: true });
    }).pipe(Effect.provide(PreferencesLayer)),
  );

  it.effect(
    "recovers a save that fell back to secure storage instead of serving it from memory",
    () =>
      Effect.gen(function* () {
        mocks.setPreferencesJson(JSON.stringify({ baseFontSize: 17 }), 10);
        yield* loadPreferences;
        mocks.setDatabaseFailures(false, true);
        yield* savePreferencesPatch({ baseFontSize: 19 });
        mocks.setDatabaseFailures(false, false);

        expect(yield* loadPreferences).toEqual({ baseFontSize: 19 });
        expect(JSON.parse(mocks.getPreferencesJson() ?? "")).toEqual({ baseFontSize: 19 });
        expect(mocks.getStoredValue("supaterm.preferences.fallback")).toBeNull();
        yield* savePreferencesPatch({ codeWordBreak: true });
        expect(yield* loadPreferences).toEqual({ baseFontSize: 19, codeWordBreak: true });
      }).pipe(Effect.provide(PreferencesLayer)),
  );

  it.effect("does not keep a read in memory while newer edits may wait in secure storage", () =>
    Effect.gen(function* () {
      mocks.setPreferencesJson(JSON.stringify({ baseFontSize: 17 }), 10);
      yield* setSecureItem(
        "supaterm.preferences.fallback",
        JSON.stringify({
          payload: JSON.stringify({ language: "fr" }),
          patchKeys: ["language"],
          updatedAt: 11,
        }),
      );
      mocks.getItemAsync.mockRejectedValueOnce(new Error("locked"));
      expect(yield* loadPreferences).toEqual({ baseFontSize: 17 });
      yield* savePreferencesPatch({ codeWordBreak: true });
      expect(yield* loadPreferences).toEqual({
        baseFontSize: 17,
        language: "fr",
        codeWordBreak: true,
      });
    }).pipe(Effect.provide(PreferencesLayer)),
  );

  it.effect("persists tab order locally and retains it when another preference changes", () =>
    Effect.gen(function* () {
      const navigationTabOrder = ["usage", "threads", "pullRequests"];
      const hiddenNavigationTabs = ["issues", "home"];
      yield* savePreferencesPatch({
        navigationTabOrder,
        hiddenNavigationTabs,
        resizeImageAttachments: false,
        dictationEnabled: false,
      });
      yield* savePreferencesPatch({ baseFontSize: 19, fontId: "dm-sans", monoFontId: "meslo" });
      expect(yield* loadPreferences).toEqual({
        fontId: "dm-sans",
        monoFontId: "meslo",
        navigationTabOrder,
        hiddenNavigationTabs,
        baseFontSize: 19,
        resizeImageAttachments: false,
        dictationEnabled: false,
      });
    }).pipe(Effect.provide(PreferencesLayer)),
  );

  it.effect("saves what the app noticed only on top of preferences it could read", () =>
    Effect.gen(function* () {
      const saveNoticed = (patch: Partial<MobilePreferences.Preferences>) =>
        Store.pipe(Effect.flatMap((store) => store.saveNoticed(patch)));
      mocks.setPreferencesJson(JSON.stringify({ baseFontSize: 17 }), 10);
      mocks.setDatabaseFailures(true, true);
      expect(yield* loadPreferences).toEqual({});
      yield* saveNoticed({ hingelessDeviceModel: "iPhone16,1" });
      expect(mocks.getStoredValue("supaterm.preferences.fallback")).toBeNull();

      // Also when only the read failed: the row it would replace is intact.
      mocks.setDatabaseFailures(true, false);
      yield* saveNoticed({ hingelessDeviceModel: "iPhone16,1" });
      expect(JSON.parse(mocks.getPreferencesJson() ?? "")).toEqual({ baseFontSize: 17 });

      mocks.setDatabaseFailures(false, false);
      yield* saveNoticed({ hingelessDeviceModel: "iPhone16,1" });
      const expected = { baseFontSize: 17, hingelessDeviceModel: "iPhone16,1" };
      expect(yield* loadPreferences).toEqual(expected);
      expect(JSON.parse(mocks.getPreferencesJson() ?? "")).toEqual(expected);
    }).pipe(Effect.provide(PreferencesLayer)),
  );

  it.effect(
    "discards malformed saved PR and issue views without discarding other preferences",
    () =>
      Effect.gen(function* () {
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
        expect(yield* loadPreferences).toEqual({
          baseFontSize: 17,
          pullRequestSavedViews: [validView],
          issueSavedViews: [validIssueView, projectIssueView],
        });
      }).pipe(Effect.provide(PreferencesLayer)),
  );

  it.effect("never replaces saved views from a partial fallback when SQLite cannot be read", () =>
    Effect.gen(function* () {
      const original = {
        id: "review",
        name: "Review",
        environmentId: null,
        query: "bug",
        controls: { state: "open", involvement: "reviewing", filters: {}, sort: "updated" },
      } as const;
      mocks.setPreferencesJson(JSON.stringify({ pullRequestSavedViews: [original] }), 1);
      mocks.setDatabaseFailures(true, false);
      yield* savePreferencesPatch({ language: "de" });
      const append = Store.pipe(
        Effect.flatMap((store) =>
          store.update((current) => ({
            pullRequestSavedViews: [
              ...(current.pullRequestSavedViews ?? []),
              { ...original, id: "new", name: "New" },
            ],
          })),
        ),
      );
      expect(yield* Effect.flip(append)).toMatchObject({ _tag: "MobilePreferencesSaveError" });
      mocks.setDatabaseFailures(false, false);
      yield* append;
      expect(yield* loadPreferences).toEqual({
        language: "de",
        pullRequestSavedViews: [original, { ...original, id: "new", name: "New" }],
      });
    }).pipe(Effect.provide(PreferencesLayer)),
  );

  it.effect(
    "does not revive a stale snapshot after failed fallback cleanup and a failed read",
    () =>
      Effect.gen(function* () {
        mocks.setDatabaseFailures(false, true);
        yield* savePreferencesPatch({ baseFontSize: 17 });
        mocks.setDatabaseFailures(false, false);
        mocks.deleteItemAsync.mockRejectedValueOnce(new Error("locked"));
        yield* savePreferencesPatch({ baseFontSize: 19 });
        expect(mocks.getStoredValue("supaterm.preferences.fallback")).not.toBeNull();
        mocks.setDatabaseFailures(true, false);
        yield* savePreferencesPatch({ language: "de" });
        mocks.setDatabaseFailures(false, false);
        expect(yield* loadPreferences).toEqual({ baseFontSize: 19, language: "de" });
      }).pipe(Effect.provide(PreferencesLayer)),
  );

  it.effect("ignores invalid tab-order entries without dropping other saved preferences", () =>
    Effect.gen(function* () {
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
      expect(yield* loadPreferences).toEqual({
        navigationTabOrder: ["usage", "threads"],
        hiddenNavigationTabs: ["home"],
        baseFontSize: 18,
      });
    }).pipe(Effect.provide(PreferencesLayer)),
  );

  it.effect("persists independent light and dark theme choices", () =>
    Effect.gen(function* () {
      mocks.setPreferencesJson(
        JSON.stringify({
          lightThemeId: "catppuccin-latte",
          darkThemeId: "nord",
          themeMode: "system",
        }),
        10,
      );

      expect(yield* loadPreferences).toEqual({
        lightThemeId: "catppuccin-latte",
        darkThemeId: "nord",
        themeMode: "system",
      });
    }).pipe(Effect.provide(PreferencesLayer)),
  );

  it.effect("persists Material You independently for each appearance", () =>
    Effect.gen(function* () {
      const themes = { lightThemeId: "material-you", darkThemeId: "nord" } as const;
      yield* savePreferencesPatch(themes);
      expect(yield* loadPreferences).toEqual(themes);
      yield* savePreferencesPatch({ lightThemeId: "one-light" });
      expect(yield* loadPreferences).toEqual({ ...themes, lightThemeId: "one-light" });
    }).pipe(Effect.provide(PreferencesLayer)),
  );

  it.effect.each([true, false])(
    "preserves unrelated settings after a failed read (write failure: %s)",
    (failWrite) =>
      Effect.gen(function* () {
        const original = { baseFontSize: 17, dictationEnabled: false };
        mocks.setPreferencesJson(JSON.stringify(original), 1);
        mocks.setDatabaseFailures(true, failWrite);
        yield* savePreferencesPatch({ language: "de" });
        yield* savePreferencesPatch({ codeFontSize: null });
        expect(JSON.parse(mocks.getPreferencesJson()!)).toEqual(original);

        mocks.setDatabaseFailures(false, false);
        const recovered = { ...original, language: "de", codeFontSize: null };
        expect(yield* loadPreferences).toEqual(recovered);
        expect(JSON.parse(mocks.getPreferencesJson()!)).toEqual(recovered);
        expect(mocks.getStoredValue("supaterm.preferences.fallback")).toBeNull();
      }).pipe(Effect.provide(PreferencesLayer)),
  );

  it.effect("keeps pending edits when secure storage is temporarily unreadable", () =>
    Effect.gen(function* () {
      mocks.setPreferencesJson(JSON.stringify({ baseFontSize: 17 }), 1);
      mocks.setDatabaseFailures(true, true);
      yield* savePreferencesPatch({ language: "fr" });
      mocks.setDatabaseFailures(false, false);
      mocks.getItemAsync.mockRejectedValueOnce(new Error("locked"));
      expect(yield* Effect.flip(savePreferencesPatch({ baseFontSize: 19 }))).toMatchObject({
        _tag: "MobilePreferencesSaveError",
      });
      expect(yield* loadPreferences).toEqual({ baseFontSize: 17, language: "fr" });
    }).pipe(Effect.provide(PreferencesLayer)),
  );

  it.effect("recovers a pending reset even when the first database write fails", () =>
    Effect.gen(function* () {
      mocks.setPreferencesJson(JSON.stringify({ language: "fr", baseFontSize: 17 }), 1);
      yield* setSecureItem(
        "supaterm.preferences.fallback",
        JSON.stringify({
          payload: "{}",
          patchKeys: ["language"],
          updatedAt: 2,
        }),
      );
      mocks.setDatabaseFailures(false, true);
      expect(yield* loadPreferences).toEqual({ baseFontSize: 17 });
      mocks.setDatabaseFailures(false, false);
      expect(yield* savePreferencesPatch({ codeFontSize: null })).toEqual({
        baseFontSize: 17,
        codeFontSize: null,
      });
      expect(JSON.parse(mocks.getPreferencesJson()!)).toEqual({
        baseFontSize: 17,
        codeFontSize: null,
      });
    }).pipe(Effect.provide(PreferencesLayer)),
  );

  it.effect("falls back to secure storage when SQLite cannot save preferences", () =>
    Effect.gen(function* () {
      mocks.setDatabaseFailures(false, true);
      expect(yield* savePreferencesPatch({ baseFontSize: 19 })).toEqual({ baseFontSize: 19 });
      const fallback = JSON.parse(mocks.getStoredValue("supaterm.preferences.fallback") ?? "") as {
        readonly payload: string;
        readonly updatedAt: number;
      };
      expect(JSON.parse(fallback.payload)).toEqual({ baseFontSize: 19 });
      expect(fallback.updatedAt).toEqual(expect.any(Number));
    }).pipe(Effect.provide(PreferencesLayer)),
  );

  it.effect("persists thread grouping", () =>
    Effect.gen(function* () {
      yield* savePreferencesPatch({ threadGrouping: "none" });
      expect(yield* loadPreferences).toEqual({ threadGrouping: "none" });
    }).pipe(Effect.provide(PreferencesLayer)),
  );

  it.effect("drops a retired thread grouping without discarding other preferences", () =>
    Effect.gen(function* () {
      mocks.setPreferencesJson(JSON.stringify({ threadGrouping: "status", baseFontSize: 17 }), 10);
      expect(yield* loadPreferences).toEqual({ baseFontSize: 17 });
    }).pipe(Effect.provide(PreferencesLayer)),
  );

  it.effect("persists collapsed thread list groups and drops non-string keys", () =>
    Effect.gen(function* () {
      yield* Effect.gen(function* () {
        yield* savePreferencesPatch({ threadListCollapsedGroups: ["project:a", "project:b"] });
        expect(yield* loadPreferences).toEqual({
          threadListCollapsedGroups: ["project:a", "project:b"],
        });
      }).pipe(inOtherSession);
      mocks.setPreferencesJson(JSON.stringify({ threadListCollapsedGroups: ["project:a", 1] }), 10);
      expect(yield* loadPreferences).toEqual({ threadListCollapsedGroups: ["project:a"] });
    }).pipe(Effect.provide(PreferencesLayer)),
  );

  it.effect(
    "moves Bluetooth below the built-in microphone once in orders saved by older versions",
    () =>
      Effect.gen(function* () {
        const airPods = { kind: "bluetooth", uid: "airpods", name: "AirPods" } as const;
        const microphones = [
          { kind: "bluetooth" },
          airPods,
          { kind: "wired" },
          { kind: "builtIn" },
          { kind: "carPlay" },
        ];
        mocks.setPreferencesJson(JSON.stringify({ microphones }), 10);
        expect(yield* loadPreferences).toEqual({
          microphonePriority: [
            { kind: "wired" },
            { kind: "builtIn" },
            { kind: "bluetooth" },
            airPods,
            { kind: "carPlay" },
          ],
        });
        const microphonePriority = [airPods, { kind: "builtIn" }] as const;
        yield* savePreferencesPatch({ microphonePriority });
        expect(yield* loadPreferences).toEqual({ microphonePriority });
      }).pipe(Effect.provide(PreferencesLayer)),
  );

  it.effect(
    "updates saved microphone defaults once and keeps named devices and custom orders",
    () =>
      Effect.gen(function* () {
        const wired = { kind: "wired" } as const;
        const builtIn = { kind: "builtIn" } as const;
        const headset = { kind: "bluetooth", uid: "headset", name: "Headset" } as const;
        const bluetooth = { kind: "bluetooth" } as const;
        const carPlay = { kind: "carPlay" } as const;
        const android = [wired, builtIn, headset, bluetooth];
        mocks.setPreferencesJson(JSON.stringify({ microphoneOrder: android }), 10);
        expect((yield* loadPreferences.pipe(inOtherSession)).microphonePriority).toEqual([
          headset,
          bluetooth,
          wired,
          builtIn,
        ]);
        const custom = [headset, wired, builtIn, bluetooth];
        mocks.setPreferencesJson(JSON.stringify({ microphoneOrder: custom }), 11);
        expect((yield* loadPreferences.pipe(inOtherSession)).microphonePriority).toEqual(custom);
        const ios = [wired, builtIn, bluetooth, carPlay];
        mocks.setPreferencesJson(JSON.stringify({ microphoneOrder: ios }), 12);
        expect((yield* loadPreferences).microphonePriority).toEqual([
          wired,
          carPlay,
          builtIn,
          bluetooth,
        ]);
        yield* savePreferencesPatch({ microphonePriority: ios });
        expect((yield* loadPreferences.pipe(inOtherSession)).microphonePriority).toEqual(ios);
      }).pipe(Effect.provide(PreferencesLayer)),
  );

  it.effect("keeps the issue project filter scoped to its environment", () =>
    Effect.gen(function* () {
      const issueProjectFilter = { environmentId: "env-1", projectId: "proj-1" };
      mocks.setPreferencesJson(JSON.stringify({ issueProjectFilter }), 10);
      expect(yield* loadPreferences.pipe(inOtherSession)).toEqual({ issueProjectFilter });
      mocks.setPreferencesJson(
        JSON.stringify({ issueProjectFilter: { projectId: "proj-1" }, baseFontSize: 17 }),
        11,
      );
      expect(yield* loadPreferences).toEqual({ baseFontSize: 17 });
    }).pipe(Effect.provide(PreferencesLayer)),
  );

  it.effect("drops invalid thread list row and section preferences", () =>
    Effect.gen(function* () {
      mocks.setPreferencesJson(
        JSON.stringify({
          baseFontSize: 17,
          threadListDoneShelfExpanded: "false",
          threadRows: "tall",
        }),
        10,
      );

      expect(yield* loadPreferences).toEqual({ baseFontSize: 17 });
    }).pipe(Effect.provide(PreferencesLayer)),
  );
});
