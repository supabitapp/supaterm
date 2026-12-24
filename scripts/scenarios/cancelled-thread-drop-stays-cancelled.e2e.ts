/// <reference lib="dom" />
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { SCENARIO_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./supaterm.ts";

test(
  "Cancelling a file drop's navigation leaves the thread composer empty",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const project = await supaterm.project("demo");
    await supaterm.thread({
      project,
      title: "Drop destination",
      messages: ["Destination message"],
    });
    const file = `${SCENARIO_HOME}/workflows/drop-test.ts`;
    await runPromise(
      FileSystem.FileSystem.use((fs) =>
        fs
          .makeDirectory(`${SCENARIO_HOME}/workflows`, { recursive: true })
          .pipe(
            Effect.andThen(
              fs.writeFileString(
                file,
                'export default Supaterm.workflow("drop-test", { version: 1, payload: Schema.Struct({}) }, Effect.fn(function* () { return "Done"; }));\n',
              ),
            ),
          ),
      ),
    );
    await using _file = {
      [Symbol.asyncDispose]: () =>
        runPromise(FileSystem.FileSystem.use((fs) => fs.remove(file, { force: true }))),
    };
    const setWorkflowsEnabled = (workflowsEnabled: boolean) =>
      runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(SCENARIO_HOME, app.baseUrl);
          yield* client["server.updateSettings"]({ patch: { workflowsEnabled } });
        }).pipe(Effect.scoped),
      );
    await using _settings = { [Symbol.asyncDispose]: () => setWorkflowsEnabled(false) };
    await setWorkflowsEnabled(true);
    await supaterm.open("/workflows?definitions=true&file=drop-test.ts");
    await screen.getByRole("button", "Save", { exact: true }).waitFor();
    const focusEditor = () =>
      browser.evaluate(() => {
        const editor = [...document.querySelectorAll("*")]
          .map((host) => host.shadowRoot?.querySelector<HTMLElement>('[contenteditable="true"]'))
          .find((element) => element);
        if (!editor) return false;
        editor.focus();
        document.getSelection()?.collapse(editor.querySelector("[data-line]") ?? editor, 0);
        return true;
      });
    await expect.poll(focusEditor).toBe(true);
    await browser.keyboard.type(" ");
    await screen.getByText("Unsaved changes", { exact: true }).waitFor();
    await browser.keyboard.press("ControlOrMeta+b");
    await browser
      .locator('[data-slot="sidebar"][data-state="expanded"]')
      .waitFor({ state: "attached" });

    const row = browser.locator("[data-sidebar-row]").filter({ hasText: "Drop destination" });
    await row.waitFor();
    await browser.evaluate(() => {
      const row = [...document.querySelectorAll("[data-sidebar-row]")].find((item) =>
        item.textContent?.includes("Drop destination"),
      );
      if (!row) throw new Error("Missing destination thread");
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(
        new File(["Draft notes"], "cancelled-notes.txt", { type: "text/plain" }),
      );
      row.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
      return null;
    });
    const confirm = screen.getByRole("alertdialog", "Leave without saving?");
    await confirm.getByRole("button", "Cancel").tap();
    await confirm.waitFor({ state: "hidden" });
    await expect.poll(focusEditor).toBe(true);
    await browser.keyboard.press("ControlOrMeta+z");
    await screen.getByText("Unsaved changes", { exact: true }).waitFor({ state: "hidden" });

    await row.tap();
    await screen.getByText("Destination message", { exact: true }).waitFor();
    // A fresh drop on the open thread proves the composer is taking queued files.
    await browser.evaluate(() => {
      const row = [...document.querySelectorAll("[data-sidebar-row]")].find((item) =>
        item.textContent?.includes("Drop destination"),
      );
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(["Control"], "control-notes.txt", { type: "text/plain" }));
      row?.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
      return null;
    });
    await screen.getByText("control-notes.txt", { exact: true }).waitFor();
    await app.screenshot("thread-after-cancelling-file-drop");
    await expect(screen.getByText("cancelled-notes.txt", { exact: true })).toBeHidden();
  },
);
