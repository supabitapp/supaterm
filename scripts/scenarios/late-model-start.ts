/// <reference lib="dom" />
import type { Browser } from "@e2e-dev/web";
import { expect, type Screen } from "e2e";

import type { Supaterm } from "./supaterm.ts";

export async function openComparison(supaterm: Supaterm, browser: Browser, screen: Screen) {
  const project = await supaterm.project("demo");
  const thread = await supaterm.thread({ project, title: "Project work", messages: ["Start"] });
  await browser.addInitScript(() => {
    let held = false;
    const accepted = new Set<string>();
    window.WebSocket = class extends WebSocket {
      private launches = new Map<string, string>();
      constructor(...args: ConstructorParameters<typeof WebSocket>) {
        super(...args);
        window.readSocketFrames(this, (frame) => {
          if (!this.launches.size) return;
          for (const reply of [JSON.parse(frame)].flat()) {
            if (reply._tag !== "Exit" || reply.exit._tag !== "Success") continue;
            const threadId = this.launches.get(String(reply.requestId));
            if (!threadId) continue;
            accepted.add(threadId);
            document.documentElement.dataset.launched = String(accepted.size);
          }
        });
      }

      override send(data: Parameters<WebSocket["send"]>[0]) {
        if (typeof data !== "string") return super.send(data);
        const request = JSON.parse(data);
        if (request.tag !== "orchestration.launchThread") return super.send(data);
        const { modelSelection, commandId, projectId, threadId } = request.payload;
        if (held || modelSelection.model !== "showcase") {
          this.launches.set(String(request.id), threadId);
          return super.send(data);
        }
        held = true;
        document.documentElement.dataset.heldLaunch = threadId;
        document.addEventListener(
          "fail-held-launch",
          () => {
            const error = {
              _tag: "OrchestrationV2ThreadLaunchError",
              commandId,
              projectId,
              message: "First launch outcome unknown.",
            };
            this.dispatchEvent(
              new MessageEvent("message", {
                data: JSON.stringify({
                  _tag: "Exit",
                  requestId: request.id,
                  exit: { _tag: "Failure", cause: [{ _tag: "Fail", error }] },
                }),
              }),
            );
          },
          { once: true },
        );
      }
    };
  });
  await supaterm.open(thread);
  await screen.getByText("first fixture turn complete", { exact: false }).waitFor();
  const newThread = screen.getByRole("button", "New thread in demo", { exact: true }).first();
  await newThread.tap();
  const picker = browser.locator("[data-chat-provider-model-picker]").first();
  await picker.tap();
  await screen.getByPlaceholder("Search models...").fill("Multi turn");
  await browser.keyboard.down("Shift");
  await screen.getByRole("option", /^Multi turn/).tap();
  await browser.keyboard.up("Shift");
  await browser.keyboard.press("Escape");
  await expect(picker).toHaveText("Showcase, Multi turn");
  return async () => {
    await newThread.tap();
    await expect(picker).toHaveText("Showcase, Multi turn");
  };
}

export async function failEarlierLaunch(browser: Browser) {
  const threadId = await browser.evaluate(() => {
    document.dispatchEvent(new Event("fail-held-launch"));
    return document.documentElement.dataset.heldLaunch!;
  });
  await expect(browser.locator('html[data-launched="3"]')).toHaveCount(1);
  return { threadId };
}
