/// <reference lib="dom" />
import type { Browser } from "@e2e-dev/web";
import { expect, type Screen } from "e2e";

import type { Supaterm } from "./supaterm.ts";

const question = "What should we check?";

export async function loseSideChatForkReply(
  supaterm: Supaterm,
  browser: Browser,
  screen: Screen,
  reload: boolean,
) {
  const project = await supaterm.project("demo");
  const parent = await supaterm.thread({ project, title: "Main work", messages: ["Start"] });
  await browser.addInitScript((reload) => {
    if (sessionStorage.getItem("fork-created")) return;
    let forked = false;
    window.WebSocket = class extends WebSocket {
      private forkRequestId: string | undefined;
      constructor(...args: ConstructorParameters<typeof WebSocket>) {
        super(...args);
        window.readSocketFrames(this, (frame, event) => {
          if (!this.forkRequestId) return;
          for (const reply of [JSON.parse(frame)].flat()) {
            if (
              reply._tag !== "Exit" ||
              reply.exit._tag !== "Success" ||
              String(reply.requestId) !== this.forkRequestId
            )
              continue;
            forked = true;
            sessionStorage.setItem("fork-created", "true");
            event.stopImmediatePropagation();
            this.close();
          }
        });
      }

      override send(data: Parameters<WebSocket["send"]>[0]) {
        if (typeof data === "string") {
          for (const request of [JSON.parse(data)].flat()) {
            if (
              request.tag !== "orchestration.dispatchCommand" ||
              request.payload?.type !== "thread.fork" ||
              !request.payload.sideChat
            )
              continue;
            if (!forked) {
              this.forkRequestId = String(request.id);
            } else {
              document.documentElement.dataset.retriedFork = "true";
              if (reload) return;
            }
          }
        }
        super.send(data);
      }
    };
  }, reload);
  await supaterm.open(parent);
  await screen.getByText("first fixture turn complete", { exact: false }).waitFor();
  const composer = screen.getByRole("textbox", "Message Main work");
  await composer.fill(`/side ${question}`);
  await composer.press("Enter");
  const retry = browser.locator("html[data-retried-fork]");
  await retry.waitFor({ state: "attached" });
  return parent;
}

export async function expectOnlySentSideChat(
  supaterm: Supaterm,
  browser: Browser,
  screen: Screen,
  parent: { threadId: string },
) {
  const bubbles = browser
    .locator("[data-user-message-bubble]")
    .getByText(question, { exact: true });
  await expect(bubbles).toHaveCount(1);
  const pane = browser
    .locator("[data-chat-pane]")
    .filter({ has: screen.getByRole("button", "Delete side chat") });
  await expect(pane.getByText("first fixture turn complete", { exact: false })).toBeVisible();
  await pane.getByRole("button", "Pane actions").tap();
  await screen.getByRole("menuitem", /^Close pane/).tap();
  await expect(pane).toHaveCount(0);
  await supaterm.open(parent);
  await screen.getByRole("textbox", "Message Main work").tap();
  const details = screen.getByRole("button", "Toggle thread details panel", { exact: true });
  if ((await details.getAttribute("aria-pressed")) !== "true") await details.tap();
  const sideChats = screen.getByRole("list", "Side chats", { exact: true });
  await expect(sideChats.getByRole("listitem")).toHaveCount(1);
}
