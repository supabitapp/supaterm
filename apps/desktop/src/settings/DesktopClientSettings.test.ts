import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { DEFAULT_CLIENT_SETTINGS, type ClientSettings } from "@supaterm/contracts/settings";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";

import * as DesktopConfig from "../app/DesktopConfig.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopClientSettings from "./DesktopClientSettings.ts";

const clientSettings: ClientSettings = {
  ...DEFAULT_CLIENT_SETTINGS,
  notificationMode: "notifications-and-sound",
  inAppNotificationsEnabled: true,
  appearanceContrast: 100,
  browserDefaultViewport: { _tag: "preset", width: 1024, height: 600, presetId: "nest-hub" },
  browserDefaultZoomFactor: 1.25,
  browserDefaultAppearance: "dark",
  browserRecordingFrameRate: 60,
  browserLinkTarget: "app",
  browserAgentOpenTarget: "panel",
  sideThreadOpenTarget: "main",
  browserProfiles: [{ id: "work", name: "Work", kind: "persistent" }],
  browserDefaultProfileId: "work",
  confirmThreadArchive: true,
  confirmThreadDelete: false,
  confirmThreadUnpin: false,
  diffFilesCollapsed: true,
  diffIgnoreWhitespace: true,
  diffLayout: "stacked",
  fontFamilyCode: "",
  fontFamilyComposer: "",
  fontFamilySans: "",
  fontFamilyTerminal: "",
  fontSizeCode: 13,
  fontSizeInterface: 16,
  fontSizePrompt: 14,
  fontSizeTerminal: 12,
  fontSmoothing: true,
  glassOpacity: 80,
  onboardingCompletedAt: null,
  proactivePanelsEnabled: true,
  showSkillsInSlashMenu: false,
  sidebarProjectGroupingMode: "repository_path",
  sidebarProjectGroupingOverrides: {
    "environment-1:/tmp/project-a": "separate",
  },
  sidebarProjectSortOrder: "manual",
  sidebarThreadSortOrder: "created_at",
  threadDetailsItems: {},
  threadDetailsOrder: [],
  sidebarRowLayout: {},
  loadBalancingEnabled: false,
  loadBalancingWeights: { "environment-1": 75, "environment-2": 0 },
  timestampFormat: "24-hour",
  wordWrap: true,
};

function layer(baseDir: string) {
  const layerEnvironment = DesktopEnvironment.layer({
    dirname: "/repo/apps/desktop/src",
    homeDirectory: baseDir,
    platform: "darwin",
    processArch: "x64",
    appVersion: "1.2.3",
    appPath: "/repo",
    isPackaged: true,
    resourcesPath: "/missing/resources",
    runningUnderArm64Translation: false,
  }).pipe(
    Layer.provide(
      Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        DesktopConfig.layerTest({ SUPATERM_HOME: baseDir }),
      ),
    ),
  );

  return DesktopClientSettings.layer.pipe(
    Layer.provideMerge(layerEnvironment),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
}

const withClientSettings = <A, E, R>(
  effect: Effect.Effect<A, E, R | DesktopClientSettings.DesktopClientSettings>,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const baseDir = yield* fileSystem.makeTempDirectoryScoped({
      prefix: "supaterm-desktop-client-settings-test-",
    });
    return yield* effect.pipe(Effect.provide(layer(baseDir)));
  }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

describe("DesktopClientSettings", () => {
  it.effect.each([{ label: "permission", reason: "PermissionDenied" }] as const)(
    "preserves saved preferences across $label read failures and retries",
    (failure) =>
      withClientSettings(
        Effect.gen(function* () {
          const environment = yield* DesktopEnvironment.DesktopEnvironment;
          const fileSystem = yield* FileSystem.FileSystem;
          const settings = yield* DesktopClientSettings.DesktopClientSettings;
          const savedSettings = {
            ...clientSettings,
            onboardingCompletedAt: "2026-09-05T12:00:00.000Z",
          };
          yield* settings.set(savedSettings);
          const savedContents = yield* fileSystem.readFileString(environment.clientSettingsPath);
          const cause = PlatformError.systemError({
            _tag: failure.reason,
            module: "FileSystem",
            method: "readFileString",
            pathOrDescriptor: environment.clientSettingsPath,
          });
          let failRead = true;
          const retryableSettings = yield* DesktopClientSettings.make.pipe(
            Effect.provideService(
              FileSystem.FileSystem,
              FileSystem.FileSystem.of({
                ...fileSystem,
                readFileString: (path) =>
                  Effect.suspend(() =>
                    failRead ? Effect.fail(cause) : fileSystem.readFileString(path),
                  ),
              }),
            ),
          );

          const error = yield* retryableSettings.get.pipe(Effect.flip);
          assert.instanceOf(error, DesktopClientSettings.DesktopClientSettingsReadError);
          assert.equal(error.operation, "read-file");
          assert.equal(error.path, environment.clientSettingsPath);
          assert.strictEqual(error.cause, cause);
          assert.equal(
            yield* fileSystem.readFileString(environment.clientSettingsPath),
            savedContents,
          );

          failRead = false;
          assert.deepEqual(yield* retryableSettings.get, Option.some(savedSettings));
        }),
      ),
  );

  it.effect.each([{ label: "malformed JSON", contents: "{not-json" }])(
    "reports $label without treating the settings file as absent",
    (document) =>
      withClientSettings(
        Effect.gen(function* () {
          const environment = yield* DesktopEnvironment.DesktopEnvironment;
          const fileSystem = yield* FileSystem.FileSystem;
          const settings = yield* DesktopClientSettings.DesktopClientSettings;
          yield* fileSystem.makeDirectory(environment.stateDir, { recursive: true });
          yield* fileSystem.writeFileString(environment.clientSettingsPath, document.contents);

          const error = yield* settings.get.pipe(Effect.flip);
          assert.instanceOf(error, DesktopClientSettings.DesktopClientSettingsReadError);
          assert.equal(error.operation, "decode-document");
          assert.equal(error.path, environment.clientSettingsPath);
          assert.instanceOf(error.cause, Schema.SchemaError);
          assert.equal(
            yield* fileSystem.readFileString(environment.clientSettingsPath),
            document.contents,
          );
        }),
      ),
  );

  it.effect("keeps every other setting when one value in the file is unreadable", () =>
    withClientSettings(
      Effect.gen(function* () {
        const environment = yield* DesktopEnvironment.DesktopEnvironment;
        const fileSystem = yield* FileSystem.FileSystem;
        const settings = yield* DesktopClientSettings.DesktopClientSettings;
        yield* fileSystem.makeDirectory(environment.stateDir, { recursive: true });
        yield* fileSystem.writeFileString(
          environment.clientSettingsPath,
          `{ "fontSizeCode": 19, "fontSizeInterface": 17 }\n`,
        );

        assert.deepEqual(
          yield* settings.get,
          Option.some({ ...DEFAULT_CLIENT_SETTINGS, fontSizeInterface: 17 }),
        );
      }),
    ),
  );

  it.effect("starts from defaults and saves again after power loss zero-fills the file", () =>
    withClientSettings(
      Effect.gen(function* () {
        const environment = yield* DesktopEnvironment.DesktopEnvironment;
        const fileSystem = yield* FileSystem.FileSystem;
        const settings = yield* DesktopClientSettings.DesktopClientSettings;
        yield* fileSystem.makeDirectory(environment.stateDir, { recursive: true });
        yield* fileSystem.writeFileString(environment.clientSettingsPath, "\0".repeat(512));

        assert.deepEqual(yield* settings.get, Option.none());

        yield* settings.set(clientSettings);
        assert.deepEqual(yield* settings.get, Option.some(clientSettings));
      }),
    ),
  );
});
