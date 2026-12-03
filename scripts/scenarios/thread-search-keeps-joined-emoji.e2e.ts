import { expect } from "e2e";

import { test, WEB } from "./supaterm.ts";

test("Thread search starts snippets with a whole emoji", WEB, async ({ supaterm, app, screen }) => {
  const project = await supaterm.project("demo");
  const thread = await supaterm.thread({ project, title: "Weekly notes", messages: ["Start"] });
  await supaterm.open(thread);

  const composer = screen.getByRole("textbox");
  await composer.fill(`x${"👩‍💻".repeat(6)}--needlesample`);
  await composer.press("Enter");
  await screen.getByText("second fixture turn complete", { exact: false }).waitFor();

  await screen.getByRole("button", "Search").tap();
  const palette = screen.getByRole("dialog", "Command palette");
  await palette.getByRole("combobox").fill("needlesample");
  const results = palette.getByRole("listbox");
  await expect(results).toContainText(`…${"👩‍💻".repeat(4)}--needlesample`);
  await app.screenshot("thread-search-snippet");
});
