import { expect } from "e2e";

import { test, WEB } from "./supaterm.ts";

test(
  "Quoted thread search finds the same title with an accent inside a word",
  WEB,
  async ({ supaterm, app, screen }) => {
    const project = await supaterm.project("demo");
    await supaterm.open("/");
    await screen.getByRole("button", "New thread in demo", { exact: true }).first().waitFor();
    const composed = "Open résumé";
    const decomposed = "Open re\u0301sume\u0301";
    await supaterm.thread({ project, title: decomposed, messages: ["Start"] });
    const thread = await supaterm.thread({ project, title: composed, messages: ["Start"] });
    await supaterm.open(thread);

    await screen.getByRole("button", "Search").tap();
    const palette = screen.getByRole("dialog", "Command palette");
    await palette.getByRole("combobox").fill(`"${decomposed}"`);
    const results = palette.getByRole("listbox");
    await results.getByText(composed, { exact: true }).waitFor();
    await app.screenshot("quoted-title-results");
    await expect(results.getByText(decomposed, { exact: true })).toBeVisible();
  },
);
