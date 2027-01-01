import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import {
  PANE_FOCUS_KEYBINDING_COMMANDS,
  type ResolvedKeybindingsConfig,
} from "@supaterm/contracts/keybindings";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@supaterm/shared/keybindings";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, render } from "../../test/render";

const state = vi.hoisted(() => ({
  keybindings: [] as ResolvedKeybindingsConfig,
  params: {} as Record<string, string>,
  workspaceAvailable: true,
  navigate: vi.fn(),
  openPreview: vi.fn(),
  setShortcuts: vi.fn(async () => undefined),
  toast: vi.fn(),
}));

vi.mock(import("./preview/openPreviewSession"), async (original) => ({
  ...(await original()),
  openPreviewSession: state.openPreview,
}));
vi.mock(import("@effect/atom-react"), async (original) => ({
  ...(await original()),
  useAtomValue: (() => state.keybindings) as never,
}));
vi.mock(import("@tanstack/react-router"), async (original) => ({
  ...(await original()),
  useNavigate: (() => state.navigate) as never,
  useParams: (() => state.params) as never,
}));
vi.mock(import("../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: unknown) => command) as never,
}));
vi.mock(import("../state/preview"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    previewEnvironment: { ...actual.previewEnvironment, open: state.openPreview as never },
  };
});
vi.mock(import("../connection/catalog"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  return {
    ...actual,
    environmentCatalog: {
      ...actual.environmentCatalog,
      catalogValueAtom: Atom.make({
        isReady: true,
        entries: new Map([["remote", { target: { _tag: "DirectConnectionTarget" } }]]),
      }) as never,
    },
  };
});
vi.mock(import("../state/shell"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const live = Atom.make({ status: "live" });
  return {
    ...actual,
    environmentShell: { ...actual.environmentShell, stateValueAtom: (() => live) as never },
  };
});
vi.mock(import("../state/entities"), async (original) => ({
  ...(await original()),
  readThreadShell: (() => ({ projectId: "project-1", worktreePath: null })) as never,
  readProject: (() =>
    state.workspaceAvailable ? { workspaceRoot: "/work/project" } : null) as never,
}));
vi.mock(import("./ui/toast"), async (original) => {
  const actual = await original();
  return { ...actual, toastManager: { ...actual.toastManager, add: state.toast } };
});

import { useClosedViewStore } from "../closedViewStore";
import { PULL_REQUESTS_PANEL_REF, useRightPanelStore } from "../rightPanelStore";
import { useTerminalUiStateStore } from "../terminalUiStateStore";
import { writePullRequestListPreferences } from "./pullRequest/pullRequestListPreferences";
import { ReopenClosedViewShortcut } from "./ReopenClosedViewShortcut";

const ref = { environmentId: "remote", threadId: "thread-1" } as ScopedThreadRef;
const snapshot = {
  threadId: ref.threadId,
  tabId: "closed-tab",
  navStatus: { _tag: "Success", url: "https://example.com", title: "Example" },
  canGoBack: false,
  canGoForward: false,
  updatedAt: "2026-09-22T12:00:00.000Z",
} as const;

function setup() {
  vi.clearAllMocks();
  Object.assign(state, {
    keybindings: DEFAULT_RESOLVED_KEYBINDINGS,
    params: {},
    workspaceAvailable: true,
  });
  state.navigate.mockResolvedValue(undefined);
  state.openPreview.mockReset();
  useClosedViewStore.setState({ entries: [] });
  useRightPanelStore.setState({ byThreadKey: {}, userActionRevisionByThreadKey: {} });
  useTerminalUiStateStore.setState({
    terminalUiStateByThreadKey: {},
    suppressedTerminalIdsByThreadKey: {},
  });
}

async function renderShortcut() {
  await using stack = new AsyncDisposableStack();
  stack.use(vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64"));
  window.desktopBridge = {
    preview: { setForwardedShortcuts: state.setShortcuts },
    onMenuAction: () => () => {},
  } as unknown as NonNullable<typeof window.desktopBridge>;
  stack.defer(() => {
    delete window.desktopBridge;
  });
  const screen = stack.use(await render(<ReopenClosedViewShortcut />));
  const environment = stack.move();
  return {
    router: screen.router!,
    /** Attaches an element to the document until the test ends. */
    append(element: HTMLElement) {
      document.body.append(element);
      environment.defer(() => element.remove());
      return element;
    },
    [Symbol.asyncDispose]: () => environment.disposeAsync(),
  };
}

function press(target: Element = document.body) {
  const event = new KeyboardEvent("keydown", {
    key: "T",
    ctrlKey: true,
    shiftKey: true,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
}

describe("root reopen shortcut", () => {
  it("serializes deliberate presses while a browser restore waits for RPC", async () => {
    setup();
    useClosedViewStore
      .getState()
      .remember({ kind: "panel-tab", threadRef: ref, surface: { kind: "files", id: "files" } });
    useClosedViewStore.getState().remember({ kind: "browser", threadRef: ref, snapshot });
    let finish!: (value: ReturnType<typeof AsyncResult.success>) => void;
    state.openPreview.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await using _view = await renderShortcut();
    await act(() => {
      press();
      press();
    });
    expect(state.openPreview).toHaveBeenCalledTimes(1);
    expect(state.navigate).not.toHaveBeenCalled();
    await act(() => {
      finish(AsyncResult.success({ tabId: "new-tab" }));
    });
    expect(state.navigate).toHaveBeenCalledTimes(2);
    expect(useClosedViewStore.getState().entries).toEqual([]);
  });

  it("reopens a closed pull request tab from another route with saved list preferences and no foreign search params", async () => {
    setup();
    window.localStorage.removeItem("supaterm.pullRequests.preferences");
    using _cleanup = {
      [Symbol.dispose]: () => window.localStorage.removeItem("supaterm.pullRequests.preferences"),
    };
    writePullRequestListPreferences({ involvement: "reviewing", state: "merged" });
    useClosedViewStore.getState().remember({
      kind: "panel-tab",
      threadRef: PULL_REQUESTS_PANEL_REF,
      surface: {
        id: "pull-request:remote:project-1:github.com:supabitapp/supaterm#42",
        kind: "pull-request",
        environmentId: "remote",
        projectId: "project-1",
        host: "github.com",
        repository: "supabitapp/supaterm",
        number: 42,
      },
    });

    const history = createMemoryHistory({
      initialEntries: [
        "/issues?who=assigned&status=closed&q=login&host=linear.app&tracker=linear&scope=ENG&key=ENG-12",
      ],
    });
    const root = createRootRoute({
      component: () => (
        <>
          <ReopenClosedViewShortcut />
          <Outlet />
        </>
      ),
    });
    const router = createRouter({
      history,
      routeTree: root.addChildren([
        createRoute({ getParentRoute: () => root, path: "issues" }),
        createRoute({ getParentRoute: () => root, path: "pull-requests" }),
      ]),
    });
    state.navigate.mockImplementation(router.navigate);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    // The test supplies its own routes and history.
    await using _view = await render(<RouterProvider router={router} />, { router: false });

    await act(() => {
      press();
    });

    expect(router.state.location.pathname).toBe("/pull-requests");
    expect(router.state.location.search).toEqual({
      involvement: "reviewing",
      state: "merged",
      repository: "supabitapp/supaterm",
      number: 42,
      selectedProjectId: "project-1",
      selectedHost: "github.com",
      selectedEnvironmentId: "remote",
    });
  });

  it("always forwards workspace focus, the layout toggles, panel new and close, pane focus, copy reference, address-bar focus and zoom out of a focused desktop browser", async () => {
    setup();
    await using _view = await renderShortcut();
    const f6 = (command: string, modKey: boolean, shiftKey: boolean) =>
      expect.objectContaining({
        command,
        shortcut: expect.objectContaining({ key: "f6", modKey, shiftKey }),
      });
    expect(state.setShortcuts).toHaveBeenLastCalledWith([
      f6("workspace.focusNext", true, false),
      f6("workspace.focusNext", false, false),
      f6("workspace.focusPrevious", true, true),
      f6("workspace.focusPrevious", false, true),
      expect.objectContaining({ command: "sidebar.toggle" }),
      expect.objectContaining({ command: "terminal.toggle" }),
      expect.objectContaining({ command: "rightPanel.toggle" }),
      expect.objectContaining({ command: "rightPanel.toggleMaximized" }),
      expect.objectContaining({ command: "rightPanel.new" }),
      expect.objectContaining({ command: "rightPanel.close" }),
      ...PANE_FOCUS_KEYBINDING_COMMANDS.map((command) => expect.objectContaining({ command })),
      expect.objectContaining({ command: "thread.copyReference" }),
      expect.objectContaining({ command: "preview.focusUrl" }),
      expect.objectContaining({ command: "preview.zoomIn" }),
      expect.objectContaining({ command: "preview.zoomIn" }),
      expect.objectContaining({ command: "preview.zoomOut" }),
      expect.objectContaining({ command: "preview.resetZoom" }),
      expect.objectContaining({ command: "preview.find" }),
    ]);
  });
});
