import { expect } from "e2e";

import { test, WEB } from "./supaterm.ts";

test(
  "A worktree thread stopped mid-turn and moved to the project checkout runs its next message",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const project = await supaterm.project("demo");
    const thread = await supaterm.waitingThread({
      project,
      message: "Ask me something",
      worktree: "main",
      model: "question",
    });
    await supaterm.open(thread);

    const stop = screen.getByRole("button", "Stop generation");
    await stop.waitFor({ timeout: 60_000 });
    await stop.tap();
    await stop.waitFor({ state: "hidden" });

    await browser.locator('[role="combobox"][aria-label^="Branch:"]:visible').click();
    await screen.getByRole("option", /^main\b/).tap();
    // The server has moved the thread to the project checkout before the send: the Changes row
    // reads the thread's folder, which no longer compares a worktree branch against main.
    await screen.getByRole("button", /^Changes Uncommitted/).waitFor({ timeout: 60_000 });

    await screen.getByRole("textbox").fill("Once more");
    await screen.getByRole("textbox").press("Enter");
    await screen.getByText("Once more").first().waitFor();
    await expect(stop).toBeVisible({ timeout: 60_000 });
    await app.screenshot("running-in-checkout");
  },
);
