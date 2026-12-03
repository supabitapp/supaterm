import { expect } from "e2e";

import { test, WEB } from "./supaterm.ts";

test(
  "Quoted thread search finds an acronym before an accented title word",
  WEB,
  async ({ supaterm, app, screen }) => {
    const project = await supaterm.project("demo");
    const composed = "Open APIÉditeur";
    const decomposed = "Open APIE\u0301diteur";
    const shouted = "Open APIE\u0301DITEUR";
    await supaterm.thread({ project, title: shouted, messages: ["Start"] });
    await supaterm.thread({ project, title: decomposed, messages: ["Start"] });
    const thread = await supaterm.thread({ project, title: composed, messages: ["Start"] });
    await supaterm.open(thread);

    await screen.getByRole("button", "Search").tap();
    const palette = screen.getByRole("dialog", "Command palette");
    await palette.getByRole("combobox").fill('"open api"');
    const results = palette.getByRole("listbox");
    await results.getByText(composed, { exact: true }).waitFor();
    await app.screenshot("quoted-acronym-title-results");
    await expect(results.getByText(decomposed, { exact: true })).toBeVisible();
    await expect(results.getByText(shouted, { exact: true })).toBeHidden();
  },
);
