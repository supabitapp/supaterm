import { countThreadSearchOccurrences } from "@supaterm/shared/threadSearch";
import { describe, expect, it } from "vite-plus/test";

import { fileMarkdownFindText } from "./FileMarkdownPreview.logic";

const linkBase = { cwd: "/repo", dir: "/repo/docs" };

describe("fileMarkdownFindText", () => {
  it("leaves out math the preview renders, and keeps it as written when math is off", () => {
    const markdown = "A $e^x$ formula.\n\n$$\n\\alpha\n$$\n\nAfter.";
    expect(fileMarkdownFindText(markdown, { math: true, linkBase })).toBe("A formula.\0After.");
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

  it("reads file links and file code spans as the chips the preview shows", () => {
    const markdown = "See [the guide](./guide.md#L3), [guide.md](guide.md) and `/repo/src/app.ts`.";
    expect(fileMarkdownFindText(markdown, { math: false, linkBase })).toBe(
      "See the guide guide.md · L3, guide.md and app.ts.",
    );
  });
});
