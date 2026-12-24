import { expect } from "e2e";

import { test, WEB } from "./supaterm.ts";

test(
  "Going back from Pull Requests reveals the reopened thread in the sidebar",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const project = await supaterm.project("first-project");
    await supaterm.project("other-project");
    const thread = await supaterm.thread({
      project,
      title: "First project conversation",
      messages: ["Resume earlier work"],
    });
    await supaterm.open(thread);

    const threadRow = browser.locator(`[data-sidebar-row$=":${thread.threadId}"]`);
    await threadRow.waitFor({ timeout: 120_000 });
    await screen.getByRole("button", "Pull requests", { exact: true }).click();
    // The page's own content shows once its route has loaded; acting earlier races that load.
    await screen.getByRole("heading", "Pull requests", { exact: true }).waitFor();

    await screen.getByRole("button", "Thread list options", { exact: true }).click();
    await screen.getByRole("menuitem").first().click();
    await screen.getByRole("menuitemradio", "other-project", { exact: true }).click();
    await threadRow.waitFor({ state: "hidden" });

    await browser.back();
    await screen.getByText("Resume earlier work", { exact: true }).waitFor();
    await app.screenshot("thread-reopened-from-pull-requests");
    await expect(threadRow).toBeVisible();
  },
);
