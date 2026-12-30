import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { PullRequestCheck } from "@supaterm/contracts/pullRequest";
import { SourceControlProviderKind } from "@supaterm/contracts/sourceControl";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

const state = vi.hoisted(() => ({
  title: "Test PR",
  issuesSupported: false,
  prState: "open" as "open" | "closed" | "merged",
  isDraft: false,
  pendingAction: null as "ready" | "merge" | null,
  unresolvedThreadsBlockMerge: false,
  headSha: "shown-head",
  performedHeadSha: undefined as string | undefined,
  status: "success" as PullRequestCheck["status"],
  extraStatus: null as PullRequestCheck["status"] | null,
  mergeMethods: ["merge"] as Array<"merge" | "squash" | "rebase">,
  perform: vi.fn(),
  newThread: vi.fn(),
  prepareThread: vi.fn(),
  checkoutError: null as Error | null,
  addToast: vi.fn(),
  updateToast: vi.fn(),
  projects: [] as unknown[],
  pullRequests: [] as unknown[],
  projectMergeMethods: {} as Record<string, "merge" | "squash" | "rebase">,
}));

vi.mock(import("~/state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  // Rows render a pull request only with a project, so this does not reach tests that pass none.
  useServerConfigs: (() =>
    new Map([
      [
        EnvironmentId.make("environment"),
        { environment: { capabilities: { pullRequests: true, issues: state.issuesSupported } } },
      ],
    ])) as never,
  useServerConfigEnvironmentIds: () => new Set([EnvironmentId.make("environment")]),
  useProjects: (() => state.projects) as never,
  useQuietThreadShell: ((ref: unknown) =>
    ref === null ? null : { branch: null, pullRequests: state.pullRequests }) as never,
}));
vi.mock(import("~/state/issues"), () => ({ useLinkedIssueDetail: () => null }));
const queryData = () => ({
  projectId: ProjectId.make("project"),
  workspaceRoot: "/workspace",
  url: "https://github.com/owner/repo/pull/1",
  number: 1,
  title: state.title,
  state: state.prState,
  isDraft: state.isDraft,
  unresolvedThreadsBlockMerge: state.unresolvedThreadsBlockMerge,
  headSha: state.headSha,
  mergeability: "mergeable",
  headBranch: "feature",
  baseBranch: "main",
  changedFiles: 1,
  additions: 1,
  deletions: 0,
  checks: [state.status, ...(state.extraStatus ? [state.extraStatus] : [])].map((status) => ({
    name: `CI-${status}`,
    status,
    description: null,
    url: null,
  })),
  capabilities: { actions: ["merge", "ready"], mergeMethods: state.mergeMethods },
  viewerPermissions: { actions: ["merge", "ready"] },
  mergeCapabilities: {
    merge: state.mergeMethods.includes("merge"),
    squash: state.mergeMethods.includes("squash"),
    rebase: state.mergeMethods.includes("rebase"),
  },
});
vi.mock(import("~/state/query"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentQuerySelector: ((_atom: unknown, select: (result: unknown) => unknown) =>
    select(AsyncResult.success(queryData()))) as never,
  useEnvironmentQueryIsNewer: () => true,
  useEnvironmentQueryRefresh: (() => ({ refresh: vi.fn(), isPending: () => false })) as never,
  useEnvironmentQuery: (() => ({
    data: {
      code: { additions: 1, deletions: 0 },
      tests: { additions: 0, deletions: 0 },
      mocks: { additions: 0, deletions: 0 },
      generated: { additions: 0, deletions: 0 },
      docs: { additions: 7, deletions: 3 },
    },
    isPending: false,
  })) as never,
}));
vi.mock(import("../pullRequest/usePullRequestActions"), async (importOriginal) => ({
  ...(await importOriginal()),
  usePullRequestActionRunner: ((input: {
    readonly headSha?: string;
    readonly reference: unknown;
  }) => ({
    actionKey: JSON.stringify(input.reference),
    actionPending: state.pendingAction !== null,
    pendingAction: state.pendingAction,
    perform: (...args: unknown[]) => {
      state.performedHeadSha = input.headSha;
      return state.perform(...args);
    },
  })) as never,
  usePullRequestDefaultMergeMethod: ((_environmentId: unknown, projectId: unknown) =>
    state.projectMergeMethods[String(projectId)]) as never,
}));

import { clickAt } from "~/test/inlineConfirm";
vi.mock(import("~/hooks/useHandleNewThread"), async (original) => ({
  ...(await original()),
  useNewThreadHandler: (() => state.newThread) as never,
}));
vi.mock(import("~/state/sourceControlActions"), async (original) => ({
  ...(await original()),
  usePreparePullRequestThreadAction: (() => ({
    run: state.prepareThread,
    isAllowed: true,
    error: state.checkoutError,
  })) as never,
}));
vi.mock(import("../ui/toast"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    toastManager: {
      ...actual.toastManager,
      add: state.addToast,
      update: state.updateToast,
    } as never,
  };
});

import { act, render as renderUi } from "../../../test/render";
import { removeThreadDetailsExpanded } from "~/threadDetailsExpandedStore";
import { useUiStateStore } from "~/uiStateStore";
import { ThreadDetailsPrRow } from "./ThreadDetailsPrRow";
import { ThreadDetailsThreadPrRows } from "./ThreadDetailsPrRows";
const threadRef = scopeThreadRef(EnvironmentId.make("environment"), ThreadId.make("thread"));

const scratchProject = {
  id: ProjectId.make("scratch"),
  environmentId: EnvironmentId.make("environment"),
  title: "No project",
  workspaceRoot: "/home/user/.supaterm/scratch",
  scripts: [],
};
const repositoryProject = {
  id: ProjectId.make("repository"),
  defaultModelSelection: null,
  createdAt: "2026-11-01T00:00:00Z",
  updatedAt: "2026-11-01T00:00:00Z",
  environmentId: EnvironmentId.make("environment"),
  title: "repo",
  workspaceRoot: "/work/repo",
  scripts: [],
  repositoryIdentity: {
    canonicalKey: "github.com/owner/repo",
    locator: {
      source: "git-remote" as const,
      remoteName: "origin",
      remoteUrl: "https://github.com/owner/repo.git",
    },
    provider: SourceControlProviderKind.make("github"),
    owner: "owner",
    name: "repo",
    displayName: "owner/repo",
  },
};

const renderRow = (repository?: string) => (
  <ThreadDetailsPrRow
    environmentId={EnvironmentId.make("environment")}
    pr={null}
    number={1}
    status={null}
    project={repository ? (repositoryProject as never) : null}
    reference={repository ? { host: "github.com", repository, number: 1 } : null}
    title={state.title}
    composerTarget={threadRef}
    onOpen={vi.fn()}
  />
);

it("fills this thread's composer with a subagent hand-off for failing checks", async () => {
  await using screen = await setup();

  state.status = "failure";
  await act(async () => await screen.rerender(renderRow()));
  const fixButton = [...screen.container.querySelectorAll("button")].find(
    (button) => button.textContent?.trim() === "Fix",
  )!;
  await act(() => fixButton.click());

  const prompt = useComposerDraftStore.getState().getComposerDraft(threadRef)?.prompt ?? "";
  expect(prompt).toContain("subagent");
  expect(prompt).toContain("CI-failure");
  expect(state.newThread).not.toHaveBeenCalled();
  expect(state.prepareThread).not.toHaveBeenCalled();
});

it("merges with the last selected merge method", async () => {
  await using screen = await setup();
  const { clickMerge } = screen;

  state.mergeMethods = ["merge", "squash"];
  useUiStateStore.getState().setPullRequestMergeMethod("squash");
  const start = 1_000;
  await act(async () => await screen.rerender(renderRow()));
  await clickMerge(start);
  // A push that a background refresh picks up while the confirmation is armed.
  state.headSha = "pushed-head";
  await act(async () => await screen.rerender(renderRow()));
  await clickMerge(start + 900);
  expect(state.perform).toHaveBeenCalledExactlyOnceWith("merge", "squash");
  expect(state.performedHeadSha).toBe("shown-head");

  await act(async () => await screen.rerender(renderRow("owner/repo")));
  await clickMerge(start + 1_800);
  expect(screen.armed()).toBe(true);
  await act(async () => await screen.rerender(renderRow("owner/other")));
  expect(screen.armed()).toBe(false);
  await clickMerge(start + 2_700);
  expect(state.perform).toHaveBeenCalledTimes(1);
});

it("drops the checks control once the pull request merges with checks still pending", async () => {
  await using screen = await setup();
  const checksControl = () => screen.container.querySelector('[aria-label^="Open checks"]');

  state.status = "pending";
  await act(async () => await screen.rerender(renderRow()));
  expect(checksControl()).not.toBeNull();
  await act(async () => {
    state.prState = "merged";
    await screen.rerender(renderRow());
  });
  expect(checksControl()).toBeNull();
});

it("merges only on a deliberate second click", async () => {
  await using screen = await setup();
  const { clickMerge, armed } = screen;

  const start = 1_000;
  await screen.rerender(renderRow());
  await clickMerge(start);
  await clickMerge(start + 150);
  expect(state.perform).not.toHaveBeenCalled();
  expect(armed()).toBe(true);
  await clickMerge(start + 300);
  expect(state.perform).toHaveBeenCalledExactlyOnceWith("merge", "merge");
  expect(armed()).toBe(false);
});

it.each<[PullRequestCheck["status"], PullRequestCheck["status"]]>([
  ["success", "skipped"],
  ["failure", "cancelled"],
  ["success", "action-required"],
  ["success", "pending"],
  ["failure", "pending"],
])("omits the numeric tally for mixed check results (%s, %s)", async (status, extraStatus) => {
  await using screen = await setup();
  const { container } = screen;

  state.status = status;
  state.extraStatus = extraStatus;
  await act(async () => await screen.rerender(renderRow()));
  const counts = [...container.querySelectorAll("*")].filter((element) =>
    /^\d+\/\d+$/.test(element.textContent?.trim() ?? ""),
  );
  expect(counts).toEqual([]);
});

it("names the unresolved threads that block a merge instead of asking to confirm it", async () => {
  await using screen = await setup();
  state.unresolvedThreadsBlockMerge = true;
  await act(async () => {
    await screen.rerender(
      <ThreadDetailsPrRow
        environmentId={EnvironmentId.make("environment")}
        pr={null}
        number={1}
        status={null}
        project={repositoryProject}
        title="Test PR"
        composerTarget={threadRef}
        onOpen={vi.fn()}
      />,
    );
  });
  await expect
    .element(screen.getByRole("button", { name: "Merge" }))
    .toHaveAccessibleDescription("Resolve all threads before merging");
  await act(() =>
    (screen.getByRole("button", { name: "Merge" }).element() as HTMLButtonElement).click(),
  );
  expect(state.perform).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Confirm" }).query()).toBeNull();
});

async function setup() {
  state.perform.mockReset();
  state.checkoutError = null;
  state.newThread.mockReset().mockResolvedValue({
    draftId: DraftId.make("new-draft"),
    threadId: ThreadId.make("new-thread"),
  });
  state.prepareThread.mockReset();
  state.addToast.mockReset().mockReturnValue("checkout-toast");
  state.updateToast.mockReset();

  state.prState = "open";
  state.title = "Test PR";
  state.headSha = "shown-head";
  state.performedHeadSha = undefined;
  state.isDraft = false;
  state.pendingAction = null;
  state.unresolvedThreadsBlockMerge = false;
  state.status = "success";
  state.extraStatus = null;
  state.mergeMethods = ["merge"];
  state.projects = [];
  state.pullRequests = [];
  state.projectMergeMethods = {};
  useComposerDraftStore.getState().clearComposerContent(threadRef);
  removeThreadDetailsExpanded(threadRef);
  useUiStateStore.getState().setPullRequestMergeMethod("merge");
  const screen = await renderUi(null);
  const { container } = screen;
  const mergeButton = () =>
    [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.trim().startsWith("Merge"),
    )!;
  const clickMerge = (timeStamp: number) => act(() => clickAt(mergeButton(), timeStamp));
  const armed = () =>
    [...container.querySelectorAll("span")].some(
      (span) => span.textContent === "Confirm" && !span.hasAttribute("aria-hidden"),
    );

  return Object.assign(screen, { clickMerge, armed });
}

const repositoryClone = {
  ...repositoryProject,
  id: ProjectId.make("clone"),
  workspaceRoot: "/work/clone",
};

it.each([
  {
    name: "the thread's own project when it holds the repository too",
    thread: repositoryClone,
    repository: "owner/repo",
    expected: "merge",
  },
])("merges a linked pull request with $name", async ({ thread, repository, expected }) => {
  await using screen = await setup();
  state.mergeMethods = ["merge", "squash", "rebase"];
  state.projects = [scratchProject, repositoryProject, repositoryClone];
  state.projectMergeMethods = { scratch: "squash", repository: "rebase", clone: "merge" };
  useUiStateStore.getState().setPullRequestMergeMethod("squash");
  state.pullRequests = [
    {
      host: "github.com",
      repository,
      number: 1,
      url: `https://github.com/${repository}/pull/1`,
      source: "manual",
      linkedAt: "2026-10-30T00:00:00.000Z",
      snapshot: null,
      stack: null,
    },
  ];
  await act(
    async () =>
      await screen.rerender(
        <ThreadDetailsThreadPrRows
          threadRef={threadRef}
          project={thread as never}
          composerTarget={threadRef}
        />,
      ),
  );
  await screen.clickMerge(1_000);
  await screen.clickMerge(1_900);
  expect(state.perform).toHaveBeenCalledExactlyOnceWith("merge", expected);
});

it("lays a right-to-left title out right to left in the row's card, so a long one keeps its opening words", async () => {
  await using screen = await setup();
  const title =
    "إصلاح عرض الفواتير في لوحة التحكم عند تغيير العملة وإعادة حساب الضرائب لكل الفواتير المفتوحة في الحساب";
  state.title = title;
  await act(async () => await screen.rerender(renderRow()));
  await userEvent.hover(screen.getByRole("button", { name: /إصلاح عرض الفواتير/ }));
  const label = page.getByText(title, { exact: true }).nth(1);
  await expect.element(label).toBeVisible();
  const element = label.element() as HTMLElement;
  const range = document.createRange();
  range.setStart(element.firstChild!, 0);
  range.setEnd(element.firstChild!, "إصلاح".length);
  const word = range.getBoundingClientRect();
  const box = element.getBoundingClientRect();
  expect(word.left).toBeGreaterThanOrEqual(box.left - 0.5);
  expect(word.right).toBeLessThanOrEqual(box.right + 0.5);
});
