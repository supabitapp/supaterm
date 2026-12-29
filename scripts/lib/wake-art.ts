/// <reference lib="dom" />
import { FLOATING_AMPLITUDE } from "@supaterm/brand/aura";
import { BOLT_GRID, BOLT_SHAPE, drawBolt } from "@supaterm/brand/bolt";
import { BOLT_STATES, SPARKLE_CYCLES } from "@supaterm/brand/motions";
import { recolorCoreHex, recolorHex, type Channel } from "@supaterm/brand/channels";
import { parseHex } from "@supaterm/brand/colour";
import { ICON, inChannel } from "@supaterm/brand/palette";
import type { Page } from "playwright-core";

interface WakeScene {
  readonly width: number;
  readonly height: number;
  readonly pitch: number;
  readonly centerX: number;
  readonly centerY: number;
  readonly vignette: number;
  readonly trail?: boolean;
}

const width = 3840;
const height = 1646;
const pitch = 18;
export const WAKE_HEADER = {
  width,
  height,
  pitch,
  centerX: width / 2 - pitch,
  centerY: height / 2 + 8,
  vignette: 0.72,
} satisfies WakeScene;

// Apple may crop anything outside the centred 2168 × 1030 safe area.
export const WAKE_SEARCH = {
  width: 3840,
  height: 2560,
  pitch,
  centerX: 1134,
  centerY: 1280,
  vignette: 0.72,
} satisfies WakeScene;

const missionPitch = 6;
const missionWidth = 353 * missionPitch;
const missionHeight = 205 * missionPitch;
export const MISSION_CONTROL = {
  width: missionWidth,
  height: missionHeight,
  pitch: missionPitch,
  centerX: missionWidth / 2,
  centerY: missionHeight / 2,
  vignette: 0.7,
  trail: false,
} satisfies WakeScene;

export function missionControlSparkle() {
  const seconds = BOLT_STATES.thinking.seconds / SPARKLE_CYCLES;
  const count = Math.round(24 * seconds);
  const scale = MISSION_CONTROL.pitch / BOLT_GRID.pitch;
  const width = 32 * MISSION_CONTROL.pitch;
  const height = 56 * MISSION_CONTROL.pitch;
  const frames = Array.from({ length: count }, (_, i) =>
    drawBolt(BOLT_SHAPE, {
      name: "sparkle",
      t: i / (SPARKLE_CYCLES * count),
      amplitude: FLOATING_AMPLITUDE,
    })
      .filter(({ glow }) => glow > 0.03)
      .map(({ x, y, size, glow }) => [
        Math.round(width / 2 + (x - 500) * scale),
        Math.round(height / 2 + (y - 500) * scale),
        Math.round(size * scale),
        Math.round(255 * Math.min(1, glow * 1.7)),
      ]),
  );
  return { width, height, seconds, frames };
}

const wakeColours = (channel: Channel) => {
  const palette = inChannel(ICON, channel);
  if (!palette.glow) throw new Error("Wake needs the icon glow");
  return {
    field: recolorHex("#090b08", channel),
    cell: parseHex(recolorHex("#181c13", channel)),
    ink: palette.ink,
    mid: recolorHex("#ffc135", channel),
    far: recolorHex("#ff9b23", channel),
    glowFar: palette.glow.far,
    glowNear: palette.glow.near,
    top: parseHex(recolorCoreHex("#fff589", channel)),
    bottom: parseHex(recolorCoreHex("#ffd13c", channel)),
    core: parseHex(recolorCoreHex("#fffcce", channel)),
  };
};

export const paintWake = (page: Page, scene: WakeScene, channel: Channel) =>
  page.evaluate(
    ({ scene, grid, colours }) => {
      const { width, height, pitch, centerX, centerY } = scene;
      const headerPitch = 18;
      const scale = pitch / headerPitch;
      const size = (grid.square * pitch) / grid.pitch;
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
        radius = 1.25 * scale,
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
        art.filter = `blur(${blur * scale}px)`;
        art.globalAlpha = opacity;
        art.drawImage(light.canvas, 0, 0);
        art.restore();
      }

      const texture = mulberry32(7);
      art.fillStyle = colours.field;
      art.fillRect(0, 0, width, height);
      const firstX = (centerX % pitch) - pitch;
      const firstY = (centerY % pitch) - pitch;
      for (let row = 0; row < Math.ceil(height / pitch) + 2; row++) {
        for (let col = 0; col < Math.ceil(width / pitch) + 2; col++) {
          const shade = 0.85 + texture() * 0.3;
          const rgb = colours.cell.map((value) => Math.round(value * shade));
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
        if (scene.trail === false) continue;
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
          const colour = t < 0.18 ? colours.ink : t < 0.5 ? colours.mid : colours.far;
          square(light, x - i * pitch, y, colour, pitch * (0.8 - 0.35 * t), 1.5 * scale);
          if (streak && t < 0.78) {
            light.globalAlpha = 0.15 * (1 - t);
            light.fillRect(x - (i + 0.5) * pitch, y - 1.5 * scale, pitch, 3 * scale);
          }
        }
      }
      glow(9, 0.27);
      glow(53, 0.3);
      glow(166, 0.16);
      art.drawImage(light.canvas, 0, 0);

      light.globalAlpha = 1;
      light.clearRect(0, 0, width, height);
      for (const { x, y } of pixels) square(light, x, y, colours.glowFar, pitch, 0);
      glow(76, 0.55);
      glow(195, 0.28);
      for (const { x, y } of pixels) square(light, x, y, colours.glowNear, pitch, 0);
      glow(30, 0.51);
      glow(7, 0.21);

      const grain = mulberry32(0x9492);
      const [top, bottom, core] = [colours.top, colours.bottom, colours.core];
      for (const { x, y } of pixels) {
        const t = (y - centerY) / (pitch * grid.rows.length) + 0.5;
        const value = 0.94 + 0.06 * grain();
        const red = Math.round(top[0] + (bottom[0] - top[0]) * t);
        const green = Math.round((top[1] + (bottom[1] - top[1]) * t) * value);
        const blue = Math.round(top[2] + (bottom[2] - top[2]) * t);
        square(art, x, y, `rgb(${red},${green},${blue})`);
        square(art, x, y, `rgba(${core.join(",")},${0.36 * value})`, size * 0.62, scale);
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
      vignette.addColorStop(1, `rgba(0,0,0,${scene.vignette})`);
      art.fillStyle = vignette;
      art.fillRect(0, 0, width, height);
      document.body.style.margin = "0";
      art.canvas.style.display = "block";
      document.body.append(art.canvas);
    },
    { scene, grid: BOLT_GRID, colours: wakeColours(channel) },
  );
