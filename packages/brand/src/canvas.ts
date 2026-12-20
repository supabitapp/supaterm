import { byFill, bySteps, glowBlurs, gradientLine, stepColour } from "./draw.ts";
import { BOLT_GRID, BOLT_SHAPE, type BoltShape, type Square } from "./bolt.ts";
import { ICON_BOLT, KEYCAP_VIEW } from "./icon.ts";
import type { BoltPalette } from "./palette.ts";

type Context2d = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Maps the 1000-unit frame onto a `size` square canvas, B's middle `scale`d about the canvas's. */
function toFrame(ctx: Context2d, size: number, scale: number) {
  const k = (size / 1000) * scale;
  ctx.translate(size / 2, size / 2);
  ctx.scale(k, k);
  ctx.translate(-500, -500);
}

function fillSquares(
  ctx: Context2d,
  size: number,
  steps: ReadonlyArray<ReadonlyArray<Square>>,
  ink: string,
  pulse: string,
  scale: number,
  base: CanvasGradient | null,
) {
  ctx.save();
  toFrame(ctx, size, scale);
  steps.forEach((step, index) => {
    if (step.length === 0) return;
    const hue = step[0]?.hue;
    ctx.fillStyle =
      index === 0 && base && hue === undefined ? base : stepColour(ink, pulse, index, hue);
    ctx.beginPath();
    for (const square of step) {
      ctx.roundRect(square.x, square.y, square.size, square.size, square.radius);
    }
    ctx.fill();
  });
  ctx.restore();
}

// The glow is drawn at a quarter size: it is blurred anyway.
const GLOW_SCALE = 4;
let glowCanvas: OffscreenCanvas | undefined;

/**
 * B's pixels in a `size` square canvas, the 1000-unit frame scaled by `scale` about its middle,
 * with `palette`'s glow under them.
 */
export function paintBolt(
  ctx: Context2d,
  size: number,
  squares: ReadonlyArray<Square>,
  palette: BoltPalette,
  scale = 1,
  shape: BoltShape = BOLT_SHAPE,
) {
  const steps = byFill(squares);
  const { glow } = palette;
  if (glow) {
    const quarter = Math.ceil(size / GLOW_SCALE);
    glowCanvas ??= new OffscreenCanvas(quarter, quarter);
    if (glowCanvas.width !== quarter) glowCanvas.width = glowCanvas.height = quarter;
    const glowContext = glowCanvas.getContext("2d");
    const k = (size / 1000) * scale;
    const blurs = glowBlurs(shape);
    if (glowContext) {
      for (const [colour, blur, opacity] of [
        [glow.far, blurs.far, glow.farOpacity],
        [glow.near, blurs.near, glow.nearOpacity],
      ] as const) {
        glowContext.clearRect(0, 0, quarter, quarter);
        fillSquares(glowContext, quarter, steps, colour, palette.pulse, scale, null);
        ctx.save();
        ctx.globalAlpha = opacity;
        ctx.filter = `blur(${(blur * k).toFixed(2)}px)`;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(glowCanvas, 0, 0, size, size);
        ctx.restore();
      }
    }
  }
  let base: CanvasGradient | null = null;
  if (palette.gradient) {
    const line = gradientLine(shape);
    base = ctx.createLinearGradient(line.x0, line.y0, line.x1, line.y1);
    for (const [at, colour] of palette.gradient) base.addColorStop(at, colour);
  }
  fillSquares(ctx, size, steps, palette.ink, palette.pulse, scale, base);
}

/**
 * Moves `ctx` so B painted into a `size` square lands where the app icon draws it, and returns
 * the `scale` to paint it at. The caller saves and restores `ctx`.
 */
export function placeInIcon(ctx: Context2d, size: number) {
  const unit = size / KEYCAP_VIEW.size;
  ctx.translate(
    (ICON_BOLT.centerX - KEYCAP_VIEW.x) * unit - size / 2,
    (ICON_BOLT.centerY - KEYCAP_VIEW.y) * unit - size / 2,
  );
  return ((ICON_BOLT.height * unit) / BOLT_GRID.height) * (1000 / size);
}

/**
 * Only what a motion's glow adds to B's pixels: each lit pixel in `pulse`, as opaque as it is
 * lit. Painted over B at rest, it gives B the colours `paintBolt` would, whatever B's own are.
 */
export function paintBoltPulse(
  ctx: Context2d,
  size: number,
  squares: ReadonlyArray<Square>,
  pulse: string,
  scale = 1,
) {
  const steps = bySteps(squares);
  ctx.save();
  toFrame(ctx, size, scale);
  ctx.fillStyle = pulse;
  steps.forEach((step, index) => {
    if (index === 0 || step.length === 0) return;
    ctx.globalAlpha = index / (steps.length - 1);
    ctx.beginPath();
    for (const square of step) ctx.rect(square.x, square.y, square.size, square.size);
    ctx.fill();
  });
  ctx.restore();
}
