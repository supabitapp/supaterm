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
  });
});
