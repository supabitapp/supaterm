import type { LaunchIconLayer } from "./DesktopAssets.ts";

// The thinking state's loop: the strike's front crosses B from .06 to .34 of each period.
const LOOP_SECONDS = 1.9;
// How far B dims while it waits for the strike, so the strike shows at Dock size.
const DIM = 0.28;
// macOS draws an icon's canvas as an 824px body centred in its 1024px tile.
const BODY = 824 / 1024;
// The key's gold edges are its colourful pixels: a chroma ramp, whatever the brand's hue.
const GOLD_CHROMA_FROM = 0.1;
const GOLD_CHROMA_TO = 0.675;

const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/** Where the strike is `loop` of the way through its period, and how much each part shows. */
function strike(loop: number) {
  const progress = smooth((loop - 0.06) / 0.28);
  const after = Math.max(0, loop - 0.34);
  const envelope = smooth(loop / 0.06);
  return {
    front: 0.15 + 0.97 * progress,
    side: 0.95 * envelope * Math.exp(-after / 0.18),
    bottom: envelope * smooth((progress - 0.45) / 0.5) * Math.exp(-after / 0.3),
    hot: envelope * (loop < 0.34 ? 1 : Math.exp(-after / 0.08)),
    // B lights behind the front, and dims again late in the loop for the next strike.
    lit: smooth((loop - 0.04) / 0.04) * (1 - smooth((loop - 0.78) / 0.22)),
  };
}

/** A vertical gradient as a canvas draws one: stops clamped to the image, flat beyond the ends. */
function gradient(stops: ReadonlyArray<readonly [number, number]>) {
  const clamped = stops.map(([at, value]) => [Math.min(1, Math.max(0, at)), value] as const);
  return (at: number) => {
    const first = clamped[0];
    if (!first || at <= first[0]) return first?.[1] ?? 0;
    for (let i = 1; i < clamped.length; i++) {
      const [to, toValue] = clamped[i] ?? [1, 0];
      if (at < to) {
        const [from, fromValue] = clamped[i - 1] ?? [0, 0];
        return to === from
          ? toValue
          : fromValue + ((at - from) / (to - from)) * (toValue - fromValue);
      }
    }
    return clamped.at(-1)?.[1] ?? 0;
  };
}

/**
 * The key's gold edges alone, from a premultiplied BGRA bitmap of its layer: each pixel kept as
 * far as its colour is saturated, so the grey key face drops out.
 */
export function keyGold(key: Buffer): Buffer {
  const gold = Buffer.alloc(key.length);
  for (let o = 0; o < key.length; o += 4) {
    const alpha = key[o + 3] ?? 0;
    if (alpha === 0) continue;
    const blue = key[o] ?? 0;
    const green = key[o + 1] ?? 0;
    const red = key[o + 2] ?? 0;
    const chroma = (Math.max(red, green, blue) - Math.min(red, green, blue)) / alpha;
    const weight = smooth((chroma - GOLD_CHROMA_FROM) / (GOLD_CHROMA_TO - GOLD_CHROMA_FROM));
    for (let ch = 0; ch < 4; ch++) gold[o + ch] = Math.round((key[o + ch] ?? 0) * weight);
  }
  return gold;
}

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
export function placeInTile(body: Buffer, bodySize: number, size: number, scale: number): Buffer {
  const offset = Math.round((size * scale - bodySize) / 2);
  const tile = Buffer.alloc(size * size * 4);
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

export type LaunchIconLayers = Readonly<Record<LaunchIconLayer | "gold", Buffer>>;

export interface LaunchIconFrames {
  /**
   * The tile `t` seconds into thinking, `glow` of the way back to the icon at rest. The buffer is
   * reused by the next call.
   */
  readonly render: (t: number, glow: number) => Buffer;
}

/**
 * Frames of the strike: the icon as macOS draws it plus only what the strike changes (the layers
 * stacked now minus the same stack at rest), since macOS lights the layers itself. Every bitmap is
 * a `size` square of premultiplied BGRA, the layers placed in the tile as macOS places the icon.
 */
export function makeLaunchIconFrames(
  layers: LaunchIconLayers,
  size: number,
  icon: Buffer,
): LaunchIconFrames {
  const { housing, backlight, key, gold, legend, edge } = layers;
  const over = (layer: Buffer, o: number, under: number, ch: number) =>
    (layer[o + ch] ?? 0) + under * (1 - (layer[o + 3] ?? 0) / 255);

  // Only pixels the strike can touch change: the backlight, the gold edges and B.
  const pixels: number[] = [];
  const rest: number[] = [];
  for (let o = 0; o < icon.length; o += 4) {
    if (!backlight[o + 3] && !gold[o + 3] && !legend[o + 3]) continue;
    pixels.push(o);
    for (let ch = 0; ch < 3; ch++) {
      let x = housing[o + ch] ?? 0;
      x = over(backlight, o, x, ch);
      x = over(key, o, x, ch);
      x = over(legend, o, x, ch);
      rest.push(over(edge, o, x, ch));
    }
  }

  const top = (size * (1 - BODY)) / 2;
  const bodySize = size * BODY;
  const output = Buffer.from(icon);
  return {
    render: (t, glow) => {
      output.set(icon);
      const change = 1 - glow;
      if (change <= 0) return output;
      const s = strike((t / LOOP_SECONDS) % 1);
      const front = s.front;
      const above = DIM + (1 - DIM) * s.lit;
      const goldBand = gradient([
        [front - 0.45, 0],
        [front - 0.03, 1],
        [front, 1],
        [front + 0.12, 0],
      ]);
      const legendLight = gradient([
        [0, above],
        [front - 0.02, above],
        [front + 0.02, DIM],
        [1, DIM],
      ]);
      const hotBand = gradient([
        [front - 0.3, 0],
        [front - 0.04, 1],
        [front, 1],
        [front + 0.04, 0],
      ]);
      for (let k = 0; k < pixels.length; k++) {
        const o = pixels[k] ?? 0;
        const at = (Math.floor(o / 4 / size) + 0.5 - top) / bodySize;
        const goldAmount = s.side * goldBand(at);
        const legendAmount = legendLight(at);
        // Twice over, as the mockup draws it: once to light B, once to run it hot, near white.
        const hotAmount = 2 * s.hot * hotBand(at);
        const alpha = icon[o + 3] ?? 0;
        for (let ch = 0; ch < 3; ch++) {
          let x = housing[o + ch] ?? 0;
          x = over(backlight, o, x, ch);
          x = Math.min(255, x + s.bottom * (backlight[o + ch] ?? 0));
          x = over(key, o, x, ch);
          x = Math.min(255, x + goldAmount * (gold[o + ch] ?? 0));
          x =
            legendAmount * (legend[o + ch] ?? 0) +
            x * (1 - (legendAmount * (legend[o + 3] ?? 0)) / 255);
          x = Math.min(255, x + hotAmount * (legend[o + ch] ?? 0));
          x = over(edge, o, x, ch);
          const value = (icon[o + ch] ?? 0) + change * (x - (rest[k * 3 + ch] ?? 0));
          output[o + ch] = Math.round(Math.min(alpha, Math.max(0, value)));
        }
      }
      return output;
    },
  };
}
