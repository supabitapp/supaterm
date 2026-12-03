import { expect } from "e2e";

import { test, WEB } from "./supaterm.ts";

test(
  "Composer arrow keys recall prompts across timeline pages",
  WEB,
  async ({ supaterm, app, screen }) => {
    const project = await supaterm.project("prompt-history");
    const thread = await supaterm.thread({ project, title: "Prompt history", messages: ["Start"] });
    await supaterm.open(thread);

    const composer = screen.getByTestId("composer-editor");
    const submit = screen.getByRole("button", { name: "Submit message", exact: true });
    const prompts = Array.from({ length: 12 }, (_, index) => `Prompt ${index + 1}`);
    for (const prompt of prompts) {
      await composer.fill(prompt);
      await expect(submit).toBeEnabled();
      await composer.press("Enter");
      await expect(submit).toBeDisabled();
    }

    // Reopening reloads the page, so the last prompt must leave the outbox first.
    await screen
      .getByRole("region", "Conversation")
      .getByText(prompts.at(-1)!, { exact: true })
      .waitFor();
    await expect(screen.getByText("Waiting to send", { exact: true })).toBeHidden();
    await supaterm.open(thread);
    try {
      for (const prompt of prompts.toReversed()) {
        await composer.press("ArrowUp");
        await expect(composer).toHaveText(prompt);
      }
    } finally {
      await app.screenshot("prompt-history");
    }
    for (const prompt of [...prompts.slice(1), ""]) {
      await composer.press("ArrowDown");
      await expect(composer).toHaveText(prompt);
    }
  },
);
