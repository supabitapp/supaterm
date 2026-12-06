import { describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@supaterm/contracts";
import { mFallback } from "gt-i18n";
import type { M } from "gt-i18n";

import {
  formatThreadLink,
  guessThreadLinkRef,
  parseThreadLinkHref,
  relabelThreadLinks,
  replaceThreadLinks,
  threadLinkCandidates,
  threadLinkRefs,
} from "./threadLinks.ts";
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
  const english = mFallback(encodedMsg, options);
  return (
    english === "Thread no longer available" ? "スレッドは利用できなくなりました" : english
  ) as typeof english;
};

describe("thread link destinations", () => {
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
  });

  it("rejects other links and an empty id", () => {
    expect(parseThreadLinkHref("https://supaterm.com")).toBeNull();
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

  it("writes a titleless autolink that opens that exact thread", () => {
    const link = formatThreadLink(ref("env-1", "thread:delegated-task:mcp%3A1"));
    expect(link).toBe("<supaterm-thread://v2/env-1/thread:delegated-task:mcp%3A1>");
    expect(parseThreadLinkHref(link.slice(1, -1))).toEqual(
      ref("env-1", "thread:delegated-task:mcp%3A1"),
    );
  });
});
