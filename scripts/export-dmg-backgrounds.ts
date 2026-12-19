/// <reference lib="dom" />
import * as NodeURL from "node:url";

import { BOLT_GRID } from "@supaterm/brand/bolt";
import { ICON, inChannel } from "@supaterm/brand/palette";
import { chromium } from "playwright-core";

import { paintWake } from "./lib/wake-art.ts";

const outputDirectory = new URL("../apps/desktop/resources/dmg/", import.meta.url);
// Twice the 640 x 432 Finder window. Its last 32 points sit under Finder's path bar.
const viewport = { width: 1280, height: 864 };
const pitch = 12;
// The field's cells sit at -4 + 12k across and 12k down, so the arrow's cells land on them.
const arrow = { left: 548, y: 408 };
const cells = [6, 11, 16].flatMap((tip, index) => {
  const alpha = [0.3, 0.6, 1][index] ?? 1;
  return [
    { column: tip, row: 0, alpha },
    { column: tip - 1, row: 0, alpha },
    ...[1, 2, 3].flatMap((arm) =>
      [tip - arm, tip - arm - 1].flatMap((column) => [
        { column, row: -arm, alpha },
        { column, row: arm, alpha },
      ]),
    ),
  ];
});

const browser = await chromium.launch({ args: ["--disable-gpu"] });
try {
  for (const [updateChannel, channel] of [
    ["latest", "prod"],
    ["nightly", "nightly"],
  ] as const) {
    const page = await browser.newPage({ viewport });
    await paintWake(
      page,
      { ...viewport, pitch, centerX: 1040, centerY: 480, trail: 1, vignette: 0.6 },
      channel,
    );
    const palette = inChannel(ICON, channel);
    await page.evaluate(
      ({ width, height, pitch, arrow, side, ink, glow, cells }) => {
        const ctx = document.querySelector("canvas")?.getContext("2d");
        if (!ctx) throw new Error("Wake did not paint");
        ctx.fillStyle = "rgba(0,0,0,0.2)";
        ctx.fillRect(0, 0, width, height);
        ctx.fillStyle = "rgba(242,239,230,0.92)";
        ctx.font = "600 40px -apple-system, system-ui";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("Drag Supaterm into Applications", width / 2, 124);

        const light = document.createElement("canvas");
        light.width = width;
        light.height = height;
        const lit = light.getContext("2d");
        if (!lit) throw new Error("Canvas 2D is unavailable");
        function paint(target: CanvasRenderingContext2D, colour: string) {
          for (const { column, row, alpha } of cells) {
            target.globalAlpha = alpha;
            target.fillStyle = colour;
            target.beginPath();
            target.roundRect(
              arrow.left + column * pitch - side / 2,
              arrow.y + row * pitch - side / 2,
              side,
              side,
              1,
            );
            target.fill();
          }
          target.globalAlpha = 1;
        }
        paint(lit, glow);
        for (const [blur, opacity] of [
          [22, 0.6],
          [6, 0.5],
        ] as const) {
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          ctx.filter = `blur(${blur}px)`;
          ctx.globalAlpha = opacity;
          ctx.drawImage(light, 0, 0);
          ctx.restore();
        }
        paint(ctx, ink);
      },
      {
        ...viewport,
        pitch,
        arrow,
        side: (BOLT_GRID.square * pitch) / BOLT_GRID.pitch,
        ink: palette.ink,
        glow: palette.glow?.near ?? palette.ink,
        cells,
      },
    );
    await page.screenshot({
      path: NodeURL.fileURLToPath(
        new URL(`dmg-background-${updateChannel}@2x.png`, outputDirectory),
      ),
    });
    await page.close();
  }
} finally {
  await browser.close();
}
