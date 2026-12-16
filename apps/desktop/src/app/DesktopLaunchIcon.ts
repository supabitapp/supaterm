import {
  bodySizeFor,
  keyGold,
  makeLaunchIconFrames,
  placeInTile,
  tileScale,
  type LaunchIconFrames,
} from "@supaterm/brand/dock";
import { ICON_LAYERS, type IconLayer } from "@supaterm/brand/icon";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";
import * as Schema from "effect/Schema";

import * as Electron from "electron";

import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronTheme from "../electron/ElectronTheme.ts";
import { loadMacApplicationIcon } from "../electron/MacApplicationIcon.ts";
import * as DesktopAssets from "./DesktopAssets.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";

class DockIconLoadError extends Schema.TaggedError<DockIconLoadError>()("DockIconLoadError", {
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return "Could not load the native Dock icon.";
  }
}

const asBuffer = (bytes: Uint8Array) =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const FRAME_MILLIS = 66;
// Into thinking from the icon the Dock bounced with, and back to it once the window shows.
const INTO_SECONDS = 0.25;
const FADE_SECONDS = 0.6;
// A quick launch still shows a whole strike down B.
const MIN_THINKING_SECONDS = 2.4;
// A launch that never shows a window stops animating rather than repaint the Dock for good.
const MAX_THINKING_SECONDS = 60;

export class DesktopLaunchIcon extends Context.Service<
  DesktopLaunchIcon,
  {
    /** Show B thinking in the Dock, from the end of the launch bounce until `settle`. */
    readonly start: Effect.Effect<void, never, Scope.Scope>;
    /** Bring B back to the icon at rest and hand the Dock the bundle's icon. */
    readonly settle: Effect.Effect<void>;
  }
>()("@supaterm/desktop/app/DesktopLaunchIcon") {}

const ease = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/**
 * Whether the Dock draws the bundle's icon in a style the frames can match: the default light and
 * dark styles, which share the icon's layers. Clear and tinted icons have no frames: the Dock would
 * jump between looks when it takes the bundle's icon back.
 */
const animatesInStyle = (iconStyle: string) =>
  ["", "RegularLight", "RegularAutomatic", "RegularDark"].includes(iconStyle);

/** @public */
export const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const assets = yield* DesktopAssets.DesktopAssets;
  const electronApp = yield* ElectronApp.ElectronApp;
  const electronTheme = yield* ElectronTheme.ElectronTheme;
  const settleRequested = yield* Deferred.make<void>();

  const animates = Effect.gen(function* () {
    if (environment.platform !== "darwin" || (yield* electronTheme.prefersReducedMotion)) {
      return false;
    }
    return animatesInStyle(yield* electronTheme.iconAppearance);
  });

  const animate = Effect.fnUntraced(function* (
    renditions: ReadonlyArray<{
      readonly size: number;
      readonly scaleFactor: number;
      readonly frames: LaunchIconFrames;
    }>,
  ) {
    const startedAt = yield* Clock.currentTimeMillis;
    const elapsed = Clock.currentTimeMillis.pipe(Effect.map((now) => (now - startedAt) / 1000));
    const show = (t: number, glow: number) => {
      const image = Electron.nativeImage.createEmpty();
      for (const { size, scaleFactor, frames } of renditions) {
        image.addRepresentation({
          width: size,
          height: size,
          scaleFactor,
          buffer: asBuffer(frames.render(t, glow)),
        });
      }
      return electronApp.setDockIcon(image).pipe(Effect.andThen(Effect.sleep(FRAME_MILLIS)));
    };

    const thinking = (seconds: number) =>
      Deferred.isDone(settleRequested).pipe(
        Effect.map(
          (settled) =>
            seconds < MAX_THINKING_SECONDS && (!settled || seconds < MIN_THINKING_SECONDS),
        ),
      );

    // Ease out of the icon at rest the Dock bounced with...
    let t = 0;
    let glow = 1;
    while (yield* thinking(t)) {
      glow = 1 - ease(t / INTO_SECONDS);
      yield* show(t, glow);
      t = yield* elapsed;
    }
    // ...and back into it once the window shows.
    const settledAt = t;
    const settledFrom = glow;
    while (t - settledAt < FADE_SECONDS) {
      yield* show(t, settledFrom + (1 - settledFrom) * ease((t - settledAt) / FADE_SECONDS));
      t = yield* elapsed;
    }
  });

  // Forked so decoding the icons overlaps the backend's boot instead of delaying it.
  const start = Effect.gen(function* () {
    if (!(yield* animates)) return;
    const paths = yield* assets.launchIconLayers;
    if (Option.isNone(paths)) return;
    const images = Object.fromEntries(
      ICON_LAYERS.map((layer) => [layer, Electron.nativeImage.createFromPath(paths.value[layer])]),
    ) as Record<IconLayer, Electron.NativeImage>;
    if (Object.values(images).some((image) => image.isEmpty())) return;
    const icon = yield* Effect.tryPromise({
      try: loadMacApplicationIcon,
      catch: (cause) => new DockIconLoadError({ cause }),
    }).pipe(
      Effect.tapError((error) =>
        Effect.logWarning("Native Dock icon is unavailable", { cause: error.cause }),
      ),
      Effect.option,
    );
    if (Option.isNone(icon)) return;
    const gold = Electron.nativeImage.createFromBitmap(
      asBuffer(keyGold(images.key.toBitmap())),
      images.key.getSize(),
    );
    const renditions = icon.value.map(({ size, scaleFactor, bitmap }) => {
      const scale = tileScale(size);
      const body = bodySizeFor(size, scale);
      const inTile = (image: Electron.NativeImage) =>
        placeInTile(
          image.resize({ width: body, height: body, quality: "best" }).toBitmap(),
          body,
          size,
          scale,
        );
      return {
        size,
        scaleFactor,
        frames: makeLaunchIconFrames(
          {
            housing: inTile(images.housing),
            backlight: inTile(images.backlight),
            key: inTile(images.key),
            gold: inTile(gold),
            legend: inTile(images.legend),
            edge: inTile(images.edge),
          },
          size,
          bitmap,
        ),
      };
    });
    yield* animate(renditions).pipe(Effect.ensuring(electronApp.setDockIcon(null)));
  }).pipe(
    Effect.catch((error) =>
      Effect.logWarning("Dock launch icon assets are unavailable", { message: error.message }),
    ),
    Effect.withSpan("desktop.launchIcon"),
    Effect.forkScoped,
    Effect.asVoid,
  );

  return DesktopLaunchIcon.of({
    start,
    settle: Deferred.succeed(settleRequested, undefined).pipe(Effect.asVoid),
  });
});

export const layer = Layer.effect(DesktopLaunchIcon, make);
