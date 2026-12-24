import { BOLT_GRID, BOLT_SHAPE, drawBolt, type DotMove } from "./bolt.ts";
import type { Channel } from "./channels.ts";
import { hueOf, parseHex } from "./colour.ts";
import { glowBlurs } from "./draw.ts";
import { ICON_BOLT, KEYCAP_VIEW, type IconLayer } from "./icon.ts";
import { BOLT_STATES, strikeSwell } from "./motions.ts";
import { ICON, inChannel } from "./palette.ts";
import { makeBoltRaster } from "./raster.ts";

// The landing page's B: its thinking strike, at the hero's amplitude.
const AMPLITUDE = 0.8;
// macOS draws an icon's canvas as an 824px body centred in its 1024px tile.
const BODY = 824 / 1024;

/**
 * How many times larger than `size` a tile must be for the icon's body to land on whole pixels,
 * so its layers line up exactly with the icon macOS renders.
 */
export function tileScale(size: number): number {
  let scale = 1;
  while (((size * scale * (1 - BODY)) / 2) % 1 !== 0 && scale < 16) scale *= 2;
  return scale;
}

/** The icon's body size in a tile `size * scale` square. */
export const bodySizeFor = (size: number, scale: number) => Math.round(size * scale * BODY);

/**
 * A layer drawn at the icon's body size, `bodySize` square, placed in the middle of a tile
 * `size * scale` square and shrunk to `size` by averaging, as macOS places the icon.
 */
export function placeInTile(
  body: Uint8Array,
  bodySize: number,
  size: number,
  scale: number,
): Uint8Array {
  const offset = Math.round((size * scale - bodySize) / 2);
  const tile = new Uint8Array(size * size * 4);
  const cells = scale * scale;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      for (let ch = 0; ch < 4; ch++) {
        let sum = 0;
        for (let dy = 0; dy < scale; dy++) {
          const by = y * scale + dy - offset;
          if (by < 0 || by >= bodySize) continue;
          for (let dx = 0; dx < scale; dx++) {
            const bx = x * scale + dx - offset;
            if (bx < 0 || bx >= bodySize) continue;
            sum += body[(by * bodySize + bx) * 4 + ch] ?? 0;
          }
        }
        tile[(y * size + x) * 4 + ch] = Math.round(sum / cells);
      }
    }
  }
  return tile;
}

/** The icon's layers the launch frames are drawn from: what B sits on, and the edge over it. */
export const LAUNCH_ICON_LAYERS = [
  "housing",
  "backlight",
  "key",
  "edge",
] as const satisfies ReadonlyArray<IconLayer>;
export type LaunchIconLayers = Readonly<Record<(typeof LAUNCH_ICON_LAYERS)[number], Uint8Array>>;

export interface LaunchIconFrames {
  /**
   * The tile `t` seconds into the strike, or into `move`, `glow` of the way back to the icon at
   * rest. A hue `move` gives is a place on the colour wheel in degrees, not a turn from B's own.
   * The buffer is reused by the next call.
   */
  readonly render: (t: number, glow: number, move?: (t: number) => DotMove) => Uint8Array;
}

/**
 * Frames of B striking as it does on the landing page, in `channel`'s colours: the icon as macOS
 * draws it plus only what the strike changes (B drawn now minus B at rest, over what it sits on),
 * since macOS lights the layers itself. Every bitmap is a `size` square of premultiplied BGRA,
 * the layers placed in the tile as macOS places the icon.
 */
export function makeLaunchIconFrames(
  { housing, backlight, key, edge }: LaunchIconLayers,
  size: number,
  icon: Uint8Array,
  channel: Channel,
): LaunchIconFrames {
  const palette = inChannel(ICON, channel);
  const over = (layer: Uint8Array, o: number, under: number, ch: number) =>
    (layer[o + ch] ?? 0) + under * (1 - (layer[o + 3] ?? 0) / 255);

  // B's frame in the tile, with room for its pixels to swell and its far glow to fade out.
  const unit = (size * BODY) / KEYCAP_VIEW.size;
  const scale = (unit * ICON_BOLT.height) / BOLT_GRID.height;
  const originX =
    (size * (1 - BODY)) / 2 + (ICON_BOLT.centerX - KEYCAP_VIEW.x) * unit - 500 * scale;
  const originY =
    (size * (1 - BODY)) / 2 + (ICON_BOLT.centerY - KEYCAP_VIEW.y) * unit - 500 * scale;
  const margin = 3 * BOLT_GRID.pitch + 3 * glowBlurs(BOLT_SHAPE).far;
  const clampToTile = (value: number) => Math.min(size, Math.max(0, value));
  const left = clampToTile(Math.floor(originX + (BOLT_GRID.left - margin) * scale));
  const right = clampToTile(
    Math.ceil(originX + (BOLT_GRID.left + BOLT_GRID.width + margin) * scale),
  );
  const top = clampToTile(Math.floor(originY + (BOLT_GRID.top - margin) * scale));
  const bottom = clampToTile(
    Math.ceil(originY + (BOLT_GRID.top + BOLT_GRID.height + margin) * scale),
  );
  const width = right - left;
  const height = bottom - top;
  const raster = makeBoltRaster(
    width,
    height,
    { x: originX - left, y: originY - top, scale },
    palette,
  );

  // What B sits on at each pixel, and how much of B the edge over it lets through.
  const under = new Float32Array(width * height * 3);
  const shown = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      const o = ((top + y) * size + left + x) * 4;
      for (let ch = 0; ch < 3; ch++) {
        under[p * 3 + ch] = over(key, o, over(backlight, o, housing[o + ch] ?? 0, ch), ch);
      }
      shown[p] = 1 - (edge[o + 3] ?? 0) / 255;
    }
  }
  const rest = Float32Array.from(raster.draw(drawBolt()));
  const inkHue = hueOf(parseHex(palette.ink)) ?? 0;
  const onWheel =
    (move: DotMove): DotMove =>
    (cell, n) => {
      const moved = move(cell, n);
      return moved.hue === undefined ? moved : { ...moved, hue: moved.hue - inkHue };
    };

  const output = Uint8Array.from(icon);
  return {
    render: (t, glow, move) => {
      output.set(icon);
      if (glow >= 1) return output;
      const loop = (t / BOLT_STATES.thinking.seconds) % 1;
      const now = move
        ? raster.draw(drawBolt(BOLT_SHAPE, onWheel(move(t))))
        : raster.draw(
            drawBolt(BOLT_SHAPE, { name: "strike", t: loop, amplitude: AMPLITUDE }),
            strikeSwell(loop),
          );
      const change = 1 - glow;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const p = y * width + x;
          const q = p * 4;
          const lost = (rest[q + 3] ?? 0) - (now[q + 3] ?? 0);
          const o = ((top + y) * size + left + x) * 4;
          const alpha = icon[o + 3] ?? 0;
          const weight = change * (shown[p] ?? 0);
          // The raster is RGBA and the tile BGRA.
          for (let ch = 0; ch < 3; ch++) {
            const drawn = 255 * ((now[q + 2 - ch] ?? 0) - (rest[q + 2 - ch] ?? 0));
            const value = (icon[o + ch] ?? 0) + weight * (drawn + (under[p * 3 + ch] ?? 0) * lost);
            output[o + ch] = Math.round(Math.min(alpha, Math.max(0, value)));
          }
        }
      }
      return output;
    },
  };
}
