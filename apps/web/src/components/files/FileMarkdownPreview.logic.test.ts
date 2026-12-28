import { countThreadSearchOccurrences } from "@supaterm/shared/threadSearch";
import { describe, expect, it } from "vite-plus/test";

import {
  fileMarkdownFindText,
  fileMarkdownFragments,
  findMarkdownFragment,
} from "./FileMarkdownPreview.logic";

const linkBase = { cwd: "/repo", dir: "/repo/docs" };

describe("fileMarkdownFindText", () => {
  it("searches rendered TeX and preserves the delimiters when math is off", () => {
    const markdown = "A $e^x$ formula.\n\n$$\n\\alpha\n$$\n\nAfter.";
    expect(fileMarkdownFindText(markdown, { math: true, linkBase })).toBe(
      "A e^x formula.\0\\alpha\0After.",
    );
    expect(fileMarkdownFindText(markdown, { math: false, linkBase })).toContain("A $e^x$ formula.");
  });

  it("counts a phrase across repeated spaces in a block, but not across two blocks", () => {
    const count = (markdown: string, query: string) =>
      countThreadSearchOccurrences(
        fileMarkdownFindText(markdown, { math: false, linkBase }),
        query,
      );
    expect(count("Please deploy  Café today", "deploy Café")).toBe(1);
    expect(count("deploy\n\nCafé", "deploy Café")).toBe(0);
  });

  it("skips the footnotes label that only screen readers get", () => {
    const count = (markdown: string, query: string, footnotes?: "only") =>
      countThreadSearchOccurrences(
        fileMarkdownFindText(markdown, { footnotes, math: false, linkBase }),
        query,
      );
    const markdown = "Release notes are out.[^1]\n\n[^1]: Footnotes live here.";
    expect(count(markdown, "notes")).toBe(2);
    expect(count(markdown, "Footnotes")).toBe(1);
    expect(count("[^1]\n\n[^1]: Detail here.", "Footnotes", "only")).toBe(0);
    expect(count("[^1]\n\n[^1]: Detail here.", "Detail", "only")).toBe(1);
  });

  it("reads a file link as its descriptive label or file chip", () => {
    const markdown = "See [the guide](./guide.md#L3), [guide.md](guide.md) and `/repo/src/app.ts`.";
    expect(fileMarkdownFindText(markdown, { math: false, linkBase })).toBe(
      "See the guide, guide.md and app.ts.",
    );
    expect(
      fileMarkdownFindText("[Get ![the manifest](./manifest.json)](/repo/cases.zip)", {
        math: false,
        linkBase,
      }),
    ).toBe("Get the manifest");
  });
});

describe("findMarkdownFragment", () => {
  const pieces = ["## Setup\n\n## Usage", "## Setup\n\n## Café", "# Setup"].map((text) =>
    fileMarkdownFragments(text, { math: false }),
  );
  const find = (id: string) => findMarkdownFragment(pieces.length, (index) => pieces[index]!, id);

  it("numbers a heading repeated in later pieces as one render of the file would", () => {
    expect(find("setup")).toEqual({ index: 0, id: "setup" });
    expect(find("setup-1")).toEqual({ index: 1, id: "setup" });
    expect(find("setup-2")).toEqual({ index: 2, id: "setup" });
    expect(find("café")).toEqual({ index: 1, id: "café" });
    expect(find("setup-3")).toBeNull();
  });
});
