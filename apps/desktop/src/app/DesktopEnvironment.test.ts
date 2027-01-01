import * as NodePath from "@effect/platform-node/NodePath";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import * as DesktopConfig from "./DesktopConfig.ts";

const defaultInput = {
  dirname: "/repo/apps/desktop/dist-electron",
  homeDirectory: "/Users/alice",
  platform: "darwin",
  processArch: "arm64",
  appVersion: "0.0.22",
  appPath: "/Applications/Supaterm.app/Contents/Resources/app.asar",
  isPackaged: false,
  resourcesPath: "/Applications/Supaterm.app/Contents/Resources",
  runningUnderArm64Translation: false,
} satisfies DesktopEnvironment.MakeDesktopEnvironmentInput;

const layerEnvironment = (
  overrides: Partial<DesktopEnvironment.MakeDesktopEnvironmentInput> = {},
  env: Record<string, string | undefined> = {},
) =>
  DesktopEnvironment.layer({
    ...defaultInput,
    ...overrides,
  }).pipe(
    Layer.provide(
      Layer.mergeAll(NodeServices.layer, NodePath.layerPosix, DesktopConfig.layerTest(env)),
    ),
  );

const makeEnvironment = (
  overrides: Partial<DesktopEnvironment.MakeDesktopEnvironmentInput> = {},
  env: Record<string, string | undefined> = {},
) => DesktopEnvironment.DesktopEnvironment.pipe(Effect.provide(layerEnvironment(overrides, env)));

describe("resolveDesktopAppBranding", () => {
  it("does not label stable desktop builds", () => {
    assert.deepEqual(
      DesktopEnvironment.resolveDesktopAppBranding({
        isDevelopment: false,
        appVersion: "0.0.28",
      }),
      { baseName: "Supaterm", stageLabel: null, displayName: "Supaterm" },
    );
  });

  it("keeps development desktop builds identified without changing the title", () => {
    assert.deepEqual(
      DesktopEnvironment.resolveDesktopAppBranding({
        isDevelopment: true,
        appVersion: "0.0.28",
      }),
      { baseName: "Supaterm", stageLabel: "Dev", displayName: "Supaterm" },
    );
  });

  it("keeps nightly desktop builds identified without changing the title", () => {
    assert.deepEqual(
      DesktopEnvironment.resolveDesktopAppBranding({
        isDevelopment: false,
        appVersion: "0.0.28-nightly.20260616.12",
      }),
      { baseName: "Supaterm", stageLabel: "Nightly", displayName: "Supaterm" },
    );
  });
});

describe("DesktopEnvironment", () => {
  it.effect("uses the packaged Windows server sidecar as the backend root", () =>
    Effect.gen(function* () {
      const environment = yield* makeEnvironment({
        platform: "win32",
        isPackaged: true,
        appPath: "/install/resources/app.asar",
        resourcesPath: "/install/resources",
      });

      assert.equal(environment.appRoot, "/install/resources/app.asar");
      assert.equal(environment.serverRoot, "/install/resources/server.asar");
      assert.equal(
        environment.backendEntryPath,
        "/install/resources/server.asar/apps/server/dist/bin.mjs",
      );
      assert.equal(
        environment.clientAssetsDir,
        "/install/resources/server.asar/apps/server/dist/client",
      );
    }),
  );

  it.effect("keeps implicit development state separate from production state", () =>
    Effect.gen(function* () {
      const development = yield* makeEnvironment(
        {},
        { VITE_DEV_SERVER_URL: "http://localhost:5173" },
      );
      const production = yield* makeEnvironment();

      assert.equal(development.stateDir, "/Users/alice/.supaterm/dev");
      assert.equal(production.stateDir, "/Users/alice/.supaterm/userdata");
      assert.equal(
        development.userDataPath,
        "/Users/alice/Library/Application Support/supaterm-dev",
      );
      assert.equal(production.userDataPath, "/Users/alice/Library/Application Support/supaterm-v2");
    }),
  );

  it.effect(
    "isolates the Electron lock for each custom home while keeping the default profile",
    () =>
      Effect.gen(function* () {
        const profile = (home: string) =>
          makeEnvironment({}, { SUPATERM_HOME: home }).pipe(Effect.map((env) => env.userDataPath));
        const original = yield* makeEnvironment();
        assert.equal(yield* profile("/Users/alice/.supaterm/"), original.userDataPath);
        assert.equal(yield* profile("/tmp/a/supaterm"), "/tmp/a/supaterm/electron");
        assert.equal(yield* profile("/tmp/b/supaterm"), "/tmp/b/supaterm/electron");
      }),
  );

  // regression: #67749
  it.effect("expands a home-relative SUPATERM_HOME the way the server does", () =>
    Effect.gen(function* () {
      const nested = yield* makeEnvironment({}, { SUPATERM_HOME: "~/supaterm-data" });
      const bare = yield* makeEnvironment({}, { SUPATERM_HOME: "~" });

      assert.equal(nested.stateDir, "/Users/alice/supaterm-data/userdata");
      assert.equal(bare.stateDir, "/Users/alice/userdata");
      // The AppImage link handler starts the app with this one.
      assert.deepEqual(nested.configuredSupatermHome, Option.some("/Users/alice/supaterm-data"));
    }),
  );

  it.effect("ignores a relative XDG_CONFIG_HOME", () =>
    Effect.gen(function* () {
      const environment = yield* makeEnvironment(
        { platform: "linux", homeDirectory: "/home/alice" },
        { XDG_CONFIG_HOME: "config" },
      );

      assert.equal(environment.appDataDirectory, "/home/alice/.config");
    }),
  );

  it.effect("opens the folder picker in a folder whose name ends in a space", () =>
    Effect.gen(function* () {
      const { resolvePickFolderDefaultPath } = yield* makeEnvironment();

      for (const [initialPath, expected] of [
        ["/Users/alice/project ", Option.some("/Users/alice/project ")],
        ["~/project ", Option.some("/Users/alice/project ")],
        ["   ", Option.none()],
      ] as const) {
        assert.deepEqual(resolvePickFolderDefaultPath({ initialPath }), expected);
      }
    }),
  );
});
