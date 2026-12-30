import { MessageId } from "@supaterm/contracts/baseSchemas";
import { messageMatcher } from "@supaterm/shared/paletteSearch";
import { countThreadSearchOccurrences } from "@supaterm/shared/threadSearch";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  attachThreadFindTimeline,
  findForMessageMatch,
  openThreadFind,
  closeThreadFind,
  setThreadFindSelection,
  setThreadFindQuery,
  useThreadFindStore,
} from "./threadFindStore";

const threadKey = "env-1:thread-1";
const findIn = (key: string) => useThreadFindStore.getState().finds.get(key);

function setup() {
  useThreadFindStore.setState({ finds: new Map() });
  const navigate = vi.fn();
  const readPosition = vi.fn(() => ({ entryId: "entry-9", occurrence: 1 }));
  return { navigate, readPosition, timeline: { threadKey, navigate, readPosition } };
}

describe("thread find store", () => {
  it("keeps a selection in its pane until Find opens and updates an open query without refocusing", () => {
    const { timeline, readPosition } = setup();
    const detach = attachThreadFindTimeline(timeline);
    setThreadFindSelection(threadKey, "selected");
    expect(findIn(threadKey)).toBeUndefined();
    openThreadFind("env-1:thread-2");
    closeThreadFind("env-1:thread-2");
    openThreadFind(threadKey);
    expect(findIn(threadKey)).toMatchObject({ query: "selected", focusRequestId: 1 });
    expect(readPosition).toHaveBeenCalledWith("selected");
    setThreadFindSelection(threadKey, "next");
    expect(findIn(threadKey)).toMatchObject({ query: "next", focusRequestId: 1 });
    closeThreadFind(threadKey);
    openThreadFind(threadKey);
    expect(findIn(threadKey)?.query).toBe("");
    detach();
  });

  it("restarts an open query from the viewport of the timeline showing the thread", () => {
    const { navigate, readPosition, timeline } = setup();
    const detach = attachThreadFindTimeline(timeline);
    openThreadFind(threadKey);
    // Opening find is manual navigation; reopening it is not.
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(findIn(threadKey)).toMatchObject({ focusRequestId: 1 });

    setThreadFindQuery(threadKey, " needle ");
    expect(readPosition).toHaveBeenLastCalledWith("needle");
    // Opening again refocuses and restarts the search from where the viewport is.
    openThreadFind(threadKey);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(findIn(threadKey)).toMatchObject({
      query: " needle ",
      focusRequestId: 2,
      start: { entryId: "entry-9", occurrence: 1 },
      navigationId: 2,
      requestId: 2,
    });
    detach();
  });
});

describe("findForMessageMatch", () => {
  it("keeps the last word's decomposed accent in the find a phrase result opens", () => {
    const find = findForMessageMatch({ snippet: "Le Cafe\u0301 ouvert" }, "le cafe");
    expect(find.query).toBe("Le Cafe\u0301");
    expect(countThreadSearchOccurrences("le cafeteria", find.query)).toBe(0);
    const phrase = "First deploy the test build. Then deploy Café after approval.";
    expect(findForMessageMatch({ snippet: phrase }, "deploy cafe").query).toBe("deploy Café");
    // The snippet joins paragraphs that find searches apart, so it opens on a word instead.
    const parted = { snippet: "The alpha bravo update", quality: 1.1 };
    expect(findForMessageMatch(parted, "alpha bravo").query).toBe("alpha");
  });

  it("opens on the whole word, else a word start, not an earlier hit inside a word", () => {
    for (const before of ["auto", "e\u0301"]) {
      const find = findForMessageMatch({ snippet: `${before}resume, then Résumé` }, "resume");
      expect(find.query).toBe("Résumé");
    }
    expect(
      findForMessageMatch({ snippet: "Check autoresume before résumés" }, "resume").query,
    ).toBe("résumé");
  });

  it("opens on the longest word the snippet shows when it ends before the longest", () => {
    // "configuración" follows past the snippet's end, and find cannot match it unaccented.
    const cut = "Please fix the sidebar…";
    expect(findForMessageMatch({ snippet: cut }, "fix configuracion").query).toBe("fix");
    expect(findForMessageMatch({ snippet: cut }, "fix sidebar").query).toBe("sidebar");
  });

  it("opens on a word of an exact phrase the snippet shows with Markdown marks", () => {
    const formatted = { snippet: "A test: run _vp_ test first" };
    const messageId = MessageId.make("message-formatted");
    const find = findForMessageMatch({ ...formatted, messageId }, '"run vp test"');
    expect(find.query).toBe("test");
    expect(find.start?.near?.before).toBe("A test: run _vp_ ");
    const literal = { snippet: "Then call **kwargs" };
    expect(findForMessageMatch(literal, '"call **kwargs"').query).toBe("call **kwargs");
  });

  it("keeps touching hits of an unquoted query apart, so find keeps the query as typed", () => {
    for (const [snippet, query, occurrences] of [
      ["errorerror, then error.", "error", 3],
      ["waiting...... done...", "...", 3],
    ] as const) {
      const match = messageMatcher(query)(snippet)!;
      const find = findForMessageMatch({ snippet, quality: match.quality }, query);
      expect(find.query).toBe(query);
      expect(countThreadSearchOccurrences(snippet, find.query)).toBe(occurrences);
    }
  });

  it("starts at the snippet's hit, which the message can hold earlier too", () => {
    const messageId = MessageId.make("message-1");
    const snippet = "…offer décafé, then café with dessert.";
    expect(findForMessageMatch({ snippet, messageId }, "cafe")).toEqual({
      query: "café",
      start: {
        entryId: messageId,
        occurrence: 0,
        near: { before: "…offer décafé, then ", after: " with dessert." },
      },
    });
  });
});
