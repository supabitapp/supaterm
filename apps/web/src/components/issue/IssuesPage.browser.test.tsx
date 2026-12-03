import { EnvironmentId, ProjectId } from "@supaterm/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";

vi.mock(import("@tanstack/react-router"), async (original) => ({
  ...(await original()),
  useSearch: (() => ({})) as never,
  useNavigate: (() => async () => undefined) as never,
}));
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: (() => ({
    environments: [
      {
        environmentId: "local",
        label: "Local",
        serverConfig: { environment: { capabilities: { issues: true } } },
      },
    ],
  })) as never,
  useIssuesSupported: (() => true) as never,
}));
vi.mock(import("~/state/issues"), async (original) => ({
  ...(await original()),
  useIssueList: (() => ({
    answers: [],
    isPending: false,
    refresh: () => undefined,
    reload: () => undefined,
    retry: () => undefined,
  })) as never,
  useIssueFilterCandidates: (() => ({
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
  })) as never,
}));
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
vi.mock("~/components/issue/IssueDetailPanel", () => ({
  IssueDetailPanel: () => <p>Issue detail</p>,
}));

import {
  ISSUES_PANEL_REF,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "~/rightPanelStore";
import { runCommand } from "~/shortcuts/dispatcher";
import { IssueFiltersMenu } from "./IssueListFilterPickers";
import { IssuesPage } from "./IssuesPage";

const panel = () =>
  selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ISSUES_PANEL_REF);

it("answers the right panel commands that keys, menus and devices send", async () => {
  useRightPanelStore.setState({ byThreadKey: {} });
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
  useRightPanelStore.setState({ byThreadKey: {} });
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

const environmentId = EnvironmentId.make("local");

describe("IssueFiltersMenu keyboard focus", () => {
  it("focuses the Labels and Assignee search inputs when opened from the keyboard", async () => {
    const onLabels = vi.fn();
    const onAssignee = vi.fn();
    const Icon = () => null;
    await using screen = await render(
      <IssueFiltersMenu
        state="open"
        stateOptions={[{ value: "open", label: "Open", Icon }]}
        onState={() => {}}
        involvement="all"
        involvementOptions={[{ value: "all", label: "All", Icon }]}
        onInvolvement={() => {}}
        scopes={[]}
        labels={[]}
        onLabels={onLabels}
        assignee={undefined}
        onAssignee={onAssignee}
        projects={[]}
        hiddenProjects={new Set()}
        onHiddenProjects={() => {}}
      />,
      { router: false },
    );

    const filtersButton = screen.getByRole("button", { name: "Filters" });
    filtersButton.element().focus();
    await userEvent.keyboard("{Enter}");

    const labelsTrigger = page.getByRole("menuitem", { name: /Labels/ });
    const assigneeTrigger = page.getByRole("menuitem", { name: /Assignee/ });
    await expect.element(labelsTrigger).toBeVisible();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await expect.element(labelsTrigger).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");

    const labelsSearch = page.getByPlaceholder("Search labels");
    await expect.element(labelsSearch).toHaveFocus();
    await userEvent.keyboard("docs");
    await expect.element(page.getByRole("menuitemcheckbox", { name: /docs/ })).toBeVisible();
    await expect
      .element(page.getByRole("menuitemcheckbox", { name: /bug/ }))
      .not.toBeInTheDocument();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await vi.waitFor(() => {
      expect(onLabels).toHaveBeenLastCalledWith(["docs"]);
    });

    await userEvent.keyboard("{Escape}");
    await expect.element(labelsTrigger).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}{Enter}");

    const assigneeSearch = page.getByPlaceholder("Search people");
    await expect.element(assigneeSearch).toHaveFocus();
    await userEvent.keyboard("jul");
    await expect.element(page.getByRole("menuitemradio", { name: /julius/ })).toBeVisible();
    await expect
      .element(page.getByRole("menuitemradio", { name: /alice/ }))
      .not.toBeInTheDocument();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    await vi.waitFor(() => {
      expect(onAssignee).toHaveBeenLastCalledWith("julius");
    });

    await userEvent.keyboard("{Escape}");
    await expect.element(assigneeTrigger).toHaveFocus();
  });

  it("focuses the Projects search input when opened from the keyboard", async () => {
    const onHiddenProjects = vi.fn();
    const Icon = () => null;
    const projects = Array.from({ length: 9 }, (_, index) => ({
      id: ProjectId.make(`project-${index + 1}`),
      environmentId,
      title: `proj-${index + 1}`,
      workspaceRoot: `/work/proj-${index + 1}`,
    }));
    await using screen = await render(
      <IssueFiltersMenu
        state="open"
        stateOptions={[{ value: "open", label: "Open", Icon }]}
        onState={() => {}}
        involvement="all"
        involvementOptions={[{ value: "all", label: "All", Icon }]}
        onInvolvement={() => {}}
        scopes={[]}
        labels={[]}
        onLabels={() => {}}
        assignee={undefined}
        onAssignee={() => {}}
        projects={projects}
        hiddenProjects={new Set()}
        onHiddenProjects={onHiddenProjects}
      />,
      { router: false },
    );

    const filtersButton = screen.getByRole("button", { name: "Filters" });
    filtersButton.element().focus();
    await userEvent.keyboard("{Enter}");

    const projectsTrigger = page.getByRole("menuitem", { name: /Projects/ });
    await expect.element(projectsTrigger).toBeVisible();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await expect.element(projectsTrigger).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");

    const projectsSearch = page.getByPlaceholder("Search projects");
    await expect.element(projectsSearch).toHaveFocus();
    await userEvent.keyboard("proj-9");
    await expect.element(projectsSearch).toHaveValue("proj-9");
    await expect.element(page.getByRole("menuitemcheckbox", { name: /proj-9/ })).toBeVisible();
    await expect
      .element(page.getByRole("menuitemcheckbox", { name: /proj-1/ }))
      .not.toBeInTheDocument();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(onHiddenProjects).toHaveBeenLastCalledWith([
      [environmentId, ProjectId.make("project-9")],
    ]);

    await userEvent.keyboard("{Escape}");
    await expect.element(projectsTrigger).toHaveFocus();
  });
});
