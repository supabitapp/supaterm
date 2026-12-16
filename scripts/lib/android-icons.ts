import { CHANNELS, type Channel } from "@supaterm/brand/channels";
import { KEY_FACE } from "@supaterm/brand/icon";
import { boltGlyphSvg } from "@supaterm/brand/svg";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import sharp from "sharp";

import type { IconArt } from "./icon-art.ts";

// Launchers show the middle two thirds of the canvas: exactly the icon's 1024px legend.
const ART_SIZE = 1536;
const LEGEND_SIZE = 1024;
const ADAPTIVE_CANVAS = 432;
const SPLASH_CANVAS = 1152;
const LEGACY_CANVAS = 1024;
const OUTPUT_DIRECTORY = "apps/mobile/assets";

export class AndroidIconRenderError extends Schema.TaggedError<AndroidIconRenderError>()(
  "AndroidIconRenderError",
  { layer: Schema.String, cause: Schema.Defect() },
) {}

const render = <A>(layer: string, run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new AndroidIconRenderError({ layer, cause }) });

const resized = (channel: Channel, artwork: Buffer, size: number) =>
  render(`${channel}-${size}`, () => sharp(artwork).resize(size, size).png().toBuffer());

// Legacy icons and in-app branding use the part launchers show.
const visible = (channel: Channel, artwork: Buffer) =>
  render(`${channel}-legacy`, () => {
    const inset = (ART_SIZE - LEGEND_SIZE) / 2;
    return sharp(artwork)
      .extract({ left: inset, top: inset, width: LEGEND_SIZE, height: LEGEND_SIZE })
      .resize(LEGACY_CANVAS, LEGACY_CANVAS)
      .png()
      .toBuffer();
  });

/**
 * Android's adaptive icon cannot draw the keycap's depth, so its art is B in its glow on the key's
 * face: the channel's legend over the key's colour.
 */
const art = (channel: Channel, layers: IconArt[Channel]) =>
  render(`${channel}-art`, () => {
    const inset = (ART_SIZE - LEGEND_SIZE) / 2;
    return sharp({
      create: {
        width: ART_SIZE,
        height: ART_SIZE,
        channels: 4,
        background: KEY_FACE,
      },
    })
      .composite([{ input: layers.legend, left: inset, top: inset }])
      .png()
      .toBuffer();
  });

// White on clear, as Android tints them: the status bar's 24dp notification icon with its 2dp
// margin, and the themed launcher icon's 108dp layer with B about 48dp tall.
const SILHOUETTES = [
  ["android-notification-icon.png", 96, 2 / 24],
  ["android-icon-monochrome.png", ADAPTIVE_CANVAS, 30 / 108],
] as const;

export const generateAndroidIcons = Effect.fn("generateAndroidIcons")(function* (iconArt: IconArt) {
  const generated = new Map<string, Buffer>();
  const add = (name: string, contents: Buffer) =>
    generated.set(`${OUTPUT_DIRECTORY}/${name}`, contents);
  add(
    "android-icon-foreground.png",
    yield* render("foreground", () =>
      sharp({
        create: {
          width: ADAPTIVE_CANVAS,
          height: ADAPTIVE_CANVAS,
          channels: 4,
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        },
      })
        .png()
        .toBuffer(),
    ),
  );
  for (const [name, size, inset] of SILHOUETTES) {
    add(
      name,
      yield* render(name, () =>
        sharp(Buffer.from(boltGlyphSvg("#FFFFFF", inset)), { density: 300 })
          .resize(size, size)
          .png()
          .toBuffer(),
      ),
    );
  }
  for (const channel of CHANNELS) {
    const artwork = yield* art(channel, iconArt[channel]);
    add(`android-icon-${channel}.png`, yield* visible(channel, artwork));
    add(
      `android-icon-background-${channel}.png`,
      yield* resized(channel, artwork, ADAPTIVE_CANVAS),
    );
    add(`android-splash-icon-${channel}.png`, yield* resized(channel, artwork, SPLASH_CANVAS));
  }
  return generated;
});
