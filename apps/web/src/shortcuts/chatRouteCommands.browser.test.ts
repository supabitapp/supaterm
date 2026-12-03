import { EnvironmentId, ProjectId } from "@supaterm/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vite-plus/test";

import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { type PreviewAction, subscribePreviewAction } from "../components/preview/previewActionBus";
import { isMacPlatform } from "../lib/utils";
import { useThreadSelectionStore } from "../threadSelectionStore";
import { installChatRouteCommands } from "./chatRouteCommands";
import { hasCommandForKeyDown, runCommand } from "./dispatcher";

vi.mock("../state/session", async (original) => ({
  ...(await original<typeof import("../state/session")>()),
  readEnvironmentScope: () => true,
}));

type Match = {
  readonly routeId: string;
  readonly pathname: string;
  readonly params?: Record<string, string>;
};

function routerAt(matches: Match[], historyIndex = 0) {
  const locationOf = (next: Match[]) => ({
    pathname: next.at(-1)?.pathname ?? "/",
    state: { __TSR_index: historyIndex },
  });
  const state = {
    matches: matches.map((match) => ({ ...match, params: match.params ?? {} })),
    location: locationOf(matches),
  };
  const routerNavigate = vi.fn(async () => {});
  return {
    router: { state, navigate: routerNavigate } as unknown as AnyRouter,
    routerNavigate,
    navigate: (next: Match[]) => {
      state.matches = next.map((match) => ({ ...match, params: match.params ?? {} }));
      state.location = locationOf(next);
    },
  };
}

const CHAT: Match[] = [
  { routeId: "__root__", pathname: "/" },
  { routeId: "/_chat", pathname: "/" },
];

function pressEscape(): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key: "Escape", cancelable: true, bubbles: true });
  window.dispatchEvent(event);
  return event;
}

function pressMod(key: string): KeyboardEvent {
  const mac = isMacPlatform(navigator.platform);
  const event = new KeyboardEvent("keydown", {
    key,
    metaKey: mac,
    ctrlKey: !mac,
    cancelable: true,
    bubbles: true,
  });
  document.activeElement?.dispatchEvent(event);
  return event;
}

function addPane(name: string, clicked: string[]): HTMLElement {
  const pane = document.createElement("div");
  pane.dataset.chatPane = "";
  const trigger = document.createElement("button");
  trigger.dataset.draftProjectTrigger = "";
  trigger.addEventListener("click", () => clicked.push(name));
  pane.append(trigger);
  document.body.append(pane);
  return pane;
}

function selectThread(threadKey: string) {
  useThreadSelectionStore.getState().clearSelection();
  useThreadSelectionStore.getState().toggleThread(threadKey);
}

describe("chat route commands", () => {
  it("clears a selection made after install, reading the store at keypress time", () => {
    const { router } = routerAt(CHAT);
    using stack = new DisposableStack();
    stack.defer(installChatRouteCommands(router));
    stack.defer(() => useThreadSelectionStore.getState().clearSelection());

    selectThread("env:thread-1");
    const event = pressEscape();

    expect(event.defaultPrevented).toBe(true);
    expect(useThreadSelectionStore.getState().selectedThreadKeys.size).toBe(0);
    // With nothing selected, Escape is left for other handlers.
    expect(pressEscape().defaultPrevented).toBe(false);
  });

  it("leaves the pull requests page on an Escape nothing else took, a selection first", () => {
    const { router, routerNavigate } = routerAt([
      ...CHAT,
      { routeId: "/_chat/pull-requests", pathname: "/pull-requests" },
    ]);
    using stack = new DisposableStack();
    stack.defer(installChatRouteCommands(router));
    stack.defer(() => useThreadSelectionStore.getState().clearSelection());
    const dialog = document.createElement("div");
    dialog.addEventListener("keydown", (event) => event.preventDefault());
    document.body.append(dialog);
    stack.defer(() => dialog.remove());

    dialog.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", cancelable: true, bubbles: true }),
    );
    selectThread("env:thread-1");
    pressEscape();
    expect(useThreadSelectionStore.getState().selectedThreadKeys.size).toBe(0);
    expect(routerNavigate).not.toHaveBeenCalled();

    expect(pressEscape().defaultPrevented).toBe(true);
    expect(routerNavigate).toHaveBeenCalledWith({ to: "/" });
  });

  it("stays out of the way off the chat route and under modal pages", () => {
    const { router, navigate } = routerAt([{ routeId: "__root__", pathname: "/pair" }]);
    using stack = new DisposableStack();
    stack.defer(installChatRouteCommands(router));
    stack.defer(() => useThreadSelectionStore.getState().clearSelection());
    selectThread("env:thread-1");

    expect(pressEscape().defaultPrevented).toBe(false);

    navigate([...CHAT, { routeId: "/_chat/settings", pathname: "/settings" }]);
    expect(pressEscape().defaultPrevented).toBe(false);
    expect(useThreadSelectionStore.getState().selectedThreadKeys.size).toBe(1);

    navigate(CHAT);
    expect(pressEscape().defaultPrevented).toBe(true);
  });

  it("opens the project picker of the split pane focused when the key is pressed", () => {
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    const { router } = routerAt(CHAT);
    const clicked: string[] = [];
    const left = addPane("left", clicked);
    const right = addPane("right", clicked);
    using stack = new DisposableStack();
    stack.defer(installChatRouteCommands(router));
    stack.defer(() => {
      left.remove();
      right.remove();
    });
    const pressProjectPicker = () =>
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: ".", ctrlKey: true, cancelable: true, bubbles: true }),
      );

    right.dataset.focused = "true";
    pressProjectPicker();
    delete right.dataset.focused;
    left.dataset.focused = "true";
    pressProjectPicker();

    expect(clicked).toEqual(["right", "left"]);
  });

  it("claims only keys bound to its own commands, so a focused composer keeps the rest", () => {
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    const { router } = routerAt(CHAT);
    using stack = new DisposableStack();
    stack.defer(installChatRouteCommands(router));
    const keydown = (key: string) => new KeyboardEvent("keydown", { key, ctrlKey: true });

    expect(hasCommandForKeyDown(keydown("."))).toBe(true);
    expect(hasCommandForKeyDown(keydown("b"))).toBe(false);
  });

  it("runs preview commands on a draft thread, in the draft's environment", () => {
    const draftId = DraftId.make("draft-1");
    useComposerDraftStore
      .getState()
      .setProjectDraftThreadId(
        { environmentId: EnvironmentId.make("local"), projectId: ProjectId.make("active") },
        draftId,
      );
    const { router } = routerAt([
      ...CHAT,
      { routeId: "/_chat/draft/$draftId", pathname: `/draft/${draftId}`, params: { draftId } },
    ]);
    using stack = new DisposableStack();
    stack.defer(() => useComposerDraftStore.getState().clearDraftThread(draftId));
    stack.defer(installChatRouteCommands(router));
    const actions: PreviewAction[] = [];
    stack.defer(subscribePreviewAction((action) => actions.push(action)));

    runCommand("preview.find", "menu");
    runCommand("preview.refresh", "menu");
    runCommand("preview.focusUrl", "menu");

    expect(actions).toEqual(["find", "refresh", "focus-url"]);
  });

  it("leaves zoom keys to the app unless the focused right panel shows a browser", () => {
    const { router } = routerAt(CHAT);
    using stack = new DisposableStack();
    stack.defer(installChatRouteCommands(router));
    const panel = document.createElement("div");
    panel.setAttribute("data-preview-panel-mode", "inline");
    const pullRequestTab = document.createElement("button");
    panel.append(pullRequestTab);
    document.body.append(panel);
    stack.defer(() => panel.remove());
    pullRequestTab.focus();

    for (const key of ["=", "+", "-", "0"]) expect(pressMod(key).defaultPrevented).toBe(false);

    const browser = document.createElement("div");
    browser.setAttribute("data-preview-view", "");
    panel.append(browser);
    for (const key of ["=", "+", "-", "0"]) expect(pressMod(key).defaultPrevented).toBe(true);
  });

  it("leaves find to the browser on a chat route without a thread", () => {
    const { router } = routerAt([
      ...CHAT,
      { routeId: "/_chat/pull-requests", pathname: "/pull-requests" },
    ]);
    using stack = new DisposableStack();
    stack.defer(installChatRouteCommands(router));
    const actions: PreviewAction[] = [];
    stack.defer(subscribePreviewAction((action) => actions.push(action)));
    const panel = document.createElement("div");
    panel.setAttribute("data-preview-panel-mode", "inline");
    const tab = document.createElement("button");
    panel.append(tab);
    document.body.append(panel);
    stack.defer(() => panel.remove());
    tab.focus();

    expect(pressMod("f").defaultPrevented).toBe(false);
    expect(actions).toEqual([]);
  });

  it("leaves Find unclaimed on Diff but routes it to Files and Browser on a thread", () => {
    const { router } = routerAt([
      ...CHAT,
      {
        routeId: "/_chat/$environmentId/$threadId",
        pathname: "/local/thread-1",
        params: { environmentId: "local", threadId: "thread-1" },
      },
    ]);
    using stack = new DisposableStack();
    stack.defer(installChatRouteCommands(router));
    const actions: PreviewAction[] = [];
    stack.defer(subscribePreviewAction((action) => actions.push(action)));
    const panel = document.createElement("div");
    panel.setAttribute("data-preview-panel-mode", "inline");
    const tab = document.createElement("button");
    tab.textContent = "Diff";
    const files = document.createElement("div");
    files.setAttribute("data-panel-find-responder", "");
    files.hidden = true;
    panel.append(tab, files);
    document.body.append(panel);
    stack.defer(() => panel.remove());
    tab.focus();

    expect(pressMod("f").defaultPrevented).toBe(false);
    expect(actions).toEqual([]);

    tab.textContent = "Files";
    files.hidden = false;
    expect(pressMod("f").defaultPrevented).toBe(true);
    expect(actions.splice(0)).toEqual(["find"]);

    files.hidden = true;
    const browser = document.createElement("div");
    browser.setAttribute("data-preview-view", "");
    browser.tabIndex = 0;
    panel.append(browser);
    browser.focus();

    expect(pressMod("f").defaultPrevented).toBe(true);
    expect(actions).toEqual(["find"]);
  });
});
