import { expect } from "e2e";

import { test, WEB } from "./supaterm.ts";

test(
  "A recurring task reports when its queued occurrence is held",
  { ...WEB, tags: ["scheduled-interval"] },
  async ({ supaterm, app, screen }) => {
    const previousMode = await supaterm.setRuntimeMode("approval-required");
    try {
      const project = await supaterm.project("scheduled-hold");
      await supaterm.thread({ project, title: "Earlier work", messages: ["Start"] });
      const thread = await supaterm.waitingThread({
        project,
        title: "Waiting scheduled thread",
        message: "Ask a question",
        model: "approval",
      });

      await supaterm.open("/automations");
      await screen.getByRole("button", /^New automation(?: on Scenario)?$/).tap();
      await screen.getByRole("textbox", "Name").fill("Held recurring task");
      await screen.getByRole("combobox", "Destination").tap();
      await screen.getByRole("option", "One thread, continuing the conversation").tap();
      await screen.getByRole("combobox", "Destination thread").tap();
      await screen.getByRole("option", "Waiting scheduled thread").tap();
      await screen.getByRole("textbox", "Prompt").fill("Scheduled check prompt");
      await screen.getByRole("button", "Every interval").tap();
      await screen.getByRole("spinbutton", "Run every").fill("1");
      await screen.getByRole("button", "Create automation").tap();
      await screen.getByRole("button", "Actions for Held recurring task").tap();
      await screen.getByRole("menuitem", "Run now").tap();

      await supaterm.open(thread);
      await screen.getByRole("button", "Approve", { exact: true }).waitFor();
      await screen.getByRole("button", "Automation Held recurring task").waitFor();
      // Stopping the active turn holds the queued scheduled occurrence.
      await screen.getByRole("button", "Stop generation").tap();
      await screen.getByRole("button", "Resume thread").waitFor();
      await screen.getByRole("button", "Edit queued message").waitFor();

      await app.open("/automations");
      await expect(
        screen.getByText(
          "A previous occurrence is held in the thread queue. Resume or remove it to run this task again.",
        ),
      ).toBeVisible({ timeout: 100_000 });
      await app.screenshot("held-scheduled-task");
    } finally {
      await supaterm.setRuntimeMode(previousMode);
    }
  },
);
