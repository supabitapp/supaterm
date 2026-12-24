/// <reference lib="dom" />
import { expect } from "e2e";

import { test, WEB } from "./supaterm.ts";

test(
  "Dragging a side-panel tab cannot reorder the tabs in another thread",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const project = await supaterm.project("demo");
    const first = await supaterm.thread({
      project,
      title: "First panel thread",
      messages: ["Start"],
    });
    const second = await supaterm.thread({
      project,
      title: "Second panel thread",
      messages: ["Start"],
    });
    await browser.setViewport({ width: 1440, height: 900 });
    await supaterm.open(first);
    await screen.getByRole("button", "Toggle right panel", { exact: true }).tap();
    const openTabs = async () => {
      await screen.getByRole("button", "Files F", { exact: true }).tap();
      await screen.getByRole("button", "Add panel surface").tap();
      await screen.getByRole("menuitem", /^Diff/).tap();
      await screen.getByRole("button", "Close Diff", { exact: true }).waitFor();
    };
    await openTabs();
    await browser.locator(`[data-sidebar-row$=":${second.threadId}"]`).click();
    await openTabs();

    const tabs = () =>
      browser.evaluate(() =>
        Array.from(
          document.querySelectorAll("#right-panel [data-tab-list] [data-active-tab]"),
          (tab) => {
            const { left, top, width, height } = tab.getBoundingClientRect();
            return { x: left + width / 2, y: top + height / 2, label: tab.textContent };
          },
        ),
      );
    const [files, diff] = await tabs();
    if (files?.label !== "Files" || diff?.label !== "Diff")
      throw new Error("The tabs did not open");

    await browser.mouse.move(files.x, files.y);
    await browser.mouse.down();
    await browser.mouse.move(files.x + 12, files.y);
    await browser.mouse.move(diff.x + 8, diff.y);
    await browser.locator("#right-panel [data-tab-list] [data-drop-after]").waitFor();
    await browser.keyboard.press("ControlOrMeta+[");
    await browser.waitForURL(new RegExp(first.threadId.split(":")[1]!));
    await screen.getByRole("button", "Close Files", { exact: true }).waitFor();
    const beforeDrop = (await tabs()).map((tab) => tab.label).join(", ");
    if (beforeDrop !== "Files, Diff") throw new Error("The first thread's tabs did not load");
    await browser.mouse.up();

    await app.screenshot("first-thread-after-tab-drag");
    expect((await tabs()).map((tab) => tab.label)).toEqual(["Files", "Diff"]);

    const [firstFiles, firstDiff] = await tabs();
    if (!firstFiles || !firstDiff) throw new Error("The first thread's tabs did not load");
    await screen.swipe({
      from: firstFiles,
      to: { x: firstDiff.x + 8, y: firstDiff.y },
      duration: 700,
    });
    await expect.poll(async () => (await tabs())[0]?.label).toBe("Diff");
  },
);
