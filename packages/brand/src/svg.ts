import { bySteps, glowBlurs, gradientLine, stepColour } from "./draw.ts";
import { BOLT_SHAPE, drawBoltSilhouette, type BoltShape, type Square } from "./bolt.ts";
import type { BoltPalette } from "./palette.ts";

const n1 = (value: number) => +value.toFixed(1);

const rect = (square: Square) =>
  `<rect x="${n1(square.x)}" y="${n1(square.y)}" width="${n1(square.size)}" height="${n1(square.size)}"${square.radius > 0.05 ? ` rx="${n1(square.radius)}"` : ""}/>`;

const groups = (
  steps: ReadonlyArray<ReadonlyArray<Square>>,
  ink: string,
  pulse: string,
  base: string | null,
) =>
  `<g>\n${steps
    .flatMap((step, index) =>
      step.length === 0
        ? []
        : [
            `<g fill="${index === 0 && base ? base : stepColour(ink, pulse, index)}">\n${step.map(rect).join("\n")}\n</g>`,
          ],
    )
    .join("\n")}\n</g>`;

/** B's pixels in the 1000-unit frame as SVG markup: its filters and gradient, and the drawing. */
export function boltSvgParts(
  squares: ReadonlyArray<Square>,
  palette: BoltPalette,
  shape: BoltShape = BOLT_SHAPE,
): { readonly defs: string; readonly body: string } {
  const steps = bySteps(squares);
  const line = gradientLine(shape);
  const gradient = palette.gradient
    ? `<linearGradient id="boltFill" x1="${n1(line.x0)}" y1="${n1(line.y0)}" x2="${n1(line.x1)}" y2="${n1(line.y1)}" gradientUnits="userSpaceOnUse">${palette.gradient
        .map(([at, colour]) => `<stop${at ? ` offset="${at}"` : ""} stop-color="${colour}"/>`)
        .join("")}</linearGradient>`
    : "";
  const pixels = groups(steps, palette.ink, palette.pulse, gradient ? "url(#boltFill)" : null);
  const { glow } = palette;
  if (!glow) return { defs: gradient, body: pixels };
  const blurs = glowBlurs(shape);
  const filter = (id: string, blur: number) =>
    `<filter id="${id}" x="-100%" y="-60%" width="300%" height="220%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${n1(blur)}"/></filter>`;
  return {
    defs: `${filter("far", blurs.far)}${filter("near", blurs.near)}${gradient}`,
    body: [
      `<g filter="url(#far)" opacity="${glow.farOpacity}">`,
      groups(steps, glow.far, palette.pulse, null),
      "</g>",
      `<g filter="url(#near)" opacity="${glow.nearOpacity}">`,
      groups(steps, glow.near, palette.pulse, null),
      "</g>",
      pixels,
    ].join("\n"),
  };
}

/** B's pixels as an SVG of the 1000-unit frame, with `palette`'s glow as blur filters. */
export function boltSvg(
  squares: ReadonlyArray<Square>,
  palette: BoltPalette,
  shape: BoltShape = BOLT_SHAPE,
): string {
  const { defs, body } = boltSvgParts(squares, palette, shape);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000">\n${defs ? `<defs>${defs}</defs>\n` : ""}${body}\n</svg>\n`;
}

/** B's silhouette in the 1000-unit frame as one path's data. */
export function boltSilhouettePath(): string {
  return drawBoltSilhouette()
    .map((r) => `M${n1(r.x)} ${n1(r.y)}h${n1(r.width)}v${n1(r.height)}h${n1(-r.width)}z`)
    .join("");
}

/**
 * B's silhouette in one `colour`, centred in a square SVG with `inset` of its side clear around
 * the bolt's height: an icon for small sizes and single-colour surfaces.
 */
export function boltGlyphSvg(colour: string, inset: number): string {
  const runs = drawBoltSilhouette();
  const top = Math.min(...runs.map((r) => r.y));
  const bottom = Math.max(...runs.map((r) => r.y + r.height));
  const left = Math.min(...runs.map((r) => r.x));
  const right = Math.max(...runs.map((r) => r.x + r.width));
  const side = (bottom - top) / (1 - 2 * inset);
  const x = (left + right) / 2 - side / 2;
  const y = (top + bottom) / 2 - side / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${n1(x)} ${n1(y)} ${n1(side)} ${n1(side)}"><path fill="${colour}" d="${boltSilhouettePath()}"/></svg>\n`;
}
