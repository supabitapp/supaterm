import { expect } from "e2e";

import { sendPastedThreadLink } from "./paste-thread-link.ts";
import { test, WEB } from "./supaterm.ts";

test(
  "A pasted BOM-prefixed fence keeps only the enclosed thread link literal",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const { href, chip } = await sendPastedThreadLink(
      { supaterm, browser, screen },
      ({ href }) => `\uFEFF~~~\n<${href}>\n~~~\n<${href}>`,
    );
    await app.screenshot("sent-thread-link");
    await expect(chip).toBeVisible();
    await expect(screen.getByText(`<${href}>`, { exact: true })).toBeVisible();
  },
);
