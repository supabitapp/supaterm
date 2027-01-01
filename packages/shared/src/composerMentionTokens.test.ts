import { describe, expect, it } from "vite-plus/test";

import { composerFileLinksToPlainText } from "./composerMentionTokens.ts";
import { serializeComposerFileLink } from "./composerTrigger.ts";

describe("composerFileLinksToPlainText", () => {
  it("shows a file after an unfinished link", () => {
    expect(composerFileLinksToPlainText("（[b.md](说明）[b.md](src/b.md)）")).toBe(
      "（[b.md](说明）b.md）",
    );
  });

  it("shows file mentions by name and leaves other links as written", () => {
    const mentions = [
      "src/foo.ts",
      ".gitignore",
      "pkg/__init__.py",
      "docs/My File (draft).md",
      "notes/[TODO].md",
      "notes/~~draft~~.md",
      "notes/&#91;TODO&#93;.md",
    ]
      .map(serializeComposerFileLink)
      .join(" ");
    expect(composerFileLinksToPlainText(`Review ${mentions}`)).toBe(
      "Review foo.ts .gitignore __init__.py My File (draft).md [TODO].md ~~draft~~.md &#91;TODO&#93;.md",
    );
    const links = "See [docs](https://example.com) and [the config](src/config.ts)";
    expect(composerFileLinksToPlainText(links)).toBe(links);
    expect(composerFileLinksToPlainText("See [WIP and [app.ts](src/app.ts) please")).toBe(
      "See [WIP and app.ts please",
    );
  });
});
