/// <reference lib="dom" />
import { expect } from "e2e";

import { failEarlierLaunch, openComparison } from "./late-model-start.ts";
import { test, WEB } from "./supaterm.ts";

test(
  "A late model start failure leaves a different image-only prompt sendable",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const newComparison = await openComparison(supaterm, browser, screen);
    const composer = screen.getByRole("textbox");
    const send = async (name: string, color: string) => {
      await composer.tap();
      await browser.evaluate(
        async ({ name, color }) => {
          const canvas = new OffscreenCanvas(1, 1);
          const context = canvas.getContext("2d")!;
          context.fillStyle = color;
          context.fillRect(0, 0, 1, 1);
          const png = await canvas.convertToBlob({ type: "image/png" });
          const clipboardData = new DataTransfer();
          clipboardData.items.add(new File([png], name, { type: "image/png" }));
          const editor = document.querySelector('[contenteditable="true"]');
          if (!editor) throw new Error("No composer editor to paste into");
          return editor.dispatchEvent(
            new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
          );
        },
        { name, color },
      );
      const preview = browser.locator(
        `[data-chat-composer-form] button[aria-label="Preview ${name}"]:enabled`,
      );
      await expect(preview).toBeVisible();
      await composer.press("ControlOrMeta+a");
      await composer.press("Backspace");
      await expect(composer).toHaveText("");
      await expect(composer.getByRole("button", "Image attachment", { exact: false })).toHaveCount(
        0,
      );
      await expect(preview).toBeVisible();
      await composer.press("Enter");
      await expect(preview).toHaveCount(0);
    };
    await send("first.png", "red");
    await expect(browser.locator("html[data-held-launch]")).toHaveCount(1);
    await newComparison();
    await send("second.png", "green");
    const failed = await failEarlierLaunch(browser);
    await newComparison();
    await send("third.png", "blue");
    await expect(browser.locator('html[data-launched="5"]')).toHaveCount(1);
    await expect(
      browser.locator('[data-message-role="user"] [aria-label="Preview third.png"]'),
    ).toBeVisible();
    await app.screenshot("replacement-image-started-both-threads");
    await supaterm.open(failed);
    await expect(screen.getByText("First launch outcome unknown.", { exact: true })).toBeVisible();
    await expect(screen.getByText("first.png", { exact: true })).toBeVisible();
    await expect(screen.getByRole("button", "Retry", { exact: true })).toBeEnabled();
  },
);
