import { expect } from "e2e";

import { test, WEB } from "./supaterm.ts";

test(
  "An automatic thread title keeps an Old Hangul syllable intact",
  WEB,
  async ({ supaterm, app, screen }) => {
    await supaterm.project("demo");
    await supaterm.open();
    const prefix = "a".repeat(48);
    const composer = screen.getByRole("textbox");
    await composer.waitFor({ timeout: 120_000 });
    await composer.fill(`${prefix} ᄒᆞᆫ글 follows`);
    await composer.press("Enter");

    const title = screen.getByRole("heading", new RegExp(`^${prefix}`));
    await title.waitFor();
    await app.screenshot("first-message-title");
    expect(await title.textContent()).toBe(`${prefix}...`);
  },
);
