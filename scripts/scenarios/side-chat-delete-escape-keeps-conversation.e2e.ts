import { expect } from "e2e";

import { test, WEB } from "./supaterm.ts";

test(
  "Escape cancels an inline side chat deletion and preserves both conversations",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const project = await supaterm.project("demo");
    const parent = await supaterm.thread({ project, title: "Main work", messages: ["Start"] });
    await supaterm.open(parent);
    await screen.getByText("first fixture turn complete", { exact: false }).waitFor();
    const composer = screen.getByRole("textbox", "Message Main work");
    await composer.fill("/side Check the migration");
    await composer.press("Enter");
    const question = browser
      .locator("[data-user-message-bubble]")
      .getByText("Check the migration", { exact: true });
    await question.waitFor();
    await composer.fill("Keep my parent draft");

    const remove = screen.getByRole("button", "Delete side chat", { exact: true });
    await remove.tap();
    await expect(screen.getByRole("button", "Confirm delete side chat")).toBeVisible();
    await browser.keyboard.press("Escape");
    await expect(remove).toBeVisible();
    await expect(question).toBeVisible();
    await expect(composer).toContainText("Keep my parent draft");
    await app.screenshot("cancelled-side-chat-delete");
  },
);
