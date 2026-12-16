import { BOLT_GRID } from "./bolt.ts";
import { ICON_BOLT, KEYCAP_VIEW, type IconLayer } from "./icon.ts";
import { bandLight, bandPosition } from "./motions.ts";

/** One loop of the scan: the band crosses B, then B rests before the next pass. */
export const SCAN_SECONDS = 1.5;
// How far the band turns B's pixels toward white, and how much it brightens their glow.
const PULSE = 0.8;
const HALO = 0.6;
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

export type LaunchIconLayers = Readonly<Record<IconLayer, Uint8Array>>;

export interface LaunchIconFrames {
  /**
   * The tile `t` seconds into the scan, `glow` of the way back to the icon at rest. The buffer is
   * reused by the next call.
   */
  readonly render: (t: number, glow: number) => Uint8Array;
}

/** How strongly the backlight swells behind B, `t` of the way through the scan's loop. */
const backlightLift = (t: number) => 0.25 + 0.25 * Math.max(0, 1 - Math.abs(t - 0.6) / 0.3);

/**
 * Frames of the scan: the icon as macOS draws it plus only what the scan changes (the layers
 * stacked now minus the same stack at rest), since macOS lights the layers itself. Every bitmap is
 * a `size` square of premultiplied BGRA, the layers placed in the tile as macOS places the icon.
 */
export function makeLaunchIconFrames(
  layers: LaunchIconLayers,
  size: number,
  icon: Uint8Array,
): LaunchIconFrames {
  const { housing, backlight, key, legend, edge } = layers;
  const over = (layer: Uint8Array, o: number, under: number, ch: number) =>
    (layer[o + ch] ?? 0) + under * (1 - (layer[o + 3] ?? 0) / 255);

  // Only pixels the scan can touch change: the backlight and B.
  const top = (size * (1 - BODY)) / 2;
  const bodySize = size * BODY;
  const toFrame = (pixel: number, centre: number, viewStart: number) =>
    500 +
    ((viewStart + ((pixel + 0.5 - top) / bodySize) * KEYCAP_VIEW.size - centre) *
      BOLT_GRID.height) /
      ICON_BOLT.height;
  const pixels: number[] = [];
  const positions: number[] = [];
  const rest: number[] = [];
  for (let o = 0; o < icon.length; o += 4) {
    if (!backlight[o + 3] && !legend[o + 3]) continue;
    pixels.push(o);
    const x = (o / 4) % size;
    const y = Math.floor(o / 4 / size);
    positions.push(
      bandPosition(
        toFrame(x, ICON_BOLT.centerX, KEYCAP_VIEW.x),
        toFrame(y, ICON_BOLT.centerY, KEYCAP_VIEW.y),
      ),
    );
    for (let ch = 0; ch < 3; ch++) {
      let value = housing[o + ch] ?? 0;
      value = over(backlight, o, value, ch);
      value = over(key, o, value, ch);
      value = over(legend, o, value, ch);
      rest.push(over(edge, o, value, ch));
    }
  }

  const output = Uint8Array.from(icon);
  return {
    render: (t, glow) => {
      output.set(icon);
      const change = 1 - glow;
      if (change <= 0) return output;
      const loop = (t / SCAN_SECONDS) % 1;
      const lift = backlightLift(loop);
      for (let k = 0; k < pixels.length; k++) {
        const o = pixels[k] ?? 0;
        const light = bandLight(positions[k] ?? 0, loop);
        const alpha = icon[o + 3] ?? 0;
        const legendAlpha = legend[o + 3] ?? 0;
        for (let ch = 0; ch < 3; ch++) {
          let x = housing[o + ch] ?? 0;
          x = over(backlight, o, x, ch);
          x = Math.min(255, x + lift * (backlight[o + ch] ?? 0));
          x = over(key, o, x, ch);
          const ink = legend[o + ch] ?? 0;
          x = ink + light * PULSE * (legendAlpha - ink) + x * (1 - legendAlpha / 255);
          x = Math.min(255, x + light * HALO * ink);
          x = over(edge, o, x, ch);
          const value = (icon[o + ch] ?? 0) + change * (x - (rest[k * 3 + ch] ?? 0));
          output[o + ch] = Math.round(Math.min(alpha, Math.max(0, value)));
        }
      }
      return output;
    },
  };
}
