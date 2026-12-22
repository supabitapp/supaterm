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
  forgePageRehypePlugins,
  pullRequestCommentPreview,
  pullRequestFootnotePlugins,
  pullRequestMarkdownPlugins,
  remarkPullRequestAutolinks,
  splitPullRequestBody,
  type PullRequestBodySegment,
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

function renderFootnotes(segment: PullRequestBodySegment) {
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

describe("forgePageRehypePlugins", () => {
  const urls = (markdown: string, page: { provider: string; url: string }) => {
    const processor = unified()
      .use(remarkParse)
      .use(CHAT_MARKDOWN_REMARK_PLUGINS)
      .use(remarkRehype, { allowDangerousHtml: true })
      .use(CHAT_MARKDOWN_REHYPE_PLUGINS)
      .use(forgePageRehypePlugins(page));
    const found: unknown[] = [];
    const visit = (node: HastRoot | HastRoot["children"][number]) => {
      if (node.type === "element") {
        if (node.tagName === "img") found.push(node.properties.src);
        if (node.tagName === "a") found.push(node.properties.href);
      }
      if ("children" in node) node.children.forEach(visit);
    };
    visit(processor.runSync(processor.parse(markdown), markdown) as HastRoot);
    return found;
  };

  it("resolves a change request's root-relative images and links, but not bare file paths", () => {
    expect(
      urls("![shot](/api/attachments/1) [log](/api/attachments/2) /usr/local/lib/a.ts", {
        provider: "github",
        url: "https://forge.dev/o/r/pull/1",
      }),
    ).toEqual([
      "https://forge.dev/api/attachments/1",
      "https://forge.dev/api/attachments/2",
      "/usr/local/lib/a.ts",
    ]);
  });

  it.each(["issues/3", "merge_requests/7"])(
    "resolves GitLab uploads on the project of %s, in Markdown and raw HTML",
    (page) => {
      const upload = `/uploads/${"0".repeat(32)}/shot.png`;
      const resolved = `https://gitlab.example.com/group/app${upload}`;
      expect(
        urls(
          `![shot](${upload}) ![ref][r]\n\n[r]: ${upload}\n\n<img src="${upload}" width="300"> /usr/local/lib/a.ts`,
          { provider: "gitlab", url: `https://gitlab.example.com/group/app/-/${page}` },
        ),
      ).toEqual([resolved, resolved, resolved, "/usr/local/lib/a.ts"]);
    },
  );
});

describe("splitPullRequestBody", () => {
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
    const rendered = segments.map(renderFootnotes);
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

  it("numbers a footnote cited in a media table cell where the cell sits", () => {
    const table = ["<table>", "<tr><td>", "", "Before[^a]", "", "</td><td>", ""];
    const video = ["https://example.com/after.mp4", "", "</td></tr>", "</table>", ""];
    const body = [...table, ...video, "Then[^b].", "", "[^a]: First", "", "[^b]: Second"];
    const segments = splitPullRequestBody(body.join("\n"));
    const cell = segments[0]?.kind === "table" ? segments[0].rows[0]![0]!.segments[0]! : null;
    expect(renderFootnotes(cell!)).toMatchObject({
      anchors: [["user-content-user-content-fnref-a", "#user-content-fn-a"]],
      text: expect.stringContaining("Before1"),
    });
    expect(renderFootnotes(segments[1]!)).toMatchObject({
      anchors: [["user-content-user-content-fnref-b", "#user-content-fn-b"]],
      text: expect.stringContaining("Then2."),
    });
    expect(renderFootnotes(segments[2]!).text).toMatch(/First.*Second/su);

    const defined = splitPullRequestBody([...body, "", "[x]: https://example.com"].join("\n"));
    const definedCell = defined[0]?.kind === "table" ? defined[0].rows[0]![0]!.segments[0]! : null;
    expect(renderFootnotes(definedCell!).text).toContain("Before1");

    const cellOnly = [...table, ...video, "[^a]: First"].join("\n");
    expect(renderFootnotes(splitPullRequestBody(cellOnly).at(-1)!).text).toContain("First");

    // A body made solely of one HTML media table still stubs and numbers footnotes in its cells.
    const tableOnly = [
      ...table,
      "https://example.com/after.mp4\n\nAfter[^b]\n\n[^a]: First\n\n[^b]: Second",
      "",
      "</td></tr>",
      "</table>",
    ].join("\n");
    const tableOnlySegments = splitPullRequestBody(tableOnly);
    const tableOnlyRow = tableOnlySegments[0]?.kind === "table" ? tableOnlySegments[0].rows[0] : [];
    expect(renderFootnotes(tableOnlyRow![0]!.segments[0]!).anchors).toEqual([
      ["user-content-user-content-fnref-a", "#user-content-fn-a"],
    ]);
    expect(renderFootnotes(tableOnlyRow![1]!.segments[1]!).anchors).toEqual([
      ["user-content-user-content-fnref-b", "#user-content-fn-b"],
    ]);
    expect(renderFootnotes(tableOnlySegments.at(-1)!).text).toMatch(/First.*Second/su);

    // GitHub reads a cell with no blank lines as raw HTML, so it cites nothing.
    const raw = ["<table>", "<tr><td>Before[^a]</td><td>", "", ...video, "Then[^a] and[^b]."];
    const rawCell = splitPullRequestBody(
      [...raw, "", "[^a]: First", "", "[^b]: Second"].join("\n"),
    );
    expect(rawCell[0]?.kind === "table" && rawCell[0].rows[0]![0]!.segments[0]).toMatchObject({
      text: "Before[^a]",
    });
    expect(renderFootnotes(rawCell[1]!)).toMatchObject({
      anchors: [
        ["user-content-user-content-fnref-a", "#user-content-fn-a"],
        ["user-content-user-content-fnref-b", "#user-content-fn-b"],
      ],
      text: expect.stringContaining("Then1 and2."),
    });
  });

  it("keeps a media table cell in Markdown after lifted media", () => {
    const cell = (open: string) =>
      [
        `<table>\n<tr><td>${open}https://example.com/demo.mp4\nAfter[^a]\n\n</td></tr>\n</table>`,
        "Then[^b].",
        "[^a]: First",
        "[^b]: Second",
      ].join("\n\n");
    const segments = splitPullRequestBody(cell("\n\n"));
    const after = segments[0]?.kind === "table" ? segments[0].rows[0]![0]!.segments[1]! : null;
    expect(renderFootnotes(after!)).toMatchObject({
      anchors: [["user-content-user-content-fnref-a", "#user-content-fn-a"]],
      text: expect.stringContaining("After1"),
    });
    expect(renderFootnotes(segments[1]!)).toMatchObject({
      anchors: [["user-content-user-content-fnref-b", "#user-content-fn-b"]],
      text: expect.stringContaining("Then2."),
    });
    expect(renderFootnotes(segments[2]!).text).toMatch(/First.*Second/su);

    // Without a blank line the cell stays raw HTML across the video.
    const raw = splitPullRequestBody(cell("\n"));
    expect(renderFootnotes(raw[1]!)).toMatchObject({
      anchors: [["user-content-user-content-fnref-b", "#user-content-fn-b"]],
      text: expect.stringContaining("Then1."),
    });
  });
});

describe("pullRequestCommentPreview", () => {
  it.each([
    ["<!-- hidden -->\n> [!WARNING]\n**Guard** [this](https://example.com).", "Guard this."],
    ["> [!WARNING]\\\n> **Guard** [this](https://example.com).", "Guard this."],
    [
      '<a href="https://example.com"><img src="badge.svg" /></a>\n<strong>Tasks keep the wrong computer</strong>',
      "Tasks keep the wrong computer",
    ],
    [
      ":bulb: *Suggestion:* keep `:bulb:` and :custom_team_icon:",
      "💡 Suggestion: keep :bulb: and :custom_team_icon:",
      "gitlab",
    ],
    ["Guard the null case[^1].\n\n[^1]: Seen in production logs.", "Guard the null case."],
    ['Linux<img src="linux.svg">Windows', "Linux Windows"],
    ['Fixed.<img alt="Screenshot" src="a.png">Done', "Fixed. Screenshot Done"],
    ["Cache holds 10<sup>6</sup> entries, not 106.", "Cache holds 10⁶ entries, not 106."],
    ["Timeout is 10<sup>-3</sup> s; store H<sub>2</sub>O.", "Timeout is 10⁻³ s; store H₂O."],
    ["See note<sup>[2](#n2)</sup> and Q<sup>th</sup>.", "See note2 and Qth."],
    ["- [x] Ran the tests\n- [ ] Update the docs", "[x] Ran the tests [ ] Update the docs"],
  ])("extracts readable text from %s", (body, expected, provider = "github") => {
    expect(pullRequestCommentPreview(body, provider)).toBe(expected);
  });
});
