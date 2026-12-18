/// <reference lib="dom" />
import * as NodeURL from "node:url";

import { BOLT_GRID } from "@supaterm/brand/bolt";
import { ICON } from "@supaterm/brand/palette";
import { chromium } from "playwright-core";

const output = NodeURL.fileURLToPath(import.meta.resolve("@supaterm/brand/app-store-header.png"));
const viewport = { width: 3840, height: 1646 };
const browser = await chromium.launch({ args: ["--disable-gpu"] });
try {
  const page = await browser.newPage({ viewport });
  await page.evaluate(
    ({ grid, palette }) => {
      const { innerWidth: width, innerHeight: height } = window;
      const pitch = 18;
      const size = (grid.square * pitch) / grid.pitch;
      const centerX = width / 2 - pitch;
      const centerY = height / 2 + 8;
      const midRow = (grid.rows.length - 1) / 2;
      const midColumn = (grid.rows[0].length - 1) / 2;

      function layer(alpha: boolean) {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d", { alpha });
        if (!ctx) throw new Error("Canvas 2D is unavailable");
        return ctx;
      }

      function mulberry32(seed: number) {
        return () => {
          seed = (seed + 0x6d2b79f5) | 0;
          let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
          t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
      }

      function square(
        ctx: CanvasRenderingContext2D,
        x: number,
        y: number,
        colour: string,
        side = size,
        radius = 1.25,
      ) {
        ctx.fillStyle = colour;
        ctx.beginPath();
        ctx.roundRect(x - side / 2, y - side / 2, side, side, radius);
        ctx.fill();
      }

      const art = layer(false);
      const light = layer(true);
      function glow(blur: number, opacity: number) {
        art.save();
        art.globalCompositeOperation = "lighter";
        art.filter = `blur(${blur}px)`;
        art.globalAlpha = opacity;
        art.drawImage(light.canvas, 0, 0);
        art.restore();
      }

      const texture = mulberry32(7);
      art.fillStyle = "#090b08";
      art.fillRect(0, 0, width, height);
      const firstX = (centerX % pitch) - pitch;
      const firstY = (centerY % pitch) - pitch;
      for (let row = 0; row < Math.ceil(height / pitch) + 2; row++) {
        for (let col = 0; col < Math.ceil(width / pitch) + 2; col++) {
          const shade = 0.85 + texture() * 0.3;
          const rgb = [24, 28, 19].map((value) => Math.round(value * shade));
          square(art, firstX + col * pitch, firstY + row * pitch, `rgb(${rgb.join(",")})`);
        }
      }

      const trail = mulberry32(124);
      const pixels: Array<{ x: number; y: number }> = [];
      for (const [row, line] of grid.rows.entries()) {
        const first = line.indexOf("#");
        if (first < 0) continue;
        const offset = row - midRow;
        const y = centerY + offset * pitch;
        const x = centerX + (first - midColumn) * pitch;
        for (let col = first; col < line.length; col++) {
          if (line[col] === "#") pixels.push({ x: x + (col - first) * pitch, y });
        }
        const strength = trail();
        const length = (0.3 + 0.7 * trail()) * (82 - Math.abs(offset) * 1.18);
        const streak = [-13, -5, 2, 11, 18].includes(offset);
        const count = Math.round(streak ? 86 - Math.abs(offset) * 1.25 : length);
        const intensity =
          strength < 0.32 ? 0.08 : strength < 0.7 ? 0.25 : strength < 0.89 ? 0.5 : 0.93;
        for (let i = 1; i <= count; i++) {
          const t = i / count;
          if (trail() < t ** 1.2 * 0.78 + 0.08 * trail()) continue;
          const fade = (1 - t) ** 1.7 * (0.6 + 0.6 * trail()) * (1 - 0.5 * Math.exp(-i / 4));
          light.globalAlpha = Math.min(1, (streak ? 1 : intensity) * fade * 0.92);
          const colour = t < 0.18 ? palette.ink : t < 0.5 ? "#ffc135" : "#ff9b23";
          square(light, x - i * pitch, y, colour, pitch * (0.8 - 0.35 * t), 1.5);
          if (streak && t < 0.78) {
            light.globalAlpha = 0.15 * (1 - t);
            light.fillRect(x - (i + 0.5) * pitch, y - 1.5, pitch, 3);
          }
        }
      }
      glow(9, 0.27);
      glow(53, 0.3);
      glow(166, 0.16);
      art.drawImage(light.canvas, 0, 0);

      if (!palette.glow) throw new Error("The header needs the icon glow");
      light.globalAlpha = 1;
      light.clearRect(0, 0, width, height);
      for (const { x, y } of pixels) square(light, x, y, palette.glow.far, pitch, 0);
      glow(76, 0.55);
      glow(195, 0.28);
      for (const { x, y } of pixels) square(light, x, y, palette.glow.near, pitch, 0);
      glow(30, 0.51);
      glow(7, 0.21);

      const grain = mulberry32(0x9492);
      for (const { x, y } of pixels) {
        const t = (y - centerY) / (pitch * grid.rows.length) + 0.5;
        const value = 0.94 + 0.06 * grain();
        const green = Math.round((245 - 36 * t) * value);
        const blue = Math.round(137 - 77 * t);
        square(art, x, y, `rgb(255,${green},${blue})`);
        square(art, x, y, `rgba(255,252,206,${0.36 * value})`, size * 0.62, 1);
      }

      const vignette = art.createRadialGradient(
        width / 2,
        height * 0.45,
        height * 0.35,
        width / 2,
        height * 0.45,
        width * 0.62,
      );
      vignette.addColorStop(0, "transparent");
      vignette.addColorStop(1, "rgba(0,0,0,0.72)");
      art.fillStyle = vignette;
      art.fillRect(0, 0, width, height);
      document.body.style.margin = "0";
      art.canvas.style.display = "block";
      document.body.append(art.canvas);
    },
    { grid: BOLT_GRID, palette: ICON },
  );
  await page.screenshot({ path: output });
} finally {
  await browser.close();
}
