import { mixHex, parseHex, rotateHue, toHex } from "./colour.ts";
import { BOLT_SHAPE, type BoltShape, type Square } from "./bolt.ts";
import { clamp01 } from "./motions.ts";

export const GLOW_STEPS = 6;

/** B's pixels by how far each has glowed toward the pulse colour, each step in one fill. */
export function bySteps(squares: ReadonlyArray<Square>): Array<Array<Square>> {
  const steps = Array.from({ length: GLOW_STEPS + 1 }, (): Array<Square> => []);
  for (const square of squares)
    steps[Math.round(clamp01(square.glow * 1.3) * GLOW_STEPS)]?.push(square);
  return steps;
}

export function byFill(squares: ReadonlyArray<Square>) {
  if (squares[0]?.hue === undefined) return bySteps(squares);
  return Array.from(Map.groupBy(squares, (square) => square.hue).values());
}

export const stepColour = (ink: string, pulse: string, step: number) =>
  mixHex(ink, pulse, step / GLOW_STEPS);

export function fillColour<T>(
  squares: readonly Square[],
  index: number,
  ink: string,
  pulse: string,
  base: T | null,
) {
  const hue = squares[0]?.hue;
  if (hue !== undefined) return toHex(rotateHue(parseHex(ink), hue));
  return index === 0 && base !== null ? base : stepColour(ink, pulse, index);
}

/** The line a palette's gradient runs along, in frame units. */
export function gradientLine(shape: BoltShape = BOLT_SHAPE) {
  const x0 = 500 - shape.width / 2;
  const y0 = 500 - shape.height / 2;
  return { x0, y0, x1: x0 + 0.769 * shape.width, y1: y0 + 1.154 * shape.height };
}

/** The glow's blur radii in frame units: wide and soft, then near and tight. */
export const glowBlurs = (shape: BoltShape = BOLT_SHAPE) => ({
  far: (57.4 * shape.height) / 600,
  near: (17.9 * shape.height) / 600,
});
