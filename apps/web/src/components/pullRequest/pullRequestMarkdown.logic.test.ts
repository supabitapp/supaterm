import { changeRequestReferenceAutolinker } from "@supaterm/client-runtime/pull-request-markdown";
import {
  CHAT_MARKDOWN_REHYPE_PLUGINS,
  CHAT_MARKDOWN_REMARK_PLUGINS,
} from "@supaterm/shared/markdownPipeline";
import type { Element, Root as HastRoot } from "hast";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { describe, expect, it } from "vite-plus/test";

import {
  pullRequestCommentPreview,
  pullRequestFootnotePlugins,
  pullRequestMarkdownPlugins,
  remarkPullRequestAutolinks,
  splitPullRequestBody,
} from "./pullRequestMarkdown.logic";

type Node = {
  type: string;
  value?: string;
  url?: string;
  data?: { hProperties?: Record<string, unknown> };
  children?: Node[];
};

function links(markdown: string) {
  const autolinks = changeRequestReferenceAutolinker({
    provider: "github",
    url: "https://github.com/team/repo/pull/8",
  })!;
  const tree = unified().use(remarkParse).parse(markdown) as Node;
  remarkPullRequestAutolinks({ autolinks })(tree as never);
  const found: Array<[string | undefined, string | undefined, unknown]> = [];
  const visit = (node: Node) => {
    if (node.type === "link") {
      found.push([
        node.children?.[0]?.value,
        node.url,
        node.data?.hProperties?.["dataPullRequestAutolink"],
      ]);
    }
    node.children?.forEach(visit);
  };
  visit(tree);
  return found;
}

function renderSegment(segment: ReturnType<typeof splitPullRequestBody>[number]) {
  if (segment.kind !== "markdown") return { anchors: [], text: "" };
  const processor = unified()
    .use(remarkParse)
    .use(CHAT_MARKDOWN_REMARK_PLUGINS)
    .use(segment.footnotes ? pullRequestFootnotePlugins(undefined, segment.footnotes) : [])
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(CHAT_MARKDOWN_REHYPE_PLUGINS)
    .freeze();
  const tree = processor.runSync(processor.parse(segment.text), segment.text) as HastRoot;
  const anchors: Array<[unknown, unknown]> = [];
  let text = "";
  const visit = (node: HastRoot | Element) => {
    for (const child of node.children) {
      if (child.type === "text") text += child.value;
      if (child.type !== "element") continue;
      if (child.tagName === "a") anchors.push([child.properties.id, child.properties.href]);
      visit(child);
    }
  };
  visit(tree);
  return { anchors, text };
}

describe("remarkPullRequestAutolinks", () => {
  it("links the host's references in prose and leaves links and code alone", () => {
    expect(links("Fixes #12 in **abcdef1**. [#13](https://example.com) `#14`")).toEqual([
      ["#12", "https://github.com/team/repo/issues/12", "reference"],
      ["abcdef1", "https://github.com/team/repo/commit/abcdef1", "commit"],
      ["#13", "https://example.com", undefined],
    ]);
  });
});

describe("pullRequestMarkdownPlugins", () => {
  it("renders GitHub emoji shortcodes in prose and leaves code literal", () => {
    const processor = unified()
      .use(remarkParse)
      .use(
        pullRequestMarkdownPlugins({
          provider: "github",
          url: "https://github.com/team/repo/pull/8",
        }),
      );
    const tree = processor.runSync(processor.parse("Ship it :tada: :+1: `:tada:`")) as Node;
    const text = (node: Node): string =>
      (node.type === "inlineCode" ? `\`${node.value}\`` : (node.value ?? "")) +
      (node.children ?? []).map(text).join("");
    expect(text(tree)).toBe("Ship it 🎉 👍 `:tada:`");
  });
});

describe("splitPullRequestBody", () => {
  it.each([
    ["caret-prefixed", "^release notes"],
    ["nonbreaking-space", "\u00a0"],
  ])("keeps a %s reference link across lifted video", (_kind, label) => {
    const video = "https://example.com/demo.mp4";
    const href = "https://example.com/notes";
    const body = `[Release notes][${label}]\n\n${video}\n\n[${label}]: ${href}`;
    const segments = splitPullRequestBody(body);
    expect(segments.map((segment) => segment.kind)).toEqual(["markdown", "attachment", "markdown"]);
    const first = renderSegment(segments[0]!);
    expect(first.anchors).toEqual([[undefined, href]]);
    expect(first.text.trim()).toBe("Release notes");
  });

  it("numbers footnotes across lifted video once, from one trailing section", () => {
    const body = [
      "See[^a].",
      "https://example.com/demo.mp4",
      "    npm test",
      "Also[^b] and[^a] [docs](https://example.com).",
      "> [^a]: First note",
      "- [^b]: Second note",
    ].join("\n\n");
    const segments = splitPullRequestBody(body);
    expect(segments.map((segment) => [segment.kind, segment.footnotes])).toEqual([
      ["markdown", "omit"],
      ["attachment", undefined],
      ["markdown", "omit-seeded"],
      ["markdown", "only"],
    ]);
    const rendered = segments.map((segment) => {
      if (segment.kind !== "markdown") return { anchors: [], text: "", codes: 0 };
      const processor = unified()
        .use(remarkParse)
        .use(CHAT_MARKDOWN_REMARK_PLUGINS)
        .use(pullRequestFootnotePlugins(undefined, segment.footnotes!))
        .use(remarkRehype, { allowDangerousHtml: true })
        .use(CHAT_MARKDOWN_REHYPE_PLUGINS)
        .freeze();
      const tree = processor.runSync(processor.parse(segment.text), segment.text) as HastRoot;
      const anchors: Array<[unknown, unknown]> = [];
      let text = "";
      let codes = 0;
      const visit = (node: HastRoot | Element) => {
        for (const child of node.children) {
          if (child.type === "text") text += child.value;
          if (child.type !== "element") continue;
          if (child.tagName === "a") anchors.push([child.properties.id, child.properties.href]);
          if (child.tagName === "pre") codes += 1;
          visit(child);
        }
      };
      visit(tree);
      return { anchors, text, codes };
    });
    expect(rendered[0]!.anchors).toEqual([
      ["user-content-user-content-fnref-a", "#user-content-fn-a"],
    ]);
    expect(rendered[0]!.text.trim()).toBe("See1.");
    expect(rendered[2]!.anchors).toEqual([
      ["user-content-user-content-fnref-b", "#user-content-fn-b"],
      ["user-content-user-content-fnref-a-2", "#user-content-fn-a"],
      [undefined, "https://example.com"],
    ]);
    expect(rendered[2]!.text).toContain("npm test");
    expect(rendered[2]!.codes).toBe(1);
    expect(rendered[2]!.text).toContain("Also2 and1");
    expect(rendered[3]!.anchors.map(([, href]) => href)).toEqual([
      "#user-content-fnref-a",
      "#user-content-fnref-a-2",
      "#user-content-fnref-b",
    ]);
    expect(rendered[3]!.text).toContain("First note");
    expect(rendered[3]!.text).toContain("Second note");
    expect(rendered[3]!.text).not.toContain("See");

    const after = segments[2];
    const offset =
      after?.kind === "markdown" ? after.sourceOffset + after.text.indexOf("Also") : -1;
    expect(offset).toBe(body.indexOf("Also"));
  });

  it("ignores fenced footnote text after a leading BOM when numbering across lifted video", () => {
    const body = [
      "\uFEFF```\n[^b] fake\n```",
      "https://github.com/user-attachments/assets/a.mp4",
      "First[^a] then[^b].",
      "[^a]: note a\n[^b]: note b",
    ].join("\n\n");
    const segments = splitPullRequestBody(body);
    expect(renderSegment(segments[2]!).anchors).toEqual([
      ["user-content-user-content-fnref-a", "#user-content-fn-a"],
      ["user-content-user-content-fnref-b", "#user-content-fn-b"],
    ]);
  });

  it("renders a body whose footnote seeds pass the budget as one document", () => {
    const body = Array.from({ length: 400 }, () => "x[^a][^a][^a]\n\nhttps://example.com/demo.mp4")
      .concat("[^a]: note")
      .join("\n\n");
    expect(splitPullRequestBody(body).map((segment) => segment.kind)).toEqual(["markdown"]);
  });
});

describe("pullRequestCommentPreview", () => {
  it.each([
    ["<!-- hidden -->\n> [!WARNING]\n**Guard** [this](https://example.com).", "Guard this."],
    [
      '<a href="https://example.com"><img src="badge.svg" /></a>\n<strong>Tasks keep the wrong computer</strong>',
      "Tasks keep the wrong computer",
    ],
    [
      "<details><summary>Review &amp; fixes</summary><p>First<br>Second</p></details>",
      "Review & fixes First Second",
    ],
    ['<p title="value > limit">Keep <strong>this</strong> readable.</p>', "Keep this readable."],
    [
      "Use `<div>` and `Promise<void>`.\n\n```html\n<span>example</span>\n```",
      "Use <div> and Promise<void>. <span>example</span>",
    ],
    ["![badge](https://example.com/badge.svg) **Review**", "badge Review"],
    ["```md\n[!TIP]\n> [!WARNING]\n```\n\n    [!NOTE]", "[!TIP] > [!WARNING] [!NOTE]"],
    [
      "Review :codex-file-citation{purpose='output'} safely.",
      "Review :codex-file-citation{purpose='output'} safely.",
    ],
    [":codex-followup[Prepare **print** version]", ":codex-followup[Prepare **print** version]"],
    ["Approved :thumbsup: `:warning:`", "Approved 👍 :warning:"],
    ["Approved :thumbsup:", "Approved :thumbsup:", "gitlab"],
  ])("extracts readable text from %s", (body, expected, provider = "github") => {
    expect(pullRequestCommentPreview(body, provider)).toBe(expected);
  });
});
