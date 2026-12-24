import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { DraftId } from "../draftId";
import type { ThreadRouteTarget } from "../threadRoutes";
import { findPaneByTarget, orderedPanes } from "./layout";
import { isPaneInputOwner } from "./paneScope";
import { closeBackgroundPane, useChatPaneStore } from "./store";

const thread = (id: string) => ({
  kind: "server" as const,
  threadRef: { environmentId: "env" as EnvironmentId, threadId: id as ThreadId },
});
const roomy = { width: 1600, height: 900 };
const store = () => useChatPaneStore.getState();
const layout = () => store().layout!;
const paneOf = (id: string) => findPaneByTarget(layout(), thread(id))!.id;

beforeEach(() => {
  useChatPaneStore.setState({
    layout: null,
    closed: [],
    parkedSideChats: [],
    openToSide: null,
    historyMode: "replace",
  });
});

describe("reconcileRoute", () => {
  it("replaces the focused pane's thread, or focuses the pane already showing it", () => {
    store().reconcileRoute(thread("a"), roomy);
    store().split(layout().focusedPaneId, "right", thread("b"), roomy);
    store().reconcileRoute(thread("a"), roomy);
    expect(layout().focusedPaneId).toBe(paneOf("a"));
    store().reconcileRoute(thread("c"), roomy);
    expect(layout().cells.map((cell) => cell.target)).toEqual([thread("c"), thread("b")]);
  });

  it("opens the next thread beside the focused pane when asked", () => {
    store().reconcileRoute(thread("a"), roomy);
    store().requestOpenToSide("right");
    store().reconcileRoute(thread("b"), roomy);
    expect(orderedPanes(layout()).map((cell) => cell.target)).toEqual([thread("a"), thread("b")]);
    expect(store().openToSide).toBeNull();
    // The request was used up: the next route replaces the focused pane again.
    store().reconcileRoute(thread("c"), roomy);
    expect(layout().cells).toHaveLength(2);
  });

  it("falls back to replacing when there is no room beside the focused pane", () => {
    store().reconcileRoute(thread("a"), roomy);
    store().requestOpenToSide("right");
    store().reconcileRoute(thread("b"), { width: 600, height: 900 });
    expect(layout().cells.map((cell) => cell.target)).toEqual([thread("b")]);
  });
});

describe("closing and reopening", () => {
  it.each([
    thread("b"),
    {
      kind: "linked",
      target: {
        viaEnvironmentId: "env" as EnvironmentId,
        environmentId: "peer" as EnvironmentId,
        threadId: "b" as ThreadId,
      },
    },
  ] satisfies ThreadRouteTarget[])(
    "reopens a closed $kind pane on the edge it sat on",
    (target) => {
      store().reconcileRoute(thread("a"), roomy);
      const opened = store().split(layout().focusedPaneId, "right", target, roomy);
      expect(opened).not.toBeNull();
      expect(store().close(opened!)).toBe(true);
      expect(layout().cells).toHaveLength(1);
      expect(store().reopenClosed(roomy)).toBe(true);
      expect(orderedPanes(layout()).map((cell) => cell.target)).toEqual([thread("a"), target]);
      expect(store().historyMode).toBe("push");
    },
  );

  it.each([
    { target: "x", expected: ["x", "b", "c"] },
    { target: "b", expected: ["a", "b", "c"] },
  ])(
    "undoes close others after the surviving pane navigates to $target",
    ({ target, expected }) => {
      store().reconcileRoute(thread("a"), roomy);
      store().split(layout().focusedPaneId, "right", thread("b"), roomy);
      store().split(paneOf("a"), "bottom", thread("c"), roomy);
      const kept = paneOf("a");
      store().closeOthers(kept);
      expect(layout().cells).toHaveLength(1);
      store().reconcileRoute(thread(target), roomy);
      expect(store().reopenClosed(null)).toBe(true);
      expect(orderedPanes(layout()).map((pane) => pane.target)).toEqual(expected.map(thread));
      expect(paneOf(target)).toBe(kept);
      expect(layout().focusedPaneId).toBe(kept);
    },
  );

  it("does not offer to reopen a thread that disappeared", () => {
    store().reconcileRoute(thread("a"), roomy);
    store().split(layout().focusedPaneId, "right", thread("b"), roomy);
    expect(store().forgetThread(thread("b"))).toBe(true);
    expect(store().closed).toHaveLength(0);
  });

  it("leaves the focused pane to the caller when only background panes may close", () => {
    store().reconcileRoute(thread("a"), roomy);
    store().split(layout().focusedPaneId, "right", thread("b"), roomy);
    const focused = thread("b").threadRef;
    expect(closeBackgroundPane(focused)).toBe(false);
    expect(closeBackgroundPane(thread("a").threadRef)).toBe(true);
  });
});

describe("side chats", () => {
  const targets = () => orderedPanes(layout()).map((cell) => cell.target);
  const two = { width: 790, height: 900 };
  const openSideChat = (parent: string, sideChat: ThreadRouteTarget, workspace = roomy) =>
    store().openSideChat({ parent: thread(parent), sideChat, open: "child" }, workspace);

  it("recovers an unsent side chat after a background fork and a tag filter hide its parent", () => {
    const draft = { kind: "draft" as const, draftId: DraftId.make("draft-s") };
    store().reconcileRoute(thread("b"), roomy);
    store().split(paneOf("b"), "right", thread("a"), roomy);
    openSideChat("a", draft);
    store().focus(paneOf("b"));
    store().retarget(paneOf("a"), thread("fork"));
    expect(targets()).toEqual([thread("b"), thread("fork")]);
    expect(layout().focusedPaneId).toBe(paneOf("b"));

    store().reconcileRoute(thread("a"), two);
    expect(targets()).toEqual([thread("a"), thread("fork")]);
    store().close(paneOf("a"), { remember: false });
    expect(store().closed).toEqual([]);
    store().reconcileRoute(thread("a"), roomy);
    expect(targets()).toEqual([thread("a"), draft]);
  });

  it("reattaches the parent before both siblings from a saved v1 split", () => {
    store().reconcileRoute(thread("a"), roomy);
    openSideChat("a", thread("s"));
    openSideChat("a", thread("t"));
    const cells = layout().cells.map(({ parent, ...cell }) =>
      parent ? { ...cell, sideChatOf: paneOf("a") } : cell,
    );
    const saved = {
      layout: { ...layout(), cells },
      parkedSideChats: [{ parent: thread("a"), sideChats: [thread("t")] }],
      closed: [],
    };
    useChatPaneStore.setState(useChatPaneStore.persist.getOptions().merge!(saved, store()));
    store().close(paneOf("a"));
    expect(targets()).toEqual([thread("s"), thread("t")]);
    store().openSideChat({ parent: thread("a"), sideChat: thread("t"), open: "parent" }, roomy);
    expect(targets()).toEqual([thread("a"), thread("s"), thread("t")]);
    expect(store().parkedSideChats).toEqual([]);
  });

  it("keeps an explicitly closed chat closed after a generic split restored it", () => {
    store().reconcileRoute(thread("a"), roomy);
    openSideChat("a", thread("s"));
    store().reconcileRoute(thread("x"), roomy);
    store().split(paneOf("x"), "bottom", thread("s"), roomy);
    store().close(paneOf("s"));
    store().reconcileRoute(thread("a"), roomy);
    expect(targets()).toEqual([thread("a")]);
  });

  it("does not discard an intervening split when undoing close others", () => {
    store().reconcileRoute(thread("a"), roomy);
    openSideChat("a", thread("s"));
    store().closeOthers(paneOf("a"));
    store().split(paneOf("a"), "right", thread("x"), roomy);
    expect(store().reopenClosed(roomy)).toBe(false);
    expect(targets()).toEqual([thread("a"), thread("x")]);
    store().close(paneOf("x"), { remember: false });
    expect(store().reopenClosed(roomy)).toBe(true);
    expect(targets()).toEqual([thread("a"), thread("s")]);
  });

  it("recovers hidden siblings on undo but never overwrites work when full", () => {
    store().reconcileRoute(thread("a"), roomy);
    openSideChat("a", thread("s"));
    openSideChat("a", thread("t"), two);
    store().closeOthers(paneOf("t"));
    expect(store().parkedSideChats).toHaveLength(0);
    expect(store().reopenClosed(roomy)).toBe(true);
    store().reconcileRoute(thread("x"), roomy);
    store().reconcileRoute(thread("a"), roomy);
    expect(targets()).toEqual([thread("a"), thread("t"), thread("s")]);
    store().close(paneOf("s"));
    store().split(paneOf("t"), "bottom", thread("x"), roomy);
    store().split(paneOf("x"), "right", thread("y"), roomy);
    const before = layout();
    expect(store().reopenClosed(roomy)).toBe(false);
    expect(layout()).toEqual(before);
    expect(store().closed).toHaveLength(1);
  });

  it("leave with their parent from either pane, and come back beside it", () => {
    store().reconcileRoute(thread("a"), roomy);
    openSideChat("a", thread("s"));
    store().reconcileRoute(thread("x"), roomy);
    expect(targets()).toEqual([thread("x")]);
    store().reconcileRoute(thread("a"), roomy);
    expect(targets()).toEqual([thread("a"), thread("s")]);
    expect(layout().focusedPaneId).toBe(paneOf("a"));
    store().focus(paneOf("a"));
    store().reconcileRoute(thread("y"), roomy);
    expect(targets()).toEqual([thread("y")]);
    store().reconcileRoute(thread("a"), roomy);
    expect(targets()).toEqual([thread("a"), thread("s")]);
  });

  it("bring their parent back when the route returns to them", () => {
    store().reconcileRoute(thread("a"), roomy);
    openSideChat("a", thread("s"));
    store().reconcileRoute(thread("x"), roomy);
    store().reconcileRoute(thread("s"), roomy);
    expect(targets()).toEqual([thread("a"), thread("s")]);
    expect(layout().focusedPaneId).toBe(paneOf("s"));
    store().reconcileRoute(thread("x"), roomy);
    store().reconcileRoute(thread("s"), { width: 600, height: 900 });
    expect(targets()).toEqual([thread("s")]);
  });

  it("come back when their parent opens beside another thread", () => {
    store().reconcileRoute(thread("a"), roomy);
    openSideChat("a", thread("s"));
    store().reconcileRoute(thread("x"), roomy);
    store().split(paneOf("x"), "right", thread("a"), roomy);
    expect(targets()).toEqual([thread("x"), thread("a"), thread("s")]);
    store().close(paneOf("a"));
    store().requestOpenToSide("right");
    store().reconcileRoute(thread("a"), roomy);
    expect(targets()).toEqual([thread("x"), thread("a"), thread("s")]);
  });

  it("take the place of their parent's last side chat when there is no room", () => {
    const snug = { width: 1200, height: 900 };
    store().reconcileRoute(thread("a"), snug);
    openSideChat("a", thread("s"));
    openSideChat("a", thread("t"));
    expect(openSideChat("a", thread("u"), snug)).toBe("opened");
    expect(targets()).toEqual([thread("a"), thread("s"), thread("u")]);
    store().reconcileRoute(thread("x"), snug);
    store().reconcileRoute(thread("a"), snug);
    expect(targets()).toEqual([thread("a"), thread("s"), thread("u")]);
    // Swapped back in and then closed, it stays closed when there is room again.
    openSideChat("a", thread("t"), snug);
    store().close(paneOf("t"));
    store().reconcileRoute(thread("x"), roomy);
    store().reconcileRoute(thread("a"), roomy);
    expect(targets()).toEqual([thread("a"), thread("s"), thread("u")]);
  });

  it("stay closed after being brought back from the parent's side chat list", () => {
    store().reconcileRoute(thread("a"), roomy);
    openSideChat("a", thread("s"));
    openSideChat("a", thread("t"), two);
    store().close(paneOf("t"));
    openSideChat("a", thread("s"));
    store().close(paneOf("s"));
    store().reconcileRoute(thread("x"), roomy);
    store().reconcileRoute(thread("a"), roomy);
    expect(targets()).toEqual([thread("a")]);
  });

  it("keep swapped-out chats closed after closing all other panes", () => {
    store().reconcileRoute(thread("a"), roomy);
    openSideChat("a", thread("s"));
    openSideChat("a", thread("t"), two);
    store().closeOthers(paneOf("a"));
    store().reconcileRoute(thread("x"), roomy);
    store().reconcileRoute(thread("a"), roomy);
    expect(targets()).toEqual([thread("a")]);
  });

  it("do not take the place of an unsent side chat, which nothing lists once put away", () => {
    const snug = { width: 1200, height: 900 };
    const draft = { kind: "draft" as const, draftId: DraftId.make("draft-s") };
    store().reconcileRoute(thread("a"), snug);
    openSideChat("a", draft);
    expect(openSideChat("a", thread("u"), two)).toBe("blocked");
    expect(targets()).toEqual([thread("a"), draft]);
  });

  it("come back beside their parent when the route names one put away while it is on screen", () => {
    const snug = { width: 1200, height: 900 };
    store().reconcileRoute(thread("a"), snug);
    openSideChat("a", thread("s"));
    openSideChat("a", thread("t"));
    openSideChat("a", thread("u"), snug);
    store().reconcileRoute(thread("t"), snug);
    expect(targets()).toEqual([thread("a"), thread("s"), thread("t")]);
    expect(layout().focusedPaneId).toBe(paneOf("t"));
    store().reconcileRoute(thread("u"), roomy);
    expect(targets()).toEqual([thread("a"), thread("s"), thread("t"), thread("u")]);
    store().focus(paneOf("a"));
    store().reconcileRoute(thread("x"), roomy);
    expect(targets()).toEqual([thread("x")]);
  });

  it("tie back to their parent when they are already on screen as it returns", () => {
    store().reconcileRoute(thread("a"), roomy);
    openSideChat("a", thread("s"));
    store().reconcileRoute(thread("x"), roomy);
    store().reconcileRoute(thread("s"), { width: 600, height: 900 });
    store().split(paneOf("s"), "right", thread("y"), roomy);
    store().reconcileRoute(thread("a"), roomy);
    store().reconcileRoute(thread("z"), roomy);
    expect(targets()).toEqual([thread("z")]);
  });

  it("keep their tie when their draft becomes a thread, on screen or parked", () => {
    const draft = { kind: "draft" as const, draftId: DraftId.make("draft-s") };
    const draftThread = (draftId: DraftId) =>
      draftId === draft.draftId ? thread("s").threadRef : null;
    store().reconcileRoute(thread("a"), roomy);
    openSideChat("a", draft);
    store().reconcileRoute(thread("s"), roomy, draftThread);
    expect(targets()).toEqual([thread("a"), thread("s")]);
    store().reconcileRoute(thread("x"), roomy);
    store().reconcileRoute(thread("a"), roomy);
    expect(targets()).toEqual([thread("a"), thread("s")]);

    store().reconcileRoute(thread("b"), roomy);
    openSideChat("b", draft);
    store().reconcileRoute(thread("x"), roomy);
    store().promoteParkedDraft(draft.draftId, thread("t").threadRef);
    store().reconcileRoute(thread("b"), roomy);
    expect(targets()).toEqual([thread("b"), thread("t")]);

    const sent = { kind: "draft" as const, draftId: DraftId.make("draft-u") };
    store().reconcileRoute(thread("c"), roomy);
    openSideChat("c", sent);
    store().reconcileRoute(thread("x"), roomy, (draftId) =>
      draftId === sent.draftId ? thread("u").threadRef : null,
    );
    store().reconcileRoute(thread("c"), roomy);
    expect(targets()).toEqual([thread("c"), thread("u")]);
  });

  it("close with their parent and reopen with it, unless nothing else would be left", () => {
    store().reconcileRoute(thread("b"), roomy);
    store().split(paneOf("b"), "right", thread("a"), roomy);
    openSideChat("a", thread("s"));
    store().close(paneOf("a"));
    expect(targets()).toEqual([thread("b")]);
    store().reopenClosed(roomy);
    expect(targets()).toEqual([thread("b"), thread("a"), thread("s")]);
    store().close(paneOf("b"));
    store().close(paneOf("a"));
    expect(targets()).toEqual([thread("s")]);
    store().reopenClosed(roomy);
    store().reconcileRoute(thread("x"), roomy);
    expect(targets()).toEqual([thread("x")]);
  });

  it("restore a side chat above its neighbour when reopening its parent", () => {
    store().reconcileRoute(thread("a"), roomy);
    openSideChat("a", thread("s"));
    store().split(paneOf("s"), "bottom", thread("b"), roomy);
    store().close(paneOf("a"));
    expect(targets()).toEqual([thread("b")]);
    store().reopenClosed(roomy);
    expect(
      orderedPanes(layout()).map(({ column, row, rowSpan }) => [column, row, rowSpan]),
    ).toEqual([
      [0, 0, 2],
      [1, 0, 1],
      [1, 1, 1],
    ]);
    expect(targets()).toEqual([thread("a"), thread("s"), thread("b")]);
  });

  it("stay on screen when their parent's pane closes because the thread is gone", () => {
    store().reconcileRoute(thread("b"), roomy);
    store().split(paneOf("b"), "right", thread("a"), roomy);
    openSideChat("a", thread("s"));
    store().forgetThread(thread("a"));
    expect(targets()).toEqual([thread("b"), thread("s")]);
    expect(store().parkedSideChats).toEqual([]);
  });

  it("let go of a pane that shows another thread", () => {
    store().reconcileRoute(thread("a"), roomy);
    openSideChat("a", thread("s"));
    store().replace(paneOf("s"), thread("x"), roomy);
    store().reconcileRoute(thread("a"), roomy);
    store().reconcileRoute(thread("y"), roomy);
    expect(targets()).toEqual([thread("y"), thread("x")]);
  });

  it("take the whole workspace when promoted, keeping a sibling's unsent draft", () => {
    const draft = { kind: "draft" as const, draftId: DraftId.make("draft-s") };
    store().reconcileRoute(thread("a"), roomy);
    openSideChat("a", draft);
    openSideChat("a", thread("t"));
    store().promoteSideChat(thread("t").threadRef);
    expect(targets()).toEqual([thread("t")]);
    store().reconcileRoute(thread("a"), roomy);
    expect(targets()).toEqual([thread("a"), draft]);
    store().reconcileRoute(thread("t"), roomy);
    expect(store().reopenClosed(roomy)).toBe(true);
    expect(targets()).toEqual([thread("a"), draft, thread("t")]);
  });

  it("stay away once promoted, wherever they were", () => {
    store().reconcileRoute(thread("a"), roomy);
    openSideChat("a", thread("s"));
    openSideChat("a", thread("t"));
    store().close(paneOf("t"));
    store().reconcileRoute(thread("x"), roomy);
    store().promoteSideChat(thread("s").threadRef);
    store().promoteSideChat(thread("t").threadRef);
    store().reconcileRoute(thread("a"), roomy);
    expect(targets()).toEqual([thread("a")]);
    store().reopenClosed(roomy);
    store().focus(paneOf("a"));
    store().reconcileRoute(thread("y"), roomy);
    expect(targets()).toEqual([thread("y"), thread("t")]);
  });
});

describe("isPaneInputOwner", () => {
  it("gives window input to every pane outside a split and only the focused pane inside one", () => {
    store().reconcileRoute(thread("a"), roomy);
    const first = layout().focusedPaneId;
    expect(isPaneInputOwner(first)).toBe(true);
    store().split(first, "right", thread("b"), roomy);
    expect(isPaneInputOwner(first)).toBe(false);
    expect(isPaneInputOwner(paneOf("b"))).toBe(true);
    expect(isPaneInputOwner(null)).toBe(true);
  });
});
