/// <reference lib="dom" />
import * as NodeURL from "node:url";

import { chromium } from "playwright-core";

import { paintWake } from "./lib/wake-art.ts";

const outputDirectory = new URL("../apps/desktop/resources/dmg/", import.meta.url);
// Twice the 640 x 432 Finder window. Its last 32 points sit under Finder's path bar.
const viewport = { width: 1280, height: 864 };

const browser = await chromium.launch({ args: ["--disable-gpu"] });
try {
  for (const [updateChannel, channel] of [
    ["latest", "prod"],
    ["nightly", "nightly"],
  ] as const) {
    const page = await browser.newPage({ viewport });
    await paintWake(
      page,
      { ...viewport, pitch: 12, centerX: 1040, centerY: 480, trail: 1, vignette: 0.6 },
      channel,
    );
    await page.evaluate(({ width, height }) => {
      const ctx = document.querySelector("canvas")?.getContext("2d");
      if (!ctx) throw new Error("Wake did not paint");
      ctx.fillStyle = "rgba(0,0,0,0.2)";
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = "rgba(242,239,230,0.92)";
      ctx.font = "600 40px -apple-system, system-ui";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("Drag Supaterm into Applications", width / 2, 124);
      ctx.scale(2, 2);
      ctx.strokeStyle = "rgba(242,239,230,0.85)";
      ctx.lineWidth = 2.2;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.stroke(new Path2D("M270 204Q320 179 370 204M358 190L370 204L351 209"));
    }, viewport);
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
