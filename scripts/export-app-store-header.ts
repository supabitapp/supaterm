import * as NodeURL from "node:url";

import { chromium } from "playwright-core";

import { paintWake } from "./lib/wake-art.ts";

const output = NodeURL.fileURLToPath(import.meta.resolve("@supaterm/brand/app-store-header.png"));
const viewport = { width: 3840, height: 1646 };
const pitch = 18;
const browser = await chromium.launch({ args: ["--disable-gpu"] });
try {
  const page = await browser.newPage({ viewport });
  await paintWake(
    page,
    {
      ...viewport,
      pitch,
      centerX: viewport.width / 2 - pitch,
      centerY: viewport.height / 2 + 8,
      trail: 1,
      vignette: 0.72,
    },
    "prod",
  );
  await page.screenshot({ path: output });
} finally {
  await browser.close();
}
