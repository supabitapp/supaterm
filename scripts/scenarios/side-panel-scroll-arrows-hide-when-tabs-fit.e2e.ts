/// <reference lib="dom" />
import { expect } from "e2e";

import { test, WEB } from "./supaterm.ts";

test(
  "Widening the side panel reveals all tabs that fit",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const names = ["architecture", "configuration", "implementation", "troubleshooting"].map(
      (section) => `workspace-${section}-notes.txt`,
    );
    const project = await supaterm.project(
      "demo",
      Object.fromEntries(names.map((name) => [name, name])),
    );
    const input = {
      project,
      title: "Workspace notes",
      messages: ["Start"],
    };
    // Replay advertises only its default until discovery publishes the named recordings.
    const thread = await supaterm.thread({ ...input, model: "default" }).catch((error: unknown) => {
      if (!String(error).includes("Model default is not advertised by provider devReplay.")) {
        throw error;
      }
      return supaterm.thread(input);
    });
    await browser.setViewport({ width: 1440, height: 900 });
    await supaterm.open(thread);
    await screen.getByRole("button", "Toggle right panel", { exact: true }).tap();
    await screen.getByRole("button", "Files F", { exact: true }).tap();
    for (const name of names) {
      await browser.keyboard.press("ControlOrMeta+p");
      await screen.getByPlaceholder("Search files…").fill(name);
      // The picker keeps the previous query's rows while this one loads, and ignores picks then.
      const picker = screen.getByRole("dialog", "File picker", { exact: true });
      await expect(picker.getByRole("option")).toHaveCount(1);
      await picker.getByRole("option", name, { exact: false }).tap();
      await screen
        .getByRole("button", `Close ${name}`, { exact: true })
        .waitFor({ state: "attached" });
    }
    const arrows = screen.getByRole("group", "Scroll panel tabs");
    await arrows.waitFor();
    const drag = await browser.evaluate(() => {
      const handle = document.querySelector('[role="separator"]:has(+ #right-panel)')!;
      const viewport = document.querySelector(
        '[data-right-panel-tab-list] [data-slot="scroll-area-viewport"]',
      )!;
      const box = handle.getBoundingClientRect();
      const arrows = document.querySelector('[aria-label="Scroll panel tabs"]')!;
      // Leave room for every tab and the add button if the scroll controls disappear.
      const extraWidth =
        viewport.scrollWidth - viewport.clientWidth - arrows.getBoundingClientRect().width + 10;
      return { x: box.left + 2, y: box.top + 175, extraWidth };
    });
    await browser.mouse.move(drag.x, drag.y);
    await browser.mouse.down();
    await browser.mouse.move(drag.x - drag.extraWidth, drag.y);
    await browser.mouse.up();
    await app.screenshot("tabs-after-widening-panel");
    const clipped = await browser.evaluate(() => {
      const viewport = document.querySelector(
        '[data-right-panel-tab-list] [data-slot="scroll-area-viewport"]',
      )!;
      const arrows = document.querySelector('[aria-label="Scroll panel tabs"]');
      const strip = viewport.getBoundingClientRect();
      const availableWidth = strip.width + (arrows?.getBoundingClientRect().width ?? 0);
      if (viewport.scrollWidth > availableWidth + 1) {
        throw new Error("The resize did not leave enough room for the tabs");
      }
      return Array.from(viewport.querySelectorAll("[data-active-tab]")).some((tab) => {
        const box = tab.getBoundingClientRect();
        return box.left < strip.left - 1 || box.right > strip.right + 1;
      });
    });
    expect(clipped).toBe(false);
  },
);
