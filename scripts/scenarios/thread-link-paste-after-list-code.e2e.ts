import { expect } from "e2e";

import { sendPastedThreadLink } from "./paste-thread-link.ts";
import { test, WEB } from "./supaterm.ts";

test(
  "A thread link pasted after a list code example opens the linked thread",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const { chip } = await sendPastedThreadLink(
      { supaterm, browser, screen },
      ({ url }) => `- \`\`\`text\n  example\n\nSee [Release checklist](${url})`,
    );
    await app.screenshot("sent-thread-link");
    await expect(chip).toBeVisible();
    await chip.tap();
    await expect(screen.getByRole("heading", "Release checklist", { exact: true })).toBeVisible();
  },
);
