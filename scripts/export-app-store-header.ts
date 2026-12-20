import * as NodeURL from "node:url";

import { chromium } from "playwright-core";

import { MISSION_CONTROL, paintWake, WAKE_HEADER } from "./lib/wake-art.ts";

const browser = await chromium.launch({ args: ["--disable-gpu"] });
try {
  for (const [asset, scene] of [
    ["@supaterm/brand/app-store-header.png", WAKE_HEADER],
    ["@supaterm/brand/mission-control.png", MISSION_CONTROL],
  ] as const) {
    const { width, height } = scene;
    const page = await browser.newPage({ viewport: { width, height } });
    await paintWake(page, scene, "prod");
    await page.screenshot({ path: NodeURL.fileURLToPath(import.meta.resolve(asset)) });
    await page.close();
  }
} finally {
  await browser.close();
}
