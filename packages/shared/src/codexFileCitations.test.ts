import { describe, expect, it } from "vite-plus/test";

import { codexFileCitationMarkdown, resolveCodexFileCitationLink } from "./codexFileCitations.ts";
import { isMarkdownFileLinkLabel, parseMarkdownFileLink } from "./markdownLinks.ts";

describe("resolveCodexFileCitationLink", () => {
  it("resolves the attributes emitted by Codex", () => {
    expect(
      resolveCodexFileCitationLink({
        path: "/workspace/outputs/issue-2387-sparse-diagonal.xlsx",
        purpose: "output",
      }),
    ).toEqual({
      path: "/workspace/outputs/issue-2387-sparse-diagonal.xlsx",
      href: "/workspace/outputs/issue-2387-sparse-diagonal.xlsx",
      label: "issue-2387-sparse-diagonal.xlsx",
    });
  });

  it("carries the first cited line into the file href", () => {
    expect(
      resolveCodexFileCitationLink({
        path: "src/main.ts",
        line_range_start: "42",
        line_range_end: "48",
        git_url: "https://example.com/main.ts",
      }),
    ).toEqual({
      path: "src/main.ts",
      href: "src/main.ts#L42",
      label: "main.ts",
      lineRangeStart: 42,
    });
  });

  it("rejects missing paths and invalid line numbers", () => {
    expect(resolveCodexFileCitationLink({ purpose: "output" })).toBeNull();
    expect(
      resolveCodexFileCitationLink({ path: "src/main.ts", line_range_start: "not-a-line" }),
    ).toEqual({
      path: "src/main.ts",
      href: "src/main.ts",
      label: "main.ts",
    });
  });

  it.each([
    ["file:///tmp/a%20b.ts", "file:///tmp/a%20b.ts#L7", "/tmp/a b.ts", "a b.ts"],
    ["/tmp/a%20b.ts", "/tmp/a%2520b.ts#L7", "/tmp/a%20b.ts", "a%20b.ts"],
    ["file:///tmp/a%FF#b.ts", "file:///tmp/a%25FF%23b.ts#L7", "/tmp/a%FF#b.ts", "a%FF#b.ts"],
  ])(
    "decodes file URL escapes once but keeps literal percents: %s",
    (path, href, target, label) => {
      const citation = resolveCodexFileCitationLink({ path, line_range_start: "7" });
      expect(citation?.href).toBe(href);
      expect(citation?.label).toBe(label);
      expect(parseMarkdownFileLink(citation?.href ?? "")).toEqual({ path: target, line: 7 });
      expect(citation && isMarkdownFileLinkLabel(citation.label, citation.href)).toBe(true);
    },
  );

  it("preserves URL syntax characters in file paths", () => {
    expect(
      resolveCodexFileCitationLink({
        path: "reports/100% #1? draft.md",
        line_range_start: "7",
      }),
    ).toEqual({
      path: "reports/100% #1? draft.md",
      href: "./reports/100%25 %231%3F draft.md#L7",
      label: "100% #1? draft.md",
      lineRangeStart: 7,
    });
  });
});

describe("codexFileCitationMarkdown", () => {
  it("escapes Markdown syntax in the visible filename", () => {
    const citation = resolveCodexFileCitationLink({
      path: "reports/*draft*_[copy]`<&.txt",
    });
    expect(citation && codexFileCitationMarkdown(citation)).toBe(
      "[\\*draft\\*\\_\\[copy\\]\\`\\<\\&.txt](<./reports/*draft*_[copy]`%3C%26.txt>)",
    );
  });
});
