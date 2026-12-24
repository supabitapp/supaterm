import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PULL_REQUEST_ACTIVITY_STALE_TIME_MS } from "@supaterm/client-runtime/state/pull-requests";
import { scopedProjectKey } from "@supaterm/client-runtime/environment";
import {
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
} from "@supaterm/contracts/auth";
import { EnvironmentId, ProjectId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { PullRequestDetailView, PullRequestStack } from "@supaterm/contracts/pullRequest";
import { SourceControlProviderKind } from "@supaterm/contracts/sourceControl";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { ToastProvider } from "~/components/ui/toast";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { readPendingWorkspaceDefault, usePendingDraftCheckout } from "~/lib/newDraftWorkspace";
import { DraftCheckoutStatus } from "../DraftCheckoutStatus";
import { act, render, type Screen } from "../../../test/render";
import { pressAgain } from "~/test/inlineConfirm";

const { command, executeQuery, newThread, permissions, prepareThread, reads, shown } = vi.hoisted(
  () => ({
    command: vi.fn(),
    executeQuery: vi.fn(),
    newThread: vi.fn(),
    permissions: { checkout: true, operate: true },
    prepareThread: vi.fn(),
    reads: { diff: [] as unknown[] },
    shown: {
      activity: false,
      detail: null as PullRequestDetailView | null,
      stack: null as PullRequestStack | null,
    },
  }),
);

vi.mock(import("@supaterm/client-runtime/state/runtime"), async (original) => ({
  ...(await original()),
  executeAtomQuery: ((...args: unknown[]) => executeQuery(...args)) as never,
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
    activityQuery: { isPending: false, refresh: vi.fn(), error: null, dataUpdatedAt: 100 },
    activity: shown.activity ? shown.detail : null,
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

import { BackgroundThreadContext } from "../chat/backgroundThread";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { pullRequestEnvironment } from "~/state/pullRequests";
import { useGuideRunStore } from "./guide/guideRunStore";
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
const panel = (
  attach = false,
  reference = detail,
  shortcutsEnabled = false,
  tabOnPage = false,
  revealUrl?: string,
) => (
  <PullRequestDetailPanel
    environmentId={environmentId}
    reference={reference}
    context="page"
    tabOnPage={tabOnPage}
    shortcutsEnabled={shortcutsEnabled}
    getShortcutContext={() => ({
      terminalFocus: false,
      terminalOpen: false,
      previewFocus: false,
      previewOpen: false,
      isWeb: true,
      isDesktop: false,
    })}
    {...(attach ? { composerDraftTarget: draftId } : {})}
    {...(revealUrl === undefined ? {} : { revealUrl })}
  />
);

function setup() {
  permissions.checkout = true;
  permissions.operate = true;
  reads.diff = [];
  shown.detail = detail;
  shown.activity = false;
  shown.stack = null;
  command.mockReset();
  executeQuery.mockReset();
  newThread.mockReset();
  prepareThread.mockReset();
  appAtomRegistry.set(
    pullRequestEnvironment.activity({ environmentId, input: detail }),
    AsyncResult.initial(false),
  );
  useComposerDraftStore.setState({ draftsByThreadKey: {} });
  useGuideRunStore.setState(useGuideRunStore.getInitialState());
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

it("allows a header approval only with write access and pins it to the reviewed head", async () => {
  setup();
  command.mockResolvedValue({ _tag: "Success", value: undefined });
  const head = atHead("shown-head");
  shown.detail = {
    ...head,
    viewer: "reviewer",
    reviewDecision: "review-required",
    viewerPermissions: { ...head.viewerPermissions, approvalAdvisory: true },
  };
  shown.activity = true;
  permissions.checkout = false;
  await using screen = await render(panel());
  const approve = screen.getByRole("button", { name: "Approve", exact: true });
  await expect.element(approve).not.toBeInTheDocument();
  permissions.checkout = true;
  await screen.rerender(panel());
  await expect
    .element(approve)
    .toHaveAccessibleDescription(/doesn't count toward required reviews/);
  await approve.click();
  shown.detail = { ...shown.detail, headSha: "pushed-head" };
  await screen.rerender(panel());
  await pressAgain(screen.getByRole("button", { name: "Confirm approve?" }).element());
  await vi.waitFor(() => expect(sentHeads("verdict")).toEqual(["shown-head"]));
  await expect.element(screen.getByRole("img", { name: "You approved" })).toBeVisible();
  await expect.element(screen.getByText("Awaiting review").first()).toBeVisible();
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

it.each([false, true])(
  "cancels only the queued layer of an armed stack when queued is %s",
  async (queued) => {
    setup();
    command.mockResolvedValue({ _tag: "Success", value: undefined });
    shown.detail = {
      ...detail,
      mergeability: "mergeable",
      autoMergeEnabled: true,
      ...(queued ? { mergeQueue: { state: "queued" as const, position: 1 } } : {}),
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
    await screen
      .getByRole("button", { name: queued ? "Remove from queue" : "Disable auto-merge" })
      .click();
    await vi.waitFor(() =>
      expect(
        command.mock.calls
          .filter(([call]) => call?.input?.action === "disable-auto-merge")
          .map(([call]) => call.input.stackNumber),
      ).toEqual([queued ? undefined : 7]),
    );
  },
);

function CheckoutStatus({ draftId }: { draftId: DraftId }) {
  const checkout = usePendingDraftCheckout(draftId);
  return checkout ? <DraftCheckoutStatus checkout={checkout} /> : null;
}

it("stops a detail-panel checkout handoff when it is cancelled from the draft", async () => {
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

  await using screen = await render(
    <ToastProvider>
      {panel()}
      <CheckoutStatus draftId={checkoutDraftId} />
    </ToastProvider>,
  );
  const resolve = screen.getByRole("button", { name: "Resolve conflicts" });
  await userEvent.click(resolve);
  const cancel = screen.getByRole("button", { name: "Cancel checkout" });
  await expect.element(cancel).toBeVisible();
  await vi.waitFor(() => {
    expect(prepareThread).toHaveBeenCalledTimes(1);
  });
  const waitingSend = readPendingWorkspaceDefault(checkoutDraftId);
  expect(waitingSend).not.toBeNull();
  await userEvent.click(cancel);
  await expect.element(cancel).not.toBeInTheDocument();
  await expect(waitingSend).resolves.toBe(false);
  expect(readPendingWorkspaceDefault(checkoutDraftId)).toBeNull();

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

it("does not request a host refresh for a missing reveal anchor while the thread is hidden", async () => {
  setup();
  command.mockResolvedValue({ _tag: "Success", value: undefined });
  const revealUrl = `${detail.url}#issuecomment-999`;
  const view = (background: boolean) => (
    <BackgroundThreadContext value={background}>
      {panel(false, detail, false, false, revealUrl)}
    </BackgroundThreadContext>
  );

  await using screen = await render(view(true));
  await act(async () => {
    await Promise.resolve();
  });
  expect(command).not.toHaveBeenCalled();

  // Becoming visible enables activity loading and checks the host once when the item is absent.
  await screen.rerender(view(false));
  await vi.waitFor(() => {
    expect(command).toHaveBeenCalledTimes(1);
  });
});

it("surfaces activity load failure on Fix findings, refreshes expired cached activity, and keeps retries working", async () => {
  setup();
  const now = 100_000;
  using _now = vi.spyOn(Date, "now").mockReturnValue(now);
  const activityAtom = pullRequestEnvironment.activity({ environmentId, input: detail });
  const freshFindingActivity = {
    comments: [],
    commentCount: 1,
    commentsTruncated: false,
    reviewThreads: [
      {
        id: "thread-1",
        path: "src/app.ts",
        line: 5,
        side: "right" as const,
        isResolved: false,
        isOutdated: false,
        comments: [
          {
            id: "comment-1",
            author: { login: "reviewer", name: null, avatarUrl: null },
            body: "fix null guard",
            createdAt: "2026-09-01T00:00:00Z",
            url: null,
          },
        ],
      },
    ],
    commits: [],
  };
  const emptyActivity = {
    comments: [],
    commentCount: 0,
    commentsTruncated: false,
    reviewThreads: [],
    commits: [],
  };
  executeQuery
    .mockResolvedValueOnce({
      _tag: "Failure",
      cause: Cause.fail(new Error("Host rate limited")),
    })
    .mockResolvedValueOnce({
      _tag: "Success",
      value: freshFindingActivity,
    })
    .mockResolvedValueOnce({
      _tag: "Success",
      value: emptyActivity,
    });

  await using screen = await render(<ToastProvider>{panel(true)}</ToastProvider>);
  const openActions = () =>
    screen.getByRole("button", { name: "More pull request actions" }).click();

  // First click: activity fetch fails -> error toast shown, no empty handoff written, action stays retryable.
  await openActions();
  await page.getByRole("menuitem", { name: "Fix findings in this thread" }).click();
  await expect.element(page.getByText("Could not load pull request activity")).toBeVisible();
  await expect.element(page.getByText("Host rate limited")).toBeVisible();
  expect(useComposerDraftStore.getState().getComposerDraft(draftId)?.prompt ?? "").toBe("");

  // Second click with expired cached success: forces a refresh instead of reusing stale cached activity.
  appAtomRegistry.set(
    activityAtom,
    AsyncResult.success(emptyActivity, { timestamp: now - PULL_REQUEST_ACTIVITY_STALE_TIME_MS }),
  );
  await openActions();
  const retryItem = page.getByRole("menuitem", { name: "Fix findings in this thread" });
  await expect.element(retryItem).toBeVisible();
  await retryItem.click();
  await vi.waitFor(() => {
    const draft = useComposerDraftStore.getState().getComposerDraft(draftId);
    expect(draft?.prompt).toContain(detail.url);
    expect(draft?.reviewComments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          filePath: "src/app.ts",
          text: "reviewer: fix null guard",
        }),
      ]),
    );
  });
  expect(executeQuery).toHaveBeenNthCalledWith(
    2,
    appAtomRegistry,
    activityAtom,
    expect.objectContaining({ refresh: true }),
  );

  // Third click with fresh cached success: reuses the fresh cache without forcing refresh.
  appAtomRegistry.set(
    activityAtom,
    AsyncResult.success(emptyActivity, {
      timestamp: now - PULL_REQUEST_ACTIVITY_STALE_TIME_MS + 1,
    }),
  );
  useComposerDraftStore.setState({ draftsByThreadKey: {} });
  await openActions();
  await page.getByRole("menuitem", { name: "Fix findings in this thread" }).click();
  await vi.waitFor(() => {
    const draft = useComposerDraftStore.getState().getComposerDraft(draftId);
    expect(draft?.prompt).toContain(detail.url);
  });
  expect(executeQuery).toHaveBeenNthCalledWith(
    3,
    appAtomRegistry,
    activityAtom,
    expect.objectContaining({ refresh: false }),
  );
});
