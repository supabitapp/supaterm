/// <reference lib="dom" />
// The DOM lib types the functions this scenario runs in the page.
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { runPromise, test, WEB } from "./supaterm.ts";

const SAVED = "saved draft";
const chmod = (path: string, mode: number) =>
  runPromise(Effect.flatMap(FileSystem.FileSystem, (fs) => fs.chmod(path, mode)));

test(
  "A saved file shows a later external edit after its post-save read failed",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    // Logs each file RPC's outcome in order, so the test can wait for the read after the save.
    // A save reads the file before it replaces it, so the file must stay readable until the save
    // is through. The read that follows the save waits here until the test lets it go.
    await browser.addInitScript((saved) => {
      const log: Array<string> = [];
      const tags = new Map<string, string>();
      const watched = new WeakSet<WebSocket>();
      const { promise: readHeld, resolve: markReadHeld } = Promise.withResolvers<void>();
      const { promise: readReleased, resolve: releaseRead } = Promise.withResolvers<void>();
      let saveSent = false;
      Object.assign(window, { fileRpcLog: log, readHeld, releaseRead });
      const send = WebSocket.prototype.send;
      WebSocket.prototype.send = function (data) {
        let holdsRead = false;
        if (typeof data === "string") {
          for (const message of [JSON.parse(data)].flat()) {
            if (message?._tag !== "Request") continue;
            tags.set(String(message.id), message.tag);
            const { contents, relativePath } = message.payload ?? {};
            if (message.tag === "projects.writeFile") saveSent ||= contents === saved;
            else if (message.tag === "projects.readFile" && relativePath === "notes.txt")
              holdsRead = saveSent;
          }
        }
        if (!watched.has(this)) {
          watched.add(this);
          window.readSocketFrames(this, (frame) => {
            for (const message of [JSON.parse(frame)].flat()) {
              const tag = message?._tag === "Exit" ? tags.get(String(message.requestId)) : null;
              if (tag?.startsWith("projects.")) log.push(`${tag}:${message.exit._tag}`);
            }
          });
        }
        if (!holdsRead) return send.call(this, data);
        markReadHeld();
        void readReleased.then(() => send.call(this, data));
      };
    }, SAVED);
    const loggedAfter = (after: string, entry: string) =>
      browser.evaluate(
        ({ after, entry }) => {
          const log = (window as unknown as { fileRpcLog: Array<string> }).fileRpcLog;
          const start = log.lastIndexOf(after);
          return start >= 0 && log.indexOf(entry, start + 1) > start;
        },
        { after, entry },
      );
    // The file tree and editor render in shadow roots that locators do not reach.
    const openTreeRow = (path: string) =>
      browser.evaluate((path) => {
        for (const host of document.querySelectorAll("*")) {
          const row = host.shadowRoot?.querySelector<HTMLElement>(`[data-item-path="${path}"]`);
          if (row) {
            row.click();
            return true;
          }
        }
        return false;
      }, path);
    const editorText = () =>
      browser.evaluate(() => {
        for (const host of document.querySelectorAll("*")) {
          const content = host.shadowRoot?.querySelector("[data-content]");
          if (content) return content.textContent ?? "";
        }
        return null;
      });

    const editorLine = () =>
      browser.evaluate(() => {
        for (const host of document.querySelectorAll("*")) {
          const line = host.shadowRoot?.querySelector("[data-content] [data-line]");
          if (line) {
            const box = line.getBoundingClientRect();
            return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
          }
        }
        return null;
      });

    const project = await supaterm.project("demo", { "notes.txt": "before save" });
    const notes = `${project}/notes.txt`;
    const thread = await supaterm.thread({ project, title: "Notes", messages: ["first"] });
    await supaterm.open(thread);
    await expect(screen.getByText("first fixture turn complete", { exact: false })).toBeVisible();
    await screen.getByRole("button", "Toggle right panel").tap();
    await screen.getByText("Files").tap();
    await expect.poll(() => openTreeRow("notes.txt")).toBe(true);
    await expect.poll(editorText).toContain("before save");
    // Keys typed while the editor lacks focus go to the composer.
    const line = await editorLine();
    if (!line) throw new Error("The editor has no line to click");
    await browser.mouse.move(line.x, line.y);
    await browser.mouse.down();
    await browser.mouse.up();

    await browser.keyboard.press("ControlOrMeta+a");
    await browser.keyboard.type(SAVED);
    await browser.evaluate(async () => {
      await (window as unknown as { readHeld: Promise<void> }).readHeld;
      return null;
    });
    // Requires a non-root server: autosave succeeded, and its confirmation read fails.
    await chmod(notes, 0o200);
    await browser.evaluate(() => {
      (window as unknown as { releaseRead: () => void }).releaseRead();
      return null;
    });
    await expect
      .poll(() => loggedAfter("projects.writeFile:Success", "projects.readFile:Failure"))
      .toBe(true);

    await chmod(notes, 0o644);
    await runPromise(
      Effect.flatMap(FileSystem.FileSystem, (fs) => fs.writeFileString(notes, "external update")),
    );
    await screen.getByRole("button", "Refresh workspace files").tap();
    await expect
      .poll(() => loggedAfter("projects.readFile:Failure", "projects.readFile:Success"))
      .toBe(true);
    await app.screenshot("after-external-edit");
    await expect.poll(editorText).toContain("external update");
  },
);
