import { expect } from "e2e";

import { test, WEB } from "./supaterm.ts";

test(
  "A long Markdown preview resolves a reference after an unclosed fence in a list item",
  WEB,
  async ({ supaterm, app, screen, browser }) => {
    const markdown =
      "[Release notes][release]\n\n" +
      "Background for this release. ".repeat(180) +
      "\n\n## Appendix\n\n1. Example\n   ```text\n   sample\n[release]: https://example.com/releases\n";
    await supaterm.project("documentation", { "release.md": markdown });
    await supaterm.open();
    await screen.getByTestId("composer-editor").waitFor();
    await browser.keyboard.press("ControlOrMeta+Shift+p");
    const readme = screen.getByRole("option", /^README\.md/);
    await readme.waitFor();
    await screen.getByPlaceholder("Search files…").fill("release.md");
    await readme.waitFor({ state: "detached" });
    await screen.getByRole("option", "release.md", { exact: false }).tap();
    await screen.getByRole("button", "Show rendered markdown").tap();
    await screen.getByText("Background for this release.", { exact: false }).waitFor();
    await app.screenshot("list-fence-reference");
    expect(await screen.getByRole("link", "Release notes").count()).toBe(1);
  },
);
