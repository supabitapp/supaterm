import { expect } from "e2e";

import { test, WEB } from "./supaterm.ts";

test(
  "Project settings cannot override the environment's sidebar thread groups",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    await supaterm.project("demo");
    await supaterm.open("/settings/labs");
    const groups = screen.getByRole("switch", "Thread groups");
    await expect(groups).toBeEnabled();

    await screen.getByRole("button", "Project scope: All projects").tap();
    await screen.getByRole("menuitemradio").filter({ hasText: "demo" }).tap();
    await expect(screen.getByRole("button", "Project scope: demo")).toBeVisible();
    await app.screenshot("project-thread-groups");
    await expect(browser.locator('[inert] [aria-label="Thread groups"]')).toBeVisible();
  },
);
