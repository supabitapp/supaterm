import { bakeGlass, bakeScreenBase, context2d, makeCanvas } from "./bakes";
import { FACES, boltCell, makeGrid } from "./faces";
import { hexToRgb } from "./mount";
import { LedPainter, type RGB } from "./render";

/** The bolt's colour on each channel's app icon, keyed by its folder under `assets/`. */
export const ICON_PHOSPHORS = {
  prod: "#fff06a",
  nightly: "#da6aff",
  dev: "#6adaff",
} as const;

// At this pitch the bolt stays inside the 66dp safe circle of Android's 108dp adaptive canvas.
const SCREEN_ART_LEDS = 54;
const ICON_LEDS = 36;
const UNLIT_BOLT = "#1e2219";
// The lit bolt's glow on the matrix behind its glass, as blur radius in LED pitches and strength.
const HALO = [
  [2, 0.6],
  [6, 0.35],
] as const;

/** The LED matrix across a `size` px square, `leds` LEDs wide, with the bolt lit in its middle. */
function boltMatrix(size: number, leds: number) {
  const pitch = size / leds;
  const grid = makeGrid(leds + 2, leds + 2);
  FACES.idle(grid, 0);
  return {
    grid,
    pitch,
    x0: (size - pitch * grid.cols) / 2,
    y0: (size - pitch * grid.rows) / 2,
    painter: new LedPainter(grid.cols, grid.rows),
  };
}

function paintScreenArt(size: number, phosphor: string) {
  const { grid, pitch, x0, y0, painter } = boltMatrix(size, SCREEN_ART_LEDS);
  const canvas = makeCanvas(size, size);
  const ctx = context2d(canvas);
  ctx.drawImage(bakeScreenBase(size, size, pitch, x0, y0), 0, 0);
  painter.paint(ctx, grid, pitch, x0, y0, hexToRgb(phosphor));
  ctx.drawImage(bakeGlass(size, size), 0, 0);
  return canvas;
}

/**
 * The app icon's Icon Composer layers, each `size` px square: the unlit matrix with the bolt's
 * glow, and the bolt's LEDs alone for the glass layer. With no `led` the bolt is switched off.
 */
function paintIconLayers(size: number, led: RGB | null) {
  const { grid, pitch, x0, y0, painter } = boltMatrix(size, ICON_LEDS);
  const bolt = makeCanvas(size, size);
  const boltCtx = context2d(bolt);
  painter.paintCells(boltCtx, grid, pitch, x0, y0, led ?? [0, 0, 0]);
  const matrix = makeCanvas(size, size);
  const matrixCtx = context2d(matrix);
  matrixCtx.drawImage(bakeScreenBase(size, size, pitch, x0, y0), 0, 0);
  if (led) {
    matrixCtx.globalCompositeOperation = "lighter";
    for (const [radius, alpha] of HALO) {
      matrixCtx.filter = `blur(${radius * pitch}px)`;
      matrixCtx.globalAlpha = alpha;
      matrixCtx.drawImage(bolt, 0, 0);
    }
  } else {
    boltCtx.globalCompositeOperation = "source-in";
    boltCtx.fillStyle = UNLIT_BOLT;
    boltCtx.fillRect(0, 0, size, size);
  }
  const [column, row] = boltCell(grid, 0, 0);
  return {
    matrix,
    bolt,
    firstLed: [(x0 + (column + 0.5) * pitch) / size, (y0 + (row + 0.5) * pitch) / size] as const,
    pitch: pitch / size,
  };
}

const png = (canvas: HTMLCanvasElement) => canvas.toDataURL("image/png");

/**
 * Every image the app icons are made from, as PNG data URLs keyed by channel: the icon's layers
 * at `layerSize` and the screen alone at `screenArtSize`.
 */
export function renderBrandIcons(layerSize: number, screenArtSize: number) {
  return Object.fromEntries(
    Object.entries(ICON_PHOSPHORS).map(([channel, phosphor]) => {
      const layers = paintIconLayers(layerSize, hexToRgb(phosphor));
      return [
        channel,
        {
          matrix: png(layers.matrix),
          bolt: png(layers.bolt),
          screenArt: png(paintScreenArt(screenArtSize, phosphor)),
        },
      ];
    }),
  );
}

/**
 * What the desktop app's launch animation is made from: the icon's layers at `layerSize` with
 * every LED off, and where the bolt's first LED and the step to its neighbours fall on the
 * layers, as fractions of their size.
 */
export function renderLaunchIconArt(layerSize: number) {
  const { matrix, bolt, firstLed, pitch } = paintIconLayers(layerSize, null);
  return {
    unlitMatrix: png(matrix),
    unlitBolt: png(bolt),
    leds: { x: firstLed[0], y: firstLed[1], pitchX: pitch, pitchY: pitch },
  };
}
