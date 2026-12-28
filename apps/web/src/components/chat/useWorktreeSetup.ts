import { toServerClock } from "@supaterm/client-runtime/clock";
import type { ThreadStructure } from "@supaterm/client-runtime/state/shell";
import type { EnvironmentId, RunId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import {
  pendingWorktreeSetupStage,
  WORKTREE_SETUP_STAGE_ORDER,
  type WorktreeSetupSnapshot,
} from "@supaterm/contracts/worktreeSetup";
import { scopedThreadKey } from "@supaterm/client-runtime/environment";
import { useState } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useThreadStructureValue } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { vcsEnvironment } from "../../state/vcs";
import { useTerminalUiStateStore } from "../../terminalUiStateStore";
import { usePendingThreadCreation } from "../../state/threadOutbox";
import type { Thread } from "../../types";
import { focusTerminal } from "../../lib/terminalFocus";
import { selectRetryableWorkspacePreparationRunIds } from "./threadSelections";
import {
  holdWorktreeSetupSnapshot,
  resolveVisibleWorktreeSetup,
  resolveWorktreeSetupProgress,
  type HeldWorktreeSetup,
} from "../ChatView.logic";
import { worktreeSetupAgentStarted } from "@supaterm/client-runtime/worktree-setup";

/** Runs with a workspace preparation retry in flight, across ChatView instances. */
const retryingWorkspacePreparationRunIds = new Set<RunId>();

/**
 * Progress of the worktree a send is preparing for this route: the live setup
 * snapshot, whether it holds the composer, and the actions on its card.
 */
export function useWorktreeSetup(input: {
  readonly routeThreadRef: ScopedThreadRef;
  // The draft id for a draft route, else the route's thread key. A bootstrap
  // rotates the thread id, so setup started from a draft stays keyed by it.
  readonly ownerKey: string;
  readonly activeThread:
    | { readonly id: ThreadId; readonly worktreePath: string | null }
    | undefined;
  readonly threadRef: ScopedThreadRef | null;
  readonly threadDetailRef: ScopedThreadRef | null;
  readonly runs: ThreadStructure["runs"];
  readonly activityRun: Thread["latestRun"] | null;
  // A send the server queues behind the setup run, or the outbox behind the pending task.
  readonly sendQueuesBehindSetup: boolean;
  readonly userMessages: ReadonlyArray<{ readonly id: string; readonly createdAt: string }>;
}) {
  const {
    routeThreadRef,
    ownerKey,
    activeThread,
    threadRef,
    threadDetailRef,
    runs,
    activityRun,
    sendQueuesBehindSetup,
    userMessages,
  } = input;
  const cancelWorktreeSetup = useAtomCommand(vcsEnvironment.cancelWorktreeSetup, {
    reportFailure: false,
  });
  const skipWorktreeSetupScript = useAtomCommand(vcsEnvironment.skipWorktreeSetupScript);
  const retryWorkspacePreparation = useAtomCommand(threadEnvironment.retryWorkspacePreparation);
  const storeEnsureTerminal = useTerminalUiStateStore((state) => state.ensureTerminal);
  // The thread a send is setting up, recorded by begin() before the server knows it.
  const [startedSetup, setStartedSetup] = useState<{
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly ownerKey: string;
    readonly projectCheck: WorktreeSetupSnapshot | null;
  } | null>(null);
  // Last live snapshot from the setup stream. The server drops a finished
  // snapshot after a grace period and emits null; holding it here bridges the
  // gap until the settled activity arrives on the thread projection.
  const [held, setHeld] = useState<HeldWorktreeSetup | null>(null);
  const heldSnapshot = held?.snapshot ?? null;
  const started = startedSetup !== null && startedSetup.ownerKey === ownerKey;
  // Keep the sending environment during local draft setup; revisiting a
  // canonical thread subscribes by its durable identity.
  const target = started ? startedSetup : routeThreadRef;
  const runPreparing = activityRun?.status === "preparing";
  // Keyed by content so the timeline context only changes when a retry appears or clears.
  const retryableRunIdsKey = useThreadStructureValue(
    threadDetailRef,
    selectRetryableWorkspacePreparationRunIds,
  );
  // Stop settles the run before checkout cleanup publishes the final setup snapshot.
  const snapshotQuery = useEnvironmentQuery(
    started ||
      (heldSnapshot?.threadId === target.threadId && heldSnapshot.phase === "running") ||
      (activeThread?.id === routeThreadRef.threadId &&
        (runPreparing || activeThread.worktreePath !== null || retryableRunIdsKey !== ""))
      ? vcsEnvironment.worktreeSetup({
          environmentId: target.environmentId,
          input: { threadId: target.threadId },
        })
      : null,
  );
  const latestSnapshot = snapshotQuery.isSuccess ? snapshotQuery.data : undefined;
  // A newer snapshot replaces the held one; a late older one for the same
  // thread does not. Switching routes drops it, though a cached subscription
  // can answer for the new thread on the switch render itself.
  const routeThreadKey = scopedThreadKey(routeThreadRef);
  const [heldSource, setHeldSource] = useState<{
    readonly latest: typeof latestSnapshot;
    readonly routeThreadKey: string;
  }>({ latest: undefined, routeThreadKey });
  if (heldSource.routeThreadKey !== routeThreadKey) {
    setHeldSource({ latest: latestSnapshot, routeThreadKey });
    setHeld(holdWorktreeSetupSnapshot(null, latestSnapshot ?? null));
  } else if (heldSource.latest !== latestSnapshot) {
    setHeldSource({ latest: latestSnapshot, routeThreadKey });
    if (latestSnapshot !== undefined) {
      setHeld((current) => holdWorktreeSetupSnapshot(current, latestSnapshot));
    }
  }
  const { snapshot: liveSnapshot, isPreparingWorktree } = resolveWorktreeSetupProgress({
    threadId: target.threadId,
    runStatus: activityRun?.status,
    latest: latestSnapshot,
    held: heldSnapshot,
  });
  const pendingCreation = usePendingThreadCreation(
    started && startedSetup.projectCheck !== null ? startedSetup : null,
  );
  // The outbox resolves the base while it delivers, so the check lasts as long as that delivery.
  const projectCheck =
    started &&
    liveSnapshot === null &&
    pendingCreation !== null &&
    pendingCreation.status !== "failed"
      ? startedSetup.projectCheck
      : null;
  const worktreeSetup =
    projectCheck ??
    resolveVisibleWorktreeSetup({
      live: liveSnapshot,
      recorded: null,
      runs,
      userMessages,
    });
  // Sends wait for the agent handoff, not the setup script, so a follow-up is never held behind a
  // slow install. The starting session stands in until the first snapshot arrives.
  const blocksSend =
    !sendQueuesBehindSetup &&
    (worktreeSetup !== null
      ? worktreeSetup.phase === "running" && !worktreeSetupAgentStarted(worktreeSetup)
      : isPreparingWorktree);

  const [retryableRunIds, setRetryableRunIds] = useState(() => ({
    key: retryableRunIdsKey,
    ids: new Set(retryableRunIdsKey === "" ? [] : (retryableRunIdsKey.split("\n") as RunId[])),
  }));
  if (retryableRunIds.key !== retryableRunIdsKey) {
    setRetryableRunIds({
      key: retryableRunIdsKey,
      ids: new Set(retryableRunIdsKey === "" ? [] : (retryableRunIdsKey.split("\n") as RunId[])),
    });
  }

  /** Records the thread a send is about to set up; null when the send needs none. */
  const begin = useStableCallback(
    (
      thread: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId } | null,
      checkingProject = false,
    ) => {
      // The card times every snapshot on the host's clock, this local one included.
      const startedAt =
        thread && checkingProject
          ? new Date(toServerClock(thread.environmentId, Date.now())).toISOString()
          : null;
      const projectCheck: WorktreeSetupSnapshot | null =
        thread && startedAt
          ? {
              threadId: thread.threadId,
              phase: "running",
              startedAt,
              endedAt: null,
              branch: null,
              baseRef: null,
              worktreePath: null,
              setupScript: null,
              stages: [
                {
                  ...pendingWorktreeSetupStage("check-project"),
                  status: "running",
                  startedAt,
                },
                ...WORKTREE_SETUP_STAGE_ORDER.map(pendingWorktreeSetupStage),
              ],
              error: null,
              sequence: 0,
            }
          : null;
      setStartedSetup(thread === null ? null : { ...thread, ownerKey, projectCheck });
    },
  );
  /** Cancels a running setup. Resolves true once the server cancelled it. */
  const cancel = useStableCallback(async () => {
    if (!worktreeSetup || projectCheck || worktreeSetup.phase !== "running") return false;
    const result = await cancelWorktreeSetup({
      environmentId: target.environmentId,
      input: { threadId: worktreeSetup.threadId },
    });
    return result._tag === "Success" && result.value.cancelled;
  });
  const skipScript = useStableCallback(() => {
    if (!worktreeSetup) return;
    void skipWorktreeSetupScript({
      environmentId: target.environmentId,
      input: { threadId: worktreeSetup.threadId },
    });
  });
  const retryPreparation = useStableCallback((runId: RunId) => {
    // One retry per failed run: a second click lands after the run is preparing again.
    if (!threadRef || retryingWorkspacePreparationRunIds.has(runId)) return;
    retryingWorkspacePreparationRunIds.add(runId);
    void retryWorkspacePreparation({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, runId },
    }).finally(() => retryingWorkspacePreparationRunIds.delete(runId));
  });
  // The setup terminal belongs to the thread that was set up. A failed
  // bootstrap deletes that thread and closes its terminals, so only offer the
  // terminal while the setup thread is still the active one.
  const setupThreadRef =
    worktreeSetup && threadRef && worktreeSetup.threadId === threadRef.threadId ? threadRef : null;
  const openSetupTerminal = setupThreadRef
    ? (terminalId: string) => {
        storeEnsureTerminal(setupThreadRef, terminalId, { open: true, active: true });
        focusTerminal(setupThreadRef, terminalId);
      }
    : null;

  return {
    worktreeSetup,
    isPreparingWorktree,
    blocksSend,
    retryableRunIds: retryableRunIds.ids,
    begin,
    cancel,
    skipScript,
    retryPreparation,
    openSetupTerminal,
  };
}
