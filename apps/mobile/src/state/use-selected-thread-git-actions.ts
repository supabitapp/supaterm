import { useAtomMount } from "@effect/atom-react";
import { gitCommandErrorDetail } from "@supaterm/client-runtime/errors";

import { EnvironmentProject, EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import {
  atomCommandFailureMessage,
  type AtomCommandResult,
} from "@supaterm/client-runtime/state/runtime";
import {
  createVcsStatusRevalidationAtomFamily,
  type GitActionRequestInput,
  type RunVcsStackedActionInput,
  type BeginVcsActionInput,
  type VcsRef,
} from "@supaterm/client-runtime/state/vcs";
import {
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
  EnvironmentAuthorizationError,
} from "@supaterm/contracts/auth";
import type { GitRunStackedActionResult } from "@supaterm/contracts/git";
import { sanitizeNewRefName } from "@supaterm/shared/git";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { useBranches } from "./queries";
import { ENVIRONMENT_REQUEST_INTERRUPTED } from "./query";
import { threadEnvironment } from "./threads";
import { vcsActionManager, vcsEnvironment } from "./vcs";
import { uuidv4 } from "../lib/uuid";
import { appAtomRegistry } from "./atom-registry";
import { readEnvironmentScope, useEnvironmentScope } from "./session";
import {
  environmentConnectedAtom,
  setPendingConnectionError,
} from "./use-remote-environment-registry";
import { useAtomCommand } from "./use-atom-command";
import type { GitRepositoryTarget } from "./thread-git-target";
import {
  noteRepositoryGitAction,
  showGitActionResult,
  type GitActionResultNotification,
} from "./use-vcs-action-state";
import { useThreadSelection } from "./use-thread-selection";
import { useSelectedThreadWorktree } from "./use-selected-thread-worktree";
import { msg, type M, useMessages } from "gt-react-native";

function refreshFailureMessage(cause: Cause.Cause<unknown>, m: M): string {
  const error = Cause.squash(cause);
  return error instanceof Error ? error.message : m(msg("Failed to refresh git status."));
}

// Selecting a thread or reconnecting its environment refreshes the checkout's
// status once, shared by every sheet that shows it.
const selectedThreadStatusRevalidation = createVcsStatusRevalidationAtomFamily({
  refreshStatus: vcsEnvironment.refreshStatus,
  makeInput: (cwd) => ({ cwd, omitResult: true }),
  connected: environmentConnectedAtom,
  onRefreshed: (result) =>
    setPendingConnectionError(
      AsyncResult.isFailure(result)
        ? { resolve: (m) => refreshFailureMessage(result.cause, m) }
        : null,
    ),
});

/**
 * Git actions for the selected thread's own folder, or for `repository` when given. A repository
 * keeps the thread as the owner of the work but never writes its branch back onto the thread.
 */
export function useSelectedThreadGitActions(
  repository?: GitRepositoryTarget,
  handleError?: (result: GitActionResultNotification) => boolean,
) {
  const m = useMessages();
  const updateThreadMetadata = useAtomCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const readRefs = useAtomCommand(vcsEnvironment.readRefs, { reportFailure: false });
  const refreshStatus = useAtomCommand(vcsEnvironment.refreshStatus, { reportFailure: false });
  const switchRef = useAtomCommand(vcsEnvironment.switchRef, { reportFailure: false });
  const createRef = useAtomCommand(vcsEnvironment.createRef, { reportFailure: false });
  const createWorktree = useAtomCommand(vcsEnvironment.createWorktree, { reportFailure: false });
  const pull = useAtomCommand(vcsEnvironment.pull, { reportFailure: false });
  const { selectedThread, selectedThreadProject } = useThreadSelection();
  const selectedEnvironmentId = selectedThread?.environmentId ?? null;
  const selectedProjectId = selectedThreadProject?.id ?? null;
  const threadRef = selectedThread
    ? { environmentId: selectedThread.environmentId, threadId: selectedThread.id }
    : null;
  const reportGitActionResult = (result: GitActionResultNotification) => {
    if (result.type === "error" && handleError?.(result)) return;
    if (threadRef !== null) showGitActionResult({ ...result, threadRef });
  };
  const canWriteSourceControl = useEnvironmentScope(
    selectedThread?.environmentId ?? null,
    AuthSourceControlWriteScope,
  );
  const canOperateThread = useEnvironmentScope(
    selectedThread?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const canChangeThreadBranch = canWriteSourceControl && canOperateThread;
  // Only the thread's own folder has a branch the thread records, which takes operating the thread.
  const followsThreadBranch = repository === undefined;
  const canCreateFeatureBranch = followsThreadBranch
    ? canChangeThreadBranch
    : canWriteSourceControl;
  const threadWorktree = useSelectedThreadWorktree();
  const { selectedThreadWorktreePath } = threadWorktree;
  const selectedThreadCwd = repository?.cwd ?? threadWorktree.selectedThreadCwd;
  const runStackedAction = useAtomCommand(
    vcsActionManager.runStackedAction({
      environmentId: selectedThread?.environmentId ?? null,
      cwd: selectedThreadCwd,
    }),
    { reportFailure: false },
  );

  const selectedThreadGitRootCwd = repository?.cwd ?? selectedThreadProject?.workspaceRoot ?? null;
  const branchTarget = {
    environmentId: selectedThread?.environmentId ?? null,
    cwd: selectedThreadGitRootCwd,
    query: null,
  };
  const branchState = useBranches(branchTarget);
  const updateThreadGitContext = async (
    thread: NonNullable<typeof selectedThread>,
    nextState: {
      readonly branch?: string | null;
      readonly worktreePath?: string | null;
      readonly expectedBranch?: string | null;
    },
  ) => {
    if (!readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope)) {
      return AsyncResult.failure<never, EnvironmentAuthorizationError>(
        Cause.fail(
          new EnvironmentAuthorizationError({
            requiredScope: AuthOrchestrationOperateScope,
            message: m(msg("This connection cannot update the thread's branch.")),
          }),
        ),
      );
    }
    return updateThreadMetadata({
      environmentId: thread.environmentId,
      input: {
        threadId: thread.id,
        ...(nextState.branch !== undefined ? { branch: nextState.branch } : {}),
        ...(nextState.worktreePath !== undefined ? { worktreePath: nextState.worktreePath } : {}),
        expectedBranch: nextState.expectedBranch,
      },
    });
  };

  const refreshSelectedThreadGitStatus = async (options?: {
    readonly quiet?: boolean;
    readonly cwd?: string | null;
  }) => {
    if (!selectedEnvironmentId || !selectedProjectId) {
      return null;
    }

    const cwd = options?.cwd ?? selectedThreadCwd;
    if (!cwd) {
      return null;
    }

    const target = { environmentId: selectedEnvironmentId, cwd };
    const execute = () =>
      refreshStatus({
        environmentId: selectedEnvironmentId,
        input: { cwd, omitResult: true },
      });
    const result = options?.quiet
      ? await execute()
      : await vcsActionManager.track(
          appAtomRegistry,
          target,
          {
            operation: "refresh_status",
            label: m(msg("Refreshing source control status")),
          },
          execute,
        );
    if (AsyncResult.isFailure(result)) {
      setPendingConnectionError(refreshFailureMessage(result.cause, m));
      return null;
    }
    setPendingConnectionError(null);
    return result.value;
  };

  useAtomMount(
    selectedThreadStatusRevalidation(
      selectedThread && selectedThreadProject && selectedThreadCwd
        ? { environmentId: selectedThread.environmentId, cwd: selectedThreadCwd }
        : null,
    ),
  );

  const runSelectedThreadGitMutation = async <T, E>(
    action: BeginVcsActionInput,
    execute: (input: {
      readonly thread: EnvironmentThreadShell;
      readonly project: EnvironmentProject;
      readonly cwd: string;
    }) => Promise<AtomCommandResult<T, E>>,
    options?: { readonly managedExternally?: boolean; readonly changesThreadBranch?: boolean },
  ): Promise<T | null> => {
    if (
      !selectedThread ||
      !selectedThreadProject ||
      !selectedThreadCwd ||
      !readEnvironmentScope(selectedThread.environmentId, AuthSourceControlWriteScope) ||
      (options?.changesThreadBranch === true &&
        followsThreadBranch &&
        !readEnvironmentScope(selectedThread.environmentId, AuthOrchestrationOperateScope))
    ) {
      return null;
    }

    const target = {
      environmentId: selectedThread.environmentId,
      cwd: selectedThreadCwd,
    };
    setPendingConnectionError(null);
    if (repository !== undefined) {
      noteRepositoryGitAction({
        threadRef: { environmentId: selectedThread.environmentId, threadId: selectedThread.id },
        cwd: selectedThreadCwd,
      });
    }
    const run = () =>
      execute({
        thread: selectedThread,
        project: selectedThreadProject,
        cwd: selectedThreadCwd,
      });
    const result =
      options?.managedExternally === true
        ? await run()
        : await vcsActionManager.track(appAtomRegistry, target, action, run);
    if (AsyncResult.isFailure(result)) {
      const error = Cause.squash(result.cause);
      const message = Cause.hasInterruptsOnly(result.cause)
        ? m(ENVIRONMENT_REQUEST_INTERRUPTED)
        : (gitCommandErrorDetail(error) ??
          (error instanceof Error ? error.message : m(msg("Git action failed."))));
      setPendingConnectionError(message);
      reportGitActionResult({
        type: "error",
        title:
          action.operation === "switch_ref"
            ? m(msg("Could not switch branch"))
            : m(msg("Git action failed")),
        description: message,
      });
      return null;
    }
    return result.value;
  };

  const refreshSelectedThreadBranches = async (): Promise<ReadonlyArray<VcsRef> | null> => {
    const { environmentId, cwd } = branchTarget;
    if (environmentId === null || cwd === null) return null;
    // Auto feature branch names must avoid every local ref, not just the first page.
    const refs: VcsRef[] = [];
    let cursor: number | null = 0;
    while (cursor !== null) {
      const page = await readRefs({
        environmentId,
        input: { cwd, refKind: "local", limit: 100, cursor, refresh: cursor === 0 },
      });
      if (AsyncResult.isFailure(page)) {
        const error = Cause.squash(page.cause);
        const message =
          error instanceof Error ? error.message : m(msg("Failed to refresh branches."));
        setPendingConnectionError(message);
        reportGitActionResult({
          type: "error",
          title: m(msg("Git action failed")),
          description: message,
        });
        return null;
      }
      refs.push(...page.value.refs);
      cursor = page.value.nextCursor;
    }
    setPendingConnectionError(null);
    return refs;
  };

  const syncSelectedThreadBranchState = async (input: {
    readonly thread: EnvironmentThreadShell;
    readonly cwd: string;
    readonly nextThreadState?: {
      readonly branch?: string | null;
      readonly worktreePath?: string | null;
      readonly expectedBranch?: string | null;
    };
  }): Promise<AtomCommandResult<void, unknown>> => {
    // The Git mutation already landed; refresh what the worktree shows even
    // when the thread metadata update is denied, so the sheet does not keep
    // displaying the previous branch.
    const updateResult =
      input.nextThreadState && followsThreadBranch
        ? await updateThreadGitContext(input.thread, input.nextThreadState)
        : AsyncResult.success(undefined);
    branchState.refresh();
    await refreshSelectedThreadGitStatus({ quiet: true, cwd: input.cwd });
    return AsyncResult.isFailure(updateResult)
      ? AsyncResult.failure(updateResult.cause)
      : AsyncResult.success(undefined);
  };

  const checkoutBranch = (operation: "switch_ref" | "create_ref", branch: string) => {
    const label =
      operation === "switch_ref" ? m(msg("Switching branch")) : m(msg("Creating branch"));
    return runSelectedThreadGitMutation(
      { operation, label: `${label} · ${branch}`, requestedBranch: branch },
      async ({ thread, cwd }) => {
        const environmentId = thread.environmentId;
        const input = { cwd, refName: branch };
        const result =
          operation === "switch_ref"
            ? await switchRef({ environmentId, input })
            : await createRef({ environmentId, input: { ...input, switchRef: true } });
        if (AsyncResult.isFailure(result)) return AsyncResult.failure<never, unknown>(result.cause);

        const syncResult = await syncSelectedThreadBranchState({
          thread,
          cwd,
          nextThreadState: {
            branch: result.value.refName,
            worktreePath: selectedThreadWorktreePath,
          },
        });
        if (AsyncResult.isFailure(syncResult)) {
          const title = m(msg("Branch switched. Thread update failed."));
          const description = atomCommandFailureMessage(syncResult, m);
          setPendingConnectionError(description);
          reportGitActionResult({ type: "error", title, description });
        }
        return AsyncResult.success({
          refName: result.value.refName,
          threadUpdateFailed: AsyncResult.isFailure(syncResult),
        });
      },
      { changesThreadBranch: true },
    );
  };

  const onCreateSelectedThreadWorktree = async (nextWorktree: {
    readonly baseBranch: string;
    readonly newBranch: string;
  }) => {
    // A worktree moves the thread, which a repository beside it never does.
    if (!followsThreadBranch) return null;
    return runSelectedThreadGitMutation(
      { operation: "create_worktree", label: m(msg("Creating worktree")) },
      async ({ thread, project }) => {
        const result = await createWorktree({
          environmentId: thread.environmentId,
          input: {
            cwd: project.workspaceRoot,
            refName: nextWorktree.baseBranch,
            newRefName: sanitizeNewRefName(nextWorktree.newBranch),
            path: null,
          },
        });
        if (AsyncResult.isFailure(result)) {
          return result;
        }
        const syncResult = await syncSelectedThreadBranchState({
          thread,
          cwd: result.value.worktree.path,
          nextThreadState: {
            branch: result.value.worktree.refName,
            worktreePath: result.value.worktree.path,
          },
        });
        return AsyncResult.isFailure(syncResult) ? AsyncResult.failure(syncResult.cause) : result;
      },
      { changesThreadBranch: true },
    );
  };

  const onPullSelectedThreadBranch = async () => {
    await runSelectedThreadGitMutation(
      { operation: "pull", label: m(msg("Pulling latest changes")) },
      async ({ thread, cwd }) => {
        const result = await pull({
          environmentId: thread.environmentId,
          input: { cwd },
        });
        if (AsyncResult.isFailure(result)) {
          return result;
        }
        await refreshSelectedThreadGitStatus({ quiet: true, cwd });
        reportGitActionResult({
          type: "success",
          title:
            result.value.status === "skipped_up_to_date"
              ? m(msg("Already up to date"))
              : m(msg`Pulled latest on ${{ branch: result.value.refName }}`),
        });
        return result;
      },
    );
  };

  const onRunSelectedThreadGitAction = async (
    input: GitActionRequestInput & Pick<RunVcsStackedActionInput, "onProgress">,
  ): Promise<GitRunStackedActionResult | null> => {
    const actionId = uuidv4();
    return await runSelectedThreadGitMutation(
      { operation: "run_change_request", label: m(msg("Running source control action")) },
      async ({ thread, cwd }) => {
        const result = await runStackedAction({
          actionId,
          action: input.action,
          ...(input.commitMessage ? { commitMessage: input.commitMessage } : {}),
          ...(input.featureBranch ? { featureBranch: input.featureBranch } : {}),
          ...(input.expectedBranch !== undefined ? { expectedBranch: input.expectedBranch } : {}),
          ...(input.filePaths?.length ? { filePaths: [...input.filePaths] } : {}),
          threadId: thread.id,
          ...(input.onProgress ? { onProgress: input.onProgress } : {}),
        });
        if (AsyncResult.isFailure(result)) {
          return result;
        }

        if (result.value.branch.status === "created" && result.value.branch.name) {
          // The commit stands even when the server refuses this because the thread already moved on.
          await syncSelectedThreadBranchState({
            thread,
            cwd,
            nextThreadState: { branch: result.value.branch.name, expectedBranch: thread.branch },
          });
        } else {
          await refreshSelectedThreadGitStatus({ quiet: true, cwd });
        }
        reportGitActionResult({
          type: "success",
          title: result.value.toast.title,
          description: result.value.toast.description,
          prUrl: result.value.toast.cta.kind === "open_pr" ? result.value.toast.cta.url : undefined,
        });
        return result;
      },
      { managedExternally: true, changesThreadBranch: input.featureBranch === true },
    );
  };

  return {
    canWriteSourceControl,
    canChangeThreadBranch,
    canCreateFeatureBranch,
    refreshSelectedThreadGitStatus,
    refreshSelectedThreadBranches,
    onCheckoutSelectedThreadBranch: (branch: string) => checkoutBranch("switch_ref", branch),
    onCreateSelectedThreadBranch: (branch: string) => checkoutBranch("create_ref", branch),
    onCreateSelectedThreadWorktree,
    onPullSelectedThreadBranch,
    onRunSelectedThreadGitAction,
  };
}
