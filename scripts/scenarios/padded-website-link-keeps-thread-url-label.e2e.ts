import { expect } from "e2e";

import { sendPastedThreadLink } from "./paste-thread-link.ts";
import { test, WEB } from "./supaterm.ts";

test(
  "A pasted website link with padding keeps its thread URL label",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const { url, chip } = await sendPastedThreadLink(
      { supaterm, browser, screen },
      ({ url }) => `See [${url}]( https://example.com/review "Example") and ${url}`,
    );
    await app.screenshot("sent-thread-link");
    await expect(chip).toHaveCount(1);
    await expect(screen.getByRole("link", url, { exact: true })).toHaveAttribute(
      "href",
      "https://example.com/review",
    );
  },
);
