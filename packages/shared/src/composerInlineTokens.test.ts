import { describe, expect, it } from "vite-plus/test";

import { collectComposerInlineTokens, restoreTrailingTokenSpace } from "./composerInlineTokens.ts";
import { composerFileLinksToPlainText } from "./composerMentionTokens.ts";
import { serializeComposerFileLink } from "./composerTrigger.ts";

describe("collectComposerInlineTokens", () => {
  it("collects file links, mentions, and skills with source ranges", () => {
    const text = "Use $ui and inspect [Chat.tsx](src/Chat.tsx) with @AGENTS.md please";

    expect(collectComposerInlineTokens(text)).toEqual([
      {
        type: "skill",
        value: "ui",
        source: "$ui",
        start: 4,
        end: 7,
      },
      {
        type: "mention",
        value: "src/Chat.tsx",
        source: "[Chat.tsx](src/Chat.tsx)",
        start: 20,
        end: 44,
      },
      {
        type: "mention",
        value: "AGENTS.md",
        source: "@AGENTS.md",
        start: 50,
        end: 60,
      },
    ]);
  });

  it.each(["€", "𑿝"])("leaves %s currency amounts as text", (prefix) => {
    expect(
      collectComposerInlineTokens(
        `${prefix}20 ${prefix}1_000 ${prefix}20k ${prefix}100M ${prefix}1e6 `,
      ),
    ).toEqual([]);
  });

  it("leaves digits-only dollar amounts and compact monetary expressions as text", () => {
    expect(collectComposerInlineTokens("I'll pay $20 tomorrow")).toEqual([]);
    expect(collectComposerInlineTokens("Budget is $1_000 total")).toEqual([]);
    expect(collectComposerInlineTokens("Budget is $20k tomorrow")).toEqual([]);
    expect(collectComposerInlineTokens("Cost is $100M total")).toEqual([]);
    expect(collectComposerInlineTokens("Limit is $1e6 here")).toEqual([]);
  });

  it("does not convert incomplete trailing tokens", () => {
    expect(collectComposerInlineTokens("Use $ui")).toEqual([]);
    expect(collectComposerInlineTokens("Inspect @AGENTS.md")).toEqual([]);
  });

  it("keeps the delimiter after a token outside its source range", () => {
    const text = "Inspect [package.json](package.json) next";

    expect(collectComposerInlineTokens(text)).toEqual([
      {
        type: "mention",
        value: "package.json",
        source: "[package.json](package.json)",
        start: 8,
        end: 36,
      },
    ]);
    expect(text.slice(36)).toBe(" next");
  });

  it("preserves a confirmed pill when only its trailing delimiter is removed", () => {
    const withDelimiter = "[package.json](package.json) ";
    const confirmed = collectComposerInlineTokens(withDelimiter);

    expect(
      collectComposerInlineTokens(withDelimiter.trimEnd(), { preserveTrailingFrom: confirmed }),
    ).toEqual([
      {
        type: "mention",
        value: "package.json",
        source: "[package.json](package.json)",
        start: 0,
        end: 28,
      },
    ]);
  });

  it("ignores normal web links", () => {
    expect(collectComposerInlineTokens("Read [docs](https://example.com) first")).toEqual([]);
  });

  it.each(["@expo/ui"])("keeps scoped package reference %s as plain text", (reference) => {
    expect(collectComposerInlineTokens(`Install ${reference} next`)).toEqual([]);
  });

  it("keeps scoped package references plain across incomplete input and IME whitespace", () => {
    expect(collectComposerInlineTokens("Install @expo/ui")).toEqual([]);
    expect(collectComposerInlineTokens("入力 @expo/ui　を追加")).toEqual([]);
  });

  it.each(["@namespace.foo(bar)"])("keeps decorator call %s as plain text", (reference) => {
    expect(collectComposerInlineTokens(`${reference}\nclass Example {}`)).toEqual([]);
  });

  it.each([[String.raw`@"C:\My Files\notes.md"`, String.raw`C:\My Files\notes.md`]])(
    "decodes quoted file mention %s without losing path characters",
    (source, value) => {
      expect(collectComposerInlineTokens(`${source} `)).toEqual([
        {
          type: "mention",
          value,
          source,
          start: 0,
          end: source.length,
        },
      ]);
    },
  );

  it("drops trailing sentence punctuation from unquoted file mentions", () => {
    expect(collectComposerInlineTokens("Read @AGENTS.md. Thanks")).toEqual([
      {
        type: "mention",
        value: "AGENTS.md",
        source: "@AGENTS.md",
        start: 5,
        end: 15,
      },
    ]);
    expect(collectComposerInlineTokens("see @AGENTS.md, please")).toEqual([
      {
        type: "mention",
        value: "AGENTS.md",
        source: "@AGENTS.md",
        start: 4,
        end: 14,
      },
    ]);
    expect(collectComposerInlineTokens("(see @AGENTS.md). Next")).toEqual([
      {
        type: "mention",
        value: "AGENTS.md",
        source: "@AGENTS.md",
        start: 5,
        end: 15,
      },
    ]);
    expect(collectComposerInlineTokens("Check @dir/file(1). Next")).toEqual([
      {
        type: "mention",
        value: "dir/file(1)",
        source: "@dir/file(1)",
        start: 6,
        end: 18,
      },
    ]);
    expect(collectComposerInlineTokens('Read @"AGENTS.md." Thanks')).toEqual([
      {
        type: "mention",
        value: "AGENTS.md.",
        source: '@"AGENTS.md."',
        start: 5,
        end: 18,
      },
    ]);
    expect(collectComposerInlineTokens("Ignore @... and @expo/ui, next")).toEqual([]);
  });

  it("keeps a file link chip when sentence punctuation follows it", () => {
    expect(collectComposerInlineTokens("Check [a.md](a.md). Thanks")).toEqual([
      { type: "mention", value: "a.md", source: "[a.md](a.md)", start: 6, end: 18 },
    ]);
    expect(collectComposerInlineTokens("(see [a.md](a.md)), next")).toEqual([
      { type: "mention", value: "a.md", source: "[a.md](a.md)", start: 5, end: 17 },
    ]);
    expect(collectComposerInlineTokens("Check [a.md](a.md).x next")).toEqual([]);
    expect(collectComposerInlineTokens("看 [a.md](a.md)。谢谢")).toEqual([
      { type: "mention", value: "a.md", source: "[a.md](a.md)", start: 2, end: 14 },
    ]);
    expect(collectComposerInlineTokens("看（[a.md](a.md)）谢谢")).toEqual([
      { type: "mention", value: "a.md", source: "[a.md](a.md)", start: 2, end: 14 },
    ]);
  });

  it("keeps raw full-width punctuation in file link paths", () => {
    expect(collectComposerInlineTokens("[a.md](資料（[旧]/a.md) ")).toEqual([
      {
        type: "mention",
        value: "資料（[旧]/a.md",
        source: "[a.md](資料（[旧]/a.md)",
        start: 0,
        end: 19,
      },
    ]);
    expect(collectComposerInlineTokens("[報告（~旧）.md](報告（~旧）.md) ")).toEqual([
      {
        type: "mention",
        value: "報告（~旧）.md",
        source: "[報告（~旧）.md](報告（~旧）.md)",
        start: 0,
        end: 22,
      },
    ]);
  });

  it("finds a file link after unclosed ones in full-width text", () => {
    const unclosed = "（[a.md](aaaaaaaa".repeat(30_000);
    expect(collectComposerInlineTokens(`${unclosed} （[b.md](b.md)）`)).toEqual([
      {
        type: "mention",
        value: "b.md",
        source: "[b.md](b.md)",
        start: unclosed.length + 2,
        end: unclosed.length + 14,
      },
    ]);
  });

  it("keeps a file link chip inside bold, italic or strikethrough markers", () => {
    expect(collectComposerInlineTokens("Look **at [a.md](a.md)** now")).toEqual([
      { type: "mention", value: "a.md", source: "[a.md](a.md)", start: 10, end: 22 },
    ]);
    expect(collectComposerInlineTokens("*[a.md](a.md) is new* now")).toEqual([
      { type: "mention", value: "a.md", source: "[a.md](a.md)", start: 1, end: 13 },
    ]);
    expect(collectComposerInlineTokens("~~[a.md](a.md)~~ now")).toEqual([
      { type: "mention", value: "a.md", source: "[a.md](a.md)", start: 2, end: 14 },
    ]);
  });

  it("keeps a file link chip wrapped in parentheses", () => {
    expect(collectComposerInlineTokens("See ([a.md](a.md)) ")).toEqual([
      { type: "mention", value: "a.md", source: "[a.md](a.md)", start: 5, end: 17 },
    ]);
    expect(composerFileLinksToPlainText("See ([a.md](a.md))")).toBe("See (a.md)");
  });

  it("leaves a context reference link alone", () => {
    expect(
      collectComposerInlineTokens("see [checkout.png](supaterm-context://v1/image/ctx_abc) ok"),
    ).toEqual([]);
    expect(
      collectComposerInlineTokens("see ![ctx_abc](supaterm-context://v1/image/ctx_abc) ok"),
    ).toEqual([]);
  });

  it("stays fast on unterminated bracket runs", () => {
    expect(collectComposerInlineTokens(" [[".repeat(40_000))).toEqual([]);
  });

  it.each(["app/routes/posts.$postId.tsx", "pages/posts/[id].tsx"])(
    "keeps a file link whose name looks like TeX as one mention: %s",
    (path) => {
      const link = serializeComposerFileLink(path);
      expect(collectComposerInlineTokens(`fix ${link} please`)).toMatchObject([
        { type: "mention", value: path, source: link },
      ]);
    },
  );

  // regression: #41223 the composer's `./` is not part of the mention's path
  it.each(["C#/Program.cs", "icon@2x.png"])(
    "reads a link to the punctuated file %s as that file's path",
    (path) => {
      const link = serializeComposerFileLink(path);
      expect(collectComposerInlineTokens(`fix ${link} please`)).toMatchObject([
        { type: "mention", value: path, source: link },
      ]);
    },
  );

  it("keeps external links out of file chips even with matching labels", () => {
    for (const link of [
      "[docs](https://example.com/docs)",
      "[reports:final.md](reports:final.md)",
      "[guide.md](//example.com/docs/guide.md)",
    ]) {
      expect(collectComposerInlineTokens(`${link} `)).toEqual([]);
      expect(composerFileLinksToPlainText(`${link} `)).toBe(`${link} `);
    }
  });
});

describe("restoreTrailingTokenSpace", () => {
  const collect = (text: string) => collectComposerInlineTokens(text);

  it("gives a sent prompt's trailing skill or mention back the space that makes it a chip", () => {
    expect(restoreTrailingTokenSpace("use $ui-taste $ui-ux-pro-max", collect)).toBe(
      "use $ui-taste $ui-ux-pro-max ",
    );
    expect(restoreTrailingTokenSpace("look at @AGENTS.md", collect)).toBe("look at @AGENTS.md ");
    expect(restoreTrailingTokenSpace("Review [package.json](package.json).", collect)).toBe(
      "Review [package.json](package.json). ",
    );
    expect(restoreTrailingTokenSpace("Check **[a.md](a.md)**", collect)).toBe(
      "Check **[a.md](a.md)** ",
    );
    expect(restoreTrailingTokenSpace("Check *[a.md](a.md)*", collect)).toBe(
      "Check *[a.md](a.md)* ",
    );
    expect(restoreTrailingTokenSpace("Check ~~[a.md](a.md)~~", collect)).toBe(
      "Check ~~[a.md](a.md)~~ ",
    );
  });
});
