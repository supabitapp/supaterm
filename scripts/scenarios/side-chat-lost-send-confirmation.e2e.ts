/// <reference lib="dom" />
import { expect } from "e2e";

import { test, WEB } from "./supaterm.ts";

test(
  "A side chat whose send reply is lost reconnects without restoring or duplicating the prompt",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const project = await supaterm.project("demo");
    const parent = await supaterm.thread({ project, title: "Main work", messages: ["Start"] });
    const question = "What should we check?";
    await browser.addInitScript((prompt) => {
      let acceptedThread: string | undefined;
      window.WebSocket = class extends WebSocket {
        private sendRequest: { id: string; threadId: string } | undefined;
        private subscription: string | undefined;

        constructor(...args: ConstructorParameters<typeof WebSocket>) {
          super(...args);
          window.readSocketFrames(this, (frame, event) => {
            if (!this.sendRequest && !this.subscription) return;
            for (const reply of [JSON.parse(frame)].flat()) {
              const id = String(reply.requestId);
              if (
                this.sendRequest?.id === id &&
                reply._tag === "Exit" &&
                reply.exit._tag === "Success"
              ) {
                acceptedThread = this.sendRequest.threadId;
                event.stopImmediatePropagation();
                this.close();
                return;
              }
              if (id === this.subscription && reply._tag === "Chunk") {
                document.documentElement.dataset.sideChatReconnected = "true";
                this.subscription = undefined;
              }
            }
          });
        }

        override send(data: Parameters<WebSocket["send"]>[0]) {
          if (typeof data !== "string") return super.send(data);
          for (const request of [JSON.parse(data)].flat()) {
            if (
              !acceptedThread &&
              request.tag === "orchestration.dispatchCommand" &&
              request.payload?.type === "message.dispatch" &&
              request.payload.text === prompt
            ) {
              this.sendRequest = { id: String(request.id), threadId: request.payload.threadId };
            }
            if (
              acceptedThread &&
              !this.sendRequest &&
              request.tag === "orchestration.subscribeThread" &&
              request.payload.threadId === acceptedThread
            ) {
              this.subscription = String(request.id);
            }
          }
          super.send(data);
        }
      };
    }, question);

    await supaterm.open(parent);
    const composer = screen.getByRole("textbox", "Message Main work");
    await screen.getByText("first fixture turn complete", { exact: false }).waitFor();
    await composer.fill(`/side ${question}`);
    await composer.press("Enter");
    await browser.locator("html[data-side-chat-reconnected]").waitFor({ state: "attached" });
    const bubbles = browser
      .locator("[data-user-message-bubble]")
      .getByText(question, { exact: true });
    await expect(bubbles).toHaveCount(1);
    await expect(composer).toHaveText("");
    await app.screenshot("side-chat-after-reconnect");
  },
);
