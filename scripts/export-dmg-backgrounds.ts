/// <reference lib="dom" />
import * as NodeURL from "node:url";

import { chromium } from "playwright-core";

import { paintWake } from "./lib/wake-art.ts";

const outputDirectory = new URL("../apps/desktop/resources/dmg/", import.meta.url);
// Twice the 640 x 432 Finder window. Its last 32 points sit under Finder's path bar.
const viewport = { width: 1280, height: 864 };
// Finder draws icon labels dark whatever the appearance, so they sit on a light floor.
const floorTop = 504;

const browser = await chromium.launch({ args: ["--disable-gpu"] });
try {
  for (const [updateChannel, channel] of [
    ["latest", "prod"],
    ["nightly", "nightly"],
  ] as const) {
    const page = await browser.newPage({ viewport });
    await paintWake(
      page,
      { ...viewport, pitch: 4, centerX: 660, centerY: 416, trail: 0.55, vignette: 0.6 },
      channel,
    );
    await page.evaluate(
      ({ width, height, floorTop }) => {
        const ctx = document.querySelector("canvas")?.getContext("2d");
        if (!ctx) throw new Error("Wake did not paint");
        const fade = ctx.createLinearGradient(0, floorTop - 20, 0, floorTop + 28);
        fade.addColorStop(0, "rgba(236,236,238,0)");
        fade.addColorStop(1, "rgb(236,236,238)");
        ctx.fillStyle = fade;
        ctx.fillRect(0, floorTop - 20, width, 48);
        ctx.fillStyle = "rgb(236,236,238)";
        ctx.fillRect(0, floorTop + 28, width, height);
        ctx.fillStyle = "rgba(242,239,230,0.92)";
        ctx.font = "600 40px -apple-system, system-ui";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("Drag Supaterm into Applications", width / 2, 124);
      },
      { ...viewport, floorTop },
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
