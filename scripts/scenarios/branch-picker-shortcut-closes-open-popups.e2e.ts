import { expect } from "e2e";

import { test, WEB } from "./supaterm.ts";

test(
  "Branch picker shortcut closes open popups before opening",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    await supaterm.project("demo");
    await supaterm.open("/");

    const branchTrigger = browser
      .locator('[role="combobox"][aria-label^="Branch:"]:visible')
      .first();
    await branchTrigger.waitFor();
    await expect(branchTrigger).toBeEnabled();

    const mode = screen.getByRole("combobox", "Runtime mode");
    await mode.click();
    const modePopup = browser.locator('[data-slot="select-popup"]');
    await modePopup.waitFor();

    await browser.keyboard.press("ControlOrMeta+Shift+G");
    const branchSearch = browser.locator('input[placeholder="Search refs..."]');
    await branchSearch.waitFor();

    await app.screenshot("after-branch-shortcut");
    await expect(mode).toHaveAttribute("aria-expanded", "false");
    await expect(modePopup).toBeHidden();
    await expect(branchSearch).toBeFocused();
  },
);
