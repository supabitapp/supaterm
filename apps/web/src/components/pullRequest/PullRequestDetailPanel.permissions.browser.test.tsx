import { scopedProjectKey } from "@supaterm/client-runtime/environment";
import {
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
  EnvironmentId,
  ProjectId,
  SourceControlProviderKind,
  ThreadId,
  type PullRequestDetailView,
  type PullRequestStack,
} from "@supaterm/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import appCss from "~/index.css?inline";
import { ToastProvider } from "~/components/ui/toast";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { act, fakeTimers, render, type Screen } from "../../../test/render";
import { pressAgain } from "~/test/inlineConfirm";

const { command, newThread, permissions, prepareThread, reads, shown } = vi.hoisted(() => ({
  command: vi.fn(),
  newThread: vi.fn(),
  permissions: { checkout: true, operate: true },
  prepareThread: vi.fn(),
  reads: { diff: [] as unknown[] },
  shown: { detail: null as PullRequestDetailView | null, stack: null as PullRequestStack | null },
}));

vi.mock(import("~/hooks/useHandleNewThread"), () => ({
  useNewThreadHandler: (() => newThread) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: (_environmentId: unknown, scope: unknown) =>
    scope === AuthOrchestrationOperateScope ? permissions.operate : permissions.checkout,
  readEnvironmentScope: (_environmentId: unknown, scope: unknown) =>
    scope === AuthOrchestrationOperateScope ? permissions.operate : permissions.checkout,
}));
vi.mock(import("~/state/sourceControlActions"), async (original) => ({
  ...(await original()),
  usePreparePullRequestThreadAction: (() => ({
    isAllowed: permissions.checkout,
    run: prepareThread,
    error: null,
  })) as never,
}));
vi.mock(import("./usePullRequestDetail"), async (original) => ({
  ...(await original()),
  usePullRequestDetail: (() => ({
    canWriteSourceControl: permissions.checkout,
    detailQuery: { isPending: false, refresh: vi.fn() },
    activityQuery: { isPending: false, refresh: vi.fn(), error: null },
    activity: null,
    sharedSummary: shown.detail,
    coreDetail: shown.detail,
    detail: shown.detail,
  })) as never,
}));
vi.mock(import("~/state/usePullRequestStack"), async (original) => ({
  ...(await original()),
  usePullRequestStackGate: (({ detail }: { detail: PullRequestDetailView | null }) => {
    const supportsStackActions =
      detail?.capabilities.stacks === true && detail.capabilities.stackActions === true;
    return {
      stackQuery: {
        data: shown.stack,
        isFresh: true,
        isPending: false,
        error: null,
        refresh: vi.fn(),
      },
      supportsStackActions,
      canMergeSinglePullRequest: !supportsStackActions || shown.stack === null,
    };
  }) as never,
}));
vi.mock(import("~/state/pullRequests"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    pullRequestEnvironment: {
      ...actual.pullRequestEnvironment,
      diff: ((target: unknown) => {
        reads.diff.push(target);
        return actual.pullRequestEnvironment.diff(target as never);
      }) as never,
    },
  };
});
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => command) as never,
}));

import { createWorkspaceFocusController, workspaceAreaProps } from "~/lib/workspaceFocus";
import { CommandDialog, CommandDialogPopup } from "../ui/command";
import { PullRequestDetailPanel } from "./PullRequestDetailPanel";

const detail: PullRequestDetailView = {
  provider: SourceControlProviderKind.make("github"),
  projectId: ProjectId.make("project"),
  projectTitle: "Project",
  workspaceRoot: "/workspace",
  repository: "owner/repo",
  number: 1,
  title: "Test pull request",
  body: "Original description",
  url: "https://github.com/owner/repo/pull/1",
  author: { login: "author", name: null, avatarUrl: null },
  viewer: "author",
  state: "open",
  isDraft: false,
  mergeability: "conflicting",
  additions: 1,
  deletions: 0,
  changedFiles: 1,
  headBranch: "feature",
  baseBranch: "main",
  createdAt: "2026-09-01T00:00:00Z",
  updatedAt: "2026-09-01T00:00:00Z",
  mergedAt: null,
  closedAt: null,
  reviewers: [],
  labels: [],
  checks: [{ name: "Unit tests", status: "success", description: null, url: null }],
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
  reviewThreads: [],
  commits: [],
  mergeCapabilities: { merge: false, squash: false, rebase: false },
  capabilities: {
    diff: true,
    comment: false,
    search: true,
    actions: [],
    mergeMethods: [],
    review: { inlineComment: false, reply: false, resolve: false, verdicts: [] },
    reviewers: { request: false, listCandidates: false },
    edit: { changeRequest: true, comment: false },
  },
  viewerPermissions: {
    actions: [],
    comment: false,
    resolve: false,
    verdicts: [],
    requestReviewers: false,
  },
};

const environmentId = EnvironmentId.make("environment");
const draftId = DraftId.make("conflicts-draft");
const panel = (attach = false, reference = detail) => (
  <PullRequestDetailPanel
    environmentId={environmentId}
    reference={reference}
    context="page"
    shortcutsEnabled={false}
    getShortcutContext={() => ({
      terminalFocus: false,
      terminalOpen: false,
      previewFocus: false,
      previewOpen: false,
      isWeb: true,
      isDesktop: false,
    })}
    {...(attach ? { composerDraftTarget: draftId } : {})}
  />
);

function setup() {
  permissions.checkout = true;
  permissions.operate = true;
  reads.diff = [];
  shown.detail = detail;
  shown.stack = null;
  command.mockReset();
  newThread.mockReset();
  prepareThread.mockReset();
  useComposerDraftStore.setState({ draftsByThreadKey: {} });
}

it.each([AuthSourceControlWriteScope, AuthOrchestrationOperateScope])(
  "disables conflict checkout when the connection loses %s",
  async (scope) => {
    setup();
    await using screen = await render(panel());
    const resolve = screen.getByRole("button", { name: "Resolve conflicts" });
    await expect.element(resolve).toBeEnabled();
    if (scope === AuthSourceControlWriteScope) permissions.checkout = false;
    else permissions.operate = false;
    await screen.rerender(panel());
    await expect.element(resolve).toBeDisabled();
  },
);

it("can still add conflict resolution to an existing composer without checkout scopes", async () => {
  setup();
  permissions.checkout = false;
  permissions.operate = false;
  await using screen = await render(panel(true));
  const resolve = screen.getByRole("button", { name: "Resolve conflicts" });
  await expect.element(resolve).toBeEnabled();
  await act(() => resolve.click());
  const draft = useComposerDraftStore.getState().getComposerDraft(draftId);
  expect(draft?.prompt).toContain("conflicts");
  expect(draft?.prompt).toContain(detail.url);
});

const atHead = (headSha: string): PullRequestDetailView => ({
  ...detail,
  headSha,
  mergeability: "mergeable",
  mergeCapabilities: { merge: false, squash: true, rebase: false },
  capabilities: {
    ...detail.capabilities,
    actions: ["merge"],
    mergeMethods: ["squash"],
    review: { ...detail.capabilities.review, verdicts: ["approve"] },
  },
  viewerPermissions: { ...detail.viewerPermissions, actions: ["merge"], verdicts: ["approve"] },
});

const sentHeads = (key: "action" | "verdict") =>
  command.mock.calls.flatMap(([call]) =>
    call?.input?.[key] === undefined ? [] : [call.input.expectedHeadSha],
  );

async function squashAndMerge(screen: Screen) {
  await screen.getByRole("button", { name: "Squash and merge" }).click();
  await pressAgain(screen.getByRole("button", { name: "Confirm merge", exact: true }).element());
}

async function renderAfterUnseenPush() {
  shown.detail = atHead("shown-head");
  await using stack = new AsyncDisposableStack();
  const screen = stack.use(await render(panel()));
  await expect.element(screen.getByRole("button", { name: "Squash and merge" })).toBeVisible();
  // A background refresh brings a push the reader has not looked at.
  shown.detail = atHead("pushed-head");
  await screen.rerender(panel());
  await expect.element(screen.getByText(/still applies to shown-h/)).toBeVisible();
  stack.move();
  return screen;
}

it("keeps a merge and a review on the head the reader was shown", async () => {
  setup();
  command.mockResolvedValue({ _tag: "Success", value: undefined });
  await using screen = await renderAfterUnseenPush();

  await squashAndMerge(screen);
  await screen.getByRole("button", { name: "Review pull request" }).click();
  // The composer popup is portalled outside the rendered tree.
  await page.getByRole("button", { name: "Submit review" }).click();

  await vi.waitFor(() => expect(sentHeads("verdict")).toEqual(["shown-head"]));
  expect(sentHeads("action")).toEqual(["shown-head"]);
});

it("moves the pin to new commits once the host has loaded them, not at the click", async () => {
  setup();
  let resolveReload: (value: { _tag: "Success"; value: undefined }) => void = () => {};
  const reloaded = new Promise<{ _tag: "Success"; value: undefined }>((resolve) => {
    resolveReload = resolve;
  });
  command.mockImplementation((call) =>
    call?.input?.reference === undefined
      ? Promise.resolve({ _tag: "Success", value: undefined })
      : reloaded,
  );
  await using screen = await renderAfterUnseenPush();

  await screen.getByRole("button", { name: "Load new commits" }).click();
  await squashAndMerge(screen);
  await vi.waitFor(() => expect(sentHeads("action")).toEqual(["shown-head"]));
  resolveReload({ _tag: "Success", value: undefined });
  await expect.element(screen.getByText(/still applies to/)).not.toBeInTheDocument();
  await squashAndMerge(screen);
  await vi.waitFor(() => expect(sentHeads("action")).toEqual(["shown-head", "pushed-head"]));
});

it("cancels an armed stack's auto-merge for the whole stack from the header", async () => {
  setup();
  command.mockResolvedValue({ _tag: "Success", value: undefined });
  shown.detail = {
    ...detail,
    mergeability: "mergeable",
    autoMergeEnabled: true,
    capabilities: {
      ...detail.capabilities,
      stacks: true,
      stackActions: true,
      stackAutoMerge: true,
      actions: ["disable-auto-merge"],
    },
    viewerPermissions: { ...detail.viewerPermissions, actions: ["disable-auto-merge"] },
  };
  shown.stack = {
    id: "stack",
    number: 7,
    url: "https://github.com/owner/repo/stack/7",
    base: "main",
    layers: [{ number: 1, headBranch: "feature", headSha: "abc123", state: "open" }],
  };
  await using screen = await render(panel());
  await expect.element(screen.getByRole("button", { name: /^Stack 7/ })).toBeVisible();
  await screen.getByRole("button", { name: "Disable auto-merge" }).click();
  await vi.waitFor(() =>
    expect(command).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({ action: "disable-auto-merge", stackNumber: 7 }),
      }),
    ),
  );
});

it("reads the first diff page once the pointer rests on the Code tab", async () => {
  setup();
  await using screen = await render(panel());
  using _timers = fakeTimers({ now: 0 });
  const code = screen.getByRole("button", { name: "Code", exact: true });
  await expect.element(code).toBeVisible();

  await userEvent.hover(code);
  await act(() => vi.advanceTimersByTime(149));
  expect(reads.diff).toEqual([]);
  await act(() => vi.advanceTimersByTime(1));
  // The page the Code tab reads first, keyed as the tab keys it, so a click paints from it.
  expect(reads.diff).toContainEqual({
    environmentId,
    input: expect.objectContaining({
      projectId: detail.projectId,
      repository: detail.repository,
      number: detail.number,
    }),
  });
});

it("keeps a screen reader's place when scrolling the description condenses the header", async () => {
  setup();
  shown.detail = {
    ...detail,
    body: Array.from({ length: 80 }, (_, line) => `Line ${line}`).join("\n\n"),
  };
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  using _style = { [Symbol.dispose]: () => style.remove() };
  const controller = createWorkspaceFocusController(document);
  using _controller = { [Symbol.dispose]: () => controller.dispose() };
  await using screen = await render(
    <div {...workspaceAreaProps("pull-requests", 1)} className="flex h-[600px] flex-col">
      {panel()}
    </div>,
  );
  const openOnHost = screen.getByRole("button", { name: "Open pull request #1 on host" });
  await expect.element(openOnHost).toBeVisible();
  const expanded = openOnHost.element() as HTMLButtonElement;
  expanded.focus();
  await expect.element(screen.getByText("Line 79")).toBeInTheDocument();
  let scroller = screen.getByText("Line 79").element().parentElement;
  while (scroller && getComputedStyle(scroller).overflowY !== "auto") {
    scroller = scroller.parentElement;
  }
  using _timers = fakeTimers();
  using moves = vi.spyOn(HTMLElement.prototype, "focus");
  // Browse mode scrolls a heading into view without moving DOM focus.
  await act(() => {
    scroller!.scrollTop = scroller!.scrollHeight;
  });
  await vi.waitFor(() => expect(expanded.closest("[inert]")).not.toBeNull());
  await act(() => vi.advanceTimersToNextFrame());
  // A programmatic focus() pulls the screen reader's browse cursor back to the header.
  expect(moves).not.toHaveBeenCalled();
});

it("closes the pull request composer when a command dialog opens and keeps the draft", async () => {
  setup();
  shown.detail = {
    ...detail,
    capabilities: { ...detail.capabilities, comment: true },
    viewerPermissions: { ...detail.viewerPermissions, comment: true },
  };
  const view = (dialogOpen: boolean) => (
    <>
      {panel()}
      <CommandDialog open={dialogOpen}>
        <CommandDialogPopup aria-label="Command palette" />
      </CommandDialog>
    </>
  );
  await using screen = await render(view(false));

  const trigger = page.getByRole("button", { name: "Comment on pull request" });
  await userEvent.click(trigger);
  const commentField = page.getByLabelText("Comment on this pull request");
  await expect.element(commentField).toBeVisible();
  await userEvent.type(commentField, "Draft comment check");
  await expect.element(commentField).toHaveValue("Draft comment check");

  await screen.rerender(view(true));
  await vi.waitFor(() => {
    const composer = document.querySelector('[aria-label="Pull request composer"]');
    expect(composer).not.toBeNull();
    expect(composer).not.toHaveAttribute("data-open");
  });

  await screen.rerender(view(false));
  await vi.waitFor(() => {
    expect(document.querySelector('[data-slot="command-dialog-popup"]')).toBeNull();
  });
  await userEvent.click(trigger);
  await expect.element(commentField).toBeVisible();
  await expect.element(commentField).toHaveValue("Draft comment check");
});

it("stops a detail-panel checkout handoff when its loading toast is dismissed", async () => {
  setup();
  const checkoutDraftId = DraftId.make("detail-dismiss-draft");
  const checkoutThreadId = ThreadId.make("detail-dismiss-thread");
  const prepared = Promise.withResolvers<{
    _tag: "Success";
    value: {
      branch: string;
      worktreePath: string;
      isOnPullRequestHead: boolean;
      pullRequest: { url: string };
    };
  }>();
  newThread.mockImplementation(async (projectRef) => {
    useComposerDraftStore
      .getState()
      .setLogicalProjectDraftThreadId(scopedProjectKey(projectRef), projectRef, checkoutDraftId, {
        threadId: checkoutThreadId,
      });
    return { draftId: checkoutDraftId, threadId: checkoutThreadId };
  });
  prepareThread.mockReturnValueOnce(prepared.promise);

  await using screen = await render(<ToastProvider>{panel()}</ToastProvider>);
  const resolve = screen.getByRole("button", { name: "Resolve conflicts" });
  await userEvent.click(resolve);
  const toast = page.getByRole("dialog", { name: "Preparing the pull request checkout..." });
  await expect.element(toast).toBeVisible();
  await vi.waitFor(() => {
    expect(prepareThread).toHaveBeenCalledTimes(1);
  });
  await userEvent.click(toast.getByText("Preparing the pull request checkout..."));
  await expect.element(toast).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(toast).not.toBeInTheDocument();

  await act(async () => {
    prepared.resolve({
      _tag: "Success",
      value: {
        branch: "feature",
        worktreePath: "/workspace-worktrees/feature",
        isOnPullRequestHead: true,
        pullRequest: { url: detail.url },
      },
    });
    await prepared.promise;
  });

  await expect.element(resolve).toBeEnabled();
  await vi.waitFor(() => {
    expect(
      useComposerDraftStore.getState().getDraftSession(checkoutDraftId)?.branch ?? null,
    ).toBeNull();
    expect(useComposerDraftStore.getState().getComposerDraft(checkoutDraftId)?.prompt ?? "").toBe(
      "",
    );
  });
});
