import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { describe, expect, it } from "vite-plus/test";

import {
  detectComposerTrigger,
  extendReplacementRangeForTrailingSpace,
  parseSideChatCommand,
  replaceTextRange,
  serializeComposerFileLink,
} from "./composerTrigger.ts";

interface MarkdownNode {
  readonly type: string;
  readonly value?: string;
  readonly children?: ReadonlyArray<MarkdownNode>;
}

function parsedLinkLabel(markdown: string): string | undefined {
  const find = (node: MarkdownNode): MarkdownNode | undefined =>
    node.type === "link" ? node : node.children?.map(find).find(Boolean);
  const link = find(unified().use(remarkParse).use(remarkGfm).parse(markdown) as MarkdownNode);
  const children = link?.children ?? [];
  return children.length === 1 && children[0]?.type === "text" ? children[0].value : undefined;
}

describe("detectComposerTrigger", () => {
  it("detects @path trigger at cursor", () => {
    const text = "Please check @src/com";
    const trigger = detectComposerTrigger(text, text.length);

    expect(trigger).toEqual({
      kind: "path",
      query: "src/com",
      rangeStart: "Please check ".length,
      rangeEnd: text.length,
    });
  });

  it.each(["/mo", "/model", "/pl", "/rev"])("detects %j as a slash command", (text) => {
    expect(detectComposerTrigger(text, text.length)).toEqual({
      kind: "slash-command",
      query: text.slice(1),
      rangeStart: 0,
      rangeEnd: text.length,
    });
  });

  it.each([" /rev", "\n\n/rev"])(
    "detects a slash command after leading whitespace in %j",
    (text) => {
      expect(detectComposerTrigger(text, text.length)).toEqual({
        kind: "slash-command",
        query: "rev",
        rangeStart: text.length - 4,
        rangeEnd: text.length,
      });
    },
  );

  it.each(["Use /rev", "/plan then /rev", "Intro\n/rev"])(
    "detects a slash skill trigger after the prompt start in %j",
    (text) => {
      expect(detectComposerTrigger(text, text.length)).toEqual({
        kind: "slash-skill",
        query: "rev",
        rangeStart: text.length - 4,
        rangeEnd: text.length,
      });
    },
  );
  it.each(["\u3000"])("detects completion after Unicode space %j", (space) => {
    for (const [token, kind, query] of [
      ["@src", "path", "src"],
      ["#123", "pull-request", "123"],
      ["$review", "skill", "review"],
      ["/model", "slash-skill", "model"],
    ]) {
      const prefix = `日本語${space}`;
      const text = `${prefix}${token}`;
      expect(detectComposerTrigger(text, text.length)).toEqual({
        kind,
        query,
        rangeStart: prefix.length,
        rangeEnd: text.length,
      });
    }
  });

  // regression: #936 @file autocomplete used the wrong cursor when typing mid-text
  it("detects @path trigger in the middle of existing text", () => {
    const text = "Please inspect @in this sentence";
    const cursorAfterAt = "Please inspect @".length;

    const trigger = detectComposerTrigger(text, cursorAfterAt);
    expect(trigger).toEqual({
      kind: "path",
      query: "",
      rangeStart: "Please inspect ".length,
      rangeEnd: cursorAfterAt,
    });
  });

  it("finds the last space before a mention in long unbroken text", () => {
    const lengths = [1, 1022, 1023, 1024, 1025, 2047, 2048, 2049];
    for (const before of lengths) {
      for (const after of lengths) {
        const prefix = `${"b".repeat(before)} `;
        const text = `${prefix}@${"a".repeat(after)}`;
        expect(detectComposerTrigger(text, text.length)?.rangeStart).toBe(prefix.length);
      }
    }
  });

  it.each([
    ["Use /", "Use /".length],
    ["and / or", "and /".length],
    ["Read /Users", "Read /".length],
  ])("opens slash skill completion from a bare slash in %j", (text, cursor) => {
    expect(detectComposerTrigger(text, cursor)).toEqual({
      kind: "slash-skill",
      query: "",
      rangeStart: cursor - 1,
      rangeEnd: cursor,
    });
  });

  it("ends an inline slash skill at the cursor", () => {
    const prefix = "Use ";
    const text = `${prefix}/skill:review later`;
    const cursor = `${prefix}/skill:review`.length;
    expect(detectComposerTrigger(text, cursor)).toEqual({
      kind: "slash-skill",
      query: "skill:review",
      rangeStart: prefix.length,
      rangeEnd: cursor,
    });
  });

  it.each([
    ["Read /Users/khoi/notes", "Read /Users/khoi/notes".length],
    ["Read /Users/khoi/notes", "Read /Use".length],
    ["Read /Users/khoi/notes", "Read /".length],
    ["and / or", "and / ".length],
    ["cmd /foo\\bar", "cmd /foo\\bar".length],
    ["/Windows\\System32", "/Windows\\System32".length],
  ])("leaves %j alone with the caret at %i", (text, cursor) => {
    expect(detectComposerTrigger(text, cursor)).toBeNull();
  });

  it.each([
    "https://example.com/review",
    "Use /review ",
    "@app/_components/table.tsx:266-271???",
    "Check @terminal-1:12",
    "See @app.ts:42.",
  ])("does not trigger for %j", (text) =>
    expect(detectComposerTrigger(text, text.length)).toBeNull(),
  );

  it.each([["Compare ", "8737", ""]])(
    "keeps brackets outside the PR range after %j",
    (prefix, query, suffix) => {
      const text = `${prefix}#${query}`;
      expect(detectComposerTrigger(`${text}${suffix}`, text.length)).toEqual({
        kind: "pull-request",
        query,
        rangeStart: prefix.length,
        rangeEnd: text.length,
      });
    },
  );

  it.each(["# Heading", "https://example.com/#123"])(
    "does not detect a pull request in %j",
    (text) => {
      expect(detectComposerTrigger(text, text.length)).toBeNull();
    },
  );

  it("detects a pull request right after full-width punctuation", () => {
    for (const [text, query] of [
      ["请看，#", ""],
      ["请看，#123", "123"],
      ["请看，#123，#456", "456"],
    ] as const) {
      expect(detectComposerTrigger(text, text.length)).toEqual({
        kind: "pull-request",
        query,
        rangeStart: text.lastIndexOf("#"),
        rangeEnd: text.length,
      });
    }
    for (const text of ["请看，#123，再看", "color:#fff", "foo#123"]) {
      expect(detectComposerTrigger(text, text.length)).toBeNull();
    }
  });

  it.each(["$", ":"])("detects %sskill trigger at cursor", (prefix) => {
    const text = `Use ${prefix}gh-fi`;
    const trigger = detectComposerTrigger(text, text.length);

    expect(trigger).toEqual({
      kind: "skill",
      query: "gh-fi",
      rangeStart: "Use ".length,
      rangeEnd: text.length,
    });
  });

  it("detects a pull request number at a token boundary", () => {
    const text = "Compare this with #8737";

    expect(detectComposerTrigger(text, text.length)).toEqual({
      kind: "pull-request",
      query: "8737",
      rangeStart: "Compare this with ".length,
      rangeEnd: text.length,
    });
  });

  it("opens pull request completion from a bare hash", () => {
    const text = "Compare with #";

    expect(detectComposerTrigger(text, text.length)).toEqual({
      kind: "pull-request",
      query: "",
      rangeStart: "Compare with ".length,
      rangeEnd: text.length,
    });
  });

  it("detects a one-word pull request search", () => {
    const text = "Compare with #composer";

    expect(detectComposerTrigger(text, text.length)).toEqual({
      kind: "pull-request",
      query: "composer",
      rangeStart: "Compare with ".length,
      rangeEnd: text.length,
    });
  });

  it("supports hyphenated pull request search terms", () => {
    const text = "Find #inline-context";

    expect(detectComposerTrigger(text, text.length)).toEqual({
      kind: "pull-request",
      query: "inline-context",
      rangeStart: "Find ".length,
      rangeEnd: text.length,
    });
  });

  it("does not keep pull request completion active for headings or embedded hashes", () => {
    expect(detectComposerTrigger("# Heading", "# Heading".length)).toBeNull();
    expect(detectComposerTrigger("issue#123", "issue#123".length)).toBeNull();
  });

  it("detects @path trigger with query typed mid-text", () => {
    const text = "Please inspect @srin this sentence";
    const cursorAfterQuery = "Please inspect @sr".length;

    const trigger = detectComposerTrigger(text, cursorAfterQuery);
    expect(trigger).toEqual({
      kind: "path",
      query: "sr",
      rangeStart: "Please inspect ".length,
      rangeEnd: cursorAfterQuery,
    });
  });

  it("detects a skill right after full-width punctuation", () => {
    const text = "请用，$review";
    expect(detectComposerTrigger(text, text.length)).toEqual({
      kind: "skill",
      query: "review",
      rangeStart: "请用，".length,
      rangeEnd: text.length,
    });
    expect(detectComposerTrigger("价格，$5", "价格，$5".length)).toBeNull();
    const colon = "请用，:review";
    expect(detectComposerTrigger(colon, colon.length)).toEqual({
      kind: "skill",
      query: "review",
      rangeStart: "请用，".length,
      rangeEnd: colon.length,
    });
    expect(detectComposerTrigger("请用，:review，再看", "请用，:review，再看".length)).toBeNull();
  });

  it("detects a path right after full-width punctuation", () => {
    const text = "请看，@src";
    expect(detectComposerTrigger(text, text.length)).toEqual({
      kind: "path",
      query: "src",
      rangeStart: "请看，".length,
      rangeEnd: text.length,
    });
    expect(detectComposerTrigger("请看，@a.ts:12", "请看，@a.ts:12".length)).toBeNull();
    expect(detectComposerTrigger("user@host", "user@host".length)).toBeNull();
    expect(detectComposerTrigger("@报告（最终）.md", "@报告（最终）.md".length)).toMatchObject({
      kind: "path",
      query: "报告（最终）.md",
      rangeStart: 0,
    });
  });

  it("starts a new path query at a second mention after full-width punctuation", () => {
    const text = "请看，@src/a.ts，@b";
    expect(detectComposerTrigger(text, text.length)).toEqual({
      kind: "path",
      query: "b",
      rangeStart: "请看，@src/a.ts，".length,
      rangeEnd: text.length,
    });
    const named = "@docs/说明，草稿";
    expect(detectComposerTrigger(named, named.length)).toMatchObject({ query: "docs/说明，草稿" });
  });

  it("suggests the latest mention after full-width punctuation in a mention or path word", () => {
    for (const [text, kind, query] of [
      ["@src，#123", "pull-request", "123"],
      ["@src，:review", "skill", "review"],
      ["/tmp/log，@src", "path", "src"],
      ["/tmp/log，#123", "pull-request", "123"],
      // A bracketed hash stays in the name the mention is still spelling.
      ["@docs/10:30（会议）.md(#123", "path", "docs/10:30（会议）.md(#123"],
      ["@docs/10:30（会议）/notes(#123", "path", "docs/10:30（会议）/notes(#123"],
      ["@修复（#123", "path", "修复（#123"],
      ["@docs/【需求】#12-登录.md", "path", "docs/【需求】#12-登录.md"],
      // A price after a full-width mark stays in the name too.
      ["@报价（￥100）.md", "path", "报价（￥100）.md"],
    ] as const) {
      expect(detectComposerTrigger(text, text.length)).toEqual({
        kind,
        query,
        rangeStart: text.length - query.length - 1,
        rangeEnd: text.length,
      });
    }
    // A finished mention does not reopen the file search before it.
    for (const text of [
      "@src，#123。",
      "@src，$review。",
      "@src，:review。",
      "/tmp/说明，草稿/file(#123",
    ]) {
      expect(detectComposerTrigger(text, text.length)).toBeNull();
    }
    expect(detectComposerTrigger("/model，再看", "/model，再看".length)).toMatchObject({
      kind: "slash-command",
      query: "model，再看",
    });
  });

  it("opens a path mention after a word-leading parenthesis and closes on an extra )", () => {
    for (const [text, query] of [
      ["see (@src", "src"],
      ["(@app/(home)/a.ts", "app/(home)/a.ts"],
    ] as const) {
      expect(detectComposerTrigger(text, text.length)).toEqual({
        kind: "path",
        query,
        rangeStart: text.indexOf("@"),
        rangeEnd: text.length,
      });
    }
    for (const text of ["(@src/app.ts)", "foo(@bar"]) {
      expect(detectComposerTrigger(text, text.length)).toBeNull();
    }
  });

  it.each([
    "It costs $5",
    "raise $10k",
    "$20/month",
    "$20/",
    "$5-10",
    "$5-",
    "$5–$10",
    "$1,000+",
    "$5-$10).",
    "$3/1M",
    "$8/user/month",
    "budget $9.99",
    "予算 ￥１００",
    "₹२०/माह",
    "price $١٬٢٣٤٫٥٠",
    "[budget $50]",
    "It costs $5",
    "raise $10k",
    "$20/month",
    "$20/",
    "$5-10",
    "$5-",
    "$5–$10",
    "$1,000+",
    "$5-$10).",
    "$3/1M",
    "$8/user/month",
    "*about $20/month*",
    "**Total: $5**",
    "~~was $10~~",
    'it costs "around $5k"',
    "it costs “around $5k”",
    "budget $5k…",
    "es kostet „rund €50“",
    "es kostet »rund €50«",
    "a £1.2bn",
    "about $40mn",
    "worth $3tn.",
    "only $5+tax",
    "¥5+税",
    "£20+VAT/month",
    "costs $3/$15",
    "costs $3/$",
    "£1,200/$1,500",
    "at 12:30",
    "smile :)",
    "pause :...",
  ])("does not open the skill menu for the amount in %j", (text) =>
    expect(detectComposerTrigger(text, text.length)).toBeNull(),
  );

  it.each(["$", ":", ":2fa", ":123"])("still detects the skill prefix %j", (text) => {
    expect(detectComposerTrigger(text, text.length)).toMatchObject({
      kind: "skill",
      query: text.slice(1),
    });
  });
});

describe("replaceTextRange", () => {
  it("replaces a text range and returns new cursor", () => {
    const replaced = replaceTextRange("hello @src", 6, 10, "");
    expect(replaced).toEqual({
      text: "hello ",
      cursor: 6,
    });
  });
});

describe("extendReplacementRangeForTrailingSpace", () => {
  it("swallows one existing space after the range when the replacement ends with one", () => {
    expect(extendReplacementRangeForTrailingSpace("@fi rest", 3, "@file ")).toBe(4);
    expect(extendReplacementRangeForTrailingSpace("@firest", 3, "@file ")).toBe(3);
    expect(extendReplacementRangeForTrailingSpace("@fi rest", 3, "@file")).toBe(3);
    expect(extendReplacementRangeForTrailingSpace("@fi", 3, "@file ")).toBe(3);
  });
});

describe("serializeComposerFileLink", () => {
  it("encodes markdown-sensitive destination characters", () => {
    expect(serializeComposerFileLink("docs/My File (draft).md")).toBe(
      "[My File (draft).md](docs/My%20File%20%28draft%29.md)",
    );
  });

  it("supports windows paths", () => {
    expect(serializeComposerFileLink("C:\\repo\\src\\index.ts")).toBe(
      "[index.ts](C:%5Crepo%5Csrc%5Cindex.ts)",
    );
  });

  it.each([["pkg/__init__.py", "__init__.py"]])(
    "renders the mention of %j with its file name as the label",
    (path, basename) => {
      expect(parsedLinkLabel(serializeComposerFileLink(path))).toBe(basename);
    },
  );
});

describe("parseSideChatCommand", () => {
  it("reads an optional prompt after /side or /btw", () => {
    expect(parseSideChatCommand("/side")).toEqual({ prompt: "" });
    expect(parseSideChatCommand("  /SIDE  why does this fail?\nline two ")).toEqual({
      prompt: "why does this fail?\nline two",
    });
    expect(parseSideChatCommand("/btw check @src/a.ts")).toEqual({ prompt: "check @src/a.ts" });
    expect(parseSideChatCommand("/btw /BTW why?")).toEqual({ prompt: "why?" });
    expect(parseSideChatCommand("/side /btw returns 404")).toEqual({ prompt: "/btw returns 404" });
  });

  it("keeps the first line's indentation of a fragment on the lines after /side", () => {
    expect(parseSideChatCommand('/side\n    if ready:\n        print("go")\n')).toEqual({
      prompt: '    if ready:\n        print("go")',
    });
    expect(parseSideChatCommand("/btw \n\n  retries: 3\n  timeout: 30")).toEqual({
      prompt: "  retries: 3\n  timeout: 30",
    });
  });
});
