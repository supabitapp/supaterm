import * as NodeURL from "node:url";

import { chromium } from "playwright-core";

import { paintWake, WAKE_HEADER } from "./lib/wake-art.ts";

const output = NodeURL.fileURLToPath(import.meta.resolve("@supaterm/brand/app-store-header.png"));
const { width, height } = WAKE_HEADER;
const browser = await chromium.launch({ args: ["--disable-gpu"] });
try {
  const page = await browser.newPage({ viewport: { width, height } });
  await paintWake(page, WAKE_HEADER, "prod");
  await page.screenshot({ path: output });
} finally {
  await browser.close();
}
