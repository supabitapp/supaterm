import { expect } from "e2e";
import JSZip from "jszip";

import { test, WEB } from "./supaterm.ts";

test(
  "An archive member size uses the German decimal separator",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const zip = await new JSZip()
      .file("report.txt", "a".repeat(1.5 * 1024 * 1024))
      .generateAsync({ type: "uint8array", compression: "STORE" });
    await supaterm.project("demo", { "reports.zip": zip });
    await supaterm.open("/settings/general");
    await screen.getByLabel("Language", { exact: true }).tap();
    await screen.getByText("Deutsch", { exact: true }).tap();
    await screen.getByLabel("Sprache", { exact: true }).waitFor();

    await supaterm.open();
    await screen.getByRole("button", "Neuer Thread in demo", { exact: true }).tap();
    await screen.getByTestId("composer-editor").waitFor();
    await browser.keyboard.press("ControlOrMeta+Shift+p");
    await screen.getByPlaceholder("Dateien durchsuchen…").fill("reports.zip");
    await screen.getByRole("option", "reports.zip", { exact: false }).tap();
    const member = screen.getByRole("row").filter({ hasText: "report.txt" });
    await member.waitFor({ timeout: 60_000 });
    await app.screenshot("german-archive-member");
    expect(await member.getByRole("cell").nth(1).textContent()).toBe("1,5 MB");
  },
);
