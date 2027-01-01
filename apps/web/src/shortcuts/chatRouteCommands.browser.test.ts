import { selectProjectGroupingSettings } from "@supaterm/client-runtime/state/project-grouping";
import { type EnvironmentProject } from "@supaterm/client-runtime/state/models";
import { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import { compileResolvedKeybindingsConfig } from "@supaterm/shared/keybindings";
import type { AnyRouter } from "@tanstack/react-router";
import * as Effect from "effect/Effect";
import { describe, expect, it, vi } from "vite-plus/test";

import * as commandPalette from "../commandPaletteBus";
import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { type PreviewAction, subscribePreviewAction } from "../components/preview/previewActionBus";
import * as newThread from "../hooks/useHandleNewThread";
import { getClientSettings } from "../hooks/useSettings";
import * as chatThreadActions from "../lib/chatThreadActions";
import { isMacPlatform } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { buildSidebarProjectSnapshots } from "../sidebarProjectGrouping";
import * as entities from "../state/entities";
import { environmentPresentations } from "../state/presentation";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { projectEnvironment } from "../state/projects";
import { primaryServerKeybindingsAtom } from "../state/server";
import { knownEnvironmentsAtom } from "../state/shell";
import { useUiStateStore } from "../uiStateStore";
import { useThreadSelectionStore } from "../threadSelectionStore";
import { installChatRouteCommands } from "./chatRouteCommands";
import { hasCommandForKeyDown, runCommand } from "./dispatcher";

vi.mock("../state/session", async (original) => ({
  ...(await original<typeof import("../state/session")>()),
  readEnvironmentScope: () => true,
}));
vi.mock(import("../lib/chatThreadActions"), { spy: true });
vi.mock(import("../hooks/useHandleNewThread"), { spy: true });
vi.mock(import("../state/entities"), { spy: true });
vi.mock(import("../commandPaletteBus"), { spy: true });

type Match = {
  readonly routeId: string;
  readonly pathname: string;
  readonly params?: Record<string, string>;
};

function routerAt(matches: Match[]) {
  const routerNavigate = vi.fn();
  const state = {
    matches,
    get location() {
      return { pathname: this.matches.at(-1)?.pathname ?? "/", state: { __TSR_index: 0 } };
    },
  };
  return {
    router: { state, navigate: routerNavigate } as unknown as AnyRouter,
    routerNavigate,
    navigate: (next: Match[]) => {
      state.matches = next.map((match) => ({ ...match, params: match.params ?? {} }));
    },
  };
}

const CHAT: Match[] = [
  { routeId: "__root__", pathname: "/" },
  { routeId: "/_chat", pathname: "/" },
];

function pressEscape(
  target: EventTarget = window,
  modifiers?: Pick<KeyboardEventInit, "shiftKey">,
): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key: "Escape",
    cancelable: true,
    bubbles: true,
    ...modifiers,
  });
  target.dispatchEvent(event);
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
    pressEscape(window, { shiftKey: true });
    const modal = document.createElement("div");
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    document.body.append(modal);
    stack.defer(() => modal.remove());
    pressEscape(modal);
    pressEscape();
    expect(routerNavigate).not.toHaveBeenCalled();
    modal.remove();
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

  it("leaves browser shortcuts to the app unless the focused right panel shows a browser", () => {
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

    for (const key of ["r", "l", "=", "+", "-", "0"]) {
      const event = pressMod(key);
      expect(event.defaultPrevented).toBe(false);
      // A widget that asks first, such as the terminal, must not give up a key nothing will run.
      expect(hasCommandForKeyDown(event)).toBe(false);
    }

    const browser = document.createElement("div");
    browser.setAttribute("data-preview-view", "");
    panel.append(browser);
    for (const key of ["r", "l", "=", "+", "-", "0"])
      expect(pressMod(key).defaultPrevented).toBe(true);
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

  it("opens No Project on the visible machine and follows filter changes while registered", () => {
    const local = EnvironmentId.make("local");
    const remote = EnvironmentId.make("remote");
    const machine = {
      connection: { phase: "connected" },
      serverConfig: { scratchWorkspaceRoot: "/scratch" },
    };
    const machines = new Map([
      [local, machine],
      [remote, machine],
    ]);
    const known = new Map([
      [local, true],
      [remote, true],
    ]);
    const bindings = compileResolvedKeybindingsConfig([
      { key: "mod+j", command: "chat.newWithoutProject" },
    ]);
    const get = appAtomRegistry.get.bind(appAtomRegistry);
    using _registry = vi.spyOn(appAtomRegistry, "get").mockImplementation(((
      atom: Parameters<typeof get>[0],
    ) => {
      if (atom === primaryServerKeybindingsAtom) return bindings;
      if (atom === primaryEnvironmentIdAtom) return local;
      if (atom === environmentPresentations.presentationsAtom) return machines;
      if (atom === knownEnvironmentsAtom) return known;
      return get(atom);
    }) as typeof get);
    using open = vi.spyOn(projectEnvironment.openScratch, "run").mockReturnValue(Effect.interrupt);
    using stack = new DisposableStack();
    stack.defer(installChatRouteCommands(routerAt(CHAT).router));
    const { sidebarEnvironmentScopeId, sidebarExcludedEnvironmentIds } = useUiStateStore.getState();
    stack.defer(() =>
      useUiStateStore.setState({ sidebarEnvironmentScopeId, sidebarExcludedEnvironmentIds }),
    );
    useUiStateStore.setState({
      sidebarEnvironmentScopeId: null,
      sidebarExcludedEnvironmentIds: [local],
    });
    expect(pressMod("j").defaultPrevented).toBe(true);
    expect(open.mock.calls.at(-1)?.[1].environmentId).toBe(remote);
    useUiStateStore.setState({ sidebarExcludedEnvironmentIds: [local, remote] });
    expect(pressMod("j").defaultPrevented).toBe(false);
    expect(open).toHaveBeenCalledOnce();
    useUiStateStore.setState({
      sidebarEnvironmentScopeId: remote,
      sidebarExcludedEnvironmentIds: [],
    });
    expect(pressMod("j").defaultPrevented).toBe(true);
    expect(open.mock.calls.at(-1)?.[1].environmentId).toBe(remote);
    known.set(remote, false);
    expect(pressMod("j").defaultPrevented).toBe(true);
    expect(open.mock.calls.at(-1)?.[1].environmentId).toBe(local);
  });

  it("runs New Local bindings conditioned on draftThreadRoute only on a draft", () => {
    const { router, navigate } = routerAt([
      ...CHAT,
      { routeId: "/_chat/draft/$draftId", pathname: "/draft/d1", params: { draftId: "d1" } },
    ]);
    const keybindings = compileResolvedKeybindingsConfig([
      { key: "mod+j", command: "chat.newLocal", when: "draftThreadRoute" },
    ]);
    const get = appAtomRegistry.get.bind(appAtomRegistry);
    using _keybindings = vi
      .spyOn(appAtomRegistry, "get")
      .mockImplementation(((atom: Parameters<typeof get>[0]) =>
        atom === primaryServerKeybindingsAtom ? keybindings : get(atom)) as typeof get);
    using startNewThread = vi
      .spyOn(chatThreadActions, "startNewThreadFromContext")
      .mockResolvedValue(true);
    using stack = new DisposableStack();
    stack.defer(installChatRouteCommands(router));
    (document.activeElement as HTMLElement | null)?.blur();

    expect(pressMod("j").defaultPrevented).toBe(true);
    expect(startNewThread).toHaveBeenCalledOnce();

    navigate([
      ...CHAT,
      {
        routeId: "/_chat/$environmentId/$threadId",
        pathname: "/local/thread-1",
        params: { environmentId: "local", threadId: "thread-1" },
      },
    ]);
    expect(pressMod("j").defaultPrevented).toBe(false);
    expect(startNewThread).toHaveBeenCalledOnce();
  });

  it("starts New Thread in the project the sidebar is filtered to", () => {
    const project = (id: string) =>
      ({
        id: ProjectId.make(id),
        environmentId: EnvironmentId.make("local"),
        title: id,
        workspaceRoot: `/projects/${id}`,
        repositoryIdentity: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        scripts: [],
      }) as unknown as EnvironmentProject;
    const projects = [project("active"), project("idle")];
    using _projects = vi.spyOn(entities, "readProjects").mockReturnValue(projects);
    using openPicker = vi.spyOn(commandPalette, "openCommandPalette").mockImplementation(() => {});
    const handleNewThread = vi.fn(async () => {});
    using _handler = vi
      .spyOn(newThread, "createNewThreadHandler")
      .mockReturnValue(handleNewThread as never);
    const idleKey = buildSidebarProjectSnapshots({
      projects: [project("idle")],
      groupScratchProjects: true,
      settings: selectProjectGroupingSettings(getClientSettings()),
      primaryEnvironmentId: null,
      resolveEnvironmentLabel: () => null,
    })[0]!.projectKey;
    const { router } = routerAt(CHAT);
    using stack = new DisposableStack();
    stack.defer(installChatRouteCommands(router));
    useUiStateStore.setState({ sidebarProjectScopeKeys: [idleKey] });
    stack.defer(() =>
      useUiStateStore.setState({ sidebarProjectScopeKeys: [], sidebarExcludedEnvironmentIds: [] }),
    );

    expect(runCommand("chat.new", "menu")).toBe(true);

    expect(openPicker).not.toHaveBeenCalled();
    expect(handleNewThread).toHaveBeenCalledWith({ environmentId: "local", projectId: "idle" });

    useUiStateStore.setState({
      sidebarProjectScopeKeys: [],
      sidebarExcludedEnvironmentIds: [EnvironmentId.make("hidden")],
    });
    using fallback = vi
      .spyOn(chatThreadActions, "startNewThreadFromContext")
      .mockResolvedValue(true);
    for (const command of ["chat.new", "chat.newLocal"] as const) {
      openPicker.mockClear();
      expect(runCommand(command, "menu")).toBe(true);
      expect(openPicker).toHaveBeenCalledWith({ open: "new-thread-in" });
    }
    expect(fallback).not.toHaveBeenCalled();
    _projects.mockReturnValue([
      project("active"),
      { ...project("idle"), environmentId: EnvironmentId.make("hidden") },
    ]);
    expect(runCommand("chat.new", "menu")).toBe(true);
    expect(handleNewThread).toHaveBeenLastCalledWith({
      environmentId: "local",
      projectId: "active",
    });
  });
});
