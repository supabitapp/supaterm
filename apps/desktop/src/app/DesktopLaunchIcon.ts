import {
  bodySizeFor,
  makeLaunchIconFrames,
  placeInTile,
  tileScale,
  type LaunchIconFrames,
} from "@supaterm/brand/dock";
import type { DotMove } from "@supaterm/brand/bolt";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Scope from "effect/Scope";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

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
// Into the strike from the icon the Dock bounced with, and back to it once the window shows.
const INTO_SECONDS = 0.25;
const FADE_SECONDS = 0.6;
// A quick launch still sees B strike twice.
const MIN_ANIMATING_SECONDS = 3;
const DOTS_SECONDS = 6;
// A launch that never shows a window stops animating rather than repaint the Dock for good.
const MAX_ANIMATING_SECONDS = 60;

export class DesktopLaunchIcon extends Context.Service<
  DesktopLaunchIcon,
  {
    /** Strike B in the Dock as the landing page does, from the end of the launch bounce until `settle`. */
    readonly start: Effect.Effect<void, never, Scope.Scope>;
    /** Bring B back to the icon at rest and hand the Dock the bundle's icon. */
    readonly settle: Effect.Effect<void>;
    /** Strike B twice more, as a quick launch does. Does nothing while B is already striking. */
    readonly replay: Effect.Effect<void, never, Scope.Scope>;
    /** Move B's lit pixels by `move` for a few seconds. Does nothing while B is already moving. */
    readonly playDots: (move: DotAnimation) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("@supaterm/desktop/app/DesktopLaunchIcon") {}

/** How B's lit pixels move `t` seconds in. */
export type DotAnimation = (t: number) => DotMove;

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
  const striking = yield* Semaphore.make(1);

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
    settled: Effect.Effect<boolean>,
    dots: DotAnimation | undefined,
  ) {
    const minSeconds = dots ? DOTS_SECONDS : MIN_ANIMATING_SECONDS;
    const startedAt = yield* Clock.currentTimeMillis;
    const elapsed = Clock.currentTimeMillis.pipe(Effect.map((now) => (now - startedAt) / 1000));
    const show = (t: number, glow: number) => {
      const image = Electron.nativeImage.createEmpty();
      for (const { size, scaleFactor, frames } of renditions) {
        image.addRepresentation({
          width: size,
          height: size,
          scaleFactor,
          buffer: asBuffer(frames.render(t, glow, dots)),
        });
      }
      return electronApp.setDockIcon(image).pipe(Effect.andThen(Effect.sleep(FRAME_MILLIS)));
    };

    const animating = (seconds: number) =>
      settled.pipe(
        Effect.map(
          (settled) => seconds < MAX_ANIMATING_SECONDS && (!settled || seconds < minSeconds),
        ),
      );

    // Ease out of the icon at rest the Dock bounced with...
    let t = 0;
    let glow = 1;
    while (yield* animating(t)) {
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
    // The fade can end between frames: land on the icon exactly before the Dock takes it back.
    yield* show(t, 1);
  });

  // Forked so decoding the icons overlaps the backend's boot instead of delaying it.
  const strikeUntil = Effect.fn("desktop.launchIcon")(
    function* (settled: Effect.Effect<boolean>, dots: DotAnimation | undefined) {
      if (!(yield* animates)) return;
      const paths = yield* assets.launchIconLayers;
      if (Option.isNone(paths)) return;
      const images = Record.map(paths.value.layers, (path) =>
        Electron.nativeImage.createFromPath(path),
      );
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
            Record.map(images, inTile),
            size,
            bitmap,
            paths.value.channel,
          ),
        };
      });
      yield* animate(renditions, settled, dots).pipe(
        Effect.ensuring(electronApp.setDockIcon(null)),
      );
    },
    Effect.catch((error) =>
      Effect.logWarning("Dock launch icon assets are unavailable", { message: error.message }),
    ),
    striking.withPermitsIfAvailable(1),
    (strike) => Effect.asVoid(Effect.forkScoped(strike)),
  );

  return DesktopLaunchIcon.of({
    start: strikeUntil(Deferred.isDone(settleRequested), undefined),
    settle: Deferred.succeed(settleRequested, undefined).pipe(Effect.asVoid),
    replay: strikeUntil(Effect.succeed(true), undefined),
    playDots: Effect.fn("desktop.launchIcon.dots")(function* (move) {
      yield* strikeUntil(Effect.succeed(true), move);
    }),
  });
});

export const layer = Layer.effect(DesktopLaunchIcon, make);
