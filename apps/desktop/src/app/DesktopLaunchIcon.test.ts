import * as NodePath from "@effect/platform-node/NodePath";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { LAUNCH_ICON_LAYERS } from "@supaterm/brand/dock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import type * as Electron from "electron";
import { vi } from "vite-plus/test";

import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronTheme from "../electron/ElectronTheme.ts";
import * as DesktopAssets from "./DesktopAssets.ts";
import * as DesktopConfig from "./DesktopConfig.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import * as DesktopLaunchIcon from "./DesktopLaunchIcon.ts";

vi.mock("electron", () => {
  const image = (fill: number) => ({
    isEmpty: () => false,
    getSize: () => ({ width: 64, height: 64 }),
    toBitmap: () => Buffer.alloc(64 * 64 * 4, fill),
    resize: ({ width, height }: { width: number; height: number }) => ({
      toBitmap: () => Buffer.alloc(width * height * 4, fill),
    }),
  });
  return {
    nativeImage: {
      createFromPath: (path: string) => image(path.includes("legend") ? 200 : 0),
      createFromBitmap: () => image(0),
      createEmpty: () => ({ addRepresentation: () => undefined }),
    },
  };
});

vi.mock("../electron/MacApplicationIcon.ts", () => ({
  loadMacApplicationIcon: async () =>
    [1, 2].map((scaleFactor) => ({
      size: 128 * scaleFactor,
      scaleFactor,
      bitmap: Buffer.alloc((128 * scaleFactor) ** 2 * 4, 255),
    })),
}));

const run = (input: {
  readonly platform?: NodeJS.Platform;
  readonly iconAppearance?: string;
  readonly systemDarkMode?: boolean;
  readonly prefersReducedMotion?: boolean;
  readonly windowShowsAfterSeconds?: number;
}) =>
  Effect.gen(function* () {
    const dockIcons: Array<Electron.NativeImage | null> = [];
    const layer = DesktopLaunchIcon.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          DesktopEnvironment.layer({
            dirname: "/Applications/Supaterm.app/Contents/Resources/app.asar/dist-electron",
            homeDirectory: "/Users/alice",
            platform: input.platform ?? "darwin",
            processArch: "arm64",
            appVersion: "1.2.3",
            appPath: "/Applications/Supaterm.app/Contents/Resources/app.asar",
            isPackaged: true,
            resourcesPath: "/Applications/Supaterm.app/Contents/Resources",
            runningUnderArm64Translation: false,
          }).pipe(
            Layer.provide(
              Layer.mergeAll(NodeServices.layer, NodePath.layerPosix, DesktopConfig.layerTest({})),
            ),
          ),
          Layer.mock(DesktopAssets.DesktopAssets)({
            launchIconLayers: Effect.succeedSome({
              channel: "prod",
              layers: Object.fromEntries(
                LAUNCH_ICON_LAYERS.map((layer) => [layer, `/resources/launch-icon/${layer}.png`]),
              ) as DesktopAssets.LaunchIconAssets["layers"],
            }),
          }),
          Layer.mock(ElectronApp.ElectronApp)({
            setDockIcon: (image) => Effect.sync(() => void dockIcons.push(image)),
          }),
          Layer.mock(ElectronTheme.ElectronTheme)({
            iconAppearance: Effect.succeed(input.iconAppearance ?? ""),
            systemDarkMode: Effect.succeed(input.systemDarkMode ?? false),
            prefersReducedMotion: Effect.succeed(input.prefersReducedMotion ?? false),
          }),
        ),
      ),
    );
    const launchIcon = yield* DesktopLaunchIcon.DesktopLaunchIcon.pipe(Effect.provide(layer));
    yield* launchIcon.start;
    yield* TestClock.adjust(Duration.seconds(input.windowShowsAfterSeconds ?? 2));
    yield* launchIcon.settle;
    const atWindow = dockIcons.length;
    yield* TestClock.adjust(Duration.seconds(1));
    const stillAnimating = dockIcons.length > atWindow && dockIcons.at(-1) !== null;
    yield* TestClock.adjust(Duration.seconds(3));
    const settled = dockIcons.length;
    yield* TestClock.adjust(Duration.seconds(2));
    // An agent's animation, sent twice at once: the second finds B already moving.
    const dots = () => () => ({ dx: 0, presence: 1, glow: 1, scale: 1 });
    yield* launchIcon.playDots(dots);
    yield* launchIcon.playDots(dots);
    yield* TestClock.adjust(Duration.seconds(1));
    const replaying = dockIcons.length > settled && dockIcons.at(-1) !== null;
    yield* TestClock.adjust(Duration.seconds(8));
    const replayed = dockIcons.slice(settled);
    return { atWindow, stillAnimating, settled, replaying, replayed, dockIcons };
  }).pipe(Effect.scoped);

describe("DesktopLaunchIcon", () => {
  it.effect("animates until settled, then hands the Dock back the bundle's icon", () =>
    Effect.gen(function* () {
      const { atWindow, settled, dockIcons } = yield* run({ windowShowsAfterSeconds: 3 });

      assert.isAbove(atWindow, 30);
      assert.isTrue(dockIcons.slice(0, atWindow).every((image) => image !== null));
      assert.isNull(dockIcons[settled - 1]);
    }),
  );

  it.effect("plays one agent animation at a time and hands the Dock back the bundle's icon", () =>
    Effect.gen(function* () {
      const { replaying, replayed } = yield* run({});

      assert.isTrue(replaying);
      assert.equal(replayed.filter((image) => image === null).length, 1);
      assert.isNull(replayed.at(-1));
    }),
  );

  it.effect("keeps animating through a quick launch so B still strikes twice", () =>
    Effect.gen(function* () {
      const { stillAnimating, settled, dockIcons } = yield* run({ windowShowsAfterSeconds: 0.5 });

      assert.isTrue(stillAnimating);
      assert.isNull(dockIcons[settled - 1]);
    }),
  );

  it.effect("animates in the light and dark icon styles, which share the icon's layers", () =>
    Effect.gen(function* () {
      for (const input of [
        { iconAppearance: "", systemDarkMode: false },
        { iconAppearance: "", systemDarkMode: true },
        { iconAppearance: "RegularLight" },
        { iconAppearance: "RegularAutomatic", systemDarkMode: true },
        { iconAppearance: "RegularDark" },
      ]) {
        const { dockIcons } = yield* run(input);
        assert.isAbove(dockIcons.length, 30, JSON.stringify(input));
      }
    }),
  );

  it.effect("leaves the Dock alone when its icon would not match the frames", () =>
    Effect.gen(function* () {
      for (const input of [
        { iconAppearance: "ClearDark" },
        { iconAppearance: "TintedAutomatic" },
        { prefersReducedMotion: true },
        { platform: "win32" as const },
      ]) {
        const { dockIcons } = yield* run(input);
        assert.deepEqual(dockIcons, [], JSON.stringify(input));
      }
    }),
  );

  it.effect(
    "finds the layers of the icon this build ships in the source tree, for every brand",
    () =>
      Effect.gen(function* () {
        for (const [VITE_DEV_SERVER_URL, appVersion, channel] of [
          ["http://localhost:5733", "1.2.3", "dev"],
          [undefined, "1.2.3", "prod"],
          [undefined, "1.2.3-nightly.20261216.1", "nightly"],
          // Previews take Nightly's name but ship Latest's icon.
          [undefined, "1.2.3-preview.20261216.1", "prod"],
        ] as const) {
          const layerSourceTree = DesktopAssets.layer.pipe(
            Layer.provideMerge(
              DesktopEnvironment.layer({
                dirname: `${import.meta.dirname}/../../dist-electron`,
                homeDirectory: "/Users/alice",
                platform: "darwin",
                processArch: "arm64",
                appVersion,
                appPath: "/repo",
                isPackaged: false,
                resourcesPath: "/nonexistent/resources",
                runningUnderArm64Translation: false,
              }).pipe(
                Layer.provide(
                  Layer.mergeAll(
                    NodePath.layerPosix,
                    DesktopConfig.layerTest(VITE_DEV_SERVER_URL ? { VITE_DEV_SERVER_URL } : {}),
                  ),
                ),
              ),
            ),
            Layer.provideMerge(NodeServices.layer),
          );
          const assets = yield* DesktopAssets.DesktopAssets.pipe(Effect.provide(layerSourceTree));
          const found = yield* assets.launchIconLayers;
          assert.isTrue(Option.isSome(found), appVersion);
          assert.equal(Option.getOrThrow(found).channel, channel, appVersion);
          assert.include(Option.getOrThrow(found).layers.key, `/assets/${channel}/`, appVersion);
        }
      }),
  );
});
