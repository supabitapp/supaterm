#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import -- Host-side capture script drives a browser directly.
/**
 * `vp run screenshots:marketing-devices [--url <running marketing site>]` regenerates the still
 * pictures of the features page's device models, apps/marketing/src/assets/device-*.webp. The models
 * refuse software rendering, so this needs a machine with a GPU.
 */
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeUtil from "node:util";

import { chromium } from "playwright-core";
import sharp from "sharp";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "..");
const ASSETS = NodePath.join(REPO_ROOT, "apps/marketing/src/assets");
const DEVICES = ["sidepulse", "codex-micro"];
// The page draws its film grain and the stage's frame over the picture, so neither belongs in it.
// The page's own rules are scoped, which outranks a plain selector.
const CAPTURE_STYLE = `
  body::after, .nav, astro-dev-toolbar { display: none !important }
  .device-stage { border-color: transparent !important; border-radius: 0 !important }
  .device-stage img { display: none !important }
  .device-stage canvas { transition: none !important }
`;

const { values } = NodeUtil.parseArgs({
  options: { url: { type: "string", default: "http://localhost:4173" } },
});

const browser = await chromium.launch({
  channel: "chromium",
  args: ["--enable-gpu", "--ignore-gpu-blocklist"],
});
try {
  // Reduced motion makes each model hold the still pose the picture should match.
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 2,
    colorScheme: "dark",
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  await page.goto(new URL("/features", values.url).href);
  await page.addStyleTag({ content: CAPTURE_STYLE });
  // The dev server reloads the page when a picture it serves changes, so every capture is taken
  // before any is written.
  const captures: Array<readonly [device: string, png: Buffer]> = [];
  for (const device of DEVICES) {
    const stage = page.locator(`.device-stage[data-device="${device}"]`);
    await stage.scrollIntoViewIfNeeded();
    await page.locator(`.device-stage[data-device="${device}"][data-ready]`).waitFor();
    captures.push([device, await stage.screenshot()]);
  }
  for (const [device, png] of captures) {
    const out = NodePath.join(ASSETS, `device-${device}.webp`);
    await sharp(png).webp({ quality: 88, effort: 6, smartSubsample: true }).toFile(out);
    NodeProcess.stdout.write(`Wrote ${NodePath.relative(REPO_ROOT, out)}\n`);
  }
} finally {
  await browser.close();
}
