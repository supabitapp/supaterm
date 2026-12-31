import { expect } from "e2e";

import { SCENARIO_HOME } from "../e2e.config.ts";
import { makeState, runPromise, test, WEB } from "./supaterm.ts";

test(
  "An unsaved queued edit keeps its thread mention when the queued run starts",
  WEB,
  async ({ supaterm, app, screen }) => {
    const previousMode = await supaterm.setRuntimeMode("approval-required");
    try {
      const project = await supaterm.project("demo");
      await supaterm.thread({ project, title: "Release notes", messages: ["Draft the notes"] });
      const thread = await supaterm.waitingThread({
        project,
        title: "Waiting work",
        message: "Change the file",
        model: "approval",
      });
      const { cli } = makeState(SCENARIO_HOME);
      await runPromise(cli(["thread", "send", thread.threadId, "Queued message"]));
      await supaterm.open(thread);

      await screen.getByRole("button", "Edit queued message").tap();
      const composer = screen.getByRole("textbox");
      await composer.press("End");
      await composer.pressSequentially(" @Release");
      await screen.getByRole("option", "Release notes", { exact: false }).tap();
      await expect(composer).toContainText("Release notes");

      await screen.getByRole("button", "Approve", { exact: true }).tap();
      await expect(screen.getByText("was kept in the composer", { exact: false })).toBeVisible();
      await expect(screen.getByRole("button", "Cancel editing queued message")).not.toBeVisible();
      await app.screenshot("recovered-edit");
      await expect(composer).toContainText("Release notes");
    } finally {
      await supaterm.setRuntimeMode(previousMode);
    }
  },
);
