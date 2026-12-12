/// <reference lib="dom" />
import { expect } from "e2e";

import { test, WEB } from "./supaterm.ts";

test(
  "A newly added project takes the draft when the project list updates late",
  WEB,
  async ({ supaterm, app, screen, browser }) => {
    const workspace = await supaterm.project("demo", { "next/README.md": "" });
    await browser.addInitScript(() => {
      window.WebSocket = class extends WebSocket {
        private creating: { requestId: string; projectId: string } | undefined;

        constructor(...args: ConstructorParameters<typeof WebSocket>) {
          super(...args);
          window.readSocketFrames(this, (frame, event) => {
            if (!this.creating) return;
            const { requestId, projectId } = this.creating;
            for (const reply of [JSON.parse(frame)].flat()) {
              if (
                reply._tag === "Exit" &&
                reply.exit._tag === "Success" &&
                String(reply.requestId) === requestId
              ) {
                document.documentElement.dataset.createdProject = projectId;
              }
              if (
                reply._tag === "Chunk" &&
                reply.values.some(
                  (value: { kind: string; project?: { id: string } }) =>
                    value.kind === "project.updated" && value.project?.id === projectId,
                )
              ) {
                event.stopImmediatePropagation();
                document.documentElement.dataset.heldProject = projectId;
                document.addEventListener(
                  "release-project-update",
                  () => {
                    this.creating = undefined;
                    this.dispatchEvent(new MessageEvent("message", { data: event.data }));
                  },
                  { once: true },
                );
              }
            }
          });
        }

        override send(data: Parameters<WebSocket["send"]>[0]) {
          if (typeof data === "string") {
            for (const request of [JSON.parse(data)].flat()) {
              if (request.tag === "projects.mutate" && request.payload.type === "project.create") {
                this.creating = {
                  requestId: String(request.id),
                  projectId: request.payload.projectId,
                };
              }
            }
          }
          super.send(data);
        }
      };
    });

    await supaterm.open();
    const composer = screen.getByRole("textbox");
    const draftText = "Plan the next project";
    await composer.fill(draftText);
    const picker = browser.locator("[data-draft-project-trigger]");
    await picker.tap();
    await screen.getByRole("option", "Add project").tap();
    await screen.getByText("Local folder").tap();
    await screen.getByRole("combobox").fill(`${workspace}/next`);
    await browser.keyboard.press("Enter");

    await browser.locator("html[data-created-project][data-held-project]").waitFor();
    await screen.getByRole("dialog", "Command palette").waitFor({ state: "hidden" });
    await browser.evaluate(() => {
      document.dispatchEvent(new Event("release-project-update"));
      return null;
    });
    await expect(picker).toHaveAccessibleName("Project: next");
    await app.screenshot("composer-after-late-project-update");
    await expect(composer).toContainText(draftText);
  },
);
