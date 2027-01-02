import { describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { mSource } from "gt-i18n";
import type { Nodes } from "mdast";
import remarkParse from "remark-parse";
import { unified } from "unified";
import type { M } from "gt-i18n";

import {
  autolinkBareThreads,
  bareThreadLinkHref,
  formatThreadLink,
  guessThreadLinkRef,
  parseThreadLinkHref,
  relabelThreadLinks,
  replaceThreadLinks,
  threadLinkCandidates,
  threadLinkLabelText,
  threadLinkRefs,
} from "./threadLinks.ts";
import { parseMarkdownWithMath } from "./markdownMath.ts";
import { relabelThreadLinks as relabelTranslatedThreadLinks } from "./threadLinksCopy.ts";

const ref = (environmentId: string, threadId = "chat-1") => ({
  environmentId: EnvironmentId.make(environmentId),
  threadId: ThreadId.make(threadId),
});
const v1 = (threadId: string) => ({ environmentId: null, threadId: ThreadId.make(threadId) });
const local = EnvironmentId.make("local");
const titlesIn =
  (titles: Record<string, Record<string, string>>) =>
  ({ environmentId, threadId }: ScopedThreadRef) =>
    titles[environmentId]?.[threadId];
const japanese: M = (encodedMsg, options) => {
  const english = mSource(encodedMsg, options);
  return (
    english === "Thread no longer available" ? "スレッドは利用できなくなりました" : english
  ) as typeof english;
};

describe("thread link destinations", () => {
  it("recognizes a thread route only on an app origin", () => {
    const origins = ["https://example.test:8443/"];
    const uuid = "0b9f6c1e-3d52-4c7a-9e18-5f2a7d40c6b3";
    expect(parseThreadLinkHref(`https://example.test:8443/${uuid}/chat%2F1`, origins)).toEqual(
      ref(uuid, "chat/1"),
    );
    expect(parseThreadLinkHref(`https://example.test/${uuid}/chat`, origins)).toBeNull();
    for (const path of [
      "settings/general",
      "api/status",
      "build-shelf/Reader-a1b2.apk",
      "build-shelf/manual",
      `${uuid}/b/c`,
      `${uuid}/%zz`,
      `${uuid}/b?prompt=x`,
      `${uuid}/b#x`,
    ]) {
      expect(parseThreadLinkHref("https://example.test:8443/" + path, origins)).toBeNull();
    }
  });

  it("names a v1 link's thread in the message's environment, as written and then decoded", () => {
    expect(threadLinkCandidates(v1("provider%3A1"), local)).toEqual([
      ref("local", "provider%3A1"),
      ref("local", "provider:1"),
    ]);
  });

  it("opens a v2 link only in its own environment", () => {
    const there = ref("there", "a%3A1");
    expect(threadLinkCandidates(there, local)).toEqual([there, ref("there", "a:1")]);
    expect(guessThreadLinkRef(there, [ref("elsewhere", "a%3A1"), ref("elsewhere", "a:1")])).toBe(
      null,
    );
  });
});

describe("thread links", () => {
  it("takes the ids verbatim, percent escapes included", () => {
    expect(parseThreadLinkHref("supaterm-thread://v1/mcp:1234")).toEqual(v1("mcp:1234"));
    expect(parseThreadLinkHref("supaterm-thread://v1/thread:delegated-task:mcp%3A1")).toEqual(
      v1("thread:delegated-task:mcp%3A1"),
    );
    expect(parseThreadLinkHref("supaterm-thread://v2/env-1/thread:a/b%3A1")).toEqual(
      ref("env-1", "thread:a/b%3A1"),
    );
    expect(
      parseThreadLinkHref("https://app.supaterm.com/env-1/mcp%3A1#at=https://box.test:4433", [
        "https://app.supaterm.com",
      ]),
    ).toEqual(ref("env-1", "mcp:1"));
  });

  it("rejects other links and an empty id", () => {
    expect(parseThreadLinkHref("https://supaterm.com")).toBeNull();
    expect(
      parseThreadLinkHref("https://app.supaterm.com/env-1/mcp%3A1?prompt=go", [
        "https://app.supaterm.com",
      ]),
    ).toBeNull();
    expect(parseThreadLinkHref("https://app.supaterm.com/env-1/mcp%3A1")).toBeNull();
    expect(parseThreadLinkHref("supaterm-thread://v1/")).toBeNull();
    expect(parseThreadLinkHref("supaterm-thread://v1/ ")).toBeNull();
    expect(parseThreadLinkHref("supaterm-thread://v2/env-1")).toBeNull();
    expect(parseThreadLinkHref("supaterm-thread://v2/env-1/")).toBeNull();
    expect(parseThreadLinkHref("supaterm-thread://v2//chat-1")).toBeNull();
  });

  it("titles a v2 link from its own environment and writes it with that title", () => {
    const title = titlesIn({ local: { t1: "Here" }, there: { t1: "There" } });
    expect(
      relabelThreadLinks(
        "<supaterm-thread://v2/there/t1> and [old](supaterm-thread://v2/local/t1)",
        local,
        title,
      ),
    ).toBe("[There](supaterm-thread://v2/there/t1) and [Here](supaterm-thread://v2/local/t1)");
  });

  it("recognizes bare thread URIs in prose without linking code or parts of other URLs", () => {
    const thread = ref("env-1", "thread:mcp:ns:review(1):0");
    expect(threadLinkRefs(bareThreadLinkHref(thread), local)).toContainEqual(thread);
    expect(threadLinkRefs(`supaterm-thread://v2/env-1/${thread.threadId}`, local)).toEqual([]);

    const emphasized = ref("env-1", "thread:mcp:ns:_review_:0");
    expect(threadLinkRefs(`See ${bareThreadLinkHref(emphasized)} for details.`, local)).toEqual([
      emphasized,
    ]);

    const uri = "supaterm-thread://v2/env-1/thread:a/b.2";
    expect(threadLinkRefs(`_${uri}_ and ${uri}_`, local)).toEqual([
      ref("env-1", "thread:a/b.2"),
      ref("env-1", "thread:a/b.2_"),
    ]);
    expect(threadLinkRefs(`See (${uri}), then supaterm-thread://v1/task:1.`, local)).toEqual([
      ref("env-1", "thread:a/b.2"),
      ref("local", "task:1"),
    ]);
    expect(replaceThreadLinks(`See(${uri})`, () => "linked")).toBe("See(linked)");
    expect(replaceThreadLinks(String.raw`See supaterm-thread://v1/t1\!`, () => "linked")).toBe(
      String.raw`See linked\!`,
    );
    const examples = [
      "`" + uri + "`",
      `[${uri}](https://example.org)`,
      `[docs](https://example.org "${uri}")`,
      `[example](${uri} "a title")`,
      `\\[example](${uri}) and \\<${uri}>`,
      `<a href="https://example.org">${uri}</a>`,
      `<!-- ${uri} -->`,
      `https://example.org/?next=${uri}`,
      `https://example.org/?next=(${uri})`,
      `https://example.org/redirect(${uri})`,
      `${uri}?next=other`,
      String.raw`${uri}\?next=other`,
      String.raw`https://example.org/?next=${uri}\!`,
      "supaterm-thread://v2/missing",
      "supaterm-thread://v2//invalid",
      "other-supaterm-thread://v2/env/id",
      "```",
      uri,
      "```",
    ].join("\n");
    expect(threadLinkRefs(examples, local)).toEqual([]);
    expect(autolinkBareThreads(`${examples}\n\nSee (${uri}) and [label](${uri})`)).toBe(
      `${examples}\n\nSee (<${uri}>) and [label](${uri})`,
    );
    const reference = `[reference ${uri}][site]`;
    expect(threadLinkRefs(reference, local)).toEqual([ref("env-1", "thread:a/b.2")]);
    expect(
      threadLinkRefs(
        `${examples}\n${reference}\n\n[site]: https://example.org\n[unused]: ${uri}`,
        local,
      ),
    ).toEqual([]);
  });

  it("rewrites only the parser's link ranges and passes the authored label to the caller", () => {
    const label = "Release [draft] `a](b)`";
    const source = `\uFEFF> **[\u2605 ${label}]( <supaterm-thread://v2/env/task(a)> )**\r\n> (supaterm-thread://v1/a_b).\r\n`;
    expect(replaceThreadLinks(source, (link, text) => `{${text ?? link.threadId}}`)).toBe(
      `\uFEFF> **{\u2605 ${label}}**\r\n> ({a_b}).\r\n`,
    );
    expect(threadLinkRefs(String.raw`[a](supaterm-thread://v1/foo\(a\)&amp;b)`, local)).toEqual([
      ref("local", "foo(a)&amp;b"),
    ]);
  });

  it("turns a v2 link it cannot resolve into plain text, never the raw link", () => {
    expect(
      relabelThreadLinks(
        "<supaterm-thread://v2/there/t1>, <supaterm-thread://v2/local/t1>, [Old title](supaterm-thread://v2/there/t1)",
        local,
        () => undefined,
      ),
    ).toBe("Thread on another machine, Thread no longer available, Old title");
    expect(relabelThreadLinks("[Old](supaterm-thread://v1/t1)", local, () => undefined)).toBe(
      "[Old](supaterm-thread://v1/t1)",
    );
    expect(
      relabelTranslatedThreadLinks(
        "See <supaterm-thread://v1/gone>",
        local,
        () => undefined,
        japanese,
      ),
    ).toBe("See スレッドは利用できなくなりました");
  });

  it("shows a title with square brackets as written", () => {
    const relabeled = relabelThreadLinks(
      "See <supaterm-thread://v2/local/t1>",
      local,
      () => "[Project] Set up API key",
    );
    const text = (node: Nodes): string =>
      "value" in node ? node.value : "children" in node ? node.children.map(text).join("") : "";
    const links: string[] = [];
    const visit = (node: Nodes) => {
      if (node.type === "link") links.push(text(node));
      else if ("children" in node) node.children.forEach(visit);
    };
    visit(unified().use(remarkParse).parse(relabeled));
    expect(links).toEqual(["[Project] Set up API key"]);
  });

  it("leaves links inside code spans and fences as written", () => {
    const markdown = [
      "Live [old](supaterm-thread://v1/t1), literal `[old](supaterm-thread://v1/t1)`.",
      "```md",
      "<supaterm-thread://v2/local/t1>",
      "```",
      "After <supaterm-thread://v2/local/t1>",
    ].join("\n");
    expect(relabelThreadLinks(markdown, local, () => "New")).toBe(
      [
        "Live [New](supaterm-thread://v1/t1), literal `[old](supaterm-thread://v1/t1)`.",
        "```md",
        "<supaterm-thread://v2/local/t1>",
        "```",
        "After [New](supaterm-thread://v2/local/t1)",
      ].join("\n"),
    );
    const nested = [
      "> > ```md",
      ">> <supaterm-thread://v2/local/t1>",
      ">>```",
      "> > <supaterm-thread://v2/local/t1>",
    ];
    expect(relabelThreadLinks(nested.join("\n"), local, () => "New")).toBe(
      [...nested.slice(0, 3), "> > [New](supaterm-thread://v2/local/t1)"].join("\n"),
    );
    const deepNested = "> > > > > ```\n> > > > > <supaterm-thread://v2/local/t1> ```";
    expect(relabelThreadLinks(deepNested, local, () => "New")).toBe(deepNested);
    const labels: Array<string | undefined> = [];
    const separated = "[Label\u2028> > example](supaterm-thread://v1/t1)";
    expect(replaceThreadLinks(separated, (_link, label) => void labels.push(label))).toBe(
      separated,
    );
    expect(labels).toEqual(["Label\u2028> > example"]);
    for (const escaped of [
      "\\``<supaterm-thread://v2/env-1/t1>`",
      "\\```<supaterm-thread://v2/env-1/t1>``",
    ]) {
      expect(threadLinkRefs(escaped, local)).toEqual([]);
    }
    const indented =
      "    <supaterm-thread://v2/local/demo>\n\nSee <supaterm-thread://v2/local/prose>";
    expect(threadLinkRefs(indented, local)).toEqual([ref("local", "prose")]);
    expect(relabelThreadLinks(indented, local, () => "New")).toBe(
      "    <supaterm-thread://v2/local/demo>\n\nSee [New](supaterm-thread://v2/local/prose)",
    );
    expect(relabelThreadLinks("\t<supaterm-thread://v2/local/demo>", local, () => "New")).toBe(
      "\t<supaterm-thread://v2/local/demo>",
    );
    expect(relabelThreadLinks(">     <supaterm-thread://v2/local/demo>", local, () => "New")).toBe(
      ">     <supaterm-thread://v2/local/demo>",
    );
    expect(
      relabelThreadLinks("Intro\n    <supaterm-thread://v2/local/prose>", local, () => "New"),
    ).toBe("Intro\n    [New](supaterm-thread://v2/local/prose)");
    for (const eol of ["\n", "\r\n", "\r"]) {
      const unclosed = `Open \`tick${eol}${eol}See <supaterm-thread://v2/local/t1> \``;
      expect(threadLinkRefs(unclosed, local)).toEqual([ref("local", "t1")]);
      const closed = `Open \`tick${eol}See <supaterm-thread://v2/local/t1> \``;
      expect(threadLinkRefs(closed, local)).toEqual([]);
    }
    // Code spans and autolinks bind tighter than link brackets.
    for (const literal of [
      "See [label `](supaterm-thread://v2/local/t1)`",
      "[see <https://example.com/a](supaterm-thread://v2/local/t1)>",
    ]) {
      expect(relabelThreadLinks(literal, local, () => "New")).toBe(literal);
    }
    expect(
      relabelThreadLinks(
        "Note [x `a](b)` see <supaterm-thread://v2/local/t1> in `src/app.ts`",
        local,
        () => "New",
      ),
    ).toBe("Note [x `a](b)` see [New](supaterm-thread://v2/local/t1) in `src/app.ts`");
  });

  it("reads fences next to lists as Markdown does", () => {
    const link = (id: string) => `<supaterm-thread://v2/local/${id}>`;
    const refs = (lines: string[]) =>
      threadLinkRefs(lines.join("\n"), local).map(({ threadId }) => threadId);
    expect(refs(["- See " + link("item"), "```", link("code"), "```", link("after")])).toEqual([
      "item",
      "after",
    ]);
    // A list item's own fence ends with the item, so the next column-one fence opens new code.
    expect(refs(["- ```", "  " + link("code"), link("prose"), "```", link("late")])).toEqual([
      "prose",
    ]);
    // An HTML block runs to the next blank line and takes the first fence marker with it.
    expect(refs(["<div>", "```", "</div>", "", "- " + link("item"), "```", link("code")])).toEqual([
      "item",
    ]);
  });

  it("lists the threads a message's links can name, outside code", () => {
    expect(
      threadLinkRefs(
        "<supaterm-thread://v2/there/t1> [a](supaterm-thread://v1/t%3A2) `<supaterm-thread://v2/code/supaterm>`",
        local,
      ),
    ).toEqual([ref("there", "t1"), ref("local", "t%3A2"), ref("local", "t:2")]);
  });

  it("lists a message's thread links on runtimes whose matchAll omits named groups, such as Hermes", () => {
    const matchAll = String.prototype.matchAll;
    using _hermes = vi.spyOn(String.prototype, "matchAll").mockImplementation(function (
      this: string,
      regexp: RegExp,
    ) {
      return matchAll.call(this, regexp).map((match) => {
        delete match.groups;
        return match;
      });
    });
    expect(
      threadLinkRefs("<supaterm-thread://v2/local/t1> [a](supaterm-thread://v2/there/t2)", local),
    ).toEqual([ref("local", "t1"), ref("there", "t2")]);
  });

  it("keeps a title's backslashes and markup characters as written", () => {
    const title = String.raw`C:\*draft [x] snake\_case *em* C:\draft*notes*&copy;[x]`;
    const link = String.raw`[C:&#92;&#42;draft \[x\] snake\\\_case \*em\* C:&#92;draft&#42;notes&#42;&#38;copy;&#91;x&#93;](supaterm-thread://v2/there/t1)`;
    expect(formatThreadLink(ref("there", "t1"), title)).toBe(link);
    expect(threadLinkLabelText(link.slice(1, link.indexOf("](")))).toBe(title);
    expect(threadLinkRefs(link, local)).toEqual([ref("there", "t1")]);
    expect(relabelThreadLinks("<supaterm-thread://v2/there/t1>", local, () => title)).toBe(link);
    expect(relabelThreadLinks(link, local, () => title)).toBe(link);
  });

  it("keeps a title's pipes and dollar signs literal in a table cell with math on", () => {
    const title = "Audit | Fix $x + 1$ bug";
    const link = formatThreadLink(ref("there", "t1"), title);
    const table = parseMarkdownWithMath(`| Thread | Status |\n| --- | --- |\n| ${link} | done |`);
    expect(table.children[0]).toMatchObject({
      type: "table",
      children: [
        {},
        {
          children: [
            { children: [{ type: "link", children: [{ type: "text", value: title }] }] },
            { children: [{ type: "text", value: "done" }] },
          ],
        },
      ],
    });
    expect(threadLinkLabelText(link.slice(1, link.indexOf("](")))).toBe(title);
  });

  it("keeps a link whose title ends a drive path with a backslash", () => {
    for (const title of ["C:\\draft\\", "C:\\", "C:\\*draft\\"]) {
      const link = relabelThreadLinks("<supaterm-thread://v2/there/t1>", local, () => title);
      expect(threadLinkRefs(link, local)).toEqual([ref("there", "t1")]);
      expect(threadLinkLabelText(link.slice(1, link.lastIndexOf("](")))).toBe(title);
    }
  });

  it("escapes a written label once when it stands in for the title", () => {
    const written = String.raw`[\*draft\* \[Data\] back\\slash](supaterm-thread://v2/there/t1)`;
    expect(relabelThreadLinks(written, local, () => "")).toBe(written);
  });

  it("reads a written label as the text it shows when it stands in for the title", () => {
    const title = (_ref: ScopedThreadRef, label: string | undefined) => label;
    expect(
      relabelTranslatedThreadLinks(
        "[R&amp;D *notes* `v2`](supaterm-thread://v2/there/t1)",
        local,
        title,
      ),
    ).toBe("[R\\&D notes v2](supaterm-thread://v2/there/t1)");
    expect(
      relabelTranslatedThreadLinks("[# Plan](supaterm-thread://v2/there/t1)", local, title),
    ).toBe("[# Plan](supaterm-thread://v2/there/t1)");
    expect(
      relabelTranslatedThreadLinks(
        "[first\\\nsecond](supaterm-thread://v2/there/t1)",
        local,
        title,
      ),
    ).toBe("[first second](supaterm-thread://v2/there/t1)");
    expect(
      relabelTranslatedThreadLinks(
        "[![Logo](logo.png)](supaterm-thread://v2/there/t1)",
        local,
        title,
      ),
    ).toBe("[Logo](supaterm-thread://v2/there/t1)");
  });

  it("writes a titleless autolink that opens that exact thread", () => {
    const link = formatThreadLink(ref("env-1", "thread:delegated-task:mcp%3A1"));
    expect(link).toBe("<supaterm-thread://v2/env-1/thread:delegated-task:mcp%3A1>");
    expect(parseThreadLinkHref(link.slice(1, -1))).toEqual(
      ref("env-1", "thread:delegated-task:mcp%3A1"),
    );
  });
});

it("resolves thread links after script punctuation that ends another URL", () => {
  const title = titlesIn({ e1: { t1: "One", t2: "Two", "thread:_review_:0": "Review" } });
  const relabel = (markdown: string) => relabelThreadLinks(markdown, local, title);
  const one = "supaterm-thread://v2/e1/t1";
  const two = "supaterm-thread://v2/e1/t2";
  for (const [source, expected] of [
    [
      `请看${one}、${two}。`,
      "请看[One](supaterm-thread://v2/e1/t1)、[Two](supaterm-thread://v2/e1/t2)。",
    ],
    [
      `见www.example.com/a.b（${two}）`,
      "见www.example.com/a.b（[Two](supaterm-thread://v2/e1/t2)）",
    ],
    [
      `انظر https://example.com،${two}؟`,
      "انظر https://example.com،[Two](supaterm-thread://v2/e1/t2)؟",
    ],
    [
      `**https://example.com**、${two}`,
      "**https://example.com**、[Two](supaterm-thread://v2/e1/t2)",
    ],
    [
      "https://example.com、supaterm-thread://v2/e1/thread:_review_:0。",
      "https://example.com、[Review](supaterm-thread://v2/e1/thread:_review_:0)。",
    ],
    // A definition switches to the full document grammar.
    [
      `> https://example.com、${two}\n\n[ref]: https://example.org`,
      "> https://example.com、[Two](supaterm-thread://v2/e1/t2)\n\n[ref]: https://example.org",
    ],
  ] as const) {
    expect(relabel(source)).toBe(expected);
  }
  // Code stays as written. Renderers keep a non-ASCII URL whole, so a link inside it stays too.
  for (const source of [`https://example.com、\`${two}\``, `https://example.com/中文、${two}。`]) {
    expect(relabel(source)).toBe(source);
  }
});
