import { expect } from "e2e";

import { test, WEB } from "./supaterm.ts";

test(
  "Duplicating a theme keeps its light and dark palettes",
  WEB,
  async ({ supaterm, app, screen, browser }) => {
    await supaterm.project("demo");
    await supaterm.open("/settings/appearance");

    for (const name of ["Supaterm copy", "Supaterm copy copy"]) {
      await screen.getByRole("button", "More actions for the light theme").tap();
      await screen.getByRole("menuitem", "Duplicate theme").tap();
      await browser
        .locator("[data-theme-editor-panel]")
        .getByRole("button", "Create theme", { exact: true })
        .tap();
      for (const appearance of ["Dark", "Light"]) {
        await screen.getByRole("combobox", `${appearance} theme`).tap();
        const copy = screen.getByRole("option", name, { exact: true });
        await expect(copy).toBeVisible();
        await copy.tap();
      }
      await app.screenshot(`duplicated-${name}`);
    }
  },
);
