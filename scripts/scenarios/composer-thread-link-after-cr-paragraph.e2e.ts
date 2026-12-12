import { expect } from "e2e";

import { sendPastedThreadLink } from "./paste-thread-link.ts";
import { test, WEB } from "./supaterm.ts";

test(
  "A pasted thread link after a carriage-return paragraph break opens the linked thread",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const { chip } = await sendPastedThreadLink(
      { supaterm, browser, screen },
      ({ href }) => `First paragraph \`\r\r<${href}>\rSecond paragraph \``,
    );
    await app.screenshot("sent-thread-link");
    await expect(chip).toBeVisible();
    await chip.tap();
    await expect(screen.getByRole("heading", "Release checklist", { exact: true })).toBeVisible();
  },
);
