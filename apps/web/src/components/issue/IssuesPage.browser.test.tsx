import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import {
  IssueTrackerKind,
  type IssueDetail,
  type IssueListInput,
  type IssueListResult,
} from "@supaterm/contracts/issue";
import type { createEnvironmentSummaryAtoms } from "@supaterm/client-runtime/state/presentation";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { Profiler } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page as browserPage, userEvent } from "vite-plus/test/browser";

import { act, fakeTimers, render } from "../../../test/render";

const selectedIssue = {
  who: "all",
  status: "open",
  selectedEnvironmentId: "local",
  selectedProjectId: "project-1",
  tracker: "github",
  scope: "owner/repo",
  key: "7",
} as const;
const state = vi.hoisted(() => ({
  search: {} as object,
  loadPage:
    vi.fn<
      (request: { input: IssueListInput }) => Promise<AsyncResult.AsyncResult<IssueListResult>>
    >(),
  registry: null as unknown as AtomRegistry.AtomRegistry,
  detailReads: [] as Array<EnvironmentId>,
  detailAtomFactory: null as
    | ((target: {
        readonly environmentId: EnvironmentId;
        readonly input: { readonly key: string };
      }) => Atom.Atom<AsyncResult.AsyncResult<IssueDetail, Error>>)
    | null,
  listTargets: [] as Array<EnvironmentId>,
  error: null as string | null,
  retry: vi.fn(),
  reload: vi.fn(),
  navigate: vi.fn(async (_options: { search?: unknown; replace?: boolean }) => undefined),
}));
const environmentId = EnvironmentId.make("local");
const answers = Atom.make<ReadonlyArray<readonly [EnvironmentId, IssueListResult]>>([]);
type ConnectedEnvironment = Atom.Type<
  ReturnType<typeof createEnvironmentSummaryAtoms>["environmentsAtom"]
>[number];
const connections = Atom.make<ReadonlyArray<Partial<ConnectedEnvironment>>>([]);

vi.mock(import("@tanstack/react-router"), async (original) => ({
  ...(await original()),
  useSearch: (() => state.search) as never,
  useNavigate: (() => state.navigate) as never,
}));
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: (() => ({
    environments: [
      {
        environmentId: "local",
        label: "Local",
        entry: { enabled: true },
        serverConfig: { environment: { capabilities: { issues: true } } },
      },
      {
        environmentId: "disabled",
        label: "Disabled",
        entry: { enabled: false },
        serverConfig: { environment: { capabilities: { issues: true } } },
      },
    ],
  })) as never,
  useIssuesSupported: (() => true) as never,
}));
vi.mock(import("~/state/presentation"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    environmentSummaries: {
      ...actual.environmentSummaries,
      get environmentsAtom() {
        return connections as never;
      },
    },
  };
});
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useProjects: () => [],
}));
vi.mock(import("~/state/issues"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    issueEnvironment: {
      ...actual.issueEnvironment,
      detail: ((target: Parameters<typeof actual.issueEnvironment.detail>[0]) => {
        state.detailReads.push(target.environmentId);
        return state.detailAtomFactory?.(target) ?? actual.issueEnvironment.detail(target);
      }) as never,
    },
    useIssueList: (targets) => {
      state.listTargets = targets.map((target) => target.environmentId);
      return {
        answers: useAtomValue(answers),
        readAnswers: () => state.registry.get(answers),
        isPending: false,
        awaitingFirstAnswer: false,
        error: state.error,
        refresh: () => {},
        reload: state.reload,
        retry: state.retry,
      };
    },
    useIssueFilterCandidates: () => ({
      labels: [
        { name: "bug", color: "d73a4a", description: null },
        { name: "docs", color: "0075ca", description: null },
      ],
      assignees: [
        { id: "1", login: "alice", name: null, avatarUrl: null },
        { id: "2", login: "julius", name: null, avatarUrl: null },
      ],
      error: null,
      isPending: false,
      truncated: false,
      assigneeSearch: [],
    }),
  };
});
vi.mock(import("~/state/use-atom-command"), async (original) => {
  const { useAtomCommand } = await original();
  const { issueEnvironment } = await import("~/state/issues");
  return {
    useAtomCommand: (command, options) =>
      Object.is(command, issueEnvironment.listPage)
        ? (state.loadPage as never)
        : useAtomCommand(command, options),
  };
});
// A custom binding that only closes the panel, so it reads the page's live panel state.
vi.mock(import("~/state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@supaterm/shared/keybindings");
  return {
    ...actual,
    primaryServerKeybindingsAtom: Atom.make(
      compileResolvedKeybindingsConfig([
        { key: "f8", command: "rightPanel.toggle", when: "rightPanelOpen" },
      ]),
    ),
  };
});
vi.mock("~/components/issue/IssueDetailPanel", async () => {
  const { issueEnvironment } = await import("~/state/issues");
  const { useEnvironmentQuery } = await import("~/state/query");
  return {
    IssueDetailPanel: (props: {
      environmentId: Parameters<typeof issueEnvironment.detail>[0]["environmentId"];
      reference: Parameters<typeof issueEnvironment.detail>[0]["input"];
    }) => {
      useEnvironmentQuery(
        issueEnvironment.detail({ environmentId: props.environmentId, input: props.reference }),
      );
      return <p>Issue detail</p>;
    },
  };
});

import {
  ISSUES_PANEL_REF,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "~/rightPanelStore";
import { runCommand } from "~/shortcuts/dispatcher";
import { LIVE_REFRESH_MIN_INTERVAL_MS } from "~/hooks/useLiveRefresh";
import { IssuesPage } from "./IssuesPage";
import { IssueGlyph } from "./issuePresentation";

function setup(search: object = selectedIssue) {
  state.search = search;
  state.loadPage.mockReset();
  state.reload.mockReset();
  state.detailReads = [];
  state.detailAtomFactory = null;
  state.listTargets = [];
  state.error = null;
  state.retry.mockClear();
  const registry = AtomRegistry.make();
  state.registry = registry;
  useRightPanelStore.setState({ byThreadKey: {}, userActionRevisionByThreadKey: {} });
  return { registry, [Symbol.dispose]: () => registry.dispose() };
}

const panel = () =>
  selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ISSUES_PANEL_REF);

async function desktopViewport() {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await browserPage.viewport(1280, 800);
  return {
    [Symbol.asyncDispose]: () => browserPage.viewport(viewport.width, viewport.height),
  };
}

it("answers the right panel commands that keys, menus and devices send", async () => {
  await using _viewport = await desktopViewport();
  using _setup = setup({});
  useRightPanelStore.getState().openIssue(ISSUES_PANEL_REF, {
    environmentId: "local",
    projectId: "project",
    tracker: "github",
    host: "github.com",
    scope: "owner/repo",
    key: "1",
  });
  await using screen = await render(<IssuesPage />, { router: "/issues" });
  await expect.element(screen.getByText("Issue detail")).toBeInTheDocument();

  const run = (command: Parameters<typeof runCommand>[0]) =>
    act(() => runCommand(command, "device"));

  expect(await run("rightPanel.toggleMaximized")).toBe(true);
  await expect
    .element(screen.getByRole("button", { name: "Restore panel size" }))
    .toBeInTheDocument();

  expect(await run("rightPanel.toggle")).toBe(true);
  expect(panel().isOpen).toBe(false);
  expect(await run("rightPanel.toggle")).toBe(true);
  expect(panel().isOpen).toBe(true);

  expect(await run("rightPanel.close")).toBe(true);
  expect(panel().surfaces).toEqual([]);
});

it("matches a toggle bound only while the right panel is open", async () => {
  using _setup = setup({});
  useRightPanelStore.getState().openIssue(ISSUES_PANEL_REF, {
    environmentId: "local",
    projectId: "project",
    tracker: "github",
    host: "github.com",
    scope: "owner/repo",
    key: "1",
  });
  await using screen = await render(<IssuesPage />, { router: "/issues" });
  await expect.element(screen.getByText("Issue detail")).toBeInTheDocument();

  await userEvent.keyboard("{F8}");
  expect(panel().isOpen).toBe(false);
});

const cursorKey = "github.com owner/repo";

function issuePage(key: string, title: string, next: string): IssueListResult {
  const tracker = IssueTrackerKind.make("github");
  return {
    viewers: {},
    trackers: [
      {
        tracker,
        host: "github.com",
        projectCount: 1,
        configured: true,
        capabilities: null,
        detail: null,
      },
    ],
    errors: [],
    entries: [
      {
        tracker,
        host: "github.com",
        scope: "owner/repo",
        key,
        displayKey: `#${key}`,
        title,
        url: `https://github.com/owner/repo/issues/${key}`,
        projectId: ProjectId.make("project-1"),
        projectTitle: "repo",
        state: { category: "open", name: "Open" },
        createdAt: "2026-10-01T00:00:00.000Z",
        updatedAt: "2026-10-01T00:00:00.000Z",
        closedAt: null,
        author: null,
        assignees: [],
        labels: [],
        commentCount: 0,
      },
    ],
    nextCursors: { [cursorKey]: next },
  };
}

describe("IssuesPage selection", () => {
  it("offers retry when one machine fails and the other has no trackers", async () => {
    using setupState = setup({});
    state.error = "Sign in to the other machine";
    setupState.registry.set(answers, [
      [environmentId, { viewers: {}, trackers: [], entries: [], errors: [], nextCursors: {} }],
    ]);
    await using screen = await render(
      <RegistryContext value={setupState.registry}>
        <IssuesPage />
      </RegistryContext>,
    );
    await expect.element(screen.getByText(state.error)).toBeInTheDocument();
    await screen.getByRole("button", { name: "Retry" }).click();
    expect(state.retry).toHaveBeenCalledOnce();
  });

  it("keeps an explicit issue open without listing a disabled machine", async () => {
    using _setup = setup({ ...selectedIssue, selectedEnvironmentId: "disabled" });
    await using screen = await render(<IssuesPage />, { router: "/issues" });
    await expect.element(screen.getByText("Issue detail")).toBeInTheDocument();
    expect(state.listTargets).toEqual(["local"]);
    expect(state.detailReads).toContain("disabled");
  });

  it("names issues, not pull requests, when the issue list cannot load", async () => {
    using setupState = setup({ who: "all", status: "open" });
    state.error = "The server could not be reached.";
    await using screen = await render(
      <RegistryContext value={setupState.registry}>
        <IssuesPage />
      </RegistryContext>,
    );
    await expect.element(screen.getByText("Could not load issues")).toBeVisible();
    expect(screen.container.textContent).not.toContain("pull requests");
    await using glyph = await render(<IssueGlyph.issue />);
    expect(screen.container.querySelector('[data-slot="empty-media"] svg')?.innerHTML).toBe(
      glyph.container.querySelector("svg")?.innerHTML,
    );
  });

  it("hides the issue panel when Back clears the selection and reopens it on Forward", async () => {
    using setupState = setup();
    setupState.registry.set(answers, [[environmentId, issuePage("7", "Selected issue", "next")]]);
    const listOnly = { who: "all", status: "open" };
    state.search = listOnly;
    const ui = () => (
      <RegistryContext value={setupState.registry}>
        <IssuesPage />
      </RegistryContext>
    );
    await using screen = await render(ui());
    const row = screen.getByRole("button", { name: /Selected issue/ });
    const panelOpen = () =>
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ISSUES_PANEL_REF)
        .isOpen;

    await act(() => (row.element() as HTMLButtonElement).click());
    state.search = selectedIssue;
    await screen.rerender(ui());
    await expect.element(row).toHaveAttribute("aria-current", "true");
    const tabs = panel().surfaces;

    state.search = listOnly;
    await screen.rerender(ui());
    await expect.element(row).not.toHaveAttribute("aria-current");
    expect(panelOpen()).toBe(false);
    expect(panel().surfaces).toEqual(tabs);

    state.search = selectedIssue;
    await screen.rerender(ui());
    await expect.element(row).toHaveAttribute("aria-current", "true");
    expect(panelOpen()).toBe(true);
  });

  it("does not add a history entry for every character typed into the search", async () => {
    await using _viewport = await desktopViewport();
    using setupState = setup();
    setupState.registry.set(answers, [[environmentId, issuePage("7", "Selected issue", "next")]]);
    const ui = () => (
      <RegistryContext value={setupState.registry}>
        <IssuesPage />
      </RegistryContext>
    );
    state.search = selectedIssue;
    await using screen = await render(ui());
    const input = screen.getByRole("searchbox", { name: "Search issues" });

    for (const q of ["a", "ab", "abc"]) {
      await input.fill(q);
      state.search = { ...selectedIssue, q };
      await screen.rerender(ui());
    }

    const edits = state.navigate.mock.calls.map(([options]) => options);
    expect(edits.at(-1)?.search).toMatchObject({ q: "abc", key: "7" });
    expect(edits.filter((options) => options.replace !== true).length).toBeLessThanOrEqual(1);
  });

  it("copies the open issue link from the copy reference command", async () => {
    using setupState = setup();
    setupState.registry.set(answers, [[environmentId, issuePage("7", "Selected issue", "next")]]);
    const writeText = vi.fn().mockResolvedValue(undefined);
    using _clipboard = vi.spyOn(navigator.clipboard, "writeText").mockImplementation(writeText);
    const ui = () => (
      <RegistryContext value={setupState.registry}>
        <IssuesPage />
      </RegistryContext>
    );
    await using screen = await render(ui());
    const row = screen.getByRole("button", { name: /Selected issue/ });
    await act(() => (row.element() as HTMLButtonElement).click());

    expect(await act(() => runCommand("thread.copyReference", "device"))).toBe(true);

    await vi.waitFor(() =>
      expect(writeText).toHaveBeenCalledWith("https://github.com/owner/repo/issues/7"),
    );
  });

  it("mounts hovered issue detail without re-rendering IssuesPage when it loads", async () => {
    using setupState = setup({ who: "all", status: "open" });
    const page = issuePage("7", "First issue", "next");
    const saved = { ...page, saved: true };
    setupState.registry.set(answers, [[environmentId, saved]]);
    const detailAtom = Atom.make<AsyncResult.AsyncResult<IssueDetail, Error>>(
      AsyncResult.initial(true),
    );
    state.detailAtomFactory = () => detailAtom;
    let renderCount = 0;

    await using screen = await render(
      <RegistryContext value={setupState.registry}>
        <Profiler id="issues-page" onRender={() => (renderCount += 1)}>
          <IssuesPage />
        </Profiler>
      </RegistryContext>,
    );
    using _timers = fakeTimers();

    const row = screen.getByRole("button", { name: /First issue/ }).element() as HTMLElement;
    const rest = async () => {
      await act(() => row.blur());
      await act(() => row.focus());
      await act(() => vi.advanceTimersByTime(150));
      return setupState.registry.getNodes().has(detailAtom);
    };
    expect(await rest()).toBe(false);
    await act(() => setupState.registry.set(answers, [[environmentId, page]]));
    expect(await rest()).toBe(true);
    const rendersAfterHover = renderCount;

    const detail = { ...page.entries[0]!, comments: [], events: [] } as unknown as IssueDetail;
    await act(() => setupState.registry.set(detailAtom, AsyncResult.success(detail)));

    expect(renderCount).toBe(rendersAfterHover);
  });

  it("waits for a machine that connects, unless it failed to before its first answer", async () => {
    using setupState = setup();
    const { registry } = setupState;
    state.search = { who: "all", status: "open" };
    const live = issuePage("7", "First issue", "next");
    const saved = { ...live, saved: true };
    using _timers = fakeTimers();
    await using screen = await render(
      <RegistryContext value={registry}>
        <IssuesPage />
      </RegistryContext>,
    );
    const button = screen.getByRole("button", { name: "Refresh issues" });
    const cases: ReadonlyArray<
      [ConnectedEnvironment["connectionState"], string | null, IssueListResult, boolean]
    > = [
      ["connected", null, live, true],
      ["connecting", null, saved, false],
      ["reconnecting", null, saved, false],
      ["reconnecting", "Down", saved, true],
      ["reconnecting", null, live, false],
      ["reconnecting", "Down", live, false],
      ["error", "Refused", live, true],
      ["offline", null, saved, true],
    ];
    for (const [connectionState, connectionError, answer, settled] of cases) {
      state.reload.mockClear();
      await act(() => {
        registry.set(connections, [{ environmentId, connectionState, connectionError }]);
        registry.set(answers, [[environmentId, answer]]);
      });
      await act(() => vi.advanceTimersByTime(LIVE_REFRESH_MIN_INTERVAL_MS));
      await act(() => window.dispatchEvent(new Event("focus")));
      const seen = [
        state.reload.mock.calls.length === 1,
        !button.element().hasAttribute("disabled"),
      ];
      expect(seen, `${connectionState}, ${connectionError}, ${"saved" in answer}`).toEqual([
        settled,
        settled,
      ]);
    }
  });
});
