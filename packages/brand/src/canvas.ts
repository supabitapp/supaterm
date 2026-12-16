import { bySteps, glowBlurs, gradientLine, stepColour } from "./draw.ts";
import { MARK_SHAPE, type MarkShape, type Square } from "./mark.ts";
import type { MarkPalette } from "./palette.ts";

type Context2d = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function fillSquares(
  ctx: Context2d,
  size: number,
  steps: ReadonlyArray<ReadonlyArray<Square>>,
  ink: string,
  pulse: string,
  scale: number,
  base: CanvasGradient | null,
) {
  const k = (size / 1000) * scale;
  ctx.save();
  ctx.translate(size / 2, size / 2);
  ctx.scale(k, k);
  ctx.translate(-500, -500);
  steps.forEach((step, index) => {
    if (step.length === 0) return;
    ctx.fillStyle = index === 0 && base ? base : stepColour(ink, pulse, index);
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
export function paintMark(
  ctx: Context2d,
  size: number,
  squares: ReadonlyArray<Square>,
  palette: MarkPalette,
  scale = 1,
  shape: MarkShape = MARK_SHAPE,
) {
  const steps = bySteps(squares);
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
