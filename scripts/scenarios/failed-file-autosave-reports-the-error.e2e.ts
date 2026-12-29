/// <reference lib="dom" />
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { runPromise, test, WEB } from "./supaterm.ts";

test(
  "The workspace editor tells the user when it cannot save their edit",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const project = await supaterm.project("demo", { "notes.txt": "Original notes" });
    const path = `${project}/notes.txt`;
    const chmod = (mode: number) =>
      runPromise(Effect.flatMap(FileSystem.FileSystem, (fs) => fs.chmod(path, mode)));
    await browser.addInitScript(() => {
      const writes = new Set<string>();
      const watched = new WeakSet<WebSocket>();
      const send = WebSocket.prototype.send;
      WebSocket.prototype.send = function (data) {
        if (typeof data === "string") {
          for (const message of [JSON.parse(data)].flat()) {
            if (message._tag === "Request" && message.tag === "projects.writeFile") {
              writes.add(String(message.id));
            }
          }
          if (!watched.has(this)) {
            watched.add(this);
            window.readSocketFrames(this, (frame) => {
              for (const reply of [JSON.parse(frame)].flat()) {
                if (reply._tag !== "Exit" || !writes.delete(String(reply.requestId))) continue;
                document.documentElement.dataset.fileWriteResult = reply.exit._tag;
              }
            });
          }
        }
        send.call(this, data);
      };
    });

    await supaterm.open();
    await screen.getByRole("button", "New thread in demo", { exact: true }).tap();
    await browser.keyboard.press("ControlOrMeta+Shift+p");
    await screen.getByPlaceholder("Search files…").fill("notes.txt");
    await screen.getByRole("option", "notes.txt", { exact: false }).tap();
    await browser.locator("diffs-container").waitFor({ state: "attached" });
    await expect
      .poll(() =>
        browser.evaluate(() => {
          const content = document
            .querySelector("diffs-container")
            ?.shadowRoot?.querySelector<HTMLElement>('[data-content][contenteditable="true"]');
          if (!content) return false;
          content.focus();
          return true;
        }),
      )
      .toBe(true);

    // Keep host access in the app, but take away the OS write bit for this file.
    await chmod(0o444);
    try {
      await browser.keyboard.press("ControlOrMeta+a");
      await browser.keyboard.type("Edited notes");
      await browser
        .locator('html[data-file-write-result="Failure"]')
        .waitFor({ state: "attached" });

      try {
        await expect(screen.getByText("Could not save file", { exact: true })).toBeVisible();
      } finally {
        await app.screenshot("editor-after-failed-autosave");
      }
    } finally {
      await chmod(0o644);
    }
  },
);
