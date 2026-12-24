import { BOLT_SHAPE, type Square } from "./bolt.ts";
import { parseHex, rotateHue } from "./colour.ts";
import { bySteps, GLOW_STEPS, glowBlurs, stepColour } from "./draw.ts";
import type { BoltPalette } from "./palette.ts";

/** Where B's 1000-unit frame lands in a bitmap: a frame point (f, g) is pixel (x + f·scale, y + g·scale). */
export interface FramePlacement {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}

type Rgba = readonly [number, number, number, number];
const HUE_STEP = 15;
const VIVID_GLOW = 0.4;
const rgbaOf = (hex: string): Rgba => {
  const [r, g, b] = parseHex(hex);
  return [r / 255, g / 255, b / 255, 1];
};

/**
 * Draws B in `palette` (without a gradient) as `paintBolt` draws it on a canvas, into a `width`
 * by `height` bitmap of premultiplied RGBA from 0 to 1: each glow blurred under the pixels, every
 * colour by how far its pixel glows. `draw` returns a buffer the next call reuses.
 */
export function makeBoltRaster(
  width: number,
  height: number,
  place: FramePlacement,
  palette: BoltPalette,
) {
  const out = new Float32Array(width * height * 4);
  const layer = new Float32Array(width * height * 4);
  const scratch = new Float32Array(width * height * 4);
  // Each glow step's colour, from rest to the pulse, for B's pixels and each glow layer.
  const stepColours = (ink: string) =>
    Array.from({ length: GLOW_STEPS + 1 }, (_, step) =>
      rgbaOf(stepColour(ink, palette.pulse, step)),
    );
  const pixels = stepColours(palette.ink);
  const blurs = glowBlurs(BOLT_SHAPE);
  const glows = palette.glow
    ? [
        {
          colours: stepColours(palette.glow.far),
          sigma: blurs.far * place.scale,
          opacity: palette.glow.farOpacity,
        },
        {
          colours: stepColours(palette.glow.near),
          sigma: blurs.near * place.scale,
          opacity: palette.glow.nearOpacity,
        },
      ]
    : [];

  // Each square composited over `target`, each pixel by how much of it the square covers.
  function fill(target: Float32Array, squares: ReadonlyArray<Square>, colour: Rgba) {
    for (const square of squares) {
      const x0 = place.x + square.x * place.scale;
      const y0 = place.y + square.y * place.scale;
      const x1 = x0 + square.size * place.scale;
      const y1 = y0 + square.size * place.scale;
      for (let py = Math.max(0, Math.floor(y0)); py < Math.min(height, Math.ceil(y1)); py++) {
        const cy = Math.min(y1, py + 1) - Math.max(y0, py);
        for (let px = Math.max(0, Math.floor(x0)); px < Math.min(width, Math.ceil(x1)); px++) {
          const cover = cy * (Math.min(x1, px + 1) - Math.max(x0, px));
          const o = (py * width + px) * 4;
          for (let ch = 0; ch < 4; ch++)
            target[o + ch] = (colour[ch] ?? 0) * cover + (target[o + ch] ?? 0) * (1 - cover);
        }
      }
    }
  }

  // One box blur `radius` pixels each side along `lines` lines of `length` pixels.
  function boxPass(
    from: Float32Array,
    to: Float32Array,
    lines: number,
    length: number,
    lineStride: number,
    stride: number,
    radius: number,
  ) {
    const scale = 1 / (2 * radius + 1);
    // The four channels' running sums in one walk along the line.
    for (let line = 0; line < lines; line++) {
      const base = line * lineStride;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let i = 0; i < Math.min(radius, length); i++) {
        const o = base + i * stride;
        r += from[o] ?? 0;
        g += from[o + 1] ?? 0;
        b += from[o + 2] ?? 0;
        a += from[o + 3] ?? 0;
      }
      for (let i = 0; i < length; i++) {
        if (i + radius < length) {
          const o = base + (i + radius) * stride;
          r += from[o] ?? 0;
          g += from[o + 1] ?? 0;
          b += from[o + 2] ?? 0;
          a += from[o + 3] ?? 0;
        }
        if (i > radius) {
          const o = base + (i - radius - 1) * stride;
          r -= from[o] ?? 0;
          g -= from[o + 1] ?? 0;
          b -= from[o + 2] ?? 0;
          a -= from[o + 3] ?? 0;
        }
        const o = base + i * stride;
        to[o] = r * scale;
        to[o + 1] = g * scale;
        to[o + 2] = b * scale;
        to[o + 3] = a * scale;
      }
    }
  }

  // A Gaussian blur of standard deviation `sigma` as three box blurs (Kovesi's widths).
  function blur(sigma: number) {
    const ideal = Math.sqrt(4 * sigma * sigma + 1);
    const lower = Math.floor(ideal) % 2 === 0 ? Math.floor(ideal) - 1 : Math.floor(ideal);
    const lowerPasses = Math.round(
      (12 * sigma * sigma - 3 * lower * lower - 12 * lower - 9) / (-4 * lower - 4),
    );
    for (let pass = 0; pass < 3; pass++) {
      const radius = ((pass < lowerPasses ? lower : lower + 2) - 1) / 2;
      boxPass(layer, scratch, height, width, width * 4, 4, radius);
      boxPass(scratch, layer, width, height, 4, width * 4, radius);
    }
  }

  // A turned colour is computed once per hue step, however many frames draw it.
  const turned = new Map<Rgba, Map<number, Rgba>>();
  const turn = (colour: Rgba, hue: number): Rgba => {
    const degrees = Math.round(hue / HUE_STEP) * HUE_STEP;
    let byHue = turned.get(colour);
    if (byHue === undefined) turned.set(colour, (byHue = new Map()));
    let result = byHue.get(degrees);
    if (result === undefined) {
      const [r, g, b] = rotateHue([colour[0] * 255, colour[1] * 255, colour[2] * 255], degrees);
      byHue.set(degrees, (result = [r / 255, g / 255, b / 255, 1]));
    }
    return result;
  };

  const fillSteps = (
    target: Float32Array,
    steps: ReadonlyArray<ReadonlyArray<Square>>,
    colours: ReadonlyArray<Rgba>,
  ) =>
    steps.forEach((step, index) => {
      const colour = colours[index];
      if (colour === undefined || step.length === 0) return;
      if (step.every((square) => square.hue === undefined)) return fill(target, step, colour);
      // The pulse colour is nearly white, so a turned pixel that went all the way to it would
      // lose its hue.
      const vivid = colours[Math.floor(index * VIVID_GLOW)] ?? colour;
      for (const square of step) {
        fill(target, [square], square.hue === undefined ? colour : turn(vivid, square.hue));
      }
    });

  return {
    /** B's `squares`, its glow `gain` times as strong. */
    draw(squares: ReadonlyArray<Square>, gain = 1) {
      out.fill(0);
      const steps = bySteps(squares);
      for (const { colours, sigma, opacity } of glows) {
        layer.fill(0);
        fillSteps(layer, steps, colours);
        blur(sigma);
        const alpha = Math.min(1, opacity * gain);
        for (let o = 0; o < out.length; o += 4) {
          const a = (layer[o + 3] ?? 0) * alpha;
          if (a === 0) continue;
          for (let ch = 0; ch < 4; ch++)
            out[o + ch] = (layer[o + ch] ?? 0) * alpha + (out[o + ch] ?? 0) * (1 - a);
        }
      }
      fillSteps(out, steps, pixels);
      return out;
    },
  };
}
