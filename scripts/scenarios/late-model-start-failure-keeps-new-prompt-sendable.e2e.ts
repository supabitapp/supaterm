import { expect } from "e2e";

import { failEarlierLaunch, openComparison } from "./late-model-start.ts";
import { test, WEB } from "./supaterm.ts";

test(
  "A late model start failure leaves a different prompt sendable",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const newComparison = await openComparison(supaterm, browser, screen);
    const composer = screen.getByRole("textbox");
    const send = async (prompt: string) => {
      await composer.fill(prompt);
      await composer.press("Enter");
      await expect(composer).toHaveText("");
    };
    await send("First comparison");
    await expect(browser.locator("html[data-held-launch]")).toHaveCount(1);
    await newComparison();
    await send("Second comparison");
    await failEarlierLaunch(browser);
    await newComparison();
    await send("Third comparison");
    await expect(browser.locator('html[data-launched="5"]')).toHaveCount(1);
    await expect(screen.getByRole("button", /^Third comparison(?:,|$)/)).toHaveCount(2);
    await app.screenshot("third-comparison-threads");
  },
);
