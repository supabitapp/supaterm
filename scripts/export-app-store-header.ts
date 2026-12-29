// oxlint-disable effecttsgo/node-builtin-import -- Host-side export embeds the headline font in a local browser page.
import * as NodeFSP from "node:fs/promises";
import * as NodeURL from "node:url";

import { ICON, inChannel } from "@supaterm/brand/palette";
import { chromium } from "playwright-core";

import { MISSION_CONTROL, paintWake, WAKE_HEADER, WAKE_SEARCH } from "./lib/wake-art.ts";

const font = await NodeFSP.readFile(
  new URL("../apps/marketing/src/assets/fonts/allo-latin.woff2", import.meta.url),
  "base64",
);
const searchHeadline = `<style>
@font-face { font-family: Allo; src: url(data:font/woff2;base64,${font}); font-weight: 400 700 }
h1 { position: absolute; left: ${WAKE_SEARCH.centerX + 24 * WAKE_SEARCH.pitch}px; top: 50%; margin: 0; transform: translateY(-50%); color: #fafaf5;
  font: 560 284px/1.02 Allo; letter-spacing: -0.028em; white-space: nowrap }
em { font-style: normal; color: ${inChannel(ICON, "prod").ink} }
</style><h1>Your coding<br>agents, in<br>your <em>pocket</em>.</h1>`;

const browser = await chromium.launch({ args: ["--disable-gpu"] });
try {
  for (const [asset, scene, html] of [
    ["@supaterm/brand/app-store-header.png", WAKE_HEADER, ""],
    ["@supaterm/brand/app-store-search.jpg", WAKE_SEARCH, searchHeadline],
    ["@supaterm/brand/mission-control.png", MISSION_CONTROL, ""],
  ] as const) {
    const { width, height } = scene;
    const page = await browser.newPage({ viewport: { width, height } });
    await page.setContent(html);
    await paintWake(page, scene, "prod");
    if (html && !(await page.evaluate(() => document.fonts.check('560 10px "Allo"'))))
      throw new Error("The headline font did not load");
    await page.screenshot({
      path: NodeURL.fileURLToPath(import.meta.resolve(asset)),
      ...(asset.endsWith(".jpg") && { quality: 90 }),
    });
    await page.close();
  }
} finally {
  await browser.close();
}
