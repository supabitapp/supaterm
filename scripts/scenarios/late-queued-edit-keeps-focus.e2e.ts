/// <reference lib="dom" />
import { expect } from "e2e";

import { SCENARIO_HOME } from "../e2e.config.ts";
import { makeState, runPromise, test, WEB } from "./supaterm.ts";

declare global {
  interface Window {
    pendingQueueEdit: {
      requested: Promise<void>;
      release: () => Promise<string>;
    };
  }
}

test(
  "Saving a queued edit leaves keyboard focus in the thread just opened",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const previousMode = await supaterm.setRuntimeMode("approval-required");
    try {
      const project = await supaterm.project("demo");
      const source = await supaterm.waitingThread({
        project,
        title: "Queued work",
        message: "Change the file",
        model: "approval",
      });
      await supaterm.thread({ project, title: "Other work", messages: ["Second thread prompt"] });
      const { cli } = makeState(SCENARIO_HOME);
      await runPromise(cli(["thread", "send", source.threadId, "Queued message"]));

      await browser.addInitScript(() => {
        const requested = Promise.withResolvers<void>();
        const replied = Promise.withResolvers<string>();
        let forward = () => {};
        const send = WebSocket.prototype.send;
        WebSocket.prototype.send = function (data) {
          if (typeof data !== "string" || !data.includes('"queued-run.edit"')) {
            return send.call(this, data);
          }
          const request = JSON.parse(data);
          if (
            request.tag !== "orchestration.dispatchCommand" ||
            request.payload?.type !== "queued-run.edit" ||
            !data.includes("Edited queued message")
          ) {
            return send.call(this, data);
          }
          this.addEventListener("message", (event) => {
            const exit = [JSON.parse(String(event.data))]
              .flat()
              .find(
                (frame) => frame._tag === "Exit" && String(frame.requestId) === String(request.id),
              );
            if (exit) replied.resolve(String(exit.exit?._tag));
          });
          forward = () => send.call(this, data);
          requested.resolve();
        };
        window.pendingQueueEdit = {
          requested: requested.promise,
          release: () => {
            forward();
            return replied.promise;
          },
        };
      });

      await supaterm.open(source);
      const editQueued = screen.getByRole("button", "Edit queued message");
      await expect(editQueued).toBeEnabled({ timeout: 60_000 });
      await editQueued.tap();
      await screen.getByRole("textbox").fill("Edited queued message");
      await screen.getByRole("button", "Update queued message", { exact: false }).tap();
      await browser.evaluate(() => window.pendingQueueEdit.requested.then(() => null));
      await screen.getByRole("button", "Other work", { exact: false }).tap();
      await screen.getByText("Second thread prompt", { exact: true }).tap();
      const focusedComposer = browser.locator(
        '[data-chat-composer-form="true"] [contenteditable="true"]:focus',
      );
      await focusedComposer.waitFor({ state: "hidden" });

      const saved = await browser.evaluate(async () => {
        const exit = await window.pendingQueueEdit.release();
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        return exit;
      });
      expect(saved).toBe("Success");
      await app.screenshot("other-thread-after-queued-edit-saves");
      await expect(focusedComposer).toBeHidden({ timeout: 3000 });
    } finally {
      await supaterm.setRuntimeMode(previousMode);
    }
  },
);
