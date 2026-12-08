import { describe, expect, it } from "vite-plus/test";

import { fileMarkdownFindText } from "./FileMarkdownPreview.logic";

describe("fileMarkdownFindText", () => {
  it("leaves out math the preview renders, and keeps it as written when math is off", () => {
    const markdown = "A $e^x$ formula.\n\n$$\n\\alpha\n$$\n\nAfter.";
    expect(fileMarkdownFindText(markdown, { math: true })).toBe("A  formula.\nAfter.");
    expect(fileMarkdownFindText(markdown, { math: false })).toContain("A $e^x$ formula.");
  });
});
