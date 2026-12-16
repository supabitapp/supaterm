import { context2d, makeCanvas } from "./bakes";
import type { Grid } from "./faces";

export type RGB = readonly [number, number, number];

const mix = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const rgb = (c: RGB) => `rgb(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])})`;

/** Lights an LED matrix over a screen: a soft bloom, then each LED on top of it. */
export class LedPainter {
  private readonly tiny: HTMLCanvasElement;
  private readonly tinyHalf: HTMLCanvasElement;
  private readonly image: ImageData;

  constructor(cols: number, rows: number) {
    this.tiny = makeCanvas(cols, rows);
    this.tinyHalf = makeCanvas(cols / 2, rows / 2);
    this.image = context2d(this.tiny).createImageData(cols, rows);
  }

  paint(
    ctx: CanvasRenderingContext2D,
    grid: Grid,
    pitch: number,
    x0: number,
    y0: number,
    led: RGB,
  ) {
    this.paintBloom(ctx, grid, pitch, x0, y0, led);
    this.paintCells(ctx, grid, pitch, x0, y0, led);
  }

  /**
   * The matrix at one pixel per LED, scaled up smooth. The cells go over it so they keep the
   * phosphor's colour instead of washing to white, and it stays faint so the gaps between LEDs
   * read as dark.
   */
  private paintBloom(
    ctx: CanvasRenderingContext2D,
    grid: Grid,
    pitch: number,
    x0: number,
    y0: number,
    led: RGB,
  ) {
    const { cols, rows, v: g } = grid;
    const tiny = context2d(this.tiny);
    const d = this.image.data;
    for (let i = 0; i < cols * rows; i++) {
      d[i * 4] = led[0];
      d[i * 4 + 1] = led[1];
      d[i * 4 + 2] = led[2];
      d[i * 4 + 3] = Math.round(Math.min(1, g[i] ?? 0) * 255);
    }
    tiny.putImageData(this.image, 0, 0);
    const half = context2d(this.tinyHalf);
    half.clearRect(0, 0, this.tinyHalf.width, this.tinyHalf.height);
    half.imageSmoothingEnabled = true;
    half.drawImage(this.tiny, 0, 0, this.tinyHalf.width, this.tinyHalf.height);
    ctx.imageSmoothingEnabled = true;
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 0.1;
    ctx.drawImage(this.tiny, x0, y0, cols * pitch, rows * pitch);
    ctx.globalAlpha = 0.3;
    ctx.drawImage(this.tinyHalf, x0 - pitch, y0 - pitch, (cols + 2) * pitch, (rows + 2) * pitch);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
  }

  /** Each lit LED's lens in the phosphor's colour, with a hot centre a step toward white. */
  paintCells(
    ctx: CanvasRenderingContext2D,
    grid: Grid,
    pitch: number,
    x0: number,
    y0: number,
    led: RGB,
  ) {
    const { cols, rows, v: g } = grid;
    const color = rgb(led);
    const core = rgb(mix(led, [255, 255, 255], 0.45));
    const cell = pitch * 0.84;
    const off = (pitch - cell) / 2;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const v = g[r * cols + c] ?? 0;
        if (v < 0.01) continue;
        const x = x0 + c * pitch + off;
        const y = y0 + r * pitch + off;
        ctx.globalAlpha = Math.min(1, v);
        ctx.fillStyle = color;
        ctx.fillRect(x, y, cell, cell);
        ctx.globalAlpha = Math.min(1, v) * 0.55;
        ctx.fillStyle = core;
        ctx.fillRect(x + cell * 0.2, y + cell * 0.2, cell * 0.6, cell * 0.6);
      }
    }
    ctx.globalAlpha = 1;
  }
}
