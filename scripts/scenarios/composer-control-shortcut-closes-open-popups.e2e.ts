import { expect } from "e2e";

import { test, WEB } from "./supaterm.ts";

test(
  "Composer control shortcut closes open popups before opening",
  WEB,
  async ({ supaterm, app, browser }) => {
    await supaterm.project("demo");
    await supaterm.open("/");

    const branchTrigger = browser
      .locator('[role="combobox"][aria-label^="Branch:"]:visible')
      .first();
    await branchTrigger.waitFor();
    await expect(branchTrigger).toBeEnabled();

    const modeTrigger = browser
      .locator('[role="combobox"][aria-label="Runtime mode"]:visible')
      .first();
    await modeTrigger.focus();

    await browser.keyboard.press("ControlOrMeta+Shift+G");
    const branchSearch = browser.locator('input[placeholder="Search refs..."]');
    await expect(branchSearch).toBeFocused();

    await browser.keyboard.press("ControlOrMeta+Shift+A");
    await browser
      .locator('[data-slot="select-popup"]')
      .filter({ hasText: "Allow commands and edits without prompts." })
      .waitFor();

    await app.screenshot("after-mode-shortcut");
    await expect(branchSearch).toHaveCount(0);
  },
);
