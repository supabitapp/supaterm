import { BOLT_GRID, strokePosition } from "./bolt.ts";
import { ICON_BOLT, KEYCAP_VIEW, type IconLayer } from "./icon.ts";
import { currentLight } from "./motions.ts";

/** One loop of the current: its pulse runs down B's stroke and comes round to the top again. */
export const CURRENT_SECONDS = 2;
// How far the pulse turns B's pixels toward white, and how much it brightens their glow.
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

/** The icon's layers the launch frames are drawn from: B, and the edge drawn over it. */
export const LAUNCH_ICON_LAYERS = ["legend", "edge"] as const satisfies ReadonlyArray<IconLayer>;
export type LaunchIconLayers = Readonly<Record<(typeof LAUNCH_ICON_LAYERS)[number], Uint8Array>>;

export interface LaunchIconFrames {
  /**
   * The tile `t` seconds into the current, `glow` of the way back to the icon at rest. The buffer
   * is reused by the next call.
   */
  readonly render: (t: number, glow: number) => Uint8Array;
}

/**
 * Frames of the current: the icon as macOS draws it plus only what the pulse changes, since macOS
 * lights the layers itself. Every bitmap is a `size` square of premultiplied BGRA, the layers
 * placed in the tile as macOS places the icon.
 */
export function makeLaunchIconFrames(
  { legend, edge }: LaunchIconLayers,
  size: number,
  icon: Uint8Array,
): LaunchIconFrames {
  const top = (size * (1 - BODY)) / 2;
  const bodySize = size * BODY;
  const toFrame = (pixel: number, centre: number, viewStart: number) =>
    500 +
    ((viewStart + ((pixel + 0.5 - top) / bodySize) * KEYCAP_VIEW.size - centre) *
      BOLT_GRID.height) /
      ICON_BOLT.height;

  // Only B's pixels change: each by how far the pulse runs it toward white under the edge.
  const pixels: number[] = [];
  const strokes: number[] = [];
  const gains: number[] = [];
  for (let o = 0; o < icon.length; o += 4) {
    const alpha = legend[o + 3] ?? 0;
    if (!alpha) continue;
    pixels.push(o);
    strokes.push(
      strokePosition(
        toFrame((o / 4) % size, ICON_BOLT.centerX, KEYCAP_VIEW.x),
        toFrame(Math.floor(o / 4 / size), ICON_BOLT.centerY, KEYCAP_VIEW.y),
      ),
    );
    const shown = 1 - (edge[o + 3] ?? 0) / 255;
    for (let ch = 0; ch < 3; ch++) {
      const ink = legend[o + ch] ?? 0;
      gains.push((PULSE * (alpha - ink) + HALO * ink) * shown);
    }
  }

  const output = Uint8Array.from(icon);
  return {
    render: (t, glow) => {
      output.set(icon);
      if (glow >= 1) return output;
      const loop = (t / CURRENT_SECONDS) % 1;
      for (let k = 0; k < pixels.length; k++) {
        const light = (1 - glow) * currentLight(strokes[k] ?? 0, loop);
        if (light <= 0) continue;
        const o = pixels[k] ?? 0;
        const alpha = icon[o + 3] ?? 0;
        for (let ch = 0; ch < 3; ch++) {
          const value = (icon[o + ch] ?? 0) + light * (gains[k * 3 + ch] ?? 0);
          output[o + ch] = Math.round(Math.min(alpha, value));
        }
      }
      return output;
    },
  };
}
