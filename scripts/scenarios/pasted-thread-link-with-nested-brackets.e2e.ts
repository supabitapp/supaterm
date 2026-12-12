/// <reference lib="dom" />
import { expect } from "e2e";

import { sendPastedThreadLink } from "./paste-thread-link.ts";
import { test, WEB } from "./supaterm.ts";

test(
  "A pasted thread link with nested brackets shows only its resolved title",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const { chip } = await sendPastedThreadLink(
      { supaterm, browser, screen },
      ({ url }) => `See [Release [draft]](${url})`,
    );
    await app.screenshot("sent-thread-link");
    await expect(chip).toBeVisible();
    const surroundingText = await browser.evaluate(() => {
      const chip = document.querySelector(
        '[data-user-message-body] a[aria-label="Thread, Release checklist"]',
      );
      const body = chip?.closest("[data-user-message-body]")?.cloneNode(true);
      if (!(body instanceof HTMLElement)) throw new Error("The sent thread link is missing");
      body.querySelector("a")?.replaceWith("[thread]");
      return body.textContent?.trim();
    });
    expect(surroundingText).toBe("See [thread]");
  },
);
