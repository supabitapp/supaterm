import { expect } from "e2e";

import { IOS, test } from "./supaterm-mobile.ts";

test(
  "The terminal font size uses the German decimal separator",
  IOS,
  async ({ supaterm, app, screen }) => {
    const project = await supaterm.project("demo");
    await supaterm.thread({ project, title: "Terminal work", messages: ["hello"] });
    // A local simulator keeps the last run's language and pairing.
    await app.clearState().catch(() => {});
    await supaterm.open();
    await screen.getByText("Terminal work", { exact: false }).first().waitFor({ timeout: 120_000 });

    const openSettings = (page: string) => supaterm.openLink(`settings/${page}`);
    // The language outlives the scenario on the device, and later scenarios read English labels.
    await using _language = { [Symbol.asyncDispose]: () => app.clearState().catch(() => {}) };
    await openSettings("language");
    await screen.getByRole("radio", "Deutsch").check({ timeout: 60_000 });
    await screen.getByText("Sprache", { exact: true }).first().waitFor();

    await openSettings("appearance");
    // Terminal comes before Code, which has a switch with the same label.
    const custom = screen.getByRole("switch", "Eigene Schriftgröße").first();
    // A fling can carry the switch under the translucent header, where a tap misses it.
    await screen.scrollUntilVisible(custom, { momentum: "none" });
    await custom.check();
    // The default follows the base text size, so match the separator, not a value.
    const size = screen.getByText(/^\d+[.,]\d pt$/);
    await size.waitFor();
    await app.screenshot("german-terminal-font-size");
    await expect(size).toHaveText(/^\d+,\d pt$/);
  },
);
