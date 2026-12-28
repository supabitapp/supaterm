import { scopedProjectKey } from "@supaterm/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { PullRequestRef } from "@supaterm/contracts/pullRequest";
import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { readPendingWorkspaceDefault, usePendingDraftCheckout } from "~/lib/newDraftWorkspace";
import { DraftCheckoutStatus } from "../DraftCheckoutStatus";
import { ToastProvider } from "../ui/toast";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { PullRequestSpeedActions, PullRequestSpeedModeProvider } from "./PullRequestSpeedActions";
import { usePullRequestActionRunner, usePullRequestHandoffs } from "./usePullRequestActions";

const state = vi.hoisted(() => ({
  runAction: vi.fn(),
  newThread: vi.fn(),
  prepareThread: vi.fn(),
}));
vi.mock(import("~/state/pullRequests"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  return {
    ...actual,
    pullRequestEnvironment: {
      ...actual.pullRequestEnvironment,
      runAction: { ...actual.pullRequestEnvironment.runAction, permissionAtom: () => allowed },
    },
  };
});
vi.mock(import("~/state/use-atom-command"), () => ({
  useAtomCommand: (() => state.runAction) as never,
}));
vi.mock(import("~/hooks/useHandleNewThread"), () => ({
  useNewThreadHandler: (() => state.newThread) as never,
}));
vi.mock(import("~/state/sourceControlActions"), () => ({
  usePreparePullRequestThreadAction: (() => ({ run: state.prepareThread })) as never,
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function MergeButton({ reference }: { reference: PullRequestRef }) {
  const { actionPending, pendingAction, perform } = usePullRequestActionRunner({
    environmentId: EnvironmentId.make("environment"),
    reference,
    headSha: `head-${reference.number}`,
    terminology: sourceControlClients.get(undefined).changeRequest,
  });
  return (
    <button type="button" disabled={actionPending} onClick={() => void perform("merge")}>
      {pendingAction === "merge" ? "Merging..." : "Merge"}
    </button>
  );
}

function setup() {
  state.runAction.mockReset();
  state.newThread.mockReset();
  state.prepareThread.mockReset();
}

it("blocks immediate actions when the window missed Shift being released", async () => {
  setup();
  const onCloseSweepStart = vi.fn();
  await using screen = await render(
    <SharedTooltipProvider>
      <PullRequestSpeedModeProvider>
        <PullRequestSpeedActions
          entry={{
            environmentId: EnvironmentId.make("environment"),
            projectId: ProjectId.make("project"),
            host: "github.com",
            repository: "owner/repo",
            number: 1,
            state: "open",
            isDraft: false,
          }}
          hostActions={new Set(["close", "merge"])}
          terminology={sourceControlClients.get(undefined).changeRequest}
          onCloseSweepStart={onCloseSweepStart}
        />
      </PullRequestSpeedModeProvider>
    </SharedTooltipProvider>,
  );
  await act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", shiftKey: true }));
  });
  const close = screen.getByRole("button", { name: "Close #1" }).element();
  const merge = screen.getByRole("button", { name: "Merge #1" }).element();
  await act(() => {
    merge.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    close.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: true }));
  });
  expect(state.runAction).not.toHaveBeenCalled();
  expect(onCloseSweepStart).not.toHaveBeenCalled();
  await expect.element(close).not.toBeVisible();
});

it("keeps pending merges with their pull request when navigating between threads", async () => {
  setup();
  const first: PullRequestRef = {
    projectId: ProjectId.make("project"),
    repository: "owner/repo",
    number: 1,
  };
  const second = { ...first, number: 2 };
  const firstResult = deferred<{ _tag: "Success"; value: void }>();
  const secondResult = deferred<{ _tag: "Success"; value: void }>();
  state.runAction
    .mockReturnValueOnce(firstResult.promise)
    .mockReturnValueOnce(secondResult.promise);
  await using screen = await render(<MergeButton reference={first} />);
  const button = screen.getByRole("button");

  await userEvent.click(button);
  await expect.element(button).toHaveTextContent("Merging...");
  await screen.rerender(
    <MergeButton reference={{ ...first, projectId: ProjectId.make("other-project") }} />,
  );
  await expect.element(button).toHaveTextContent("Merge");
  await expect.element(button).toBeEnabled();
  await screen.rerender(<MergeButton reference={first} />);
  await expect.element(button).toHaveTextContent("Merging...");
  await expect.element(button).toBeDisabled();
  await screen.rerender(<MergeButton reference={second} />);
  await expect.element(button).toHaveTextContent("Merge");
  await expect.element(button).toBeEnabled();
  await userEvent.click(button);
  expect(state.runAction).toHaveBeenCalledTimes(2);
  // Each merge is pinned to the head its own row showed.
  expect(state.runAction.mock.calls.map(([call]) => call.input.expectedHeadSha)).toEqual([
    "head-1",
    "head-2",
  ]);

  await screen.rerender(<MergeButton reference={first} />);
  await expect.element(button).toHaveTextContent("Merging...");
  await expect.element(button).toBeDisabled();
  await act(async () => {
    firstResult.resolve({ _tag: "Success", value: undefined });
    await firstResult.promise;
  });
  await expect.element(button).toHaveTextContent("Merge");
  await screen.rerender(<MergeButton reference={second} />);
  await expect.element(button).toHaveTextContent("Merging...");
  await act(async () => {
    secondResult.resolve({ _tag: "Success", value: undefined });
    await secondResult.promise;
  });
  await expect.element(button).toHaveTextContent("Merge");
});

function FixChecksButton({ mode = "worktree" }: { mode?: "worktree" | "local" }) {
  const { handoff, startHandoff } = usePullRequestHandoffs({
    environmentId: EnvironmentId.make("environment"),
    detail: {
      projectId: ProjectId.make("project"),
      workspaceRoot: "/repo",
      url: "https://github.com/owner/repo/pull/1",
    },
  });
  return (
    <button
      type="button"
      disabled={handoff !== null}
      onClick={() => void startHandoff("fix", { prompt: "Fix the checks" }, mode)}
    >
      Fix
    </button>
  );
}

function CheckoutStatus({ draftId }: { draftId: DraftId }) {
  const checkout = usePendingDraftCheckout(draftId);
  return checkout ? <DraftCheckoutStatus checkout={checkout} /> : null;
}

it.each(["worktree", "local"] as const)(
  "stops a worktree checkout from the draft's strip and waits out a local one (%s)",
  async (mode) => {
    setup();
    const draftId = DraftId.make(`draft-cancel-${mode}`);
    const threadId = ThreadId.make(`thread-cancel-${mode}`);
    const prepared = deferred<{
      _tag: "Success";
      value: {
        branch: string;
        worktreePath: string;
        isOnPullRequestHead: boolean;
        pullRequest: { url: string };
      };
    }>();
    state.newThread.mockImplementation(async (projectRef) => {
      useComposerDraftStore
        .getState()
        .setLogicalProjectDraftThreadId(scopedProjectKey(projectRef), projectRef, draftId, {
          threadId,
        });
      return { draftId, threadId };
    });
    state.prepareThread.mockReturnValueOnce(prepared.promise);
    await using screen = await render(
      <ToastProvider>
        <SharedTooltipProvider>
          <FixChecksButton mode={mode} />
          <CheckoutStatus draftId={draftId} />
        </SharedTooltipProvider>
      </ToastProvider>,
    );

    const fixButton = screen.getByRole("button", { name: "Fix" });
    await userEvent.click(fixButton);
    const status = screen.getByText("Checking out #1");
    await expect.element(status).toBeVisible();
    await vi.waitFor(() => {
      expect(state.prepareThread).toHaveBeenCalledTimes(1);
    });
    const waitingSend = readPendingWorkspaceDefault(draftId);
    expect(waitingSend).not.toBeNull();
    const cancel = screen.getByRole("button", { name: "Cancel checkout" });
    if (mode === "worktree") {
      await userEvent.click(cancel);
      await expect.element(status).not.toBeInTheDocument();
      await expect(waitingSend).resolves.toBe(false);
      expect(readPendingWorkspaceDefault(draftId)).toBeNull();
    } else {
      // A local checkout moves the project's ref either way, so there is nothing to cancel.
      await expect.element(cancel).not.toBeInTheDocument();
      expect(readPendingWorkspaceDefault(draftId)).toBe(waitingSend);
    }
    await expect.element(fixButton).toBeDisabled();

    await act(async () => {
      prepared.resolve({
        _tag: "Success",
        value: {
          branch: "pr-1",
          worktreePath: "/repo-worktrees/pr-1",
          isOnPullRequestHead: true,
          pullRequest: { url: "https://github.com/owner/repo/pull/1" },
        },
      });
      await prepared.promise;
    });

    await expect.element(fixButton).toBeEnabled();
    await expect(waitingSend).resolves.toBe(mode === "local");
    await expect.element(status).not.toBeInTheDocument();
    const store = useComposerDraftStore.getState();
    expect(store.getDraftSession(draftId)?.branch ?? null).toBe(mode === "local" ? "pr-1" : null);
    expect(store.getComposerDraft(draftId)?.prompt ?? "").toBe(
      mode === "local" ? "Fix the checks" : "",
    );
  },
);

function CheckOutButton({
  number = 1,
  label = "Check out",
  prompt,
  onResult,
}: {
  number?: number;
  label?: string;
  prompt?: string;
  onResult?: (result: "failed" | undefined) => void;
}) {
  const { handoff, startHandoff } = usePullRequestHandoffs({
    environmentId: EnvironmentId.make("environment"),
    detail: {
      projectId: ProjectId.make("project"),
      workspaceRoot: "/repo",
      url: `https://github.com/owner/repo/pull/${number}`,
    },
  });
  return (
    <button
      type="button"
      disabled={handoff !== null}
      onClick={() =>
        void startHandoff("checkout", prompt === undefined ? null : { prompt }).then(onResult)
      }
    >
      {label}
    </button>
  );
}

it("moves the draft the user typed into during a checkout onto the checkout", async () => {
  setup();
  const prepared = deferred<{
    _tag: "Success";
    value: {
      branch: string;
      worktreePath: string;
      isOnPullRequestHead: boolean;
      pullRequest: { url: string };
    };
  }>();
  // Like the real handler: a draft with user content is not reused, so a later call opens another.
  state.newThread.mockImplementation(
    async (
      projectRef,
      options?: { branch?: string; worktreePath?: string; environmentSelection?: "manual" },
    ) => {
      const store = useComposerDraftStore.getState();
      const draftId = DraftId.make(
        options?.branch || options?.worktreePath ? "draft-pointed" : "draft-opened",
      );
      store.setLogicalProjectDraftThreadId(scopedProjectKey(projectRef), projectRef, draftId, {
        threadId: ThreadId.make(`thread-${draftId}`),
        branch: options?.branch ?? null,
        worktreePath: options?.worktreePath ?? null,
        ...(options?.environmentSelection
          ? { environmentSelection: options.environmentSelection }
          : {}),
      });
      return { draftId, threadId: ThreadId.make(`thread-${draftId}`) };
    },
  );
  state.prepareThread.mockReturnValueOnce(prepared.promise);
  await using screen = await render(
    <ToastProvider>
      <CheckOutButton />
    </ToastProvider>,
  );

  await userEvent.click(screen.getByRole("button", { name: "Check out" }));
  await expect.poll(() => state.prepareThread.mock.calls.length).toBe(1);
  const opened = DraftId.make("draft-opened");
  // Auto routing would otherwise move the draft to another machine and drop the checkout.
  expect(useComposerDraftStore.getState().getDraftSession(opened)?.environmentSelection).toBe(
    "manual",
  );
  useComposerDraftStore.getState().setPrompt(opened, "Review this pull request");
  // A send from this draft waits for the checkout.
  expect(readPendingWorkspaceDefault(opened)).not.toBeNull();
  await act(async () => {
    prepared.resolve({
      _tag: "Success",
      value: {
        branch: "pr-1",
        worktreePath: "/repo-worktrees/pr-1",
        isOnPullRequestHead: true,
        pullRequest: { url: "https://github.com/owner/repo/pull/1" },
      },
    });
    await prepared.promise;
  });
  await expect.element(screen.getByRole("button", { name: "Check out" })).toBeEnabled();

  expect(useComposerDraftStore.getState().getComposerDraft(opened)?.prompt).toBe(
    "Review this pull request",
  );
  expect(useComposerDraftStore.getState().getDraftSession(opened)).toMatchObject({
    branch: "pr-1",
    worktreePath: "/repo-worktrees/pr-1",
    workspaceExplicit: true,
  });
  expect(readPendingWorkspaceDefault(opened)).toBeNull();
});

it("reports a failed checkout so the prompt link can offer it again", async () => {
  setup();
  state.newThread.mockRejectedValueOnce(new Error("no thread"));
  const onResult = vi.fn();
  await using screen = await render(
    <ToastProvider>
      <CheckOutButton onResult={onResult} />
    </ToastProvider>,
  );

  await userEvent.click(screen.getByRole("button", { name: "Check out" }));
  await expect.poll(() => onResult.mock.calls).toEqual([["failed"]]);
});
