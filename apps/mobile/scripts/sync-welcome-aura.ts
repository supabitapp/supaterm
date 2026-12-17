// Welcome shows B in its aura, as the website's hero does. React Native cannot blur what it
// draws on Android, so each channel's aura at rest is drawn here from the brand's own bloom into
// a bundled PNG. Run after changing the aura or B's shape in `packages/brand`.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { AURA_BLOOM, AURA_SPAN, GOLD_AURA } from "@supaterm/brand/aura";
import { BOLT_GRID, drawBoltSilhouette } from "@supaterm/brand/bolt";
import { CHANNELS, recolorHex } from "@supaterm/brand/channels";
import { bayer } from "@supaterm/brand/motions";

const appDirectory = NodePath.resolve(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "..",
);
const outputDirectory = NodePath.join(appDirectory, "assets/welcome-aura");
const sharp = NodeModule.createRequire(
  NodePath.resolve(appDirectory, "../../scripts/package.json"),
)("sharp");

// The aura is a blur, so it is drawn well under screen resolution and scaled up.
const SIZE = 384;
const side = AURA_SPAN * BOLT_GRID.height;
const scale = SIZE / side;
const origin = 500 - side / 2;

/** How much of each pixel B's solid shape covers. */
function silhouette(): Float32Array {
  const mask = new Float32Array(SIZE * SIZE);
  for (const run of drawBoltSilhouette()) {
    const x0 = (run.x - origin) * scale;
    const y0 = (run.y - origin) * scale;
    const x1 = x0 + run.width * scale;
    const y1 = y0 + run.height * scale;
    for (let y = Math.floor(y0); y < y1; y++) {
      const rows = Math.min(y + 1, y1) - Math.max(y, y0);
      for (let x = Math.floor(x0); x < x1; x++) {
        mask[y * SIZE + x] =
          (mask[y * SIZE + x] ?? 0) + rows * (Math.min(x + 1, x1) - Math.max(x, x0));
      }
    }
  }
  return mask;
}

/** A Gaussian blur of `source` along one axis, then the other, with nothing beyond its edges. */
function blur(source: Float32Array, sigma: number): Float32Array {
  const radius = Math.ceil(3 * sigma);
  const kernel = Array.from({ length: 2 * radius + 1 }, (_, i) =>
    Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)),
  );
  const total = kernel.reduce((sum, weight) => sum + weight, 0);
  const pass = (input: Float32Array, stride: number, step: number) => {
    const output = new Float32Array(SIZE * SIZE);
    for (let line = 0; line < SIZE; line++) {
      for (let at = 0; at < SIZE; at++) {
        let sum = 0;
        for (let k = Math.max(-radius, -at); k <= Math.min(radius, SIZE - 1 - at); k++) {
          sum += (input[line * stride + (at + k) * step] ?? 0) * (kernel[k + radius] ?? 0);
        }
        output[line * stride + at * step] = sum / total;
      }
    }
    return output;
  };
  return pass(pass(source, SIZE, 1), 1, SIZE);
}

const rgb = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));

const shape = silhouette();
const blooms = AURA_BLOOM.map(([radius, strength, colour]) => ({
  light: blur(shape, radius * BOLT_GRID.height * scale),
  strength,
  colour,
}));

NodeFS.mkdirSync(outputDirectory, { recursive: true });
for (const channel of CHANNELS) {
  const pixels = Buffer.alloc(SIZE * SIZE * 4);
  for (let p = 0; p < SIZE * SIZE; p++) {
    // Each bloom over the last, as layers of light.
    const sum = [0, 0, 0];
    let alpha = 0;
    for (const bloom of blooms) {
      const a = bloom.strength * (bloom.light[p] ?? 0);
      rgb(recolorHex(GOLD_AURA[bloom.colour], channel)).forEach((value, c) => {
        sum[c] = value * a + (sum[c] ?? 0) * (1 - a);
      });
      alpha = a + alpha * (1 - a);
    }
    // Eight bits step visibly across a glow this wide; an ordered dither hides the steps.
    const dithered = Math.floor(alpha * 255 + bayer(p % SIZE, Math.floor(p / SIZE)));
    sum.forEach((value, c) => {
      pixels[p * 4 + c] = alpha > 0 ? Math.round(value / alpha) : 0;
    });
    pixels[p * 4 + 3] = Math.min(255, dithered);
  }
  const outputPath = NodePath.join(outputDirectory, `${channel}.png`);
  await sharp(pixels, { raw: { width: SIZE, height: SIZE, channels: 4 } })
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toFile(outputPath);
  process.stdout.write(`${NodePath.relative(appDirectory, outputPath)}\n`);
}
