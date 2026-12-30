/// <reference lib="dom" />
import { expect } from "e2e";

import { test, WEB } from "./supaterm.ts";

test(
  "Settings closed on a directly opened thread stays closed through Back and Forward",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const project = await supaterm.project("demo");
    const first = await supaterm.thread({
      project,
      title: "First work",
      messages: ["First start"],
    });
    const second = await supaterm.thread({
      project,
      title: "Second work",
      messages: ["Second start"],
    });

    await supaterm.open(first);
    await screen.getByText("First start", { exact: true }).waitFor({ timeout: 30_000 });
    await supaterm.open(second);
    await screen.getByText("Second start", { exact: true }).waitFor({ timeout: 30_000 });
    const secondPath = await browser.evaluate(() => location.pathname);

    await screen.getByRole("button", "Settings").tap();
    const settings = screen.getByRole("dialog", "Settings", { exact: true });
    await settings.waitFor();
    await browser.keyboard.press("Escape");
    await settings.waitFor({ state: "detached" });

    await browser.evaluate(() => {
      history.back();
      return null;
    });
    await screen.getByText("First start", { exact: true }).waitFor({ timeout: 30_000 });
    await browser.evaluate(() => {
      history.forward();
      return null;
    });
    await screen.getByText("Second start", { exact: true }).waitFor({ timeout: 30_000 });
    await browser.evaluate(
      () =>
        new Promise<null>((resolve) => {
          addEventListener("popstate", () => resolve(null), { once: true });
          history.forward();
        }),
    );
    await expect.poll(() => browser.evaluate(() => location.pathname)).toBe(secondPath);
    await app.screenshot("after-forward-onto-closed-settings");
  },
);
